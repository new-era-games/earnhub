import { SCHEMA_SQL } from './schema-sql.js';

// The schema is embedded (generated from schema.sql by scripts/build-schema.mjs)
// so migrations run identically on Node and on Cloudflare D1.
// The embedded schema is the full, idempotent DDL (CREATE TABLE IF NOT EXISTS),
// so a fresh database and an existing one both converge to the same shape.
export const MIGRATIONS = [
  { version: 1, name: 'initial_schema', sql: SCHEMA_SQL },
  { version: 2, name: 'email_verification_and_password_reset', sql: 'SELECT 1' },
  // Version 2 shipped as a no-op, so databases created before the email tables
  // were added to SCHEMA_SQL never got them. Re-running the full idempotent
  // DDL converges every existing database to the current shape.
  { version: 3, name: 'converge_schema', sql: SCHEMA_SQL },
];

export async function migrate(db, log = () => {}) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const applied = new Set((await db.all('SELECT version FROM schema_migrations')).map((r) => Number(r.version)));
  const ran = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.exec(migration.sql);
    await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
      migration.version,
      new Date().toISOString(),
    ]);
    ran.push(migration.version);
    log(`applied migration ${migration.version} (${migration.name})`);
  }
  return ran;
}
