import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { build } from '../scripts/build-client.mjs';

const clientHtml = () => readFileSync(new URL('../src/client-html.js', import.meta.url), 'utf8');

describe('build flags', () => {
  after(() => { delete process.env.STAGING; build(); });

  it('a normal build never turns the staging labels on', () => {
    delete process.env.STAGING;
    build();
    const html = clientHtml();
    assert.match(html, /staging: false/);
    assert.equal(/staging: true/.test(html), false);
  });

  it('STAGING=true builds the same page with the stage labels enabled', () => {
    process.env.STAGING = 'true';
    build();
    assert.match(clientHtml(), /staging: true/);
  });

  it('the phase badge is gated on the build flag, not always rendered', () => {
    const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
    assert.match(app, /\$\{CFG\.staging \? `<span class="chip gold">\$\{t\('landing\.badge'\)\}<\/span>` : ''\}/);
  });
});

// The operator panel ships as its own site: same bundle, its own entry, no
// public screens. Two properties matter and both are checked here — the flag
// reaches the browser, and the CSP of that build hashes its own scripts.
describe('admin-only build', () => {
  it('writes a separate entry that starts on the panel', () => {
    delete process.env.STAGING;
    const built = build();
    assert.ok(built.admin, 'build() returns the admin entry');
    assert.match(built.admin.html, /adminOnly: true/);
    assert.match(built.admin.html, /<title>EarnHub Admin<\/title>/);
    assert.equal(/adminOnly: false/.test(built.admin.html), false);
    assert.match(built.html, /adminOnly: false/, 'the public build is not admin-only');
  });

  it('hashes the admin build\'s own scripts, not the public ones', () => {
    delete process.env.STAGING;
    const built = build();
    const inline = [...built.admin.html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
      .map((m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
    assert.ok(inline.length >= 2);
    for (const hash of inline) assert.ok(built.admin.csp.includes(hash), 'the admin CSP must allow its own inline script');
    for (const hash of built.scriptHashes) {
      if (hash !== inline[0] && hash !== inline[1]) {
        assert.equal(built.admin.csp.includes(hash), false, 'a hash from the other build must not be carried over');
      }
    }
  });

  it('the app reads the flag: no public route and no account tabs', () => {
    const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
    assert.match(app, /const ADMIN_ONLY = Boolean\(CFG\.adminOnly\)/);
    assert.match(app, /if \(ADMIN_ONLY\) return state\.user \? 'admin' : 'login'/);
    assert.match(app, /if \(!state\.user \|\| ADMIN_ONLY\) \{ tabbar\.hidden = true; return; \}/);
    assert.match(app, /document\.title = ADMIN_ONLY \? t\('admin\.site\.title'\) : t\('app\.title'\)/);
  });
});
