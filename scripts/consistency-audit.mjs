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
// A provider is only active when its flag is on AND its secret exists in the
// Worker. The repo can prove the flag, never the secret, so the audit reports
// the flag and names the panel that shows the effective state.
const toml = read('wrangler.toml');
const flag = (name) => (toml.match(new RegExp(`${name}\\s*=\\s*"([^"]+)"`)) || [, 'false'])[1];
const providerFlags = { bitlabs: flag('BITLABS_ENABLED'), cpx: flag('CPX_ENABLED'), offerwallgg: flag('OFFERWALLGG_ENABLED'), moonetix: flag('MOONETIX_ENABLED') };
const flagsOn = Object.entries(providerFlags).filter(([, v]) => v === 'true').map(([k]) => k);
const privacyNamesOne = /Our current provider is BitLabs/.test(policyText);
add('providers', 'provider flags in wrangler.toml', 'ok',
  `on: ${flagsOn.join(', ') || 'none'} (a provider is still inactive without its secret; the admin Providers panel is the effective state)`);
if (privacyNamesOne) {
  add('providers', 'privacy page names an active provider', 'KNOWN-PENDING',
    'privacy v2 says BitLabs is "our current provider" while no provider can offer or credit a task. Corrected text waits in docs/POLICY-PROPOSAL-PRIVACY.md for the owner');
} else {
  add('providers', 'privacy page matches the switches', 'ok', 'the page describes providers without claiming one is active');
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
