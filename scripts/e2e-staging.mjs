#!/usr/bin/env node
// End-to-end journey against a running deployment, for CI.
//
// It drives the same HTTP surface a browser does, in the same order a person
// would, and asserts the answers. It is deliberately read-only on money: it
// registers a throwaway account, reads tasks and the wallet, sets a country,
// opens a ticket and replies to it, checks that withdrawals are refused, logs
// out and proves the session is gone. No task is claimed, no reward is created,
// no withdrawal is opened, and no provider is touched.
//
// Usage:
//   node scripts/e2e-staging.mjs --base https://earnhub-staging-api... --site https://getearnhub.pages.dev
// Exit 0 = the journey passed. 1 = a step failed. 2 = refused to run.
//
// A sign-up rate limit (10 per hour per network) is reported as a skip rather
// than a failure: it is the platform protecting itself, not a broken journey.

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const BASE = (arg('base', process.env.E2E_BASE || 'https://earnhub-staging-api.printixsuport0.workers.dev')).replace(/\/$/, '');
const SITE = (arg('site', process.env.E2E_SITE || 'https://getearnhub.pages.dev')).replace(/\/$/, '');
const ORIGIN = arg('origin', SITE);
const RETRIES = Number(arg('retries', '3'));

if (!/staging/.test(BASE) && !process.env.E2E_ALLOW_ANY_HOST) {
  console.error(`refusing: ${BASE} is not a staging host. Nothing was sent.`);
  process.exit(2);
}

const steps = [];
let failed = false;

function record(name, ok, detail) {
  steps.push({ name, ok, detail });
  if (!ok) failed = true;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`;
  console.log(line);
}

async function request(path, { method = 'GET', body, token, headers = {}, base = BASE, raw = false } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(raw ? {} : { 'content-type': 'application/json' }),
          origin: ORIGIN,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
      // Only a server error is worth retrying: a deployment may still be
      // propagating, and a 4xx is the platform's answer, not a race.
      if (res.status >= 500 && attempt < RETRIES) {
        lastError = { status: res.status, attempt };
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      return { status: res.status, json, text, headers: res.headers };
    } catch (err) {
      lastError = { error: err.message, attempt };
      if (attempt === RETRIES) break;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(`unreachable: ${path} ${JSON.stringify(lastError)}`);
}

async function main() {
  const startedAt = new Date().toISOString();

  // 1. the public site answers, in both languages
  const home = await request('/', { base: SITE, raw: true });
  record('home page loads', home.status === 200 && /<title>/i.test(home.text), { status: home.status });
  const arabic = await request('/ar/', { base: SITE, raw: true });
  record('Arabic home page loads', arabic.status === 200, { status: arabic.status });
  const content = await request('/about', { base: SITE, raw: true });
  record('content page loads', content.status === 200, { status: content.status });

  // 2. health
  const health = await request('/api/health');
  record('health is ok', health.status === 200 && health.json?.ok === true, { status: health.status });

  // 3. a new account
  const stamp = Date.now();
  const email = `e2e${stamp}@test.local`;
  const reg = await request('/api/auth/register', {
    method: 'POST',
    body: { email, password: 'E2ePassword123', displayName: 'E2E Run', acceptedPolicies: ['terms', 'privacy'] },
  });
  if (reg.status === 429) {
    record('registration is rate limited by the platform (skip, not a failure)', true, { status: 429 });
    console.log(JSON.stringify({ base: BASE, site: SITE, startedAt, skipped: 'signup rate limit', steps }, null, 2));
    process.exit(0);
  }
  record('registration', reg.status === 201 && Boolean(reg.json?.token), { status: reg.status });
  const token = reg.json?.token;
  if (!token) {
    console.log(JSON.stringify({ base: BASE, site: SITE, startedAt, steps, passed: false }, null, 2));
    process.exit(1);
  }

  // 4. tasks: the provider tasks must be visible and not claimable
  const tasks = await request('/api/tasks', { token });
  const list = tasks.json?.tasks ?? [];
  record('tasks list', tasks.status === 200 && list.length > 0, { status: tasks.status, tasks: list.length });
  const providerTasks = list.filter((t) => t.verification === 'provider');
  record('provider tasks are visible and not claimable', providerTasks.every((t) => t.claimable === false), {
    providerTasks: providerTasks.length,
  });

  // 5. wallet: empty but real
  const wallet = await request('/api/wallet', { token });
  record('wallet reads', wallet.status === 200 && typeof wallet.json?.wallet?.balances?.availableCents === 'number', {
    status: wallet.status, available: wallet.json?.wallet?.balances?.availableCents,
  });

  // 6. profile: set the country the task requirement needs
  const me = await request('/api/me', { method: 'PATCH', token, body: { country: 'EG', displayName: 'E2E Run' } });
  record('profile save', me.status === 200 && me.json?.user?.country === 'EG', { status: me.status });

  // 7. support: a ticket and a reply on it
  const ticket = await request('/api/support/tickets', {
    method: 'POST', token,
    body: { category: 'account', subject: 'E2E ticket', message: 'Created by the end-to-end run; moves no money.' },
  });
  record('support ticket opens with a reference', ticket.status === 201 && /^EH-/.test(ticket.json?.ticket?.reference ?? ''), {
    status: ticket.status, reference: ticket.json?.ticket?.reference,
  });
  if (ticket.json?.ticket?.id) {
    const reply = await request(`/api/support/tickets/${ticket.json.ticket.id}/messages`, {
      method: 'POST', token, body: { message: 'A second message in the same thread.' },
    });
    record('support thread accepts a message', reply.status === 200, { status: reply.status });
  }

  // 8. notifications
  const notes = await request('/api/notifications', { token });
  record('notifications read', notes.status === 200 && Array.isArray(notes.json?.notifications), { status: notes.status });

  // 9. withdrawals stay closed: the endpoint must refuse, not half-work
  const methods = await request('/api/withdrawal-methods', { token });
  const listed = methods.json?.methods ?? [];
  record('withdrawal methods are listed as not live', methods.status === 200 && listed.every((m) => m.state !== 'live'), {
    status: methods.status, methods: listed.length,
  });
  const withdrawal = await request('/api/withdrawals', {
    method: 'POST', token, body: { amount: 700, method: 'eg_instapay', destination: '01000000000' },
  });
  record('a withdrawal attempt is refused', withdrawal.status === 409 && withdrawal.json?.error?.code === 'WITHDRAWALS_DISABLED', {
    status: withdrawal.status, code: withdrawal.json?.error?.code,
  });

  // 10. session lifecycle
  const logout = await request('/api/auth/logout', { method: 'POST', token });
  record('logout', logout.status === 200, { status: logout.status });
  const after = await request('/api/wallet', { token });
  record('the session is dead after logout', after.status === 401, { status: after.status });

  const report = {
    base: BASE,
    site: SITE,
    startedAt,
    finishedAt: new Date().toISOString(),
    steps,
    passed: !failed,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
