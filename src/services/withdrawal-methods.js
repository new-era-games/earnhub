import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { getPlatformSettings } from './platform-settings.js';

/**
 * Withdrawal methods.
 *
 * Three states per method, and only an admin can move one:
 *   disabled  not offered
 *   untested  configured, never proven with a real transfer
 *   live      proven with a real send and receive, then switched on by hand
 *
 * Two rules hold everywhere in this file:
 *   - nothing is live by default and nothing flips itself;
 *   - a method cannot reach `live` without a recorded test reference, so the
 *     interface can never show a route as available before it was tested.
 *
 * Fees, minimums and expected times are never invented here: they are fields an
 * admin fills from the provider's own published numbers. A method with no
 * configured fee or limit cannot be moved to `untested`, and the user-facing
 * list returns null for anything still unset instead of a guess.
 */

const STATES = ['disabled', 'untested', 'live'];

const NETWORK_RULES = {
  TRC20: { re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, family: 'tron', label: 'TRC20 (Tron)' },
  ERC20: { re: /^0x[0-9a-fA-F]{40}$/, family: 'evm', label: 'ERC20 (Ethereum)' },
  BEP20: { re: /^0x[0-9a-fA-F]{40}$/, family: 'evm', label: 'BEP20 (BNB Chain)' },
  FAUCETPAY: { re: /^(?:[^\s@]+@[^\s@]+\.[^\s@]+|[A-Za-z0-9_.-]{3,30})$/, family: 'account', label: 'FaucetPay account' },
};

const STATE_LABELS = {
  disabled: { en: 'Not offered', ar: 'غير متاحة' },
  untested: { en: 'Configured, not tested yet', ar: 'مجهّزة، لسه مااتجربتش' },
  live: { en: 'Available', ar: 'متاحة' },
};

function splitList(value) {
  if (!value) return [];
  return String(value).split(',').map((v) => v.trim()).filter(Boolean);
}

export function normalizeCountry(country) {
  const raw = String(country ?? '').trim().toUpperCase();
  if (!raw) return null;
  if (raw.length === 2) return raw;
  const map = { EGYPT: 'EG', 'مصر': 'EG', USA: 'US', 'UNITED STATES': 'US', UK: 'GB', 'UNITED KINGDOM': 'GB' };
  return map[raw] ?? (raw.length <= 3 ? raw.slice(0, 2) : null);
}

/** Does this method serve this country? A method marked '*' serves everyone. */
export function methodServesCountry(row, country) {
  const list = String(row.countries ?? '').trim();
  if (list === '*' || list === '') return true;
  const iso = normalizeCountry(country);
  if (!iso) return false;
  return splitList(list).includes(iso);
}

/**
 * Whether a method belongs in this user's list at all.
 *
 * An unknown country hides nothing. An account whose profile has no country set
 * used to see only the worldwide routes, which reads as "the local methods are
 * missing". The country filters the list when we know it; an incomplete profile
 * is never a reason to hide a route.
 */
export function methodAvailableInCountry(row, country) {
  if (!normalizeCountry(country)) return true;
  return methodServesCountry(row, country);
}

/**
 * The minimum a user may actually request for a method. The server refuses
 * anything below the platform minimum, so a method can raise that floor but
 * never lower it: a stored 500 with a 600 platform minimum must show 600, or
 * the form invites a request the server will reject.
 */
export function effectiveMinCents(methodMinCents, platformMinCents) {
  const floors = [Number(methodMinCents), Number(platformMinCents)]
    .filter((value) => Number.isFinite(value) && value > 0);
  return floors.length ? Math.max(...floors) : null;
}

