import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CAPABILITIES } from '../src/services/admin-roles.js';

const appSource = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');

// The panel is drawn from the role the server reports, and every panel names a
// capability the server knows. A panel pointing at a capability that does not
// exist would either be invisible to everyone or hide nothing.
describe('admin panel: drawn from the server role, never from a guess', () => {
  it('every panel names a real capability', () => {
    const block = appSource.slice(appSource.indexOf('const ADMIN_PANELS = ['), appSource.indexOf('function adminCan('));
    const pairs = [...block.matchAll(/key: '([a-z_]+)', capability: '([a-z_.]+)'/g)];
    assert.ok(pairs.length >= 10, `expected the panel list, found ${pairs.length}`);
    for (const [, key, capability] of pairs) {
      assert.ok(CAPABILITIES[capability], `panel ${key} asks for ${capability}, which exists`);
    }
  });

  it('the panel asks the server who it is before drawing anything', () => {
    assert.match(appSource, /me = await api\('\/api\/admin\/me'\)/);
    assert.match(appSource, /state\.adminMe = me/);
    assert.match(appSource, /const allowed = ADMIN_PANELS\.filter\(\(p\) => adminCan\(p\.capability\)\)/);
  });

  it('the roles panel only offers a change when the role allows it', () => {
    assert.match(appSource, /const canWrite = adminCan\('roles\.write'\)/);
    assert.match(appSource, /data-action="set-admin-role"/);
    assert.match(appSource, /api\(`\/api\/admin\/roles\/\$\{encodeURIComponent\(node\.dataset\.id\)\}`/);
  });
});
