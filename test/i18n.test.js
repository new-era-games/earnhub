import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DICT, LANGS, translate, pickLang, dirOf, localeOf, normalizeLang } from '../docs/i18n.js';
import { ALL_KINDS } from '../src/core/ledger-kinds.js';

const appSource = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
const usedKeys = [...new Set([...appSource.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]))];

describe('interface strings (Arabic + English)', () => {
  it('every entry has both languages, and none is empty', () => {
    const missing = [];
    for (const [key, entry] of Object.entries(DICT)) {
      for (const lang of LANGS) {
        if (!entry[lang] || !String(entry[lang]).trim()) missing.push(`${key}:${lang}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('names the exchange-rate source in the language the user is reading', () => {
    // The API sends a machine word ('auto' or 'manual'); the screen must never
    // show it raw in the Arabic interface.
    assert.equal(translate('ar', 'wd.fxAuto'), 'تلقائى');
    assert.equal(translate('ar', 'wd.fxManual'), 'محدد من الأدمن');
    assert.equal(translate('en', 'wd.fxAuto'), 'automatic');
    assert.match(appSource, /meta\.fx\.source === 'auto' \? t\('wd\.fxAuto'\)/);
  });

  it('every key the interface asks for exists', () => {
    const missing = usedKeys.filter((key) => !DICT[key]);
    assert.deepEqual(missing, []);
    assert.ok(usedKeys.length > 100, `expected the client to use the dictionary, found ${usedKeys.length} keys`);
  });

  it('every ledger kind has a label in both languages', () => {
    const missing = ALL_KINDS.filter((kind) => !DICT[`kind.${kind}`]?.en || !DICT[`kind.${kind}`]?.ar);
    assert.deepEqual(missing, []);
  });

  it('the Arabic dictionary is really Arabic', () => {
    const arabic = /[\u0600-\u06FF]/;
    const latinOnly = Object.entries(DICT)
      .filter(([, entry]) => !arabic.test(entry.ar))
      .map(([key]) => key);
    // Brand names and technical terms are allowed to stay Latin, nothing else.
    const allowed = new Set(['lang.switch', 'kind.reward_reversal']);
    assert.deepEqual(latinOnly.filter((key) => !allowed.has(key)), []);
  });

  it('substitutes placeholders and falls back to the key', () => {
    assert.equal(translate('en', 'tasks.openCount', { n: 3 }), '3 open');
    assert.equal(translate('ar', 'tasks.openCount', { n: 3 }), '3 متاحة');
    assert.equal(translate('en', 'no.such.key'), 'no.such.key');
    assert.equal(translate('ar', 'toast.claimed', { amount: '$1.50 USD' }), '+$1.50 USD اتسجلت فى الـledger');
  });

  it('picks a language from storage, then the browser, and defaults to English', () => {
    assert.equal(pickLang('ar-EG', null), 'ar');
    assert.equal(pickLang('en-GB', 'ar'), 'ar');
    assert.equal(pickLang(undefined, null), 'en');
    assert.equal(normalizeLang('AR'), 'ar');
    assert.equal(dirOf('ar'), 'rtl');
    assert.equal(dirOf('en'), 'ltr');
    assert.equal(localeOf('ar'), 'ar-EG-u-nu-latn');
    assert.equal(localeOf('en'), 'en-US');
  });

  it('keeps Latin digits for money and dates in Arabic', () => {
    assert.match(localeOf('ar'), /-u-nu-latn$/);
    assert.equal(new Intl.NumberFormat(localeOf('ar')).format(1234.5), '1,234.5');
  });
});
