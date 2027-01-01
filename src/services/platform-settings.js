import { insertAudit, nowIso } from '../db/repo.js';
import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';

/**
 * Platform-wide settings that an admin owns. Two live here for now:
 *
 *   withdrawal_fee_bp  the platform's withdrawal fee in basis points (300 = 3%)
 *   fx_egp_per_usd     the rate used only to show an estimate in EGP
 *
 * The fee is charged on every method and is separate from whatever the provider
 * charges for the transfer itself. The rate is a number an admin types in; no
 * live FX source is called, and the date it was last set travels with it so the
 * interface can say how old the estimate is.
 */

export const DEFAULTS = {
  withdrawalFeeBp: 300,
  fxEgpPerUsd: null,
  // Null means "use the deployment value": the platform minimum and the reward
  // hold are rules the owner set, and an override is a deliberate act.
  minWithdrawalCents: null,
  rewardHoldDays: null,
};

export const LIMITS = {
  minWithdrawalCents: { min: 100, max: 100000 },
  rewardHoldDays: { min: 0, max: 365 },
};

export async function getPlatformSettings(db) {
  const rows = await db.all('SELECT key, value, updated_at FROM platform_settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, r]));
  const feeBp = Number(map.withdrawal_fee_bp?.value ?? DEFAULTS.withdrawalFeeBp);
  const fxRaw = map.fx_egp_per_usd?.value ?? null;
  const fx = fxRaw == null || fxRaw === '' ? null : Number(fxRaw);
  const source = map.fx_rate_source?.value ?? (fx != null ? 'manual' : null);
  const stale = map.fx_stale?.value === '1';
  const minRaw = map.min_withdrawal_cents?.value ?? null;
  const holdRaw = map.reward_hold_days?.value ?? null;
  const minCents = minRaw == null || minRaw === '' ? null : Number(minRaw);
  const holdDays = holdRaw == null || holdRaw === '' ? null : Number(holdRaw);
  return {
    // An override lives in the settings table; null means the deployment value
    // still decides, which is what every existing row gets.
    minWithdrawalCents: Number.isInteger(minCents) && minCents > 0 ? minCents : null,
    rewardHoldDays: Number.isInteger(holdDays) && holdDays >= 0 ? holdDays : null,
    withdrawalFeeBp: Number.isFinite(feeBp) ? feeBp : DEFAULTS.withdrawalFeeBp,
    withdrawalFeePercent: (Number.isFinite(feeBp) ? feeBp : DEFAULTS.withdrawalFeeBp) / 100,
    fxEgpPerUsd: fx != null && Number.isFinite(fx) && fx > 0 ? fx : null,
    fxUpdatedAt: fx != null ? (map.fx_egp_per_usd?.updated_at ?? null) : null,
    fxSource: fx != null ? source : null,
    fxStale: fx != null ? stale : false,
    fxFetchedAt: map.fx_fetched_at?.value ?? null,
    updatedAt: rows.reduce((latest, r) => (!latest || r.updated_at > latest ? r.updated_at : latest), null),
  };
}

async function put(db, admin, key, value) {
  await db.run(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [key, value == null ? null : String(value), admin?.id ?? null, nowIso()],
  );
}

export async function updatePlatformSettings(db, admin, patch = {}) {
  for (const key of ['minWithdrawalCents', 'rewardHoldDays']) {
    if (patch[key] === undefined) continue;
    if (patch[key] === null || patch[key] === '') {
      await put(db, admin, key === 'minWithdrawalCents' ? 'min_withdrawal_cents' : 'reward_hold_days', null);
      continue;
    }
    const value = Number(patch[key]);
    const { min, max } = LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw errors.badRequest(`${key} must be a whole number between ${min} and ${max}`);
    }
    await put(db, admin, key === 'minWithdrawalCents' ? 'min_withdrawal_cents' : 'reward_hold_days', value);
  }
  if (patch.withdrawalFeeBp !== undefined) {
    const bp = Number(patch.withdrawalFeeBp);
    if (!Number.isInteger(bp) || bp < 0 || bp > 5000) {
      throw errors.badRequest('withdrawalFeeBp must be a whole number between 0 and 5000 (0% to 50%)');
    }
    await put(db, admin, 'withdrawal_fee_bp', bp);
  }
  if (patch.fxEgpPerUsd !== undefined) {
    if (patch.fxEgpPerUsd === null || patch.fxEgpPerUsd === '') {
      await put(db, admin, 'fx_egp_per_usd', null);
    } else {
      const rate = Number(patch.fxEgpPerUsd);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) {
        throw errors.badRequest('fxEgpPerUsd must be a positive number you set yourself; there is no live rate source');
      }
      const before = (await getPlatformSettings(db)).fxEgpPerUsd;
      await put(db, admin, 'fx_egp_per_usd', rate);
      await logFxChange(db, { from: before, to: rate, source: 'manual', trigger: 'manual', adminId: admin?.id ?? null });
      // A manual rate is labelled as manual: the interface must never present it
      // as an automatic market rate.
      await put(db, admin, 'fx_rate_source', 'manual');
      await put(db, admin, 'fx_stale', '0');
      await put(db, admin, 'fx_fetched_at', nowIso());
    }
  }
  return getPlatformSettings(db);
}


