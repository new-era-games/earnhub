import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitStatements } from '../src/db/sql-split.js';
import { SCHEMA_SQL } from '../src/db/schema-sql.js';

describe('SQL statement splitting (D1 compatibility)', () => {
  it('splits the schema into individual statements', () => {
    const statements = splitStatements(SCHEMA_SQL);
    assert.ok(statements.length > 20);
    assert.ok(statements.every((s) => !s.endsWith(';')));
  });

  it('keeps trigger bodies in one statement', () => {
    const triggers = splitStatements(SCHEMA_SQL).filter((s) => /create\s+trigger/i.test(s));
    assert.equal(triggers.length, 3);
    assert.ok(triggers.every((t) => /end$/i.test(t.trim())));
    assert.ok(triggers.every((t) => t.includes('BEGIN')));
  });

  it('ignores semicolons inside string literals', () => {
    const statements = splitStatements("INSERT INTO t VALUES ('a;b'); SELECT 1;");
    assert.equal(statements.length, 2);
    assert.ok(statements[0].includes("'a;b'"));
  });

  it('matches the embedded schema to schema.sql', () => {
    const file = readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
    assert.equal(SCHEMA_SQL.trim(), file.trim());
  });
});
