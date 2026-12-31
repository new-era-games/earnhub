import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../docs/styles.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');

// The tab bar is the account navigation. It must not be on screen for a visitor
// who is not signed in, and it must not be on the admin site at all. A display
// rule silently beat the hidden attribute, so both are checked here.
describe('the account tab bar is only for a signed-in account in the public app', () => {
  it('the hidden attribute actually hides it', () => {
    assert.match(css, /\.tabbar\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
    assert.match(css, /\.tabbar\s*\{[^}]*display:\s*flex/);
  });

  it('it starts hidden in the markup', () => {
    assert.match(html, /<nav class="tabbar" id="tabbar" hidden><\/nav>/);
  });

  it('the app hides it for a signed-out visitor and on the admin site', () => {
    assert.match(app, /if \(!state\.user \|\| ADMIN_ONLY\) \{ tabbar\.hidden = true; return; \}/);
  });

  it('no other element that relies on hidden has a display rule fighting it', () => {
    for (const id of ['banner', 'toast']) {
      const rule = css.match(new RegExp(`\\.${id}\\s*\\{[^}]*\\}`));
      if (!rule) continue;
      assert.equal(/display:/.test(rule[0]), false, `.${id} sets display, so [hidden] would not work`);
    }
  });
});