/**
 * Every change to the EGP rate is written down, with the value it replaced, the
 * source it came from and whether a person or the daily refresh made it. The
 * settings row only ever holds the current number, so without this there is no
 * way to answer "what was the rate when this withdrawal was priced".
 */
async function logFxChange(db, { from, to, source, trigger, adminId = null }) {
  if (from === to) return;
  await insertAudit(db, {
    id: newId('aud'),
    adminUserId: adminId || 'system',
    action: 'fx.rate_changed',
    targetType: 'platform_settings',
    targetId: 'fx_egp_per_usd',
    details: { from: from ?? null, to: to ?? null, source: source ?? null, trigger },
  });
}

/** The fee on an amount, in cents, rounded down so we never over-charge. */
export function feeForAmount(amountCents, feeBp) {
  const bp = Number(feeBp);
  if (!Number.isFinite(bp) || bp <= 0) return 0;
  return Math.floor((Number(amountCents) * bp) / 10000);
}

/** A display-only EGP estimate. Returns null when no rate has been set. */
export function egpEstimate(netCents, fxEgpPerUsd) {
  if (!fxEgpPerUsd || !Number.isFinite(Number(fxEgpPerUsd))) return null;
  return Math.round((Number(netCents) / 100) * Number(fxEgpPerUsd) * 100);
}

/* ------------------------------ FX refresh ------------------------------ */

/**
 * Free, no-key rate sources, in order. Checked from this workspace on
 * 2026-12-30: both answer with EGP and need no key. If one is down the next is
 * tried; if all fail the last known rate is kept and marked stale.
 */
export const FX_SOURCES = [
  {
    name: 'open.er-api.com',
    url: 'https://open.er-api.com/v6/latest/USD',
    pick: (body) => body?.rates?.EGP,
  },
  {
    name: 'fawazahmed0/currency-api',
    url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
    pick: (body) => body?.usd?.egp,
  },
];

const SANE_MIN = 1;
const SANE_MAX = 1000;

/** Fetch one rate from the first source that answers with a sane EGP value. */
export async function fetchEgpRate(fetchImpl = globalThis.fetch) {
  for (const source of FX_SOURCES) {
    try {
      const res = await fetchImpl(source.url, { headers: { accept: 'application/json' } });
      if (!res.ok) continue;
      const body = await res.json();
      const rate = Number(source.pick(body));
      // A zero, a NaN or an absurd number is never written: a wrong rate is
      // worse than a stale one.
      if (Number.isFinite(rate) && rate >= SANE_MIN && rate <= SANE_MAX) {
        return { rate, source: source.name };
      }
    } catch {
      // try the next source
    }
  }
  return null;
}

/**
 * Daily refresh. Success writes the rate, its source and the fetch date and
 * clears the stale flag. Failure keeps whatever is stored and marks it stale so
 * the interface can say how old it is.
 */
export async function refreshFxRate(db, { fetchImpl = globalThis.fetch, now = new Date() } = {}) {
  const fetched = await fetchEgpRate(fetchImpl);
  if (!fetched) {
    await db.run(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ('fx_stale','1',?)
       ON CONFLICT (key) DO UPDATE SET value='1', updated_at=excluded.updated_at`,
      [now.toISOString()],
    );
    const current = await getPlatformSettings(db);
    return { updated: false, stale: true, rate: current.fxEgpPerUsd, source: current.fxSource };
  }
  const at = now.toISOString();
  const before = (await getPlatformSettings(db)).fxEgpPerUsd;
  await put(db, null, 'fx_egp_per_usd', fetched.rate);
  await logFxChange(db, { from: before, to: fetched.rate, source: fetched.source, trigger: 'auto' });
  await put(db, null, 'fx_rate_source', 'auto');
  await put(db, null, 'fx_fetched_at', at);
  await put(db, null, 'fx_stale', '0');
  return { updated: true, stale: false, rate: fetched.rate, source: fetched.source };
}

/** True when the stored rate is old enough to refresh (default: once a day). */
export async function fxRefreshDue(db, { hours = 20, now = new Date() } = {}) {
  const row = await db.get("SELECT value FROM platform_settings WHERE key = 'fx_fetched_at'");
  if (!row?.value) return true;
  return now.getTime() - Date.parse(row.value) >= hours * 3600000;
}