export function publicMethod(row, { platformMinCents = null } = {}) {
  const networks = splitList(row.networks).map((code) => ({
    code,
    label: NETWORK_RULES[code]?.label ?? code,
  }));
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    currency: row.currency,
    state: row.state,
    payoutMode: row.payout_mode ?? 'manual',
    stateLabel: STATE_LABELS[row.state]?.en ?? row.state,
    stateLabelAr: STATE_LABELS[row.state]?.ar ?? row.state,
    selectable: row.state === 'live',
    requiresNetwork: Boolean(row.requires_network),
    networks,
    feeFlatCents: row.fee_flat_cents ?? null,
    feePercentBp: row.fee_percent_bp ?? null,
    minCents: effectiveMinCents(row.min_cents, platformMinCents),
    maxCents: row.max_cents ?? null,
    etaDaysMin: row.eta_days_min ?? null,
    etaDaysMax: row.eta_days_max ?? null,
    instructions: row.instructions ?? null,
    lastTestReference: row.last_test_reference ?? null,
    lastTestedAt: row.last_tested_at ?? null,
    liveBlockedReason: row.live_blocked_reason ?? null,
    canGoLive: !row.live_blocked_reason,
  };
}

export async function listMethods(db) {
  return db.all('SELECT * FROM withdrawal_methods ORDER BY id');
}

/**
 * What a user in this country may see. A disabled method is not listed at all;
 * an untested one is listed with its state so nobody mistakes it for available.
 */
export async function listMethodsForUser(db, user, config = {}) {
  const rows = await listMethods(db);
  const settings = await getPlatformSettings(db);
  const platformMinCents = Number(settings.minWithdrawalCents ?? config?.minWithdrawalCents) || null;
  const country = normalizeCountry(user?.country);
  const offered = rows.filter((row) => row.state !== 'disabled');
  const visible = offered
    .filter((row) => methodAvailableInCountry(row, user?.country))
    .map((row) => publicMethod(row, { platformMinCents }));
  // A method that exists but is hidden by the country is not a missing method:
  // the user has to know it is there and why they cannot see it, otherwise the
  // list looks like the platform only pays in crypto.
  const hiddenByCountry = offered
    .filter((row) => !methodAvailableInCountry(row, user?.country))
    .map((row) => ({ id: row.id, label: row.label, countries: String(row.countries || '') }));
  // The EGP figure is an Egypt-only display. It is decided here, from the same
  // country field that decides which methods a user sees, so a user outside
  // Egypt is never sent a rate at all and the two can never disagree.
  const fxEligible = country === 'EG';
  return {
    country,
    methods: visible,
    hiddenByCountry,
    countryUnknown: !country,
    needsCountry: !country || hiddenByCountry.length > 0,
    fxEligible,
    // The platform fee and the display-only rate travel with the list so the
    // form can show the gross, the fee, the net and an EGP estimate before the
    // user confirms anything.
    fee: { percentBp: settings.withdrawalFeeBp, percent: settings.withdrawalFeePercent },
    fx: fxEligible ? {
      egpPerUsd: settings.fxEgpPerUsd,
      updatedAt: settings.fxUpdatedAt,
      source: settings.fxSource,
      stale: settings.fxStale,
      fetchedAt: settings.fxFetchedAt,
    } : null,
  };
}

export async function getMethod(db, id) {
  return db.get('SELECT * FROM withdrawal_methods WHERE id = ?', [String(id)]);
}

