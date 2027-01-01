#!/usr/bin/env node
// One pass over the four places a promise can live: the screen, the API, the
// database and the published text. It reports where they disagree, and it
// distinguishes a defect (the platform contradicts itself) from a known pending
// decision (the owner has not approved new wording yet).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { POLICY_DOCS } from '../src/content/policies.js';
import { ADMIN_ROLES, capabilitiesOf } from '../src/services/admin-roles.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const files = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).filter((f) => f.endsWith('.js'));

const rows = [];
const add = (area, what, verdict, detail) => rows.push({ area, what, verdict, detail });

// 1. Withdrawals: switch, endpoint, policy text, screen copy.
const config = loadConfig({});
const policyText = JSON.stringify(POLICY_DOCS);
const app = read('docs/app.js');
const routes = files('src/http/routes').map((f) => read(`src/http/routes/${f}`)).join('\n');
const withdrawalRoute = routes.includes("router.post('/api/withdrawals'");
const withdrawalsService = read('src/services/withdrawals.js');
const refusesWhenOff = /WITHDRAWALS_DISABLED/.test(withdrawalsService) && /withdrawalsEnabled/.test(withdrawalsService);
add('withdrawals', 'switch default is closed', config.withdrawalsEnabled === false ? 'ok' : 'MISMATCH', `withdrawalsEnabled=${config.withdrawalsEnabled}`);
add('withdrawals', 'endpoint refuses while closed', withdrawalRoute && refusesWhenOff ? 'ok' : 'MISMATCH', 'POST /api/withdrawals answers WITHDRAWALS_DISABLED');
add('withdrawals', 'published text says closed', /Withdrawals are not open today/.test(policyText) ? 'ok' : 'MISMATCH', 'terms and rewards still state the closed state');
add('withdrawals', 'screen copy follows the switch', /withdrawalsEnabled/.test(app) ? 'ok' : 'MISMATCH', 'the wallet note is drawn from the live flag, not hardcoded');

// 2. Providers: what is integrated, what is switched on, what the privacy page says.
const providerFlags = ['bitlabs', 'cpx', 'offerwallgg', 'moonetix'];
const enabled = providerFlags.filter((k) => config[k]?.enabled);
const privacyNamesOne = /Our current provider is BitLabs/.test(policyText);
if (enabled.length === 0 && privacyNamesOne) {
  add('providers', 'privacy page names an active provider', 'KNOWN-PENDING',
    'no provider is enabled, but privacy v2 still says BitLabs is "our current provider". Corrected text waits in docs/POLICY-PROPOSAL-PRIVACY.md for the owner');
} else if (enabled.length > 0 && privacyNamesOne) {
  add('providers', 'privacy page names one provider while others are on', 'MISMATCH', `enabled: ${enabled.join(', ')}`);
} else {
  add('providers', 'privacy page matches the switches', 'ok', `enabled: ${enabled.join(', ') || 'none'}`);
}

// 3. Every admin route carries a capability check.
const adminRoutes = read('src/http/routes/admin.routes.js');
const routeCount = (adminRoutes.match(/router\.(get|post|patch|delete)\('\/api\/admin/g) || []).length;
const guarded = (adminRoutes.match(/requireCapability\(|mfa\.self/g) || []).length;
add('admin', 'every admin route is capability-checked', guarded >= routeCount ? 'ok' : 'MISMATCH', `${routeCount} routes, ${guarded} capability checks`);

// 4. Every capability has a screen that uses it.
const panels = [...app.matchAll(/capability: '([a-z.]+)'/g)].map((m) => m[1]);
const allCaps = new Set(ADMIN_ROLES.flatMap((r) => capabilitiesOf({ adminRole: r.key })));
const screenless = [...allCaps].filter((c) => !panels.includes(c) && !['mfa.self', 'settings.read', 'audit.read'].includes(c));
add('admin', 'no capability without a screen', screenless.length === 0 ? 'ok' : 'MISMATCH', screenless.length ? `without screen: ${screenless.join(', ')}` : 'every capability has a panel');

// 5. Client calls every endpoint it shows; endpoints it calls exist.
const clientPaths = [...app.matchAll(/api\('(\/api\/[^'?`]+)'/g)].map((m) => m[1]);
const serverPaths = new Set([...routes.matchAll(/router\.(?:get|post|patch|delete)\('(\/api\/[^']+)'/g)].map((m) => m[1]));
const missing = [...new Set(clientPaths)].filter((p) => !serverPaths.has(p) && !serverPaths.has(p.replace(/\/$/, '')));
add('client-api', 'every path the screen calls exists on the server', missing.length === 0 ? 'ok' : 'MISMATCH', missing.length ? `missing: ${missing.join(', ')}` : `${new Set(clientPaths).size} paths all resolve`);

// 6. Database invariants the money depends on.
const schema = read('src/db/schema-sql.js');
add('database', 'one live withdrawal per user', /CREATE UNIQUE INDEX[^;]*withdrawal/i.test(schema) ? 'ok' : 'MISMATCH', 'partial unique index on live withdrawal requests');
add('database', 'the ledger is append-only', /BEFORE UPDATE ON ledger_entries/.test(schema) ? 'ok' : 'MISMATCH', 'a trigger refuses UPDATE on ledger_entries');

const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('area', 12)}${pad('check', 52)}${pad('verdict', 15)}detail`);
for (const r of rows) console.log(`${pad(r.area, 12)}${pad(r.what, 52)}${pad(r.verdict, 15)}${r.detail}`);
const mismatches = rows.filter((r) => r.verdict === 'MISMATCH');
console.log(`\n${rows.length} checks, ${mismatches.length} mismatches, ${rows.filter((r) => r.verdict === 'KNOWN-PENDING').length} known pending approval.`);
process.exitCode = mismatches.length ? 1 : 0;
