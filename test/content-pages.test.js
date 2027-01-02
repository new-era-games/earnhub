import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { CONTENT_PAGES, CONTENT_UPDATED, contentFor } from '../docs/content.js';
import { FAQ } from '../src/content/faq.js';
import { contentPageFiles } from '../scripts/build-client.mjs';

const css = readFileSync(new URL('../docs/styles.css', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
const arabic = /[\u0600-\u06FF]/;
const LANGS = ['en', 'ar'];

// The pages a visitor must be able to read without an account, in both
// languages: five written here, plus the FAQ, the terms and the privacy
// policy from their own modules.
const EXPECTED = [
  'about', 'how-to-earn', 'faq', 'withdrawals', 'security', 'terms', 'privacy', 'contact',
  'rewards-policy',
];

const files = contentPageFiles({ css, site: 'https://example.test' });
const byPath = (path) => files.find((f) => f.path === path);

describe('content pages (Arabic + English)', () => {
  it('covers the public pages in both languages', () => {
    assert.deepEqual(CONTENT_PAGES.map((p) => p.path).sort(),
      ['about', 'contact', 'how-to-earn', 'security', 'withdrawals']);
    const paths = [...new Set(files.map((f) => f.path))].sort();
    assert.deepEqual(paths,
      EXPECTED.map((p) => `/${p}/`).concat(EXPECTED.map((p) => `/ar/${p}/`)).sort());
    assert.equal(files.length, EXPECTED.length * 2);
  });

  it('every page carries a title, a lede and real sections in both languages', () => {
    for (const page of CONTENT_PAGES) {
      for (const lang of LANGS) {
        const body = contentFor(page.key, lang);
        assert.ok(body, `${page.key}:${lang} missing`);
        assert.ok(body.title.trim().length > 2, `${page.key}:${lang} title`);
        assert.ok(body.lede.trim().length > 30, `${page.key}:${lang} lede`);
        assert.ok(body.sections.length >= 3, `${page.key}:${lang} needs at least three sections`);
        for (const section of body.sections) {
          assert.ok(section.h.trim().length > 2, `${page.key}:${lang} section heading`);
          const lines = [...(section.p || []), ...(section.steps || []), ...(section.list || [])];
          assert.ok(lines.length > 0, `${page.key}:${lang} section "${section.h}" is empty`);
          for (const line of lines) assert.ok(String(line).trim().length > 15, `${page.key}:${lang}: ${line}`);
        }
      }
    }
  });

  it('the Arabic side is really Arabic and the English side is not', () => {
    for (const page of CONTENT_PAGES) {
      for (const lang of LANGS) {
        const body = contentFor(page.key, lang);
        const text = [body.title, body.lede,
          ...body.sections.flatMap((s) => [s.h, ...(s.p || []), ...(s.steps || []), ...(s.list || [])])].join(' ');
        if (lang === 'ar') assert.match(text, arabic, `${page.key} Arabic`);
        else assert.equal(arabic.test(text), false, `${page.key} English holds Arabic characters`);
      }
    }
  });

  it('every page is linked from the app, and the app has a route for it', () => {
    for (const page of CONTENT_PAGES) {
      assert.match(appSource, new RegExp(`['"]?${page.path}['"]?: \\(\\) => renderContentPage\\('${page.path}'\\)`),
        `${page.path} has no app route`);
    }
    // The landing page and the content pages share one link list, so a page
    // cannot be published without being reachable.
    assert.match(appSource, /function contentLinks\(\)/);
    assert.match(appSource, /contentLinks\(\)\.map/);
  });

  it('every generated page is complete, unique and self-contained', () => {
    const titles = new Set();
    for (const file of files) {
      const html = file.html;
      assert.match(html, new RegExp(`<html lang="${file.lang}" dir="${file.lang === 'ar' ? 'rtl' : 'ltr'}">`), file.file);
      assert.match(html, /<meta name="description" content="[^"]{40,}"/, file.file);
      assert.match(html, /<style>/, `${file.file} must carry its own styles`);
      assert.equal(/<link rel="stylesheet"/.test(html), false, `${file.file} must not depend on a stylesheet`);
      assert.equal(/<script/.test(html), false, `${file.file} must not need JavaScript`);
      assert.match(html, new RegExp(`<link rel="canonical" href="https://example.test${file.path}" />`), file.file);
      const title = html.match(/<title>([^<]+)<\/title>/)[1];
      titles.add(title);
    }
    assert.equal(titles.size, files.length, 'every page needs its own title');
  });

  it('every internal link resolves to a page the build writes', () => {
    const known = new Set(files.map((f) => f.path));
    for (const file of files) {
      const hrefs = [...file.html.matchAll(/href="([^"#]+)"/g)].map((m) => m[1])
        .filter((href) => href.startsWith('/'));
      for (const href of hrefs) {
        if (href.startsWith('/?lang=')) continue; // the app itself
        if (href === '/favicon.svg') continue;
        if (href === '/') continue; // the app itself
        assert.ok(known.has(href), `${file.file} links to ${href}, which is not built`);
      }
    }
  });

  it('each page links to the other language of the same page', () => {
    for (const file of files) {
      const other = file.lang === 'ar' ? file.path.replace(/^\/ar/, '') : `/ar${file.path}`;
      assert.ok(other.endsWith('/'), other);
      assert.ok(file.html.includes(`href="${other}"`), `${file.file} is missing the ${other} switch`);
    }
  });

  it('the FAQ answers at least fifteen questions, in both languages', () => {
    assert.ok(FAQ.length >= 15, `the FAQ has ${FAQ.length} entries`);
    assert.equal(new Set(FAQ.map((f) => f.id)).size, FAQ.length, 'duplicate FAQ ids');
    for (const entry of FAQ) {
      for (const lang of LANGS) {
        assert.ok(entry.q[lang] && entry.a[lang], `${entry.id}:${lang} missing`);
        if (lang === 'ar') assert.match(`${entry.q.ar} ${entry.a.ar}`, arabic, entry.id);
        else assert.equal(arabic.test(`${entry.q.en} ${entry.a.en}`), false, entry.id);
      }
    }
    const faqPage = byPath('/faq/');
    const rendered = (faqPage.html.match(/<summary>/g) || []).length;
    assert.equal(rendered, FAQ.length, 'the static FAQ page must show every question');
  });

  it('the withdrawal page states the real rules and offers no unverified method', () => {
    for (const lang of LANGS) {
      const text = JSON.stringify(contentFor('withdrawals', lang));
      assert.match(text, lang === 'ar' ? /٦٠٠ نوفا/ : /600 Nova/, 'the minimum must be named in the platform unit');
      assert.match(text, lang === 'ar' ? /٥٠ يوم/ : /50 days/, 'the hold must be named');
      assert.match(text, lang === 'ar' ? /التغطية/ : /Coverage/, 'the coverage rule must be named');
    }
    // No method is advertised as available: every method in the code is off,
    // so the page must not name one as an option.
    const withdrawals = JSON.stringify(contentFor('withdrawals', 'en'));
    for (const method of ['InstaPay', 'Vodafone Cash', 'FaucetPay', 'USDT', 'Binance', 'PayPal']) {
      assert.equal(withdrawals.includes(method), false, `${method} must not be offered as a route`);
    }
  });

  it('makes no promise the platform cannot keep', () => {
    const everything = [
      ...CONTENT_PAGES.flatMap((page) => [JSON.stringify(page.en), JSON.stringify(page.ar)]),
      JSON.stringify(FAQ),
    ].join(' ');
    const forbidden = [
      /official (?:partner|sponsor|reseller)/i,
      /partner(?:ed|ship) with/i,
      /شراكة رسمية/, /شريك رسمى/, /شريك رسمي/,
      /earn \$?\d+ (?:per|a|every) day/i, /اكسب \d+ دولار (?:فى|كل) يوم/,
    ];
    for (const pattern of forbidden) assert.equal(pattern.test(everything), false, String(pattern));
    // A guarantee may appear only where it is being denied.
    for (const match of everything.matchAll(/(.{0,12})guaranteed (?:earnings|income|payouts?|rewards?)/gi)) {
      assert.match(match[1], /\b(?:no|not)\s+$/i, `a guarantee stated as a promise: …${match[0]}`);
    }
    for (const match of everything.matchAll(/(.{0,16})أرباح مضمونة/g)) {
      assert.match(match[1], /مفيش\s*$/, `a guarantee stated as a promise: …${match[0]}`);
    }
    // The honest disclaimer has to be there instead.
    assert.match(everything, /No guaranteed earnings/);
    assert.match(everything, /مفيش أرباح مضمونة/);
  });

  it('carries the update date the app shows', () => {
    assert.match(CONTENT_UPDATED, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(files.every((f) => f.html.includes(CONTENT_UPDATED)));
  });

  it('the build writes the pages next to the app, and the app serves them', () => {
    // dist is not committed: this checks the mapping the build uses, so a page
    // can never be listed without a file behind it.
    for (const file of files) {
      assert.match(file.file, /^(?:[\w-]+\/){0,2}index\.html$/, file.file);
    }
    assert.ok(existsSync(new URL('../docs/favicon.svg', import.meta.url)), 'the static pages need the favicon');
  });
});
