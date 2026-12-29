import { splitStatements } from './sql-split.js';

// Cloudflare D1 driver. Implements the same four-method interface as
// SqliteDriver, so every repository query and service runs unchanged.
export class D1Driver {
  constructor(d1) {
    this.d1 = d1;
  }

  async exec(sql) {
    for (const statement of splitStatements(sql)) {
      await this.d1.prepare(statement).run();
    }
  }

  async run(sql, params = []) {
    const result = await this.d1.prepare(sql).bind(...params).run();
    return { changes: Number(result?.meta?.changes ?? 0) };
  }

  async get(sql, params = []) {
    const row = await this.d1.prepare(sql).bind(...params).first();
    return row === null || row === undefined ? undefined : { ...row };
  }

  async all(sql, params = []) {
    const result = await this.d1.prepare(sql).bind(...params).all();
    return (result?.results ?? []).map((row) => ({ ...row }));
  }
}