async function logEvent(db, { methodId, action, fromState, toState, detail, actorId }) {
  await db.run(
    `INSERT INTO withdrawal_method_events (id, method_id, action, from_state, to_state, detail, actor_id, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [newId('wme'), methodId, action, fromState ?? null, toState ?? null,
      detail == null ? null : String(detail), actorId ?? null, new Date().toISOString()],
  );
}

export async function methodEvents(db, methodId) {
  return db.all(
    'SELECT * FROM withdrawal_method_events WHERE method_id = ? ORDER BY created_at DESC LIMIT 50',
    [String(methodId)],
  );
}

const CONFIG_FIELDS = {
  feeFlatCents: 'fee_flat_cents',
  feePercentBp: 'fee_percent_bp',
  minCents: 'min_cents',
  maxCents: 'max_cents',
  etaDaysMin: 'eta_days_min',
  etaDaysMax: 'eta_days_max',
};

function intOrNull(value, field) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw errors.badRequest(`${field} must be a whole number of zero or more`);
  return n;
}

/**
 * Admin configuration. Fees and limits are recorded as given; nothing here
 * guesses a number, and a live method cannot be silently re-priced.
 */
export async function updateMethodConfig(db, admin, id, input = {}) {
  const row = await getMethod(db, id);
  if (!row) throw errors.notFound('Withdrawal method not found');
  // A live method charges what it charges: its numbers cannot move under a user
  // who is mid-request. Move it back to untested first, with a written reason.
  if (row.state === 'live') {
    throw errors.conflict('METHOD_IS_LIVE',
      'A live method cannot be edited. Move it back to untested with a written reason first, then change the numbers.',
      { state: row.state });
  }

  const sets = [];
  const params = [];
  for (const [field, column] of Object.entries(CONFIG_FIELDS)) {
    const value = intOrNull(input[field], field);
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(value);
  }
  if (input.instructions !== undefined) {
    sets.push('instructions = ?');
    params.push(input.instructions == null ? null : String(input.instructions).slice(0, 2000));
  }
  if (input.countries !== undefined) {
    const list = input.countries === '*' ? '*' : splitList(input.countries).map((c) => normalizeCountry(c) ?? c).join(',');
    if (!list) throw errors.badRequest('countries must be "*" or a list of ISO country codes');
    sets.push('countries = ?');
    params.push(list);
  }
  if (!sets.length) throw errors.badRequest('Nothing to update');
  sets.push('updated_by = ?', 'updated_at = ?');
  params.push(admin.id, new Date().toISOString(), row.id);
  await db.run(`UPDATE withdrawal_methods SET ${sets.join(', ')} WHERE id = ?`, params);
  await logEvent(db, {
    methodId: row.id, action: 'configure', fromState: row.state, toState: row.state,
    detail: Object.keys(input).join(','), actorId: admin.id,
  });
  return getMethod(db, row.id);
}

/**
 * The state switch. Only an admin reaches this, and `live` demands proof: a
 * reference for the real transfer that was actually sent and received.
 */
export async function setMethodState(db, admin, id, input = {}) {
  const row = await getMethod(db, id);
  if (!row) throw errors.notFound('Withdrawal method not found');
  const state = String(input.state ?? '').trim();
  if (!STATES.includes(state)) throw errors.badRequest(`state must be one of ${STATES.join(', ')}`);

  const reason = String(input.reason ?? '').trim();
  const testReference = String(input.testReference ?? '').trim();

  if (state === 'untested') {
    const missing = ['fee_flat_cents', 'min_cents', 'eta_days_min', 'eta_days_max']
      .filter((col) => row[col] == null);
    if (missing.length) {
      throw errors.conflict('METHOD_NOT_CONFIGURED',
        'A method needs its fee, minimum and expected time recorded before it can be marked configured',
        { missing });
    }
  }

  if (state === 'live') {
    // A blocked route can only be unblocked by an admin who says, in writing,
    // who confirmed the route: the block exists so nobody switches on a route
    // that an outside party has not acknowledged.
    const routeConfirmed = input.confirmRoute === true;
    if (routeConfirmed && !reason) {
      throw errors.conflict('REASON_REQUIRED',
        'Confirming the route needs a written reason: who confirmed it and how');
    }
    if (row.live_blocked_reason && !routeConfirmed) {
      throw errors.conflict('ROUTE_NOT_CONFIRMED',
        'This method cannot go live yet: the route itself is not confirmed',
        { reason: row.live_blocked_reason });
    }
    if (!testReference) {
      throw errors.conflict('TEST_REFERENCE_REQUIRED',
        'A method can only go live after a real transfer was sent and received, with its reference recorded');
    }
    const missing = ['fee_flat_cents', 'min_cents', 'eta_days_min', 'eta_days_max']
      .filter((col) => row[col] == null);
    if (missing.length) {
      throw errors.conflict('METHOD_NOT_CONFIGURED',
        'A method needs its fee, minimum and expected time recorded before it can go live', { missing });
    }
    if (!reason) {
      throw errors.conflict('REASON_REQUIRED',
        'Switching a method on needs a written reason: who tested it and when');
    }
  }

  const at = new Date().toISOString();
  const routeConfirmed = state === 'live' && input.confirmRoute === true && Boolean(row.live_blocked_reason);
  await db.run(
    `UPDATE withdrawal_methods
        SET state = ?, state_reason = ?, last_test_reference = ?, last_tested_at = ?,
            live_blocked_reason = ?, updated_by = ?, updated_at = ?
      WHERE id = ?`,
    [state, reason || row.state_reason || null,
      testReference || row.last_test_reference || null,
      testReference ? at : row.last_tested_at || null,
      routeConfirmed ? null : row.live_blocked_reason ?? null,
      admin.id, at, row.id],
  );
  if (routeConfirmed) {
    await logEvent(db, {
      methodId: row.id, action: 'route-confirmed', fromState: row.state, toState: state,
      detail: `cleared: ${row.live_blocked_reason} — ${reason}`, actorId: admin.id,
    });
  }
  await logEvent(db, {
    methodId: row.id, action: 'state', fromState: row.state, toState: state,
    detail: testReference ? `test ${testReference}` : reason, actorId: admin.id,
  });
  return getMethod(db, row.id);
}

/**
 * Destination validation for the crypto routes. The expensive mistake here is
 * sending USDT on the wrong network, so an address that belongs to another
 * network is refused by name rather than stored.
 */
export function validateCryptoDestination(network, address) {
  const code = String(network ?? '').trim().toUpperCase();
  const rule = NETWORK_RULES[code];
  if (!rule) throw errors.badRequest(`Unsupported network: ${network}`, { network: code });
  const value = String(address ?? '').trim();
  if (!value) throw errors.badRequest('A destination address is required', { network: code });

  const looksEvm = /^0x[0-9a-fA-F]{40}$/.test(value);
  const looksTron = /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value);
  if (rule.family === 'tron' && looksEvm) {
    throw errors.badRequest('This is an EVM address, not a Tron address. Check the network before sending.', {
      code: 'NETWORK_MISMATCH', network: code, expected: rule.label,
    });
  }
  if (rule.family === 'evm' && looksTron) {
    throw errors.badRequest('This is a Tron address, not an EVM address. Check the network before sending.', {
      code: 'NETWORK_MISMATCH', network: code, expected: rule.label,
    });
  }
  if (!rule.re.test(value)) {
    throw errors.badRequest(`That does not look like a valid ${rule.label} address`, {
      code: 'INVALID_DESTINATION', network: code, expected: rule.label,
    });
  }
  // ERC20 and BEP20 are the same address shape: one 0x address can belong to
  // either chain. That is exactly the mistake that cannot be undone, so the
  // caller is told it is ambiguous and must ask for an explicit confirmation.
  const ambiguous = rule.family === 'evm';
  return {
    network: code,
    networkLabel: rule.label,
    address: value,
    ambiguous,
    confirmRequired: ambiguous,
    warning: ambiguous
      ? 'The same 0x address can be an ERC20 (Ethereum) or a BEP20 (BNB Chain) address. Confirm the network before any transfer: sending on the wrong one cannot be recovered.'
      : null,
  };
}

/** Which method ids are live for this user's country right now. */
export async function liveMethodFor(db, user, id) {
  const row = await getMethod(db, id);
  if (!row || row.state !== 'live' || !methodServesCountry(row, user?.country)) return null;
  return row;
}
