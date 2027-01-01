import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT_PAGES } from '../docs/content.js';
import { build } from '../scripts/build-client.mjs';

const read = (p) => readFileSync(p, 'utf8');
const DIST = 'dist';

function htmlFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) htmlFiles(full, out);
    else if (name === 'index.html') out.push(full);
  }
  return out;
}

describe('the built pages are complete for a reader and for a crawler', () => {
  before(() => {
    process.env.SITE_URL = 'https://getearnhub.pages.dev';
    process.env.STAGING = 'true';
    build();
  });

  it('every content page carries a description, a canonical URL and social tags', () => {
    const pages = htmlFiles(DIST);
    assert.ok(pages.length >= 16, `expected the content pages, found ${pages.length}`);
    for (const file of pages) {
      const html = read(file);
      assert.match(html, /<meta name="description" content="[^"]{20,}"/, file);
      assert.match(html, /<link rel="canonical" href="https?:\/\//, file);
      assert.match(html, /property="og:title"/, file);
      assert.match(html, /property="og:description"/, file);
      assert.match(html, /property="og:url"/, file);
      assert.match(html, /name="twitter:card"/, file);
    }
  });

  it('the sitemap lists every content page in both languages, plus both homes', () => {
    const sitemap = read(join(DIST, 'sitemap.xml'));
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    for (const page of CONTENT_PAGES) {
      assert.ok(locs.some((l) => l.endsWith(`/${page.path}/`)), `missing ${page.path}`);
      assert.ok(locs.some((l) => l.includes(`/ar/${page.path}/`)), `missing ar/${page.path}`);
    }
    assert.ok(locs.length >= CONTENT_PAGES.length * 2, 'both languages are listed');
  });

  it('every page declares its language and direction', () => {
    for (const file of htmlFiles(DIST)) {
      const html = read(file);
      const isArabic = file.includes(`${DIST}/ar/`);
      assert.match(html, new RegExp(`<html lang="${isArabic ? 'ar' : 'en'}" dir="${isArabic ? 'rtl' : 'ltr'}"`), file);
    }
  });

  it('every image has alt text and every input has a label', () => {
    for (const file of htmlFiles(DIST)) {
      const html = read(file);
      for (const img of html.matchAll(/<img\b[^>]*>/g)) {
        assert.match(img[0], /\balt="/, `${file}: ${img[0].slice(0, 80)}`);
      }
      // Template placeholders in the bundle (`id="${esc(...)}"`) are not real ids.
      const ids = new Set([...html.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"/g)]
        .map((m) => m[1]).filter((id) => !id.includes('${')));
      const labelled = new Set([...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
      // A label either points at the control with for=, or wraps it (implicit
      // labelling), which is what the consent checkbox does.
      const wrapped = new Set();
      for (const block of html.matchAll(/<label\b[^>]*>([\s\S]{0,400}?)<\/label>/g)) {
        for (const m of block[1].matchAll(/id="([^"]+)"/g)) wrapped.add(m[1]);
      }
      for (const id of ids) {
        const hasAria = new RegExp(`id="${id}"[^>]*aria-label=|<[^>]*aria-label="[^"]*"[^>]*id="${id}"`).test(html);
        assert.ok(labelled.has(id) || hasAria || wrapped.has(id), `${file}: input #${id} has no label`);
      }
    }
  });

  it('the interface carries its own copy for the error codes a user can hit', () => {
    const bundle = read(join(DIST, 'index.html'));
    for (const code of ['WITHDRAWALS_DISABLED', 'EMAIL_NOT_CONFIGURED', 'RATE_LIMITED', 'CONSENT_REQUIRED',
      'TASK_REQUIREMENT_NOT_MET', 'PROVIDER_VERIFICATION_REQUIRED', 'INVALID_DESTINATION', 'NETWORK_MISMATCH']) {
      assert.ok(bundle.includes(code), `${code} has no interface copy`);
    }
  });
});

// A capability with no screen is a feature an operator cannot use, and a screen
// that calls an endpoint nobody registered is a button that cannot work. Both
// directions are checked here.
describe('every admin capability has a screen, and every screen has an endpoint', () => {
  it('the two panels that had endpoints but no UI are now reachable', () => {
    const app = readFileSync('docs/app.js', 'utf8');
    for (const key of ['methods', 'mfa']) {
      assert.ok(app.includes(`key: '${key}'`), `${key} is not in ADMIN_PANELS`);
      assert.ok(new RegExp(`if \\(which === '${key}'\\) return admin`).test(app), `${key} has no renderer`);
      assert.ok(readFileSync('docs/i18n.js', 'utf8').includes(`admin.nav.${key}`), `${key} has no nav label`);
    }
    for (const action of ['method-config', 'method-state', 'mfa-enrol', 'mfa-confirm', 'mfa-disable']) {
      assert.ok(app.includes(`action === '${action}'`), `${action} has no handler`);
    }
  });

  it('every admin endpoint the panel calls is registered on the server', () => {
    const app = readFileSync('docs/app.js', 'utf8');
    const routes = readFileSync('src/http/routes/admin.routes.js', 'utf8');
    const called = [...app.matchAll(/api\(\s*[`'"](\/api\/admin\/[^`'"?]+)/g)]
      .map((m) => m[1].replace(/\$\{[^}]+\}/g, ':id'));
    assert.ok(called.length > 20);
    for (const path of new Set(called)) {
      const shape = path.replace(/:[A-Za-z_]+/g, ':id');
      const registered = [...routes.matchAll(/router\.(?:get|post|patch|delete)\('([^']+)'/g)]
        .map((m) => m[1].replace(/:[A-Za-z_]+/g, ':id'));
      assert.ok(registered.includes(shape), `${path} is called but not registered`);
    }
  });
});
