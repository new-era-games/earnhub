import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DICT } from '../docs/i18n.js';
import { CONTENT_PAGES } from '../docs/content.js';
import { FAQ } from '../src/content/faq.js';

// The unit is Nova. A leftover "every cent" or a bare dollar figure in a string
// a person reads is a stale claim, not a style issue: it tells the reader the
// wrong thing about what the number on the screen is.
describe('no user-facing string still speaks in cents', () => {
  const strings = [];
  for (const [key, entry] of Object.entries(DICT)) {
    strings.push([`${key}:en`, entry.en]);
    strings.push([`${key}:ar`, entry.ar]);
  }
  for (const page of CONTENT_PAGES) {
    for (const lang of ['en', 'ar']) {
      const body = page[lang];
      strings.push([`${page.key}.title:${lang}`, body.title]);
      strings.push([`${page.key}.lede:${lang}`, body.lede]);
      for (const section of body.sections) {
        strings.push([`${page.key}.${section.h}:${lang}`, section.h]);
        for (const line of [...(section.p || []), ...(section.steps || []), ...(section.list || [])]) {
          strings.push([`${page.key}:${lang}`, line]);
        }
      }
    }
  }
  for (const entry of FAQ) {
    strings.push([`faq.${entry.id}:en`, entry.q.en + ' ' + entry.a.en]);
    strings.push([`faq.${entry.id}:ar`, entry.q.ar + ' ' + entry.a.ar]);
  }

  it('the headline and the about page say Nova, not cents', () => {
    assert.match(DICT['landing.h1b'].en, /Nova/);
    assert.match(DICT['landing.h1b'].ar, /نوفا/);
    const about = JSON.stringify(CONTENT_PAGES.find((p) => p.key === 'about'));
    assert.match(about, /Every Nova in an account/);
    assert.match(about, /كل نوفا فى الحساب/);
  });

  it('no string claims an amount is in cents, except where it explains the rate', () => {
    // Two exemptions, both deliberate: the sentence that states 1 Nova = 1 cent,
    // and the admin-only payout configuration fields, where the unit the database
    // stores must be named or an operator would type Nova into a cents column.
    const bad = strings
      .filter(([key, text]) => /\bcents?\b/i.test(String(text)) && !key.startsWith('admin.methods.'))
      .filter(([, text]) => !/1 Nova = 1 cent|١ نوفا = ١ سنت/i.test(String(text)))
      .map(([key, text]) => `${key}: ${String(text).slice(0, 70)}`);
    assert.deepEqual(bad, []);
  });

  it('no string quotes a bare dollar figure for a platform amount', () => {
    const bad = strings
      .filter(([, text]) => /\$\s?\d/.test(String(text)))
      .map(([key, text]) => `${key}: ${String(text).slice(0, 70)}`);
    assert.deepEqual(bad, []);
  });

  it('the admin labels that take a number say what unit it is in', () => {
    assert.match(DICT['admin.set.minCents'].en, /Nova/);
    assert.match(DICT['field.amount'].en, /Nova/);
    assert.match(DICT['field.amount'].ar, /نوفا/);
  });
});
