// Splits a multi-statement SQL script into individual statements.
// D1's exec() does not accept multi-line statements, so migrations are split
// here and executed one by one. Handles quoted strings, comments, and trigger
// bodies (BEGIN ... END;) which contain internal semicolons.
export function splitStatements(sql) {
  const statements = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') { current += next; i += 1; inBlockComment = false; }
      continue;
    }
    if (inSingle) {
      current += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
      continue;
    }

    if (ch === '-' && next === '-') { current += ch + next; i += 1; inLineComment = true; continue; }
    if (ch === '/' && next === '*') { current += ch + next; i += 1; inBlockComment = true; continue; }
    if (ch === "'") { current += ch; inSingle = true; continue; }
    if (ch === '"') { current += ch; inDouble = true; continue; }

    if (ch === ';') {
      const trimmed = current.trim();
      const isTrigger = /create\s+trigger/i.test(trimmed);
      const endsWithEnd = /\bend$/i.test(trimmed);
      if (isTrigger && !endsWithEnd) {
        current += ch;
        continue;
      }
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}
