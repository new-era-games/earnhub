// Embeds src/db/schema.sql into src/db/schema-sql.js so the schema ships inside
// the Worker bundle (no filesystem at the edge).
import { readFileSync, writeFileSync } from 'node:fs';

const sql = readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
const escaped = sql.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
const out = `// GENERATED FILE — do not edit. Source: src/db/schema.sql\n// Regenerate with: node scripts/build-schema.mjs\nexport const SCHEMA_SQL = \`${escaped}\`;\n`;
writeFileSync(new URL('../src/db/schema-sql.js', import.meta.url), out);
console.log('wrote src/db/schema-sql.js', sql.length, 'chars');
