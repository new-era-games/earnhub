import { DatabaseSync } from 'node:sqlite';

// Minimal async driver over node:sqlite. The same interface is implemented for
// Cloudflare D1 (see src/db/d1-driver.js), so every query in src/db/repo.js and
// every service runs unchanged on both runtimes.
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
    const info = this.db.prepare(sql).run(...params);
    return { changes: Number(info.changes ?? 0) };
  }

  async get(sql, params = []) {
    const row = this.db.prepare(sql).get(...params);
    return row === undefined ? undefined : { ...row };
  }

  async all(sql, params = []) {
    return this.db.prepare(sql).all(...params).map((r) => ({ ...r }));
  }

  close() {
    this.db.close();
  }
}
