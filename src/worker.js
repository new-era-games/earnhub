// Cloudflare Worker entry point. Same services, same routes, same ledger —
// only the storage driver changes (D1 instead of node:sqlite).
import { loadConfig } from './config.js';
import { D1Driver } from './db/d1-driver.js';
import { migrate } from './db/migrate.js';
import { runScheduledSweep } from './services/cron.js';
import { seed } from './seed.js';
import { createApp, guardRequest } from './http/app.js';
import { CLIENT_HTML } from './client-html.js';
import { CONTENT_SECURITY_POLICY } from './csp.js';

let ready = null;

function configFromEnv(env) {
  return loadConfig({
    NODE_ENV: 'production',
    CLIENT_ORIGIN: env.CLIENT_ORIGIN || 'https://new-era-games.github.io',
    BOOTSTRAP_SECRET: env.BOOTSTRAP_SECRET || '',
    COOKIE_SECURE: 'true',
    COOKIE_SAMESITE: env.COOKIE_SAMESITE || 'Lax',
    WITHDRAWALS_ENABLED: env.WITHDRAWALS_ENABLED || 'false',
    MAINTENANCE_MODE: env.MAINTENANCE_MODE || 'false',
    PROVIDER_ADS_SECRET: env.PROVIDER_ADS_SECRET || '',
    PROVIDER_SURVEYS_SECRET: env.PROVIDER_SURVEYS_SECRET || '',
    PROVIDER_OFFERS_SECRET: env.PROVIDER_OFFERS_SECRET || '',
    DAILY_EARNING_CAP_CENTS: env.DAILY_EARNING_CAP_CENTS || '500',
    MIN_WITHDRAWAL_CENTS: env.MIN_WITHDRAWAL_CENTS || '600',
    REWARD_MATURITY_DAYS: env.REWARD_MATURITY_DAYS || '50',
    PASSWORD_ITERATIONS: env.PASSWORD_ITERATIONS || '100000',
    // Provider switches must reach the config: without these keys the flags in
    // wrangler.toml never apply and every provider stays off whatever the
    // dashboard says.
    BITLABS_ENABLED: env.BITLABS_ENABLED || 'false',
    BITLABS_SECRET: env.BITLABS_SECRET || '',
    CPX_ENABLED: env.CPX_ENABLED || 'false',
    CPX_SECRET: env.CPX_SECRET || '',
    OFFERWALLGG_ENABLED: env.OFFERWALLGG_ENABLED || 'false',
    OFFERWALLGG_LIVE: env.OFFERWALLGG_LIVE || 'false',
    OFFERWALLGG_SECRET: env.OFFERWALLGG_SECRET || '',
    OFFERWALLGG_UNITS_PER_USD: env.OFFERWALLGG_UNITS_PER_USD || '100',
    POLICIES_EXTRA_REQUIRED: env.POLICIES_EXTRA_REQUIRED || '',
    MOONETIX_ENABLED: env.MOONETIX_ENABLED || 'false',
    MOONETIX_LIVE: env.MOONETIX_LIVE || 'false',
    MOONETIX_POSTBACK_KEY: env.MOONETIX_POSTBACK_KEY || '',
    MOONETIX_LINK_SALT: env.MOONETIX_LINK_SALT || '',
    MOONETIX_APP_ID: env.MOONETIX_APP_ID || '',
    MOONETIX_UNITS_PER_USD: env.MOONETIX_UNITS_PER_USD || '100',
    EMAIL_TRANSPORT: env.EMAIL_TRANSPORT || 'none',
    EMAIL_API_KEY: env.EMAIL_API_KEY || '',
    EMAIL_FROM: env.EMAIL_FROM || 'no-reply@earnhub.invalid',
    EMAIL_TIMEOUT_MS: env.EMAIL_TIMEOUT_MS || '10000',
    EMAIL_MAX_ATTEMPTS: env.EMAIL_MAX_ATTEMPTS || '3',
    EMAIL_RETRY_BASE_MS: env.EMAIL_RETRY_BASE_MS || '500',
  });
}

export default {
  async fetch(request, env) {
    const config = configFromEnv(env);
    const db = new D1Driver(env.DB);

    if (!ready) {
      ready = (async () => {
        await migrate(db);
        await seed({ db, config, quiet: true });
      })();
    }
    try {
      await ready;
    } catch (err) {
      ready = null;
      return new Response(JSON.stringify({
        error: { code: 'MIGRATION_FAILED', message: String(err && err.message ? err.message : err) },
      }), { status: 500, headers: { 'content-type': 'application/json' } });
    }

    const url = new URL(request.url);
    // The guard covers the whole surface, not just the API: a request for a
    // scanner path must not be answered with the app shell and a 200.
    const blocked = guardRequest(request, url);
    if (blocked) return blocked;
    if (!url.pathname.startsWith('/api/')) {
      return new Response(CLIENT_HTML, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'DENY',
          'permissions-policy': 'geolocation=(), microphone=(), camera=()',
          'strict-transport-security': 'max-age=63072000; includeSubDomains',
          'cross-origin-opener-policy': 'same-origin',
          'cross-origin-resource-policy': 'same-origin',
          'content-security-policy': CONTENT_SECURITY_POLICY,
        },
      });
    }

    const app = createApp({ config, db });
    return app.fetch(request);
  },

  // Cron: alerting only. It never approves, pays, or moves a balance.
  async scheduled(event, env, ctx) {
    const config = configFromEnv(env);
    // A paused platform does not run its background jobs either: the sweep only
    // raises alerts, but an alert written during a deliberate pause is noise on
    // top of an incident.
    if (config.maintenanceMode) {
      console.log(JSON.stringify({ sweepSkipped: 'maintenance' }));
      return;
    }
    const db = new D1Driver(env.DB);
    try {
      await migrate(db);
      const summary = await runScheduledSweep(db, { now: new Date(event.scheduledTime ?? Date.now()) });
      console.log(JSON.stringify({ sweep: summary }));
    } catch (err) {
      console.log(JSON.stringify({ sweepError: String(err && err.message ? err.message : err) }));
    }
  },
};
