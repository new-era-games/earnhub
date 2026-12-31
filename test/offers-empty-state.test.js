import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DICT, translate } from '../docs/i18n.js';

const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');

// An empty screen that only says "nothing here" tells a visitor the site is
// broken. It has to say why it is empty, what still works, and promise nothing.
describe('the empty offers screen explains itself', () => {
  const block = app.slice(app.indexOf('async function renderOffers()'), app.indexOf('async function renderWallet()'));

  it('has its own empty branch that returns before the list', () => {
    assert.match(block, /if \(!offers\.length\) \{/);
    assert.match(block, /offers\.emptyTitle/);
    assert.match(block, /return;\n  \}/);
  });

  it('never shows the operator note in the empty state', () => {
    const emptyBranch = block.slice(0, block.indexOf('return;'));
    assert.equal(/data\.note/.test(emptyBranch), false, 'the server note is English-only and written for an operator');
  });

  it('says why it is empty, what works now, and promises nothing', () => {
    for (const key of ['offers.emptyTitle', 'offers.emptyBody', 'offers.emptyWhen', 'offers.emptyNoPromise', 'offers.doNow', 'offers.why']) {
      assert.ok(DICT[key], `${key} is missing`);
      assert.ok(translate('en', key).length > 10, key);
      assert.match(translate('ar', key), /[\u0600-\u06FF]/, key);
    }
    const promise = /(guarantee|will pay|soon|coming soon|قريب|هيدفع|مضمون)/i;
    for (const key of ['offers.emptyBody', 'offers.emptyWhen', 'offers.emptyNoPromise']) {
      assert.equal(promise.test(translate('en', key)), false, key);
      assert.equal(promise.test(translate('ar', key)), false, key);
    }
    assert.match(translate('en', 'offers.emptyNoPromise'), /nothing on this page is a promise/i);
  });

  it('links to the pages that do work', () => {
    assert.match(block, /href="#\/tasks"/);
    assert.match(block, /href="#\/faq"/);
  });
});
