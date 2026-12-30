// Cloudflare Worker entry point. Same services, same routes, same ledger —
// only the storage driver changes (D1 instead of node:sqlite).
import { loadConfig } from './config.js';
import { D1Driver } from './db/d1-driver.js';
import { migrate } from './db/migrate.js';
import { seed } from './seed.js';
import { createApp } from './http/app.js';
import { CLIENT_HTML } from './client-html.js';
import { CONTENT_SECURITY_POLICY } from './csp.js';
import { releaseMatureRewards } from './services/rewards.js';

let ready = null;

function configFromEnv(env) {
  return loadConfig({
    NODE_ENV: 'production',
    CLIENT_ORIGIN: env.CLIENT_ORIGIN || 'https://new-era-games.github.io',
    BOOTSTRAP_SECRET: env.BOOTSTRAP_SECRET || '',
    COOKIE_SECURE: 'true',
    COOKIE_SAMESITE: env.COOKIE_SAMESITE || 'Lax',
    WITHDRAWALS_ENABLED: env.WITHDRAWALS_ENABLED || 'false',
    PROVIDER_ADS_SECRET: env.PROVIDER_ADS_SECRET || '',
    PROVIDER_SURVEYS_SECRET: env.PROVIDER_SURVEYS_SECRET || '',
    PROVIDER_OFFERS_SECRET: env.PROVIDER_OFFERS_SECRET || '',
    DAILY_EARNING_CAP_CENTS: env.DAILY_EARNING_CAP_CENTS || '500',
    MIN_WITHDRAWAL_CENTS: env.MIN_WITHDRAWAL_CENTS || '500',
    PASSWORD_ITERATIONS: env.PASSWORD_ITERATIONS || '100000',
    // Provider switches must reach the config: without these keys the flags in
    // wrangler.toml never apply and every provider stays off whatever the
    // dashboard says.
    BITLABS_ENABLED: env.BITLABS_ENABLED || 'false',
    BITLABS_SECRET: env.BITLABS_SECRET || '',
    CPX_ENABLED: env.CPX_ENABLED || 'false',
    CPX_SECRET: env.CPX_SECRET || '',
    OFFERWALLGG_ENABLED: env.OFFERWALLGG_ENABLED || 'false',
    OFFERWALLGG_SECRET: env.OFFERWALLGG_SECRET || '',
  });
}

export default {
  // Cron Trigger: release provider rewards whose hold has passed. Runs on the
  // Worker the cron is attached to (staging only); nothing here touches money
  // that is not already in the ledger as a pending credit.
  async scheduled(event, env) {
    const config = configFromEnv(env);
    const db = new D1Driver(env.DB);
    await migrate(db);
    await seed({ db, config, quiet: true });
    const result = await releaseMatureRewards(db, { now: new Date(event.scheduledTime), olderThanDays: config.pendingHoldDays });
    console.log('[earnhub] reward release', JSON.stringify({
      cutoff: result.cutoff, examined: result.examined,
      released: result.released.length, skipped: result.skipped.length,
    }));
    return result;
  },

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
    if (!url.pathname.startsWith('/api/')) {
      return new Response(CLIENT_HTML, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'DENY',
          'permissions-policy': 'geolocation=(), microphone=(), camera=()',
          'content-security-policy': CONTENT_SECURITY_POLICY,
        },
      });
    }

    const app = createApp({ config, db });
    return app.fetch(request);
  },
};
