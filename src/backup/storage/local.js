import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// Directory-backed storage. Used by tests and by an operator running a backup
// on a machine that already has a private volume mounted.
export function localStorageAdapter(dir) {
  mkdirSync(dir, { recursive: true });
  return {
    name: 'local',
    describe: () => ({ adapter: 'local', location: dir }),
    async list() {
      return readdirSync(dir)
        .filter((f) => f.endsWith('.enc') || f.endsWith('.enc.json'))
        .map((f) => {
          const st = statSync(join(dir, f));
          return { key: f, size: st.size, createdAt: st.mtime.toISOString() };
        });
    },
    async put(key, buffer) {
      writeFileSync(join(dir, key), buffer, { mode: 0o600 });
      return { key, size: buffer.length };
    },
    async get(key) {
      return readFileSync(join(dir, key));
    },
    async delete(key) {
      unlinkSync(join(dir, key));
    },
  };
}
