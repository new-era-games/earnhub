import { nowIso } from '../db/repo.js';
import { errors } from '../core/errors.js';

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
};

export async function getPlatformSettings(db) {
  const rows = await db.all('SELECT key, value, updated_at FROM platform_settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, r]));
  const feeBp = Number(map.withdrawal_fee_bp?.value ?? DEFAULTS.withdrawalFeeBp);
  const fxRaw = map.fx_egp_per_usd?.value ?? null;
  const fx = fxRaw == null || fxRaw === '' ? null : Number(fxRaw);
  return {
    withdrawalFeeBp: Number.isFinite(feeBp) ? feeBp : DEFAULTS.withdrawalFeeBp,
    withdrawalFeePercent: (Number.isFinite(feeBp) ? feeBp : DEFAULTS.withdrawalFeeBp) / 100,
    fxEgpPerUsd: fx != null && Number.isFinite(fx) && fx > 0 ? fx : null,
    fxUpdatedAt: fx != null ? (map.fx_egp_per_usd?.updated_at ?? null) : null,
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
      await put(db, admin, 'fx_egp_per_usd', rate);
    }
  }
  return getPlatformSettings(db);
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
