import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The panel talks to the API through one helper. Two things went wrong there
 * once and both are invisible to a server-side test: caller headers were
 * dropped (so a second-factor code never left the browser) and any 401 threw
 * the admin back to the login screen (so a mistyped code looked like a dead
 * session). This loads the real helper out of docs/app.js and drives it.
 */
const source = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');

function extractApi() {
  const start = source.indexOf('async function api(path,');
  assert.ok(start > 0, 'api() exists in the panel source');
  const end = source.indexOf('\n}\n', start);
  const body = source.slice(start, end + 3);
  // The prompt and its helper live above api(); they are extracted together so a
  // retry with a second factor can be exercised without a browser.
  const promptStart = source.indexOf('function askMfaCode(');
  const promptEnd = source.indexOf('\n}\n', promptStart) + 3;
  const promptSrc = source.slice(promptStart, promptEnd);
  const escSrc = 'function esc(v) { return String(v ?? "").replace(/[&<>"\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;" })[c]); }';
  const factory = new Function(
    'state', 't', 'setBanner', 'ApiError', 'errorText', 'csrfFromCookie',
    'refreshCsrf', 'loadSnapshot', 'PREVIEW_ROUTES',
    `${escSrc}\n${promptSrc}\n${body}\nreturn api;`,
  );
  const state = { apiBase: 'https://api.test', mode: 'live', user: { id: 'usr_1' } };
  const ApiError = class extends Error {
    constructor(status, code, message) { super(message); this.status = status; this.code = code; }
  };
  const api = factory(
    state, (k) => k, () => {}, ApiError, (_c, m) => m, () => 'csrf-token',
    async () => true, async () => ({}), {},
  );
  return { api, state };
}

function stubFetch(status, body) {
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ url, options });
    return { ok: status < 400, status, json: async () => body };
  };
  return seen;
}

test('a caller header reaches the request, next to the csrf token', async () => {
  const { api } = extractApi();
  const seen = stubFetch(200, { enabled: false });
  await api('/api/admin/mfa/disable', { method: 'POST', body: {}, headers: { 'x-mfa-code': '123456' } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].options.headers['x-mfa-code'], '123456', 'the second factor was sent');
  assert.equal(seen[0].options.headers['x-csrf-token'], 'csrf-token', 'csrf still travels');
  assert.equal(seen[0].options.headers['content-type'], 'application/json');
});

test('a wrong second factor keeps the admin signed in', async () => {
  const { api, state } = extractApi();
  stubFetch(401, { error: { code: 'MFA_INVALID', message: 'Invalid authenticator code' } });
  await assert.rejects(() => api('/api/admin/mfa/disable', { method: 'POST', body: {}, headers: { 'x-mfa-code': '000000' } }));
  assert.deepEqual(state.user, { id: 'usr_1' }, 'the session survived a mistyped code');
});

test('a dead session still signs the admin out', async () => {
  const { api, state } = extractApi();
  stubFetch(401, { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
  await assert.rejects(() => api('/api/admin/me'));
  assert.equal(state.user, null, 'a real 401 clears the session');
});

test('a second factor is asked for once and the request is retried with it', async () => {
  const { api } = extractApi();
  const calls = [];
  let n = 0;
  globalThis.fetch = async (url, options) => {
    calls.push(options.headers);
    n += 1;
    if (n === 1) return { ok: false, status: 401, json: async () => ({ error: { code: 'MFA_REQUIRED' } }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  globalThis.prompt = () => '123456';
  const result = await api('/api/admin/settings', { method: 'POST', body: { minWithdrawalCents: 600 } });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 2, 'one retry, not a loop');
  assert.equal(calls[0]['x-mfa-code'], undefined);
  assert.equal(calls[1]['x-mfa-code'], '123456', 'the code travelled on the retry');
});

test('a wrong code surfaces the error instead of prompting forever', async () => {
  const { api } = extractApi();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: false, status: 401, json: async () => ({ error: { code: 'MFA_INVALID', message: 'Invalid' } }) };
  };
  globalThis.prompt = () => '000000';
  await assert.rejects(() => api('/api/admin/settings', { method: 'POST', body: {} }), (e) => e.code === 'MFA_INVALID');
  assert.equal(calls, 2, 'prompted once, retried once, then stopped');
});
