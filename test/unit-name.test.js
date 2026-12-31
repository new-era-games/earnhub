import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTENT_PAGES } from '../docs/content.js';
import { FAQ } from '../src/content/faq.js';

const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');

// The platform's unit is Nova, 100 Nova to the dollar. The ledger stays in
// cents, and one cent is one Nova, so nothing stored is rescaled or rounded.
describe('the unit is Nova, and it never rescales a stored value', () => {
  it('names the unit once, in both languages, at 100 per dollar', () => {
    assert.match(app, /const UNIT = \{ en: 'Nova', ar: 'نوفا' \};/);
    assert.match(app, /const NOVA_PER_USD = 100;/);
  });

  it('renders every amount through the unit, not through a dollar sign', () => {
    assert.match(app, /function money\(cents\) \{\n  return nova\(cents\);\n\}/);
    const moneyBody = app.slice(app.indexOf('function money(cents)'), app.indexOf('function moneyHtml'));
    assert.equal(/\$/.test(moneyBody), false, 'money() must not build a dollar string any more');
    // Dollars stay available, but only where the currency itself is named.
    assert.match(app, /function usd\(cents, currency = 'USD'\)/);
  });

  it('one cent is one Nova: no division, no rounding of the stored amount', () => {
    const novaBody = app.slice(app.indexOf('function nova(cents)'), app.indexOf('/** Dollars'));
    assert.equal(/\/ 100|NOVA_PER_USD/.test(novaBody), false, 'Nova must not divide the stored cents');
    assert.match(novaBody, /Math\.round\(Number\(cents \|\| 0\)\)/);
  });

  it('the published rules are written in Nova with the rate explained', () => {
    const withdrawals = JSON.stringify(CONTENT_PAGES.find((p) => p.key === 'withdrawals'));
    assert.match(withdrawals, /600 Nova/);
    assert.match(withdrawals, /100 Nova = 1 US dollar/);
    assert.match(withdrawals, /٦٠٠ نوفا/);
    assert.match(withdrawals, /١٠٠ نوفا = ١ دولار/);
    const faq = JSON.stringify(FAQ);
    assert.match(faq, /600 Nova per request/);
    assert.match(faq, /٦٠٠ نوفا/);
  });

  it('no page still prices a rule in cents or in a bare dollar figure', () => {
    const everything = JSON.stringify(CONTENT_PAGES) + JSON.stringify(FAQ);
    assert.equal(/\$6\.00/.test(everything), false, 'the old dollar minimum is gone');
    assert.equal(/الحد الأدنى: ٦ دولار/.test(everything), false, 'the old Arabic minimum wording is gone');
    assert.equal(/50 cents|٥٠ سنت/.test(everything), false, 'the referral is priced in Nova too');
  });
});
