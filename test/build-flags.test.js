import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
