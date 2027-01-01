import { json } from '../responses.js';

// Liveness, for whatever watches the deployment.
//
// It answers two questions and nothing else: is the Worker running, and can it
// read its database. No version of the source, no count that would tell a
// stranger how big the platform is, no secret. A monitor needs `ok`; an
// operator needs to know whether the database is reachable, and that is it.
//
// The one exception is `maintenance`, and only while it is true: a paused
// platform answers 503 everywhere else, so a monitor must be able to see that
// the pause is deliberate instead of paging someone at three in the morning.
export function registerHealthRoutes(router, ctx) {
  router.get('/api/health', async () => {
    const at = new Date().toISOString();
    try {
      const row = await ctx.db.get('SELECT COUNT(*) AS n FROM schema_migrations');
      return json({
        ok: true,
        service: 'earnhub-api',
        time: at,
        ...(ctx.config.maintenanceMode ? { maintenance: true } : {}),
        database: { reachable: true, migrations: Number(row?.n ?? 0) },
      });
    } catch {
      // A Worker that answers but cannot read D1 is not healthy, and saying so
      // is the whole point of the endpoint.
      return json({ ok: false, service: 'earnhub-api', time: at, database: { reachable: false } }, 503);
    }
  });
  // The router answers HEAD from the GET handler, so a monitor that only reads
  // the status code needs nothing else.
}
