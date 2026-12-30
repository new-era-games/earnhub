import { DatabaseSync } from 'node:sqlite';

// Minimal async driver over node:sqlite. The same interface is implemented for
// Cloudflare D1 (see src/db/d1-driver.js), so every query in src/db/repo.js and
// every service runs unchanged on both runtimes.
/**
 * D1 refuses a query whose parameter count does not match its placeholders, and
 * node:sqlite quietly tolerates it. That difference let a query with twelve
 * placeholders and six bindings pass every test and fail only on staging, so the
 * local driver now refuses it too: a mismatch is a bug on both runtimes.
 */
function assertBindings(sql, params) {
  const placeholders = (sql.match(/\?/g) || []).length;
  if (placeholders !== params.length) {
    throw new Error(`Wrong number of parameter bindings: ${placeholders} placeholders, ${params.length} values`);
  }
}

export class SqliteDriver {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA journal_mode = WAL');
  }

  async exec(sql) {
    this.db.exec(sql);
  }

  async run(sql, params = []) {
    assertBindings(sql, params);
    const info = this.db.prepare(sql).run(...params);
    return { changes: Number(info.changes ?? 0) };
  }

  async get(sql, params = []) {
    assertBindings(sql, params);
    const row = this.db.prepare(sql).get(...params);
    return row === undefined ? undefined : { ...row };
  }

  async all(sql, params = []) {
    assertBindings(sql, params);
    return this.db.prepare(sql).all(...params).map((r) => ({ ...r }));
  }

  close() {
    this.db.close();
  }
}
