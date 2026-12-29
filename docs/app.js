/* EarnHub web client.
 * Two data sources behind one interface:
 *  - live: the EarnHub API (server-side auth, ledger, admin checks)
 *  - preview: a read-only snapshot produced by the tested server build, clearly
 *    labelled in the UI. No mutation is ever accepted in preview mode.
 */
const CFG = window.EARNHUB_CONFIG || { apiBase: '', preview: false };

const SAME_ORIGIN = !CFG.apiBase || CFG.apiBase === location.origin;
// Auth is cookie-only, same origin, always. The browser holds an HttpOnly
// session cookie plus a readable CSRF cookie. No credential is kept in
// JavaScript, and there is no second auth path to fall back to. Every page
// talks to its own origin: the Worker serves the app, and the Pages deployment
// proxies /api/* back to the Worker.

const csrfFromCookie = () => {
  const match = document.cookie.match(/(?:^|;\s*)eh_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
};

const state = {
  mode: CFG.preview ? 'preview' : 'live',
  apiBase: CFG.apiBase || '',
  user: null,
  snapshot: null,
  view: 'home',
};

const el = (id) => document.getElementById(id);
const view = el('view');
const banner = el('banner');
const tabbar = el('tabbar');

/* ------------------------------- helpers -------------------------------- */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function money(cents, currency = 'USD') {
  const n = Number(cents || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')} ${currency}`;
}

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' +
    d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function toast(message, kind = 'ok') {
  const node = el('toast');
  node.textContent = message;
  node.className = `toast${kind === 'err' ? ' err' : ''}`;
  node.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { node.hidden = true; }, 4200);
}

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/* -------------------------------- api ----------------------------------- */

const PREVIEW_ROUTES = {
  'GET /api/dashboard': (s) => s.dashboard,
  'GET /api/tasks': (s) => s.tasks,
  'GET /api/wallet': (s) => s.wallet,
  'GET /api/referrals': (s) => s.referrals,
  'GET /api/providers': (s) => s.providers,
  'GET /api/offers': (s) => s.offers,
  'GET /api/withdrawals': (s) => s.withdrawals,
  'GET /api/me/completions': (s) => s.completions,
  'GET /api/admin/stats': (s) => s.adminStats,
  'GET /api/admin/users': (s) => s.adminUsers,
  'GET /api/admin/withdrawals': (s) => s.adminWithdrawals,
  'GET /api/admin/audit-log': (s) => s.adminAudit,
  'GET /api/admin/activity': (s) => s.adminActivity,
};

async function loadSnapshot() {
  if (state.snapshot) return state.snapshot;
  const res = await fetch(CFG.previewSnapshot || 'preview/snapshot.json', { cache: 'no-store' });
  if (!res.ok) throw new ApiError(0, 'SNAPSHOT_MISSING', 'Preview snapshot could not be loaded');
  state.snapshot = await res.json();
  return state.snapshot;
}

async function api(path, { method = 'GET', body } = {}) {
  if (state.mode === 'preview') {
    const snap = await loadSnapshot();
    const key = `${method} ${path.split('?')[0]}`;
    if (PREVIEW_ROUTES[key]) return structuredClone(PREVIEW_ROUTES[key](snap));
    throw new ApiError(409, 'PREVIEW_READ_ONLY',
      'Preview mode is read-only: this action needs the live API server.');
  }
  const headers = { 'content-type': 'application/json' };
  if (method !== 'GET' && method !== 'HEAD') headers['x-csrf-token'] = csrfFromCookie();
  let res;
  try {
    res = await fetch(`${state.apiBase}${path}`, {
      method, headers, credentials: 'same-origin',
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    setBanner('API offline: the EarnHub server is not reachable from this page.', true);
    throw new ApiError(0, 'NETWORK', 'Cannot reach the EarnHub API');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    if (res.status === 401) {
      state.user = null;
    }
    throw new ApiError(res.status, e.code || 'ERROR', e.message || `Request failed (${res.status})`, e.details);
  }
  return data;
}

function setBanner(text, offline = false) {
  banner.textContent = text;
  banner.className = `banner${offline ? ' offline' : ''}`;
  banner.hidden = !text;
}

function previewBanner() {
  if (state.mode !== 'preview') { setBanner(''); return; }
  setBanner('PREVIEW MODE · sample data from a tested build · no live backend, no real accounts or money');
}

/* ------------------------------- routing -------------------------------- */

const ROUTES = {
  home: renderLanding,
  login: renderLogin,
  register: renderRegister,
  dashboard: renderDashboard,
  tasks: renderTasks,
  offers: renderOffers,
  wallet: renderWallet,
  referrals: renderReferrals,
  profile: renderProfile,
  admin: renderAdmin,
};

const PROTECTED = new Set(['dashboard', 'tasks', 'offers', 'wallet', 'referrals', 'profile', 'admin']);

function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (!hash) return state.user ? 'dashboard' : 'home';
  return ROUTES[hash] ? hash : 'home';
}

async function render() {
  const route = currentRoute();
  state.view = route;
  previewBanner();
  if (PROTECTED.has(route) && !state.user) {
    location.hash = '#/login';
    return;
  }
  if (route === 'admin' && state.user && state.user.role !== 'admin') {
    view.innerHTML = `<div class="card"><h2>Admins only</h2><p>The server rejects this page for non-admin accounts (403).</p></div>`;
    return;
  }
  renderTopbar();
  renderTabbar(route);
  view.innerHTML = '<div class="card"><p class="muted">Loading…</p></div>';
  try {
    await ROUTES[route]();
  } catch (err) {
    view.innerHTML = `<div class="card"><h2>Something went wrong</h2>
      <p>${esc(err.message)}</p>
      <p class="tiny muted">${esc(err.code || '')}</p>
      <button class="btn btn-primary" data-action="retry">Try again</button></div>`;
  }
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function renderTopbar() {
  const right = el('topbar-right');
  if (state.user) {
    right.innerHTML = `
      <span class="chip gold">${esc(state.user.displayName)}</span>
      <button class="btn btn-sm btn-ghost" data-action="logout">Sign out</button>`;
  } else {
    right.innerHTML = `
      <a class="btn btn-sm btn-ghost" href="#/login">Sign in</a>
      <a class="btn btn-sm btn-primary" href="#/register">Get started</a>`;
  }
}

const TABS = [
  ['dashboard', '⌂', 'Home'],
  ['tasks', '◈', 'Earn'],
  ['wallet', '◎', 'Wallet'],
  ['referrals', '⇄', 'Invite'],
  ['profile', '☺', 'Profile'],
];

function renderTabbar(route) {
  if (!state.user) { tabbar.hidden = true; return; }
  tabbar.hidden = false;
  tabbar.innerHTML = TABS.map(([key, ico, label]) => `
    <a href="#/${key}" class="${route === key ? 'active' : ''}">
      <span class="ico">${ico}</span><span>${label}</span>
    </a>`).join('');
}

/* ------------------------------- views ---------------------------------- */

function renderLanding() {
  view.innerHTML = `
    <section class="hero">
      <span class="chip gold">Phase 1 · foundation build</span>
      <h1 class="mt-sm">Earn honestly.<br />Every cent <span>ledger-verified.</span></h1>
      <p>EarnHub pays for rewarded ads, paid surveys, micro-tasks, sponsored offers and referrals.
         Every balance is computed on the server from an append-only transaction ledger — never from
         what the browser claims.</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-block" href="#/${state.user ? 'dashboard' : 'register'}">
          ${state.user ? 'Open dashboard' : 'Create free account'}
        </a>
        <a class="btn btn-ghost btn-block" href="#/${state.user ? 'tasks' : 'login'}">
          ${state.user ? 'Browse tasks' : 'I already have an account'}
        </a>
      </div>
    </section>

    <div class="grid three mt">
      <div class="card"><div class="feature">
        <div class="ico">🛡</div>
        <div><h3>Server-side money</h3>
        <p class="small">Balances come from the ledger, not a browser field. Duplicate claims are
        rejected by a unique constraint, so a retry can never double-pay.</p></div>
      </div></div>
      <div class="card"><div class="feature">
        <div class="ico">⚡</div>
        <div><h3>Real earning paths</h3>
        <p class="small">Rewarded ads, surveys and offers are wired as provider integrations with
        signed callbacks — enabled only once a provider is connected.</p></div>
      </div></div>
      <div class="card"><div class="feature">
        <div class="ico">👥</div>
        <div><h3>Referrals that pay out once</h3>
        <p class="small">A referral bonus posts only after the invited account completes a
        server-verified task, and only once per account.</p></div>
      </div></div>
    </div>

    <div class="card mt">
      <h2>What is live in this build</h2>
      <div class="list mt-sm">
        <div class="item"><div><div class="title">Accounts &amp; sessions</div>
          <div class="sub">scrypt password hashing, revocable server sessions, role-based access</div></div>
          <span class="chip ok">live</span></div>
        <div class="item"><div><div class="title">Ledger &amp; wallet</div>
          <div class="sub">append-only entries, database-level overdraft protection</div></div>
          <span class="chip ok">live</span></div>
        <div class="item"><div><div class="title">Rewarded ads · surveys · offers</div>
          <div class="sub">integration structure + signed callback; needs provider credentials</div></div>
          <span class="chip off">not enabled</span></div>
        <div class="item"><div><div class="title">Withdrawals</div>
          <div class="sub">no payout provider connected — the endpoint refuses and moves no money</div></div>
          <span class="chip off">not enabled</span></div>
      </div>
      <p class="tiny muted mt">No fake earnings and no simulated payment confirmations exist in this build.</p>
    </div>
    <footer class="foot">EarnHub · Phase 1 foundation</footer>`;
}

function authCard(title, subtitle, fieldsHtml, submitLabel, action, footerHtml) {
  return `
    <div class="card" style="max-width:460px;margin:18px auto">
      <h2>${title}</h2>
      <p class="small">${subtitle}</p>
      <form id="auth-form" data-action="${action}" class="mt-sm" novalidate>
        ${fieldsHtml}
        <button class="btn btn-primary btn-block" type="submit">${submitLabel}</button>
      </form>
      <div class="mt">${footerHtml}</div>
    </div>`;
}

function renderLogin() {
  view.innerHTML = authCard('Welcome back', 'Sign in to your EarnHub account.', `
      <div class="field"><label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required /></div>
      <div class="field"><label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required /></div>
    `, 'Sign in', 'login', `
      <p class="small">New here? <a href="#/register" style="color:var(--gold)">Create an account</a></p>
      ${state.mode === 'preview' ? '<button class="btn btn-gold btn-block" data-action="preview-login">Enter preview (sample account)</button>' : ''}
    `);
}

function renderRegister() {
  view.innerHTML = authCard('Create your account', 'Free. No card needed. Earnings are ledger-backed.', `
      <div class="field"><label for="displayName">Name</label>
        <input id="displayName" name="displayName" autocomplete="name" required /></div>
      <div class="field"><label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required /></div>
      <div class="field"><label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="new-password" required />
        <span class="hint">At least 10 characters, with a letter and a number.</span></div>
      <div class="field"><label for="referralCode">Referral code (optional)</label>
        <input id="referralCode" name="referralCode" autocapitalize="characters" /></div>
    `, 'Create account', 'register', `
      <p class="small">Already registered? <a href="#/login" style="color:var(--gold)">Sign in</a></p>
      <p class="tiny muted">No money is credited at sign-up. Referral bonuses post only after the
      invited account completes a server-verified task.</p>
    `);
}

async function renderDashboard() {
  const data = await api('/api/dashboard');
  state.user = data.user;
  const w = data.wallet;
  const capPct = w.dailyCapCents ? Math.min(100, Math.round((w.earnedTodayCents / w.dailyCapCents) * 100)) : 0;
  view.innerHTML = `
    <div class="card gold">
      <div class="balance">
        <span class="label">Available balance</span>
        <span class="amount">${money(w.balanceCents)}<small>from the ledger</small></span>
      </div>
      <div class="row between mt">
        <div class="stat"><span class="k">Earned today</span><span class="v">${money(w.earnedTodayCents)}</span></div>
        <div class="stat"><span class="k">Daily cap</span><span class="v">${money(w.dailyCapCents)}</span></div>
      </div>
      <div class="progress mt-sm"><span style="width:${capPct}%"></span></div>
      <p class="tiny muted mt-sm">${w.dailyCapRemainingCents > 0
        ? `${money(w.dailyCapRemainingCents)} of today's cap left.`
        : 'Daily cap reached — it resets at midnight UTC.'}</p>
    </div>

    <div class="grid two mt">
      <div class="card">
        <div class="row between"><h3>Tasks</h3><a class="small" href="#/tasks" style="color:var(--gold)">Open</a></div>
        <div class="row between mt-sm">
          <div class="stat"><span class="k">Available</span><span class="v">${data.tasks.available}</span></div>
          <div class="stat"><span class="k">Completed</span><span class="v">${data.tasks.completed}</span></div>
        </div>
      </div>
      <div class="card">
        <div class="row between"><h3>Referrals</h3><a class="small" href="#/referrals" style="color:var(--gold)">Invite</a></div>
        <div class="row between mt-sm">
          <div class="stat"><span class="k">Invited</span><span class="v">${data.referrals.invited}</span></div>
          <div class="stat"><span class="k">Rewarded</span><span class="v">${data.referrals.rewarded}</span></div>
        </div>
      </div>
    </div>

    <div class="card mt">
      <h3>Provider integrations</h3>
      <p class="tiny muted">Reward sources stay switched off until a real provider is connected.</p>
      <div class="list mt-sm">
        ${data.providers.map((p) => `
          <div class="item">
            <div><div class="title">${esc(p.label)}</div>
              <div class="sub">${p.configured ? 'Provider secret configured' : 'No provider credentials yet'}</div></div>
            <span class="chip ${p.configured ? 'ok' : 'off'}">${p.configured ? 'ready' : 'not enabled'}</span>
          </div>`).join('')}
        <div class="item">
          <div><div class="title">Withdrawals</div>
            <div class="sub">${w.withdrawalsEnabled ? 'Payout provider connected' : 'No payout provider connected'}</div></div>
          <span class="chip ${w.withdrawalsEnabled ? 'ok' : 'off'}">${w.withdrawalsEnabled ? 'ready' : 'not enabled'}</span>
        </div>
      </div>
    </div>

    <div class="card mt">
      <div class="row between"><h3>Recent activity</h3><a class="small" href="#/wallet" style="color:var(--gold)">All</a></div>
      ${data.recentTransactions.length ? `<div class="list mt-sm">${data.recentTransactions.map(txRow).join('')}</div>`
        : '<div class="empty">No transactions yet. Complete a task to post the first ledger entry.</div>'}
    </div>`;
}

function txRow(entry) {
  const positive = Number(entry.amountCents) > 0;
  return `
    <div class="item">
      <div><div class="title">${esc(kindLabel(entry.kind))}</div>
        <div class="sub">${esc(entry.memo || entry.refType || '')} · ${shortDate(entry.createdAt)}</div></div>
      <div class="${positive ? 'amount-pos' : 'amount-neg'} nowrap">${positive ? '+' : ''}${money(entry.amountCents)}</div>
    </div>`;
}

function kindLabel(kind) {
  return ({
    task_reward: 'Task reward',
    offer_reward: 'Offer reward',
    survey_reward: 'Survey reward',
    ad_reward: 'Rewarded ad',
    referral_reward: 'Referral bonus',
    admin_adjustment: 'Admin adjustment',
    withdrawal_hold: 'Withdrawal hold',
    withdrawal_reversal: 'Withdrawal released',
    withdrawal_reserved: 'Moved to reserved',
    withdrawal_reserved_release: 'Reserved released',
    payout_paid: 'Payout taken from reserved',
    payout_settled: 'Payout settled',
    reward_pending: 'Reward pending verification',
    reward_release: 'Pending reward released',
    reward_released: 'Reward available',
  })[kind] || kind;
}

async function renderTasks() {
  const data = await api('/api/tasks');
  view.innerHTML = `
    <div class="section-title"><h2>Earn</h2><span class="chip">${data.tasks.filter((t) => !t.completed).length} open</span></div>
    <p class="small">Every claim is verified on the server and posted to the ledger once. Retrying the
      same claim never pays twice.</p>
    <div class="list mt">
      ${data.tasks.map((t) => `
        <div class="card tight">
          <div class="row between">
            <div>
              <div class="row" style="gap:8px">
                <span class="title" style="font-weight:650">${esc(t.title)}</span>
                ${t.verification === 'provider' ? '<span class="chip off">provider</span>' : '<span class="chip ok">server-verified</span>'}
              </div>
              <p class="small mt-sm" style="margin-bottom:6px">${esc(t.description)}</p>
              <div class="tiny muted">${esc(t.category)} · reward ${money(t.rewardCents)}</div>
            </div>
            <div class="nowrap">
              ${t.completed
                ? '<span class="chip ok">completed</span>'
                : t.verification === 'provider'
                  ? `<button class="btn btn-sm" disabled title="Provider not connected">Not enabled</button>`
                  : `<button class="btn btn-sm btn-primary" data-action="claim" data-id="${esc(t.id)}">Claim</button>`}
            </div>
          </div>
        </div>`).join('')}
    </div>
    <div class="notice mt">Provider tasks (ads, surveys, offers) are structure only in this build.
      They cannot be claimed until the matching provider credentials are configured on the server.</div>`;
}

async function renderOffers() {
  const data = await api('/api/offers');
  view.innerHTML = `
    <div class="section-title"><h2>Offers</h2><span class="chip off">provider not connected</span></div>
    <p class="small">${esc(data.note)}</p>
    <div class="list mt">
      ${data.offers.map((o) => `
        <div class="card tight">
          <div class="row between">
            <div><div class="title">${esc(o.title)}</div>
              <div class="sub">${esc(o.description)}</div>
              <div class="tiny muted mt-sm">payout ${money(o.payoutCents)} · ${esc(o.provider)}</div></div>
            <span class="chip off">${o.enabled ? 'ready' : 'not enabled'}</span>
          </div>
        </div>`).join('') || '<div class="empty">No offers published yet.</div>'}
    </div>`;
}

async function renderWallet() {
  const data = await api('/api/wallet');
  const w = data.wallet;
  const b = w.balances || { availableCents: w.balanceCents, pendingCents: 0, reservedCents: 0, paidCents: 0 };
  view.innerHTML = `
    <div class="card gold">
      <div class="balance"><span class="label">Available to withdraw</span>
        <span class="amount">${money(b.availableCents)}<small>${esc(w.currency)}</small></span></div>
      <p class="tiny muted mt-sm">Every balance here is the sum of ledger entries. There is no stored
        balance column that can drift from the transaction history.</p>
    </div>
    <div class="grid two mt">
      <div class="card"><div class="stat"><span class="k">Pending</span><span class="v">${money(b.pendingCents)}</span></div>
        <div class="tiny muted mt-sm">Rewards waiting for provider confirmation</div></div>
      <div class="card"><div class="stat"><span class="k">Reserved</span><span class="v">${money(b.reservedCents)}</span></div>
        <div class="tiny muted mt-sm">Held for a withdrawal that is being reviewed</div></div>
      <div class="card"><div class="stat"><span class="k">Paid out</span><span class="v">${money(b.paidCents)}</span></div>
        <div class="tiny muted mt-sm">Recorded payouts, with their payment reference</div></div>
      <div class="card"><div class="stat"><span class="k">Earned today</span><span class="v">${money(w.earnedTodayCents)}</span></div>
        <div class="tiny muted mt-sm">Daily cap ${money(w.dailyCapCents)}</div></div>
      <div class="card">
        <div class="stat"><span class="k">Withdrawals</span><span class="v">${w.withdrawalsEnabled ? 'Available' : 'Not enabled'}</span></div>
        <div class="tiny muted mt-sm">${w.withdrawalsEnabled
          ? `Minimum ${money(w.minWithdrawalCents)}`
          : 'No payout provider connected — the endpoint refuses and no money moves.'}</div>
      </div>
    </div>
    <button class="btn btn-block mt" disabled>Request withdrawal (not enabled)</button>

    <div class="section-title"><h2>Transaction history</h2><span class="chip">${data.entries.length}</span></div>
    ${data.entries.length ? `<div class="list">${data.entries.map(txRow).join('')}</div>`
      : '<div class="card"><div class="empty">No ledger entries yet.</div></div>'}`;
}

async function renderReferrals() {
  const data = await api('/api/referrals');
  view.innerHTML = `
    <div class="card">
      <h2>Invite friends</h2>
      <p class="small">Share your code. The bonus posts to your ledger after your friend completes
        their first server-verified task.</p>
      <div class="code mt-sm"><span>${esc(data.code)}</span>
        <button class="btn btn-sm btn-gold" data-action="copy" data-value="${esc(data.code)}">Copy</button></div>
      <div class="row between mt">
        <div class="stat"><span class="k">Invited</span><span class="v">${data.invitedCount}</span></div>
        <div class="stat"><span class="k">Rewarded</span><span class="v">${data.rewardedCount}</span></div>
      </div>
      <p class="tiny muted mt-sm">${esc(data.rule)}</p>
    </div>
    <div class="section-title"><h2>Your invites</h2></div>
    ${data.invited.length ? `<div class="list">${data.invited.map((r) => `
      <div class="item"><div><div class="title">${esc(r.displayName)}</div>
        <div class="sub">joined ${shortDate(r.joinedAt)}</div></div>
        <span class="chip ${r.rewarded ? 'ok' : 'off'}">${r.rewarded ? 'bonus paid' : 'pending first task'}</span></div>`).join('')}</div>`
      : '<div class="card"><div class="empty">No invites yet. Share your code to get started.</div></div>'}`;
}

async function renderProfile() {
  const me = state.user || (await api('/api/auth/me')).user;
  view.innerHTML = `
    <div class="card">
      <h2>Profile</h2>
      <div class="row between mt-sm">
        <div class="stat"><span class="k">Email</span><span class="v" style="font-size:15px">${esc(me.email)}</span></div>
        <span class="chip ${me.role === 'admin' ? 'gold' : 'off'}">${esc(me.role)}</span>
      </div>
      <form id="profile-form" data-action="profile" class="mt">
        <div class="field"><label for="displayName">Display name</label>
          <input id="displayName" name="displayName" value="${esc(me.displayName)}" /></div>
        <div class="field"><label for="country">Country</label>
          <input id="country" name="country" value="${esc(me.country || '')}" placeholder="e.g. Egypt" />
          <span class="hint">Required before the "add your country" task can be claimed.</span></div>
        <button class="btn btn-primary btn-block" type="submit">Save profile</button>
      </form>
    </div>

    <div class="card mt">
      <h3>Change password</h3>
      <form id="password-form" data-action="password" class="mt-sm">
        <div class="field"><label for="currentPassword">Current password</label>
          <input id="currentPassword" name="currentPassword" type="password" autocomplete="current-password" /></div>
        <div class="field"><label for="newPassword">New password</label>
          <input id="newPassword" name="newPassword" type="password" autocomplete="new-password" /></div>
        <button class="btn btn-block" type="submit">Update password</button>
      </form>
      <p class="tiny muted mt-sm">Changing the password revokes every existing session.</p>
    </div>

    ${me.role === 'admin' ? `<div class="card mt gold">
      <h3>Admin</h3><p class="small">Server-side role check on every admin endpoint.</p>
      <a class="btn btn-gold btn-block" href="#/admin">Open admin dashboard</a></div>` : ''}

    <div class="card mt">
      <h3>Session</h3>
      <p class="tiny muted">Signed in as ${esc(me.email)} · ${state.mode === 'preview' ? 'preview session' : 'live session'}</p>
      <button class="btn btn-block" data-action="logout">Sign out</button>
    </div>`;
}

async function renderAdmin() {
  const [stats, users, withdrawals, audit, activity] = await Promise.all([
    api('/api/admin/stats'), api('/api/admin/users'), api('/api/admin/withdrawals'),
    api('/api/admin/audit-log'), api('/api/admin/activity'),
  ]);
  view.innerHTML = `
    <div class="section-title"><h2>Admin</h2><span class="chip gold">role: admin</span></div>
    <div class="grid three">
      <div class="card"><div class="stat"><span class="k">Users</span><span class="v">${stats.stats.users}</span></div>
        <div class="tiny muted">${stats.stats.suspendedUsers} suspended</div></div>
      <div class="card"><div class="stat"><span class="k">Ledger entries</span><span class="v">${stats.ledger.entries}</span></div>
        <div class="tiny muted">${money(stats.ledger.credited)} credited</div></div>
      <div class="card"><div class="stat"><span class="k">Fraud flags</span><span class="v">${stats.stats.fraudFlags}</span></div>
        <div class="tiny muted">${stats.stats.completions} completions</div></div>
    </div>

    <div class="card mt">
      <h3>Adjust a balance</h3>
      <p class="tiny muted">Writes an audited ledger entry. The reason is stored with it.</p>
      <form id="adjust-form" data-action="adjust" class="mt-sm">
        <div class="field"><label for="userId">User ID</label><input id="userId" name="userId" placeholder="usr_…" /></div>
        <div class="field"><label for="amount">Amount in cents (negative to debit)</label>
          <input id="amount" name="amount" inputmode="numeric" placeholder="e.g. 250" /></div>
        <div class="field"><label for="reason">Reason</label><input id="reason" name="reason" placeholder="Support goodwill credit" /></div>
        <button class="btn btn-primary btn-block" type="submit">Post adjustment</button>
      </form>
    </div>

    <div class="section-title"><h2>Users</h2><span class="chip">${users.users.length}</span></div>
    <div class="card"><div class="scroll-x"><table class="table">
      <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Balance</th><th>Risk</th><th></th></tr></thead>
      <tbody>${users.users.map((u) => `
        <tr><td><div class="title">${esc(u.displayName)}</div><div class="tiny muted">${esc(u.email)}</div></td>
          <td>${esc(u.role)}</td><td>${esc(u.status)}</td><td>${money(u.balanceCents)}</td><td>${u.riskScore}</td>
          <td>${u.status === 'active'
            ? `<button class="btn btn-sm" data-action="suspend" data-id="${esc(u.id)}">Suspend</button>`
            : `<button class="btn btn-sm" data-action="activate" data-id="${esc(u.id)}">Activate</button>`}</td></tr>`).join('')}
      </tbody></table></div></div>

    <div class="section-title"><h2>Withdrawals</h2><span class="chip ${withdrawals.enabled ? 'ok' : 'off'}">${withdrawals.enabled ? 'enabled' : 'not enabled'}</span></div>
    <div class="card">${withdrawals.withdrawals.length ? `<div class="list">${withdrawals.withdrawals.map((w) => `
      <div class="item"><div><div class="title">${money(w.amount_cents)} · ${esc(w.user_name || w.user_id)}</div>
        <div class="sub">${esc(w.status)} · ${shortDate(w.created_at)}</div></div>
        ${w.status === 'pending_review' ? `<div class="row" style="gap:6px">
          <button class="btn btn-sm btn-primary" data-action="wd-approve" data-id="${esc(w.id)}">Approve</button>
          <button class="btn btn-sm" data-action="wd-reject" data-id="${esc(w.id)}">Reject</button></div>` : ''}</div>`).join('')}</div>`
      : '<div class="empty">No withdrawal requests. Withdrawals are disabled until a payout provider is connected.</div>'}</div>

    <div class="section-title"><h2>Audit log</h2><span class="chip">${audit.entries.length}</span></div>
    <div class="card"><div class="scroll-x"><table class="table">
      <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Target</th></tr></thead>
      <tbody>${audit.entries.map((a) => `
        <tr><td class="tiny">${shortDate(a.created_at)}</td><td class="tiny">${esc(a.admin_email || '')}</td>
          <td>${esc(a.action)}</td><td class="tiny">${esc(a.target_id || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No admin actions yet.</td></tr>'}
      </tbody></table></div></div>

    <div class="section-title"><h2>Activity &amp; provider events</h2></div>
    <div class="card"><div class="list">
      ${activity.activity.map((a) => `<div class="item"><div><div class="title">${esc(a.kind)}</div>
        <div class="sub">${esc(a.severity)} · ${shortDate(a.created_at)}</div></div>
        <span class="chip ${a.severity === 'info' ? 'off' : 'gold'}">${esc(a.severity)}</span></div>`).join('')
        || '<div class="empty">No activity recorded.</div>'}
    </div></div>`;
}

/* ------------------------------- actions -------------------------------- */

async function handleAction(action, node, form) {
  if (state.mode === 'preview' && !['copy', 'preview-login', 'logout', 'retry'].includes(action)) {
    toast('Preview mode is read-only. Start the API server to use this action.', 'err');
    return;
  }
  try {
    if (action === 'logout') {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
      state.user = null;
      location.hash = '#/';
      render();
      return;
    }
    if (action === 'retry') { render(); return; }
    if (action === 'copy') {
      await navigator.clipboard.writeText(node.dataset.value || '');
      toast('Referral code copied');
      return;
    }
    if (action === 'preview-login') {
      const snap = await loadSnapshot();
      state.user = snap.user;
      toast('Preview session: sample account, no real money');
      location.hash = '#/dashboard';
      render();
      return;
    }
    if (action === 'login' || action === 'register') {
      const payload = Object.fromEntries(new FormData(form).entries());
      const path = action === 'login' ? '/api/auth/login' : '/api/auth/register';
      const result = await api(path, { method: 'POST', body: payload });
      state.user = result.user;
      toast(action === 'login' ? 'Signed in' : 'Account created');
      location.hash = '#/dashboard';
      render();
      return;
    }
    if (action === 'claim') {
      const key = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
      const result = await api(`/api/tasks/${encodeURIComponent(node.dataset.id)}/claim`, {
        method: 'POST', body: { idempotencyKey: key },
      });
      toast(`+${money(result.rewardCents)} posted to your ledger`);
      render();
      return;
    }
    if (action === 'profile') {
      const payload = Object.fromEntries(new FormData(form).entries());
      const result = await api('/api/me', { method: 'PATCH', body: payload });
      state.user = result.user;
      toast('Profile saved');
      render();
      return;
    }
    if (action === 'password') {
      const payload = Object.fromEntries(new FormData(form).entries());
      await api('/api/me/password', { method: 'POST', body: payload });
      toast('Password changed. Please sign in again');
      state.user = null;
      location.hash = '#/login';
      render();
      return;
    }
    if (action === 'adjust') {
      const data = Object.fromEntries(new FormData(form).entries());
      const body = {
        userId: data.userId,
        amountCents: Number(data.amount),
        reason: data.reason,
        idempotencyKey: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()),
      };
      const result = await api('/api/admin/adjustments', { method: 'POST', body });
      toast(`Adjustment posted · balance ${money(result.balanceCents)}`);
      render();
      return;
    }
    if (action === 'suspend' || action === 'activate') {
      await api(`/api/admin/users/${encodeURIComponent(node.dataset.id)}/status`, {
        method: 'POST', body: { status: action === 'suspend' ? 'suspended' : 'active' },
      });
      toast(action === 'suspend' ? 'Account suspended' : 'Account activated');
      render();
      return;
    }
    if (action === 'wd-approve' || action === 'wd-reject') {
      await api(`/api/admin/withdrawals/${encodeURIComponent(node.dataset.id)}/decision`, {
        method: 'POST', body: { decision: action === 'wd-approve' ? 'approve' : 'reject' },
      });
      toast('Decision recorded. No payout was executed.');
      render();
    }
  } catch (err) {
    toast(err.message, 'err');
    if (err.code === 'UNAUTHORIZED') { location.hash = '#/login'; render(); }
  }
}

document.addEventListener('click', (event) => {
  const node = event.target.closest('[data-action]');
  if (!node) return;
  const action = node.dataset.action;
  if (node.tagName === 'FORM') return;
  event.preventDefault();
  handleAction(action, node, node.closest('form'));
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-action]');
  if (!form) return;
  event.preventDefault();
  handleAction(form.dataset.action, form, form);
});

window.addEventListener('hashchange', render);

/* -------------------------------- boot ---------------------------------- */

(async function boot() {
  previewBanner();
  if (state.mode === 'live') {
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
    } catch {
      state.user = null;
    }
  }
  if (!location.hash) location.hash = state.user ? '#/dashboard' : '#/';
  render();
})();
