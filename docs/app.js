/* EarnHub web client.
 * Two data sources behind one interface:
 *  - live: the EarnHub API (server-side auth, ledger, admin checks)
 *  - preview: a read-only snapshot produced by the tested server build, clearly
 *    labelled in the UI. No mutation is ever accepted in preview mode.
 *
 * Every visible string comes from i18n.js (Arabic + English). Switching
 * language sets <html lang dir> and re-renders; the layout mirrors through
 * logical CSS properties, never through hand-written RTL rules.
 */
import {
  translate, pickLang, storedLang, dirOf, localeOf, normalizeLang, DICT,
} from './i18n.js';
import { CONTENT_PAGES, CONTENT_UPDATED, contentFor } from './content.js';

const CFG = window.EARNHUB_CONFIG || { apiBase: '', preview: false };
// The panel also ships as its own site (its own Pages project): same bundle,
// same API, no public screens. A visitor lands on the panel or on sign-in.
const ADMIN_ONLY = Boolean(CFG.adminOnly);
// Where a signed-in visitor lands: the panel on the admin site, the account
// dashboard in the public app.
const homeHash = () => (ADMIN_ONLY ? '#/admin' : '#/dashboard');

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

let LANG = pickLang(navigator.language, storedLang());
const t = (key, vars) => translate(LANG, key, vars);

const state = {
  mode: CFG.preview ? 'preview' : 'live',
  apiBase: CFG.apiBase || '',
  user: null,
  snapshot: null,
  unread: 0,
  view: 'home',
  googleEnabled: false,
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

/* One icon set for the whole product. The sprite is in index.html; a name here
 * is the whole API, so an icon can never drift between two screens. */
const icon = (name, cls = '') =>
  `<svg class="ico${cls ? ' ' + cls : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

/* Every screen opens the same way: where you are, one line of context, and the
 * actions that belong to that screen. */
const pageHead = (title, sub = '', actions = '') => `
  <div class="page-head">
    <div>
      <h1 class="page-title">${title}</h1>
      ${sub ? `<p class="page-sub">${sub}</p>` : ''}
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </div>`;

/* An empty screen is a designed state, not a blank one: an icon, a sentence
 * that says why, and the way out. */
const emptyState = (iconName, text, action = '') => `
  <div class="empty">${icon(iconName)}<div>${text}</div>${action}</div>`;

/* Loading is a shape, not the word "loading": the layout is already where the
 * content will land, so nothing jumps when it arrives. */
const loadingCard = () => `
  <div class="card" aria-busy="true">
    <div class="row" style="gap:10px">
      <span class="sk" style="width:38px;height:38px;border-radius:12px"></span>
      <span class="sk sk-line" style="width:46%;height:14px;margin:0"></span>
    </div>
    <div class="sk sk-line mt" style="width:100%"></div>
    <div class="sk sk-line" style="width:74%"></div>
    <p class="tiny muted mt">${t('loading')}</p>
  </div>`;

// The platform's own unit. 100 Nova = 1 USD, and the ledger stores cents, so
// one cent is exactly one Nova: the screen renames what it shows and never
// re-scales or rounds a stored value. Dollars stay available for the few places
// where the underlying currency has to be named (the exchange-rate line).
const UNIT = { en: 'Nova', ar: 'نوفا' };
const NOVA_PER_USD = 100;

function nova(cents) {
  const n = Math.round(Number(cents || 0));
  return `${n.toLocaleString('en-US')} ${UNIT[LANG]}`;
}

/** Dollars, for the places that must name the currency the ledger is kept in. */
function usd(cents, currency = 'USD') {
  const n = Number(cents || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')} ${currency}`;
}

/** The unit a person reads. Every amount on a user screen goes through this. */
function money(cents) {
  return nova(cents);
}

// Amounts are Latin digits in both languages and are isolated from the
// surrounding direction, so "150 Nova" never reorders inside Arabic text.
function moneyHtml(cents, currency = 'USD') {
  // Every amount carries the Nova mark: one unit, one symbol, everywhere.
  return `<span class="money-wrap">${icon('nova', 'coin')}<bdi class="money">${money(cents, currency)}</bdi></span>`;
}

// A policy date is a calendar date, not an instant: it must never shift by a
// timezone. Only the date part is read, and it is formatted in UTC.
function dateOnly(iso) {
  const day = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString(localeOf(LANG), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(localeOf(LANG), { month: 'short', day: 'numeric' }) + ' · ' +
    d.toLocaleTimeString(localeOf(LANG), { hour: '2-digit', minute: '2-digit' });
}

function toast(message, kind = 'ok') {
  const node = el('toast');
  node.textContent = message;
  node.className = `toast${kind === 'err' ? ' err' : ''}`;
  node.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { node.hidden = true; }, 4200);
}

function applyLang() {
  document.documentElement.lang = LANG;
  document.documentElement.dir = dirOf(LANG);
  document.title = ADMIN_ONLY ? t('admin.site.title') : t('app.title');
}

function setLang(next) {
  LANG = normalizeLang(next);
  try { localStorage.setItem('earnhub.lang', LANG); } catch { /* private mode */ }
  applyLang();
  render();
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

/** Ask the server for a fresh double-submit token. Returns true when the cookie
 *  is readable again. Used when a write comes back CSRF_REQUIRED: a browser can
 *  keep the session cookie and lose the token (a restart in private mode, cookie
 *  eviction), and the account must not be locked out of its own settings. */
async function refreshCsrf() {
  try {
    const res = await fetch(`${state.apiBase}/api/auth/csrf`, { credentials: 'same-origin' });
    if (!res.ok) return false;
    return Boolean(csrfFromCookie());
  } catch {
    return false;
  }
}

// The server sends a code and an English message. The interface shows its own
// sentence for the codes a person can actually hit, in their language, and falls
// back to the server's message for anything else: a raw code is never shown.
const ERROR_COPY = {
  MFA_REQUIRED: {
    en: 'This action needs your authenticator code. Type it and try again.',
    ar: 'الإجراء ده محتاج كود من تطبيق المصادقة. اكتبه وجرب تانى.',
  },
  MFA_INVALID: {
    en: 'That code is not valid. Check the app and type the current one.',
    ar: 'الكود ده مش صحيح. شوف التطبيق واكتب الكود الحالى.',
  },
  WITHDRAWALS_DISABLED: {
    en: 'Withdrawals are not open yet. Nothing was requested and no money moved.',
    ar: 'السحب لسه مقفول. مفيش طلب اتقدم ومفيش فلوس اتحركت.',
  },
  EMAIL_NOT_CONFIGURED: {
    en: 'This needs an email provider, and none is configured yet. Nothing was sent.',
    ar: 'ده محتاج مزود إيميل، ولسه مفيش واحد متظبط. مفيش أى رسالة اتبعتت.',
  },
  RATE_LIMITED: {
    en: 'Too many attempts. Wait a few minutes and try again.',
    ar: 'محاولات كتير. استنى شوية وجرب تانى.',
  },
  CONSENT_REQUIRED: {
    en: 'Accept the current policies first.',
    ar: 'اقبل السياسات الحالية الأول.',
  },
  TASK_REQUIREMENT_NOT_MET: {
    en: 'This task needs one more thing on your account before you can claim it.',
    ar: 'المهمة دى محتاجة حاجة كمان فى حسابك قبل ما تقدر تاخدها.',
  },
  PROVIDER_VERIFICATION_REQUIRED: {
    en: 'This task is verified by a provider that is not active yet.',
    ar: 'المهمة دى بيتحقق منها مزود لسه مش مفعّل.',
  },
  INVALID_DESTINATION: {
    en: 'That destination does not look valid for the chosen method.',
    ar: 'الوجهة دى مش صحيحة للطريقة اللى اخترتها.',
  },
  NETWORK_MISMATCH: {
    en: 'The address belongs to a different network than the one you chose.',
    ar: 'العنوان بتاع شبكة تانية غير اللى اخترتها.',
  },
};

function errorText(code, fallback) {
  const copy = ERROR_COPY[code];
  if (copy) return copy[LANG] || copy.en;
  return fallback;
}

/**
 * A second-factor prompt.
 *
 * Six admin actions require a code once the admin has enrolled. Without this,
 * enrolling would lock the admin out of the panels that need one, because the
 * forms had no field for it. The code is kept in memory for the session, asked
 * for once per action that needs it, and never written anywhere.
 */
function askMfaCode(message) {
  // Outside a browser (tests, the preview harness) there is no DOM to draw in.
  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve(String((globalThis.prompt && globalThis.prompt(message || '')) || '').trim());
  }
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="card modal-card">
      <h3>${esc(t('admin.mfa.promptTitle'))}</h3>
      <p class="small muted">${esc(message || t('admin.mfa.promptBody'))}</p>
      <div class="field"><label for="mfa-prompt">${esc(t('admin.mfa.codeOrRecovery'))}</label>
        <input id="mfa-prompt" inputmode="numeric" autocomplete="one-time-code" /></div>
      <button class="btn btn-primary btn-block" type="button">${esc(t('admin.mfa.promptSend'))}</button>
    </div>`;
    const close = (value) => { wrap.remove(); resolve(value); };
    wrap.querySelector('button').addEventListener('click', () => close(String(wrap.querySelector('input').value || '').trim()));
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(String(wrap.querySelector('input').value || '').trim()); });
    document.body.appendChild(wrap);
    wrap.querySelector('input').focus();
  });
}

/**
 * A one-line text question, drawn in the page.
 *
 * window.prompt is blocked inside embedded browsers, so an admin action that
 * relied on it failed with no visible reason. This is the same question in a
 * form the page can actually draw.
 */
function askText({ title, label, hint, required = false, value = '' } = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve(String((globalThis.prompt && globalThis.prompt(title || label || '')) || '').trim());
  }
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="card modal-card">
      <h3>${esc(title || '')}</h3>
      ${hint ? `<p class="small muted">${esc(hint)}</p>` : ''}
      <div class="field"><label for="ask-text">${esc(label || '')}</label>
        <input id="ask-text" value="${esc(value)}" /></div>
      <div class="row" style="gap:8px">
        <button class="btn btn-primary" type="button" data-act="ok">${esc(t('admin.ask.ok'))}</button>
        <button class="btn" type="button" data-act="cancel">${esc(t('admin.ask.cancel'))}</button>
      </div>
    </div>`;
    const input = wrap.querySelector('input');
    const close = (result) => { wrap.remove(); resolve(result); };
    const ok = () => {
      const answer = String(input.value || '').trim();
      if (required && !answer) { input.focus(); return; }
      close(answer);
    };
    wrap.querySelector('[data-act="ok"]').addEventListener('click', ok);
    wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => close(null));
    wrap.addEventListener('keydown', (event) => { if (event.key === 'Enter') ok(); });
    document.body.appendChild(wrap);
    input.focus();
  });
}

async function api(path, { method = 'GET', body, headers: extraHeaders, retryCsrf = true, mfaRetried = false } = {}) {
  if (state.mode === 'preview') {
    const snap = await loadSnapshot();
    const key = `${method} ${path.split('?')[0]}`;
    if (PREVIEW_ROUTES[key]) return structuredClone(PREVIEW_ROUTES[key](snap));
    throw new ApiError(409, 'PREVIEW_READ_ONLY', t('toast.previewReadOnly'));
  }
  // Caller headers win: the second-factor code travels in one of them, and
  // dropping it made every code-protected action fail as if unauthenticated.
  const headers = { 'content-type': 'application/json', ...(extraHeaders || {}) };
  if (method !== 'GET' && method !== 'HEAD' && !headers['x-csrf-token']) headers['x-csrf-token'] = csrfFromCookie();
  let res;
  try {
    res = await fetch(`${state.apiBase}${path}`, {
      method, headers, credentials: 'same-origin',
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    setBanner(t('toast.apiOffline'), true);
    throw new ApiError(0, 'NETWORK', t('api.network'));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    // A missing or wrong second factor is a 401 for the action, not a dead
    // session: the admin stays signed in and can retype the code.
    if (res.status === 401 && !String(e.code || '').startsWith('MFA_')) {
      state.user = null;
    }
    // One repair attempt: fetch a token, then repeat the same request.
    if (res.status === 403 && e.code === 'CSRF_REQUIRED' && retryCsrf && method !== 'GET' && method !== 'HEAD') {
      if (await refreshCsrf()) return api(path, { method, body, headers: extraHeaders, retryCsrf: false });
    }
    // A second factor is a prompt, not a dead end: ask once, retry once.
    if (!mfaRetried && (e.code === 'MFA_REQUIRED' || e.code === 'MFA_INVALID')) {
      const code = await askMfaCode(e.code === 'MFA_INVALID' ? t('admin.mfa.promptAgain') : null);
      if (code) {
        return api(path, {
          method, body, retryCsrf,
          headers: { ...(extraHeaders || {}), 'x-mfa-code': code },
          mfaRetried: true,
        });
      }
    }
    throw new ApiError(res.status, e.code || 'ERROR',
      errorText(e.code, e.message || t('api.failed', { status: res.status })), e.details);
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
  setBanner(t('preview.banner'));
}

/* ------------------------------- routing -------------------------------- */

const ROUTES = {
  home: renderLanding,
  login: renderLogin,
  'forgot-password': renderForgotPassword,
  'reset-password': renderResetPassword,
  'verify-email': renderVerifyEmail,
  register: renderRegister,
  dashboard: renderDashboard,
  tasks: renderTasks,
  offers: renderOffers,
  wallet: renderWallet,
  referrals: renderReferrals,
  notifications: renderNotifications,
  faq: renderFaq,
  support: renderSupport,
  settings: renderSettings,
  policies: renderPolicies,
  profile: renderProfile,
  admin: renderAdmin,
  // Public content pages: a visitor deciding whether to sign up can read them
  // without an account, and each one also exists as static HTML for a reader
  // without JavaScript (scripts/build-client.mjs writes /about and the rest).
  about: () => renderContentPage('about'),
  'how-to-earn': () => renderContentPage('how-to-earn'),
  withdrawals: () => renderContentPage('withdrawals'),
  security: () => renderContentPage('security'),
  contact: () => renderContentPage('contact'),
};

// Policies are public: someone deciding whether to sign up must be able to
// read them before they have an account.
// The FAQ is public like the policies: a visitor deciding whether to sign up
// must be able to read how earning works without an account. Support tickets,
// user data and every admin screen stay behind sign-in.
const PROTECTED = new Set(['dashboard', 'tasks', 'offers', 'wallet', 'referrals', 'notifications', 'support', 'settings', 'profile', 'admin']);

function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (!hash) {
    if (ADMIN_ONLY) return state.user ? 'admin' : 'login';
    return state.user ? 'dashboard' : 'home';
  }
  const base = hash.split('/')[0];
  return ROUTES[base] ? base : 'home';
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
    view.innerHTML = `<div class="card"><h2>${t('admin.only.title')}</h2><p>${t('admin.only.body')}</p></div>`;
    return;
  }
  await refreshUnread();
  renderTopbar();
  renderConsentBanner();
  renderTabbar(route);
  view.innerHTML = loadingCard();
  try {
    await ROUTES[route]();
  } catch (err) {
    view.innerHTML = `<div class="card">
      <div class="row" style="gap:10px">
        <span class="icon-tile danger">${icon('alert')}</span>
        <div><h2 style="margin:0">${t('error.title')}</h2>
        <p class="tiny muted" style="margin:2px 0 0">${esc(err.code || '')}</p></div>
      </div>
      <p class="small mt">${esc(err.message)}</p>
      <button class="btn btn-primary btn-block mt" data-action="retry">${icon('refresh')}${t('error.retry')}</button></div>`;
  }
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

async function refreshUnread() {
  if (!state.user) { state.unread = 0; return; }
  try {
    const data = await api('/api/notifications/unread-count');
    state.unread = Number(data.unread || 0);
  } catch {
    state.unread = 0;
  }
}

// A stale policy acceptance has to be visible wherever the person is, not only
// on the policies screen: a user who never opens that page would otherwise keep
// earning with an acceptance that no longer matches the published version.
async function refreshConsent() {
  if (!state.user) { state.consent = null; return; }
  try {
    state.consent = await api(`/api/policies/status?lang=${LANG}`);
  } catch {
    state.consent = null;
  }
}

function renderConsentBanner() {
  const holder = el('consent-banner');
  if (!holder) return;
  const pending = state.consent && state.consent.needsAcceptance ? state.consent.needsAcceptance : [];
  if (!pending.length) { holder.innerHTML = ''; holder.hidden = true; return; }
  holder.hidden = false;
  holder.innerHTML = `
    <div class="card gold tight">
      <div class="row between">
        <span class="small">${esc(t('policies.banner'))}</span>
        <a class="btn btn-sm btn-gold" href="#/policies">${esc(t('policies.bannerAction'))}</a>
      </div>
    </div>`;
}

function renderTopbar() {
  const right = el('topbar-right');
  const langButton = `<button class="lang-btn" data-action="toggle-lang"
      aria-label="${esc(t('lang.switchLabel'))}" title="${esc(t('lang.switchLabel'))}">${esc(t('lang.switch'))}</button>`;
  if (state.user) {
    const unread = Number(state.unread || 0);
    const initial = String(state.user.displayName || '?').trim().charAt(0);
    right.innerHTML = `
      ${langButton}
      <a class="bell" href="#/notifications" aria-label="${esc(t('nav.notifications'))}" title="${esc(t('nav.notifications'))}">${icon('bell')}${
        unread > 0 ? `<span class="bell-count">${unread > 9 ? '9+' : unread}</span>` : ''}</a>
      <a class="user-pill" href="#/profile" title="${esc(state.user.displayName)}">
        <span class="avatar">${esc(initial)}</span><span class="truncate">${esc(state.user.displayName)}</span></a>
      <button class="btn btn-sm btn-ghost signout" data-action="logout" aria-label="${esc(t('topbar.signOut'))}" title="${esc(t('topbar.signOut'))}">${icon('logout')}<span class="signout-label">${t('topbar.signOut')}</span></button>`;
  } else {
    right.innerHTML = `
      ${langButton}
      <a class="btn btn-sm btn-ghost" href="#/login">${t('topbar.signIn')}</a>
      ${ADMIN_ONLY ? '' : `<a class="btn btn-sm btn-primary" href="#/register">${t('topbar.getStarted')}</a>`}`;
  }
}

const TABS = [
  ['dashboard', 'home', 'nav.home'],
  ['tasks', 'target', 'nav.earn'],
  ['wallet', 'wallet', 'nav.wallet'],
  ['referrals', 'users', 'nav.invite'],
  ['profile', 'user', 'nav.profile'],
];

function renderTabbar(route) {
  // The panel has its own navigation; the account tabs are the public app's.
  if (!state.user || ADMIN_ONLY) { tabbar.hidden = true; return; }
  tabbar.hidden = false;
  tabbar.innerHTML = TABS.map(([key, ico, labelKey]) => `
    <a href="#/${key}" class="${route === key ? 'active' : ''}"${route === key ? ' aria-current="page"' : ''}>
      ${icon(ico)}<span>${esc(t(labelKey))}</span>
    </a>`).join('');
}

/* ------------------------------- views ---------------------------------- */

function renderLanding() {
  const strip = [
    ['shield', 'strip.ledger'],
    ['lock', 'strip.security'],
    ['globe', 'strip.lang'],
  ];
  view.innerHTML = `
    <section class="hero">
      ${CFG.staging ? `<span class="chip gold">${t('landing.badge')}</span>` : ''}
      <h1 class="mt-sm">${t('landing.h1a')}<br />${t('landing.h1b')}<span>${t('landing.h1span')}</span></h1>
      <p>${t('landing.lede')}</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="#/${state.user ? 'dashboard' : 'register'}">
          ${state.user ? t('landing.cta.dashboard') : t('landing.cta.register')}${icon('arrow-right', 'ico ico-dir')}
        </a>
        <a class="btn btn-ghost btn-lg" href="#/${state.user ? 'tasks' : 'login'}">
          ${state.user ? t('landing.cta.tasks') : t('landing.cta.login')}
        </a>
      </div>
      <div class="hero-strip">
        ${strip.map(([ico, key]) => `<div>${icon(ico)}<span class="k">${esc(t(key))}</span></div>`).join('')}
      </div>
    </section>

    <div class="grid three mt">
      ${[
        ['shield', 'landing.f1.title', 'landing.f1.body'],
        ['bolt', 'landing.f2.title', 'landing.f2.body'],
        ['users', 'landing.f3.title', 'landing.f3.body'],
      ].map(([ico, titleKey, bodyKey]) => `
        <div class="card"><div class="feature">
          <span class="ico-wrap">${icon(ico)}</span>
          <div><h3>${t(titleKey)}</h3>
          <p>${t(bodyKey)}</p></div>
        </div></div>`).join('')}
    </div>

    <div class="card mt">
      <div class="row between">
        <h3 style="margin:0">${t('landing.live.title')}</h3>
        <span class="chip ok">${t('chip.live')}</span>
      </div>
      <div class="list mt-sm">
        <div class="item"><div><div class="title">${t('landing.row.accounts.title')}</div>
          <div class="sub">${t('landing.row.accounts.body')}</div></div>
          <span class="chip ok">${t('chip.live')}</span></div>
        <div class="item"><div><div class="title">${t('landing.row.ledger.title')}</div>
          <div class="sub">${t('landing.row.ledger.body')}</div></div>
          <span class="chip ok">${t('chip.live')}</span></div>
        <div class="item"><div><div class="title">${t('landing.row.providers.title')}</div>
          <div class="sub">${t('landing.row.providers.body')}</div></div>
          <span class="chip off">${t('chip.notEnabled')}</span></div>
        <div class="item"><div><div class="title">${t('landing.row.withdrawals.title')}</div>
          <div class="sub">${t('landing.row.withdrawals.body')}</div></div>
          <span class="chip off">${t('chip.notEnabled')}</span></div>
      </div>
      <p class="tiny muted mt">${t('landing.noFake')}</p>
    </div>
    <nav class="card mt doc-links" aria-label="${esc(t('doc.more'))}">
      <h3>${t('doc.more')}</h3>
      <div class="doc-links-grid">
        ${contentLinks().map((link) => `<a class="link" href="${link.href}">${esc(link.label)}</a>`).join('')}
        <a class="link" href="#/policies">${t('nav.policies')}</a>
      </div>
    </nav>
    <footer class="foot">
      <img class="foot-logo" src="assets/logo-wordmark.svg" alt="EarnHub" width="220" height="58" />
      <div class="mt-sm">${CFG.staging ? t('landing.footer') : 'EarnHub'}</div>
    </footer>`;
}

// The Google button is rendered only when the deployment has both the client id
// and the secret: a deployment without them shows the same screen as before.
function googleBlock() {
  if (ADMIN_ONLY || !state.googleEnabled) return '';
  return `
    <a class="btn btn-ghost btn-block btn-lg mt" href="/api/auth/google/start" data-action="google-start">
      ${icon('user')}<span>${t('auth.google')}</span></a>
    <div class="row" style="gap:10px;align-items:center;margin:14px 0"><hr class="grow" /><span class="tiny muted">${t('auth.or')}</span><hr class="grow" /></div>`;
}

function authCard(title, subtitle, fieldsHtml, submitLabel, action, footerHtml) {
  return `
    <div class="auth">
      <div class="auth-card card">
        <span class="icon-tile">${icon('nova')}</span>
        <h1 class="auth-title">${title}</h1>
        <p class="small auth-sub">${subtitle}</p>
        ${googleBlock()}
        <form id="auth-form" data-action="${action}" class="mt" novalidate>
          ${fieldsHtml}
          <button class="btn btn-primary btn-block btn-lg" type="submit">${submitLabel}</button>
        </form>
        <div class="auth-foot">${footerHtml}</div>
      </div>
    </div>`;
}

function renderLogin() {
  view.innerHTML = authCard(t('login.title'), t('login.sub'), `
      <div class="field"><label for="email">${t('field.email')}</label>
        <input id="email" name="email" type="email" autocomplete="email" dir="ltr" required /></div>
      <div class="field"><label for="password">${t('field.password')}</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required /></div>
    `, t('login.submit'), 'login', `
      <p class="small"><a href="#/forgot-password" class="link">${t('forgot.link')}</a></p>
      ${ADMIN_ONLY ? '' : `<p class="small">${t('login.newHere')} <a href="#/register" class="link">${t('login.createLink')}</a></p>`}
      ${state.mode === 'preview' ? `<button class="btn btn-gold btn-block" data-action="preview-login">${t('login.preview')}</button>` : ''}
    `);
}

/* The token in a reset or verification link travels in the hash, so it never
 * reaches a server log. Reading it here keeps the two screens independent of
 * whether the person was signed in when the link was opened. */
function hashParam(name) {
  const hash = location.hash.replace(/^#\/?/, '');
  const qs = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  return new URLSearchParams(qs).get(name) || '';
}

function renderForgotPassword() {
  view.innerHTML = authCard(t('forgot.title'), t('forgot.sub'), `
      <div class="field"><label for="email">${t('field.email')}</label>
        <input id="email" name="email" type="email" autocomplete="email" dir="ltr" required />
        <span class="hint">${t('forgot.hint')}</span></div>
    `, t('forgot.submit'), 'forgot-password', `
      <p class="small"><a href="#/login" class="link">${t('forgot.back')}</a></p>`);
}

function renderResetPassword() {
  const token = hashParam('token');
  if (!token) {
    view.innerHTML = `<div class="card" style="max-width:460px;margin:18px auto">
      <h2>${t('reset.title')}</h2>
      <p class="small">${t('reset.noToken')}</p>
      <a class="btn btn-primary btn-block mt-sm" href="#/forgot-password">${t('forgot.link')}</a>
    </div>`;
    return;
  }
  view.innerHTML = authCard(t('reset.title'), t('reset.sub'), `
      <div class="field"><label for="newPassword">${t('reset.newPassword')}</label>
        <input id="newPassword" name="newPassword" type="password" autocomplete="new-password" required />
        <span class="hint">${t('field.passwordHint')}</span></div>
      <div class="field"><label for="confirmPassword">${t('reset.confirmPassword')}</label>
        <input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required /></div>
    `, t('reset.submit'), 'reset-password', `
      <p class="tiny muted">${t('reset.note')}</p>`);
}

function renderVerifyEmail() {
  const token = hashParam('token');
  if (!token) {
    view.innerHTML = `<div class="card" style="max-width:460px;margin:18px auto">
      <h2>${t('verify.title')}</h2>
      <p class="small">${t('verify.noToken')}</p>
      <a class="btn btn-primary btn-block mt-sm" href="#/profile">${t('verify.toProfile')}</a>
    </div>`;
    return;
  }
  view.innerHTML = `<div class="card" style="max-width:460px;margin:18px auto">
    <h2>${t('verify.title')}</h2>
    <p class="small">${t('verify.checking')}</p>
    <div id="verify-result" class="mt-sm"></div>
  </div>`;
  api('/api/auth/verify-email/confirm', { method: 'POST', body: { token } }).then((data) => {
    state.user = data.user || state.user;
    const holder = document.getElementById('verify-result');
    if (holder) {
      holder.innerHTML = `<p class="small">${t('verify.done')}</p>
        <a class="btn btn-primary btn-block mt-sm" href="${state.user ? '#/profile' : '#/login'}">${state.user ? t('verify.toProfile') : t('forgot.back')}</a>`;
    }
  }).catch((err) => {
    const holder = document.getElementById('verify-result');
    if (holder) {
      holder.innerHTML = `<p class="small err">${esc(err.message)}</p>
        <a class="btn btn-block mt-sm" href="#/login">${t('forgot.back')}</a>`;
    }
  });
}

function renderRegister() {
  view.innerHTML = authCard(t('register.title'), t('register.sub'), `
      <div class="field"><label for="displayName">${t('field.name')}</label>
        <input id="displayName" name="displayName" autocomplete="name" required /></div>
      <div class="field"><label for="email">${t('field.email')}</label>
        <input id="email" name="email" type="email" autocomplete="email" dir="ltr" required /></div>
      <div class="field"><label for="password">${t('field.password')}</label>
        <input id="password" name="password" type="password" autocomplete="new-password" required />
        <span class="hint">${t('field.passwordHint')}</span></div>
      <div class="field"><label for="referralCode">${t('field.referral')}</label>
        <input id="referralCode" name="referralCode" autocapitalize="characters" dir="ltr" /></div>
      <label class="check">
        <input type="checkbox" id="consent" name="consent" required />
        <span class="small">${t('policies.signupConsent')}
          <a class="link" href="#/policies/terms">${t('policies.title')}</a></span>
      </label>
    `, t('register.submit'), 'register', `
      <p class="small">${t('register.haveAccount')} <a href="#/login" class="link">${t('register.signInLink')}</a></p>
      <p class="tiny muted">${t('register.note')}</p>
    `);
}

async function renderDashboard() {
  // Providers stay internal: the user only sees an entry point when a provider
  // is actually live and can pay them. Which provider, and its state, is an
  // admin concern and lives in the admin panel.
  const data = await api('/api/dashboard');
  state.user = data.user;
  const w = data.wallet;
  // A provider only appears to the user when it is enabled and configured: an
  // entry point that leads nowhere is worse than no entry point.
  // Enabled is not enough: a provider is only announced to users once it is
  // live (the provider itself has approved the placement).
  const anyProviderLive = (data.providers || []).some((p) => p.enabled && p.configured && p.live === true);
  const capPct = w.dailyCapCents ? Math.min(100, Math.round((w.earnedTodayCents / w.dailyCapCents) * 100)) : 0;
  const firstName = String(state.user.displayName || '').trim().split(/\s+/)[0] || '';
  view.innerHTML = `
    ${pageHead(t('ui.welcome', { name: esc(firstName) }), t('ui.overview'))}
    <div class="dash-grid">
      <div class="card gold">
        <div class="balance gold">
          <span class="label">${t('dash.available')}</span>
          <span class="amount">${moneyHtml(w.balanceCents)}<small>${t('dash.fromLedger')}</small></span>
        </div>
        <div class="row between mt">
          <div class="stat"><span class="k">${t('dash.earnedToday')}</span><span class="v">${moneyHtml(w.earnedTodayCents)}</span></div>
          <div class="stat"><span class="k">${t('dash.dailyCap')}</span><span class="v">${moneyHtml(w.dailyCapCents)}</span></div>
        </div>
        <div class="progress mt-sm" role="progressbar" aria-valuenow="${capPct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${capPct}%"></span></div>
        <p class="tiny muted mt-sm">${w.dailyCapRemainingCents > 0
          ? t('dash.capLeft', { amount: money(w.dailyCapRemainingCents) })
          : t('dash.capReached')}</p>
        <div class="quick-actions mt">
          <a class="btn btn-sm btn-primary" href="#/tasks">${icon('target')}${t('landing.cta.tasks')}</a>
          <a class="btn btn-sm btn-blue" href="#/wallet">${icon('wallet')}${t('nav.wallet')}</a>
          <a class="btn btn-sm" href="#/referrals">${icon('users')}${t('nav.invite')}</a>
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="row between"><h3 style="margin:0">${t('dash.tasks')}</h3><a class="small link" href="#/tasks">${t('ui.viewAll')}</a></div>
          <div class="row between mt-sm">
            <div class="stat"><span class="k">${t('dash.availableTasks')}</span><span class="v">${data.tasks.available}</span></div>
            <div class="stat"><span class="k">${t('dash.completed')}</span><span class="v">${data.tasks.completed}</span></div>
          </div>
        </div>
        <div class="card">
          <div class="row between"><h3 style="margin:0">${t('dash.referrals')}</h3><a class="small link" href="#/referrals">${t('ui.viewAll')}</a></div>
          <div class="row between mt-sm">
            <div class="stat"><span class="k">${t('dash.invited')}</span><span class="v">${data.referrals.invited}</span></div>
            <div class="stat"><span class="k">${t('dash.rewarded')}</span><span class="v">${data.referrals.rewarded}</span></div>
          </div>
        </div>
      </div>
    </div>

    ${anyProviderLive ? `
    <div class="card mt">
      <div class="row between"><h3 style="margin:0">${t('dash.earn')}</h3><a class="small link" href="#/earn">${t('nav.earn')}</a></div>
      <p class="tiny muted mt-sm">${t('dash.earnNote')}</p>
    </div>` : ''}

    <div class="card mt">
      <div class="row between"><h3 style="margin:0">${t('dash.recent')}</h3><a class="small link" href="#/wallet">${t('ui.viewAll')}</a></div>
      ${data.recentTransactions.length ? `<div class="list mt-sm">${data.recentTransactions.map(txRow).join('')}</div>`
        : emptyState('activity', t('dash.noTx'))}
    </div>`;
}

function txRow(entry) {
  const positive = Number(entry.amountCents) > 0;
  return `
    <div class="item">
      <span class="icon-tile ${positive ? '' : 'danger'}">${icon(positive ? 'trend-up' : 'trend-down', 'ico-sm')}</span>
      <div class="grow"><div class="title">${esc(kindLabel(entry.kind))}</div>
        <div class="sub" dir="auto">${esc(entry.memo || entry.refType || '')} · ${shortDate(entry.createdAt)}</div></div>
      <div class="${positive ? 'amount-pos' : 'amount-neg'} nowrap">${positive ? '+' : ''}${moneyHtml(entry.amountCents)}</div>
    </div>`;
}

/* A task the platform ships itself is a known thing, so it has a name in both
 * languages. A task an operator adds later keeps whatever the server sent. */
function taskTitle(task) {
  const key = `task.${task.slug}.title`;
  return DICT[key] ? t(key) : task.title;
}

function taskDescription(task) {
  const key = `task.${task.slug}.body`;
  if (DICT[key]) return t(key);
  // The server carries both languages; a task with no Arabic copy keeps the
  // English sentence rather than showing nothing.
  if (LANG === 'ar' && task.descriptionAr) return task.descriptionAr;
  return task.description;
}

function categoryLabel(category) {
  const key = `task.cat.${category}`;
  return DICT[key] ? t(key) : category;
}

function kindLabel(kind) {
  const key = `kind.${kind}`;
  return DICT[key] ? t(key) : kind;
}

async function renderTasks() {
  const [data, wall] = await Promise.all([
    api('/api/tasks'),
    api('/api/earn/wall').catch(() => ({ available: false })),
  ]);
  // A provider task that cannot be claimed is not a task, it is a placeholder:
  // it tells the visitor nothing they can do. The wall is what replaces it, and
  // it only appears when the server says the provider is configured.
  const tasks = data.tasks.filter((task) => task.verification !== 'provider' || task.completed);
  const open = tasks.filter((x) => !x.completed).length;
  view.innerHTML = `
    ${pageHead(t('tasks.title'), t('tasks.lede'), `<span class="chip">${t('tasks.openCount', { n: open })}</span>`)}
    ${wall.available ? `<div class="card accent">
      <div class="row" style="gap:10px">
        <span class="icon-tile">${icon('star')}</span>
        <div class="grow"><h3 style="margin:0">${t('offers.wallTitle')}</h3>
          <span class="chip ok mt-sm">${t('offers.wallLive')}</span></div>
      </div>
      <p class="small mt-sm">${t('offers.wallBody')}</p>
      <a class="btn btn-primary btn-block mt-sm" href="${esc(wall.url)}" target="_blank" rel="noopener">${icon('external')}${t('offers.wallOpen')}</a>
      <p class="tiny muted mt-sm">${t('offers.wallNote')}</p>
    </div>` : ''}
    <div class="list mt">
      ${tasks.map((task) => `
        <div class="card tight">
          <div class="row top between" style="gap:12px">
            <div class="grow">
              <span class="title" style="font-weight:650" dir="auto">${esc(taskTitle(task))}</span>
              <p class="small mt-sm" dir="auto">${esc(taskDescription(task))}</p>
              <div class="row wrap gap-sm">
                <span class="chip ${task.verification === 'provider' ? 'off' : 'ok'}">${task.verification === 'provider' ? t('chip.provider') : t('chip.serverVerified')}</span>
                <span class="chip gold">${t('tasks.reward', { amount: money(task.rewardCents) })}</span>
                <span class="tiny muted">${esc(categoryLabel(task.category))}</span>
              </div>
            </div>
            <div class="nowrap">
              ${task.completed
                ? `<span class="chip ok">${icon('check')}${t('chip.completed')}</span>`
                : task.verification === 'provider'
                  ? `<button class="btn btn-sm" disabled title="${esc(t('tasks.providerTitle'))}">${t('tasks.notEnabled')}</button>`
                  : `<button class="btn btn-sm btn-primary" data-action="claim" data-id="${esc(task.id)}">${t('tasks.claim')}</button>`}
            </div>
          </div>
        </div>`).join('')}
    </div>
    ${tasks.length ? '' : `<div class="card mt">${emptyState('target', t('tasks.noneLeft'))}</div>`}
    <div class="notice mt">${icon('info')}<span>${wall.available ? t('tasks.noticeWall') : t('tasks.notice')}</span></div>`;
}

async function renderOffers() {
  const [data, wall] = await Promise.all([
    api('/api/offers'),
    api('/api/earn/wall').catch(() => ({ available: false })),
  ]);
  const offers = data.offers || [];
  const wallCard = wall.available ? `<div class="card accent">
      <div class="row" style="gap:10px">
        <span class="icon-tile">${icon('star')}</span>
        <div class="grow"><h3 style="margin:0">${t('offers.wallTitle')}</h3>
          <span class="chip ok mt-sm">${t('offers.wallLive')}</span></div>
      </div>
      <p class="small mt-sm">${t('offers.wallBody')}</p>
      <a class="btn btn-primary btn-block mt-sm" href="${esc(wall.url)}" target="_blank" rel="noopener">${icon('external')}${t('offers.wallOpen')}</a>
      <p class="tiny muted mt-sm">${t('offers.wallNote')}</p>
    </div>` : '';
  // An empty screen must say why it is empty. The server note is English-only
  // and written for an operator, so the visitor reads our own copy instead:
  // no promises, no dates, and a way to what actually works today.
  if (!offers.length) {
    view.innerHTML = `
      ${pageHead(t('offers.title'), '', `<span class="chip off">${t('offers.notAvailable')}</span>`)}
      ${wallCard}
      <div class="card mt">
        ${emptyState('gift', `<strong>${t('offers.emptyTitle')}</strong><br />${t('offers.emptyBody')}`)}
        <p class="small mt-sm">${t('offers.emptyWhen')}</p>
        <p class="tiny muted">${t('offers.emptyNoPromise')}</p>
      </div>
      <div class="card mt">
        <div class="list">
          <a class="item" href="#/tasks"><span class="icon-tile">${icon('target')}</span>
            <div class="grow"><div class="title">${t('offers.doNow')}</div>
            <div class="sub">${t('offers.doNowSub')}</div></div>${icon('chevron-right', 'ico-sm ico-dir')}</a>
          <a class="item" href="#/faq"><span class="icon-tile info">${icon('help')}</span>
            <div class="grow"><div class="title">${t('offers.why')}</div>
            <div class="sub">${t('offers.whySub')}</div></div>${icon('chevron-right', 'ico-sm ico-dir')}</a>
        </div>
      </div>`;
    return;
  }
  view.innerHTML = `
    ${pageHead(t('offers.title'), esc(data.note), `<span class="chip off">${t('offers.notConnected')}</span>`)}
    ${wallCard}
    <div class="list mt">
      ${data.offers.map((o) => `
        <div class="card tight">
          <div class="row top between" style="gap:12px">
            <div class="grow"><div class="title" dir="auto">${esc(o.title)}</div>
              <div class="sub" dir="auto">${esc(o.description)}</div>
              <div class="row wrap gap-sm mt-sm">
                <span class="chip gold">${t('offers.payout', { amount: money(o.payoutCents) })}</span>
                <span class="tiny muted">${esc(o.provider)}</span>
              </div></div>
            <span class="chip ${o.enabled ? 'ok' : 'off'}">${o.enabled ? t('chip.ready') : t('chip.notEnabled')}</span>
          </div>
        </div>`).join('') || emptyState('gift', t('offers.empty'))}
    </div>`;
}

async function renderWallet() {
  const data = await api('/api/wallet');
  const w = data.wallet;
  const methods = await api('/api/withdrawal-methods').catch(() => ({ country: null, methods: [] }));
  const b = w.balances || { availableCents: w.balanceCents, pendingCents: 0, reservedCents: 0, paidCents: 0 };
  view.innerHTML = `
    ${pageHead(t('wallet.title'), t('wallet.ledgerNote'))}
    <div class="card gold">
      <div class="balance gold">
        <span class="label">${t('wallet.availableToWithdraw')}</span>
        <span class="amount">${moneyHtml(b.availableCents)}</span>
      </div>
      <div class="row wrap gap-sm mt">
        <span class="chip ${w.withdrawalsEnabled ? 'ok' : 'off'}">${w.withdrawalsEnabled ? t('wallet.available') : t('wallet.notEnabled')}</span>
        ${w.withdrawalsEnabled ? `<span class="chip">${t('wallet.minimum', { amount: money(w.minWithdrawalCents) })}</span>` : ''}
      </div>
    </div>
    <div class="grid two mt">
      <div class="tile"><span class="icon-tile info">${icon('clock')}</span>
        <div class="grow"><div class="stat"><span class="k">${t('wallet.pending')}</span><span class="v">${moneyHtml(b.pendingCents)}</span></div></div></div>
      <div class="tile"><span class="icon-tile gold">${icon('lock')}</span>
        <div class="grow"><div class="stat"><span class="k">${t('wallet.reserved')}</span><span class="v">${moneyHtml(b.reservedCents)}</span></div></div></div>
      <div class="tile"><span class="icon-tile">${icon('check-circle')}</span>
        <div class="grow"><div class="stat"><span class="k">${t('wallet.paid')}</span><span class="v">${moneyHtml(b.paidCents)}</span></div></div></div>
      <div class="tile"><span class="icon-tile">${icon('trend-up')}</span>
        <div class="grow"><div class="stat"><span class="k">${t('wallet.earnedToday')}</span><span class="v">${moneyHtml(w.earnedTodayCents)}</span></div></div></div>
    </div>
    ${withdrawFormHtml(methods)}
    ${withdrawalMethodsHtml(methods)}

    <div class="card mt">
      <div class="row between"><h3 style="margin:0">${t('wallet.history')}</h3><span class="chip">${data.entries.length}</span></div>
      ${data.entries.length ? `<div class="list mt-sm">${data.entries.map(txRow).join('')}</div>`
        : emptyState('activity', t('wallet.noEntries'))}
    </div>`;
}


/* Withdrawal methods: what the server says serves this user's country, with the
 * state spelled out. Nothing here decides availability: the server sends
 * `selectable` only for a method an admin switched on after a real test. */

/* ------------------------------------------------------------------ */
/* Withdrawal request form                                             */
/*                                                                     */
/* The form asks for the method first, then (for USDT) the network,    */
/* then the address. The network choice is never inferred from the     */
/* address: ERC20 and BEP20 share one 0x shape, so the user states it  */
/* and confirms it. The server re-validates everything, including the  */
/* confirmation flag, so nothing here is the only line of defence.     */
/* ------------------------------------------------------------------ */

function withdrawMethodsData(methods) {
  const list = (methods && methods.methods) || [];
  return {
    list,
    byId: Object.fromEntries(list.map((m) => [m.id, m])),
  };
}

function withdrawFormHtml(methods) {
  const { list } = withdrawMethodsData(methods);
  const anyLive = list.some((m) => m.selectable);
  const options = list.map((m) => `<option value="${esc(m.id)}">
      ${esc(m.label)}${m.selectable ? '' : ` — ${t('wm.state.untested')}`}</option>`).join('');
  const fee = methods.fee || { percentBp: 0, percent: 0 };
  // Only Egypt gets an EGP figure. The server sends no rate at all to anyone
  // else, and fxEligible says whether the screen may mention EGP.
  const fx = methods.fx || null;
  const fxEligible = methods.fxEligible === true && Boolean(fx);
  const networkMap = JSON.stringify(Object.fromEntries(list.map((m) => [m.id, {
    state: m.state,
    requiresNetwork: m.requiresNetwork,
    networks: m.networks,
    feeFlatCents: m.feeFlatCents,
    feePercentBp: m.feePercentBp,
    minCents: m.minCents,
    etaDaysMin: m.etaDaysMin,
    etaDaysMax: m.etaDaysMax,
  }])));
  const meta = JSON.stringify({ fee, fx, fxEligible });

  return `
  <div class="section-title"><h2>${t('wd.title')}</h2></div>
  <form id="withdraw-form" data-action="withdraw" class="card" data-methods='${esc(networkMap)}' data-meta='${esc(meta)}'>
    <div class="field"><label for="wd-amount">${t('wd.amount')}</label>
      <input id="wd-amount" name="amount" inputmode="decimal" placeholder="0.00" />
      <span class="hint">${t('wd.amountHint')}</span></div>

    <div class="field"><label for="wd-method">${t('wd.method')}</label>
      <select id="wd-method" name="method">${options}</select></div>

    <div id="wd-network-group"></div>

    <div class="field"><label for="wd-address">${t('wd.address')}</label>
      <input id="wd-address" name="destination" dir="ltr" autocomplete="off" spellcheck="false" />
      <span class="hint" id="wd-address-hint"></span></div>

    <div id="wd-warning"></div>
    <div id="wd-summary" class="mt-sm"></div>

    <label class="row mt-sm" style="gap:8px;align-items:flex-start">
      <input type="checkbox" id="wd-confirm" name="confirm" />
      <span class="tiny" id="wd-confirm-label">${t('wd.confirmGeneric')}</span>
    </label>

    <button class="btn btn-primary btn-block mt" type="submit" id="wd-submit" disabled>
      ${anyLive ? t('wd.submit') : t('wd.noneLive')}</button>
    <p class="tiny muted mt-sm">${anyLive ? t('wd.manualNote') : t('wd.noneLiveNote')}</p>
  </form>`;
}

/** Recompute the network picker, the warning and the summary from the form. */
function refreshWithdrawForm(form) {
  if (!form) return;
  const data = JSON.parse(form.dataset.methods || '{}');
  const methodId = form.querySelector('#wd-method')?.value;
  const m = data[methodId];
  const group = form.querySelector('#wd-network-group');
  const warning = form.querySelector('#wd-warning');
  const summary = form.querySelector('#wd-summary');
  const hint = form.querySelector('#wd-address-hint');
  const submit = form.querySelector('#wd-submit');
  if (!m || !group) return;
  const live = m.state === 'live';

  // Rebuild the network picker only when the method actually changes: rebuilding
  // it on every keystroke would wipe the network the user just picked.
  if (group.dataset.for !== methodId) {
    group.dataset.for = methodId;
    group.innerHTML = m.requiresNetwork ? `<div class="field"><label>${t('wd.network')}</label>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        ${m.networks.map((n) => `<label class="row" style="gap:6px"><input type="radio" name="network" value="${esc(n.code)}" />
          <span class="tiny">${esc(n.label)}</span></label>`).join('')}
      </div>
      <span class="hint">${t('wd.networkHint')}</span></div>` : '';
  }

  const network = form.querySelector('input[name="network"]:checked')?.value || '';
  const isEvm = network === 'ERC20' || network === 'BEP20';
  if (!network && m.requiresNetwork) {
    warning.innerHTML = `<div class="card" style="border-color:#a35"><p class="tiny">${t('wd.pickNetworkFirst')}</p></div>`;
  } else if (isEvm) {
    warning.innerHTML = `<div class="card" style="border-color:#a35"><p class="tiny">${t('wd.warningEvm', { network })}</p></div>`;
  } else if (network) {
    warning.innerHTML = `<div class="card" style="border-color:#a35"><p class="tiny">${t('wd.warningOne', { network })}</p></div>`;
  } else {
    warning.innerHTML = '';
  }
  if (hint) hint.textContent = network ? t('wd.addressHint', { network }) : '';
  const confirmLabel = form.querySelector('#wd-confirm-label');
  if (confirmLabel) confirmLabel.textContent = network ? t('wd.confirm', { network }) : t('wd.confirmGeneric');

  if (!live) {
    warning.insertAdjacentHTML('beforeend',
      `<div class="card" style="border-color:#888"><p class="tiny">${t('wd.notLive')}</p></div>`);
  }
  const meta = JSON.parse(form.dataset.meta || '{}');
  const amount = Math.round(Number(form.querySelector('#wd-amount')?.value || 0) * 100);
  // Two separate costs: EarnHub's own fee, and whatever the provider charges for
  // the transfer. They are never added together in one number.
  const platformFee = Math.floor((amount * ((meta.fee && meta.fee.percentBp) || 0)) / 10000);
  const providerFee = m.feeFlatCents == null ? null : m.feeFlatCents + Math.round(amount * (m.feePercentBp || 0) / 10000);
  const net = Math.max(0, amount - platformFee - (providerFee || 0));
  const rate = meta.fx && meta.fx.egpPerUsd;
  const egp = rate ? Math.round((net / 100) * rate) : null;
  summary.innerHTML = `<div class="list">
      <div class="item"><div><div class="title">${t('wd.address')}</div>
        <div class="sub" dir="ltr">${esc(form.querySelector('#wd-address')?.value || '—')}</div></div></div>
      <div class="item"><div><div class="title">${t('wd.gross')}</div>
        <div class="sub">${money(amount)}</div></div></div>
      <div class="item"><div><div class="title">${t('wd.platformFee', { percent: (meta.fee && meta.fee.percent) || 0 })}</div>
        <div class="sub">${platformFee === 0 ? t('wm.feeNone') : '− ' + money(platformFee)}</div></div></div>
      <div class="item"><div><div class="title">${t('wd.providerFee')}</div>
        <div class="sub">${providerFee == null ? '—' : (providerFee === 0 ? t('wm.feeNone') : money(providerFee))}</div></div></div>
      <div class="item"><div><div class="title">${t('wm.min')}</div>
        <div class="sub">${m.minCents == null ? '—' : money(m.minCents)}</div></div></div>
      <div class="item"><div><div class="title">${t('wd.net')}</div>
        <div class="sub">${nova(net)}${egp == null ? '' : ` · ≈ ${egp.toLocaleString()} EGP`}</div></div></div>
      ${meta.fxEligible !== true ? '' : rate ? `<div class="tiny muted">${t('wd.fxNote', {
          rate,
          date: (meta.fx.updatedAt || '').slice(0, 10),
          source: meta.fx.source === 'manual' ? t('wd.fxManual')
            : meta.fx.source === 'auto' ? t('wd.fxAuto')
            : (meta.fx.source || '—'),
        })}${meta.fx.stale ? ` · ${t('wd.fxStale')}` : ''}</div>`
        : `<div class="tiny muted">${t('wd.fxNone')}</div>`}
    </div>`;

  const ready = live && amount > 0 && (!m.requiresNetwork || Boolean(network))
    && String(form.querySelector('#wd-address')?.value || '').trim().length > 8
    && (m.feeFlatCents == null ? false : amount >= (m.minCents || 0))
    && form.querySelector('#wd-confirm')?.checked;
  if (submit) submit.disabled = !ready;
}

document.addEventListener('input', (event) => {
  const form = event.target.closest('#withdraw-form');
  if (form) refreshWithdrawForm(form);
});
document.addEventListener('change', (event) => {
  const form = event.target.closest('#withdraw-form');
  if (form) refreshWithdrawForm(form);
});

function withdrawalMethodsHtml(data) {
  const list = (data && data.methods) || [];
  // Say it out loud when the list is short because the profile has no country.
  // Without this the list silently looks like the platform only offers crypto.
  const countryNote = data && data.countryUnknown
    ? `<div class="card mt-sm"><p class="small">${t('wm.countryUnknown')}</p>
       <a class="btn btn-sm mt-sm" href="#/profile">${t('wm.setCountryCta')}</a></div>`
    : (data && data.needsCountry
      ? `<div class="card mt-sm"><p class="small">${t('wm.setCountry', { n: data.hiddenByCountry.length })}</p>
       <a class="btn btn-sm mt-sm" href="#/profile">${t('wm.setCountryCta')}</a></div>`
      : '');
  const head = `<div class="section-title"><h2>${t('wm.title')}</h2><span class="chip">${list.length}</span></div>`;
  if (!list.length) {
    const note = data && data.country ? t('wm.none') : t('wm.countryMissing');
    return `${head}<div class="card"><div class="empty">${note}</div></div>`;
  }
  return `${head}
    <p class="tiny muted">${t('wm.lede')}</p>
    ${countryNote}
    <div class="list mt-sm">${list.map((m) => {
      const stateChip = m.state === 'live'
        ? `<span class="chip ok">${t('wm.state.live')}</span>`
        : `<span class="chip off">${t('wm.state.untested')}</span>`;
      const fee = m.feeFlatCents == null ? '—' : (m.feeFlatCents === 0 ? t('wm.feeNone') : money(m.feeFlatCents));
      const eta = (m.etaDaysMin == null || m.etaDaysMax == null)
        ? '—'
        : (m.etaDaysMax === 0 ? t('wm.etaInstant') : t('wm.etaValue', { min: m.etaDaysMin, max: m.etaDaysMax }));
      const networks = m.requiresNetwork && m.networks.length
        ? `<div class="tiny muted mt-sm">${t('wm.network')}: ${m.networks.map((n) => esc(n.label)).join(' · ')}</div>`
        : '';
      return `<div class="item"><div><div class="title">${esc(m.label)}</div>
        <div class="sub">${t('wm.fee')}: ${fee} · ${t('wm.min')}: ${m.minCents == null ? '—' : money(m.minCents)} · ${t('wm.eta')}: ${eta}</div>
        ${networks}
        <div class="tiny muted mt-sm">${esc(m.instructions || '')}</div>
        ${m.canGoLive === false ? `<div class="tiny muted mt-sm">${t('wm.routeUnconfirmed')}</div>` : ''}</div>
        <div style="text-align:end">${stateChip}
          <div class="tiny muted mt-sm">${m.selectable ? t('wm.select') : t('wm.notSelectable')}</div></div></div>`;
    }).join('')}</div>`;
}

async function renderReferrals() {
  const data = await api('/api/referrals');
  view.innerHTML = `
    ${pageHead(t('ref.title'), t('ref.lede'))}
    <div class="card accent">
      <span class="label tiny muted">${t('ref.yourCode')}</span>
      <div class="row between mt-sm" style="gap:10px">
        <span class="code" style="font-size:15px;padding:8px 12px">${esc(data.code)}</span>
        <button class="btn btn-sm btn-gold" data-action="copy" data-value="${esc(data.code)}">${icon('copy')}${t('ref.copy')}</button>
      </div>
      <div class="row between mt">
        <div class="stat"><span class="k">${t('ref.invited')}</span><span class="v">${data.invitedCount}</span></div>
        <div class="stat"><span class="k">${t('ref.rewarded')}</span><span class="v">${data.rewardedCount}</span></div>
      </div>
      <p class="tiny muted mt-sm">${esc(data.rule)}</p>
    </div>
    <div class="card mt">
      <div class="row between"><h3 style="margin:0">${t('ref.yourInvites')}</h3><span class="chip">${data.invited.length}</span></div>
      ${data.invited.length ? `<div class="list mt-sm">${data.invited.map((r) => `
        <div class="item"><span class="avatar">${esc(String(r.displayName || '?').trim().charAt(0))}</span>
          <div class="grow"><div class="title">${esc(r.displayName)}</div>
          <div class="sub">${t('ref.joined', { date: shortDate(r.joinedAt) })}</div></div>
          <span class="chip ${r.rewarded ? 'ok' : 'off'}">${r.rewarded ? t('chip.bonusPaid') : t('chip.pendingFirstTask')}</span></div>`).join('')}</div>`
        : emptyState('users', t('ref.empty'))}
    </div>`;
}

async function renderProfile() {
  const me = state.user || (await api('/api/auth/me')).user;
  view.innerHTML = `
    ${pageHead(t('profile.title'), t('profile.sub'))}
    <div class="card">
      <div class="row wrap" style="gap:12px">
        <span class="avatar" style="width:46px;height:46px;font-size:16px">${esc(String(me.displayName || '?').trim().charAt(0))}</span>
        <div class="grow" style="min-width:120px">
          <div class="title" style="font-size:16px">${esc(me.displayName)}</div>
          <div class="sub truncate">${esc(me.email)}</div>
        </div>
        <span class="chip ${me.emailVerified ? 'ok' : 'off'}">${me.emailVerified ? t('chip.live') : t('verify.pendingTitle')}</span>
      </div>
      <div class="divider"></div>
      <form id="profile-form" data-action="profile" class="mt">
        <div class="field"><label for="displayName">${t('field.displayName')}</label>
          <input id="displayName" name="displayName" value="${esc(me.displayName)}" /></div>
        <div class="field"><label for="country">${t('field.country')}</label>
          <input id="country" name="country" value="${esc(me.country || '')}" placeholder="${esc(t('field.countryPlaceholder'))}" />
          <span class="hint">${t('field.countryHint')}</span></div>
        <button class="btn btn-primary btn-block" type="submit">${t('profile.save')}</button>
      </form>
    </div>

    ${me.emailVerified ? '' : `<div class="card mt gold">
      <h3>${t('verify.pendingTitle')}</h3>
      <p class="small">${t('verify.pendingBody')}</p>
      <button class="btn btn-block mt-sm" data-action="verify-email-request">${t('verify.send')}</button>
    </div>`}

    <div class="card mt">
      <h3>${t('profile.changePassword')}</h3>
      <form id="password-form" data-action="password" class="mt-sm">
        <div class="field"><label for="currentPassword">${t('field.currentPassword')}</label>
          <input id="currentPassword" name="currentPassword" type="password" autocomplete="current-password" /></div>
        <div class="field"><label for="newPassword">${t('field.newPassword')}</label>
          <input id="newPassword" name="newPassword" type="password" autocomplete="new-password" /></div>
        <button class="btn btn-block" type="submit">${t('profile.updatePassword')}</button>
      </form>
      <p class="tiny muted mt-sm">${t('profile.passwordNote')}</p>
    </div>

    ${me.role === 'admin' ? `<div class="card mt gold">
      <h3>${t('profile.admin')}</h3><p class="small">${t('profile.adminNote')}</p>
      <a class="btn btn-gold btn-block" href="#/admin">${t('profile.openAdmin')}</a></div>` : ''}

    <div class="card mt">
      <h3>${t('profile.help')}</h3>
      <div class="list mt-sm">
        <a class="item" href="#/settings"><div><div class="title">${t('nav.settings')}</div>
          <div class="sub">${t('settings.language')}</div></div></a>
        <a class="item" href="#/faq"><div><div class="title">${t('nav.faq')}</div>
          <div class="sub">${t('faq.title')}</div></div></a>
        <a class="item" href="#/support"><div><div class="title">${t('nav.support')}</div>
          <div class="sub">${t('support.subtitle')}</div></div></a>
        <a class="item" href="#/policies"><div><div class="title">${t('nav.policies')}</div>
          <div class="sub">${t('policies.subtitle')}</div></div></a>
        <a class="item" href="#/notifications"><div><div class="title">${t('nav.notifications')}</div>
          <div class="sub">${t('notif.title')}</div></div></a>
      </div>
    </div>

    <div class="card mt">
      <h3>${t('profile.data')}</h3>
      <p class="small">${t('profile.dataNote')}</p>
      <button class="btn btn-block" data-action="export-data">${t('profile.dataButton')}</button>
    </div>

    <div class="card mt">
      <h3>${t('profile.session')}</h3>
      <p class="tiny muted">${t('profile.signedInAs', {
        email: me.email,
        mode: state.mode === 'preview' ? t('profile.previewSession') : t('profile.liveSession'),
      })}</p>
      <button class="btn btn-block" data-action="logout">${t('topbar.signOut')}</button>
    </div>`;
}

// Each panel names the capability it needs. The nav is drawn from the role the
// server reports, and the server refuses the route itself: this only decides
// what is worth showing, never what is allowed.
const ADMIN_PANELS = [
  { key: 'overview', capability: 'dashboard.read' },
  { key: 'users', capability: 'users.read' },
  { key: 'rewards', capability: 'ledger.read' },
  { key: 'tasks', capability: 'settings.read' },
  { key: 'withdrawals', capability: 'withdrawals.read' },
  { key: 'finance', capability: 'finance.read' },
  { key: 'providers', capability: 'providers.read' },
  { key: 'support', capability: 'support.read' },
  { key: 'roles', capability: 'roles.read' },
  { key: 'settings', capability: 'settings.read' },
  { key: 'policies', capability: 'policies.read' },
  { key: 'methods', capability: 'settings.read' },
  { key: 'mfa', capability: 'mfa.self' },
  { key: 'fraud', capability: 'fraud.read' },
  { key: 'audit', capability: 'audit.read' },
  { key: 'system', capability: 'audit.read' },
];

function adminCan(capability) {
  return Boolean(state.adminMe && state.adminMe.capabilities.includes(capability));
}

const ADMIN_ICONS = {
  overview: 'chart', users: 'users', rewards: 'nova', tasks: 'target', withdrawals: 'wallet',
  finance: 'bank', providers: 'globe', support: 'ticket', roles: 'shield', settings: 'settings',
  policies: 'file', methods: 'card', mfa: 'key', fraud: 'alert', audit: 'list', system: 'activity',
};

function adminNav(active) {
  const items = ADMIN_PANELS.filter((p) => adminCan(p.capability));
  return `<div class="admin-nav scroll-x">${items.map((p) => `
    <a class="chip ${active === p.key ? 'gold' : 'off'}" href="#/admin${p.key === 'overview' ? '' : `/${p.key}`}"${active === p.key ? ' aria-current="page"' : ''}>${icon(ADMIN_ICONS[p.key] || 'list', 'ico-sm')}${t(`admin.nav.${p.key}`)}</a>`).join('')}</div>`;
}

async function renderAdmin() {
  let me;
  try {
    me = await api('/api/admin/me');
  } catch (err) {
    view.innerHTML = `<div class="card"><h2>${t('admin.only.title')}</h2><p>${t('admin.only.body')}</p></div>`;
    return;
  }
  state.adminMe = me;
  const panel = location.hash.split('/')[2] || 'overview';
  const allowed = ADMIN_PANELS.filter((p) => adminCan(p.capability)).map((p) => p.key);
  const which = allowed.includes(panel) ? panel : allowed[0];
  const roleLabel = (me.roleLabel && me.roleLabel[LANG]) || me.role;
  view.innerHTML = `${pageHead(t('admin.title'), t('admin.lede'), `<span class="chip gold">${esc(roleLabel)}</span>`)}${adminNav(which)}<div id="admin-panel"></div>`;
  const target = el('admin-panel');
  const draw = (html) => { target.innerHTML = html; };
  if (which === 'overview') return adminOverview(draw);
  if (which === 'users') return adminUsers(draw);
  if (which === 'rewards') return adminRewards(draw);
  if (which === 'tasks') return adminTasks(draw);
  if (which === 'withdrawals') return adminWithdrawals(draw);
  if (which === 'finance') return adminFinance(draw);
  if (which === 'providers') return adminProviders(draw);
  if (which === 'support') return adminSupport(draw);
  if (which === 'roles') return adminRoles(draw);
  if (which === 'settings') return adminSettings(draw);
  if (which === 'policies') return adminPolicies(draw);
  if (which === 'methods') return adminMethods(draw);
  if (which === 'mfa') return adminMfa(draw);
  if (which === 'fraud') return adminFraud(draw);
  if (which === 'system') return adminSystem(draw);
  return adminAudit(draw);
}

/* Withdrawal methods. The six payout routes each have three states, and only an
 * admin moves one; the panel shows what is configured, what is missing, and what
 * a state change needs. It cannot pay anything. */
async function adminMethods(draw) {
  const data = await api('/api/admin/withdrawal-methods');
  const canWrite = adminCan('settings.write');
  const stateChip = (state) => `<span class="chip ${state === 'live' ? 'gold' : 'off'}">${esc(t(`admin.methods.state.${state}`))}</span>`;
  draw(`<div class="card">
    <h3>${t('admin.methods.title')}</h3>
    <p class="tiny muted">${t('admin.methods.note')}</p>
  </div>
  ${data.methods.map((m) => `<div class="card mt">
    <div class="row between">
      <div><div class="title">${esc(m.label)}</div>
        <div class="tiny muted">${esc(m.id)} · ${esc(m.kind)} · ${esc(m.currency)} · ${esc(m.countries || '*')}${m.networks ? ` · ${esc(m.networks)}` : ''}</div></div>
      ${stateChip(m.state)}
    </div>
    <div class="tiny muted mt-sm">${t('admin.methods.current', {
      fee: m.feePercentBp ?? '—', flat: m.feeFlatCents ?? '—', min: m.minCents ?? '—', max: m.maxCents ?? '—',
    })}</div>
    ${m.lastTestReference ? `<div class="tiny muted">${t('admin.methods.lastTest', { ref: m.lastTestReference, at: (m.lastTestedAt || '').slice(0, 10) })}</div>`
      : `<div class="tiny warn">${t('admin.methods.noTest')}</div>`}
    ${m.stateReason ? `<div class="tiny muted">${esc(m.stateReason)}</div>` : ''}
    ${canWrite ? `<form class="mt-sm" data-action="method-config" data-id="${esc(m.id)}">
      <div class="grid-2">
        <div class="field"><label for="fee-${esc(m.id)}">${t('admin.methods.feePercent')}</label>
          <input id="fee-${esc(m.id)}" name="feePercentBp" inputmode="numeric" value="${esc(m.feePercentBp ?? '')}" /></div>
        <div class="field"><label for="flat-${esc(m.id)}">${t('admin.methods.feeFlat')}</label>
          <input id="flat-${esc(m.id)}" name="feeFlatCents" inputmode="numeric" value="${esc(m.feeFlatCents ?? '')}" /></div>
        <div class="field"><label for="min-${esc(m.id)}">${t('admin.methods.min')}</label>
          <input id="min-${esc(m.id)}" name="minCents" inputmode="numeric" value="${esc(m.minCents ?? '')}" /></div>
        <div class="field"><label for="max-${esc(m.id)}">${t('admin.methods.max')}</label>
          <input id="max-${esc(m.id)}" name="maxCents" inputmode="numeric" value="${esc(m.maxCents ?? '')}" /></div>
      </div>
      <div class="field"><label for="instr-${esc(m.id)}">${t('admin.methods.instructions')}</label>
        <input id="instr-${esc(m.id)}" name="instructions" value="${esc(m.instructions || '')}" /></div>
      <button class="btn btn-primary btn-block" type="submit">${t('admin.methods.save')}</button>
    </form>
    <div class="row mt-sm" style="gap:8px;flex-wrap:wrap">
      ${['disabled', 'untested', 'live'].filter((x) => x !== m.state).map((x) => `
        <button class="btn btn-sm" data-action="method-state" data-id="${esc(m.id)}" data-state="${x}">${t('admin.methods.move', { state: t(`admin.methods.state.${x}`) })}</button>`).join('')}
    </div>` : ''}
  </div>`).join('')}`);
}

/* MFA. Enrolment shows the secret and the recovery codes exactly once; nothing
 * is enabled until the admin proves the authenticator works with a code. */
async function adminMfa(draw) {
  const status = await api('/api/admin/mfa/status');
  const roster = adminCan('mfa.read') ? await api('/api/admin/mfa/roster').catch(() => null) : null;
  const pending = state.mfaEnrolment;
  draw(`<div class="card">
    <h3>${t('admin.mfa.title')}</h3>
    <p class="tiny muted">${t('admin.mfa.note')}</p>
    <p class="small mt-sm">${status.enabled ? t('admin.mfa.on', { n: status.unusedRecoveryCodes }) : t('admin.mfa.off')}</p>
    ${!status.enabled && !pending ? `<button class="btn btn-primary btn-block mt-sm" data-action="mfa-enrol">${t('admin.mfa.start')}</button>` : ''}
    ${pending ? `<div class="card gold mt-sm">
      <p class="small">${t('admin.mfa.secret')}</p>
      <p class="mono">${esc(pending.secret)}</p>
      <p class="small mt-sm">${t('admin.mfa.openApp')}</p>
      <p class="tiny"><a class="mono" href="${esc(pending.otpauthUri)}">${esc(pending.otpauthUri)}</a></p>
      <p class="small mt-sm">${t('admin.mfa.codes')}</p>
      <p class="mono">${pending.recoveryCodes.map(esc).join(' · ')}</p>
      <form class="mt-sm" data-action="mfa-confirm">
        <div class="field"><label for="mfa-code">${t('admin.mfa.code')}</label>
          <input id="mfa-code" name="code" inputmode="numeric" autocomplete="one-time-code" /></div>
        <button class="btn btn-primary btn-block" type="submit">${t('admin.mfa.confirm')}</button>
      </form>
    </div>` : ''}
    ${status.enabled ? `<form class="mt-sm" data-action="mfa-disable">
      <div class="field"><label for="mfa-off-code">${t('admin.mfa.codeOrRecovery')}</label>
        <input id="mfa-off-code" name="code" autocomplete="one-time-code" /></div>
      <button class="btn btn-block" type="submit">${t('admin.mfa.disable')}</button>
    </form>` : ''}
  </div>
  ${roster ? `<div class="card mt">
    <h3>${t('admin.mfa.roster')}</h3>
    <p class="tiny muted">${t('admin.mfa.rosterNote', { n: roster.enrolled, total: roster.total })}</p>
    <div class="scroll-x mt-sm"><table class="table">
      <thead><tr><th>${t('th.user')}</th><th>${t('admin.roles.role')}</th><th>${t('admin.mfa.state')}</th><th>${t('admin.mfa.codesLeft')}</th></tr></thead>
      <tbody>${roster.admins.map((a) => `<tr>
        <td><div class="title">${esc(a.displayName)}</div><div class="tiny muted">${esc(a.email)}</div></td>
        <td>${esc(a.adminRole)}</td>
        <td>${a.mfaEnabled ? `<span class="chip gold">${t('admin.mfa.enabled')}</span>` : `<span class="chip off">${t('admin.mfa.notEnabled')}</span>`}</td>
        <td>${a.unusedRecoveryCodes}</td></tr>`).join('')}
      </tbody></table></div>
  </div>` : ''}`);
}

async function adminRoles(draw) {
  const data = await api('/api/admin/roles');
  const canWrite = adminCan('roles.write');
  const label = (r) => {
    const found = data.roles.find((x) => x.key === r);
    return found ? (found.label[LANG] || found.label.en) : r;
  };
  draw(`<div class="card">
    <h3>${t('admin.roles.title')}</h3>
    <p class="tiny muted">${t('admin.roles.note')}</p>
    <div class="scroll-x mt-sm"><table class="table">
      <thead><tr><th>${t('th.user')}</th><th>${t('admin.roles.role')}</th><th>${t('th.status')}</th><th>${t('admin.roles.since')}</th><th></th></tr></thead>
      <tbody>${data.admins.map((a) => `<tr>
        <td><div class="title">${esc(a.displayName)}</div><div class="tiny muted">${esc(a.email)}</div></td>
        <td>${canWrite && a.id !== (state.user && state.user.id)
          ? `<select class="input" data-action="set-admin-role" data-id="${esc(a.id)}">${data.roles.map((r) => `<option value="${esc(r.key)}" ${r.key === a.adminRole ? 'selected' : ''}>${esc(r.label[LANG] || r.label.en)}</option>`).join('')}</select>`
          : `<span class="chip off">${esc(label(a.adminRole))}</span>`}</td>
        <td>${esc(a.status)}</td>
        <td class="tiny muted">${esc((a.createdAt || '').slice(0, 10))}</td>
        <td>${canWrite && a.id !== (state.user && state.user.id)
          ? `<button class="btn btn-sm" data-action="revoke-admin" data-id="${esc(a.id)}">${t('admin.roles.revoke')}</button>`
          : ''}</td></tr>`).join('')}
      </tbody></table></div>
  </div>`);
}

/* A small SVG bar chart. No library, no network: the numbers come from the
 * server and the geometry is computed here, so it works offline and inside the
 * CSP (no inline event handlers, no external script). */
function barChart(rows, { key, label, tone = 'gold' } = {}) {
  // A chart of zeros is a flat line that says nothing: say it in words instead.
  if (!rows.length || rows.every((row) => !Number(row[key] || 0))) {
    return `<div class="empty">${icon('chart')}<div>${esc(t('chart.empty'))}</div></div>`;
  }
  if (!rows.length) return `<p class="tiny muted">${t('admin.chart.empty')}</p>`;
  const values = rows.map((r) => Number(r[key] || 0));
  const max = Math.max(...values, 1);
  const w = 100 / rows.length;
  const bars = rows.map((r, i) => {
    const v = Number(r[key] || 0);
    const h = max === 0 ? 0 : Math.max(2, Math.round((v / max) * 100));
    return `<div class="bar-col" title="${esc(r.bucket)}: ${money(v)}">
      <div class="bar ${tone}" style="height:${h}%"></div>
      <span class="bar-label">${esc(shortBucket(r.bucket))}</span>
    </div>`;
  }).join('');
  return `<div class="bars" role="img" aria-label="${esc(label)}">${bars}</div>`;
}

function shortBucket(bucket) {
  const text = String(bucket || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.slice(5);
  if (/^\d{4}-\d{2}$/.test(text)) return text.slice(2);
  return text;
}

function rangeTabs(active, action = 'admin-range') {
  const ranges = ['daily', 'weekly', 'monthly', 'yearly'];
  return `<div class="row scroll-x" style="gap:8px;flex-wrap:nowrap">${ranges.map((r) => `
    <button class="chip ${active === r ? 'gold' : 'off'}" data-action="${action}" data-range="${r}">${t(`admin.range.${r}`)}</button>`).join('')}</div>`;
}

async function adminOverview(draw) {
  const range = state.adminRange || 'daily';
  const [overview, tickets, alerts] = await Promise.all([
    api(`/api/admin/overview?range=${range}`),
    api('/api/admin/support/tickets?status=open').catch(() => ({ tickets: [] })),
    api('/api/admin/alerts').catch(() => ({ unread: 0, alerts: [] })),
  ]);
  state.adminAlerts = alerts;
  const m = overview.money;
  const u = overview.users;
  draw(`
    <div class="grid three">
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.users')}</span><span class="v">${u.total}</span></div>
        <div class="tiny muted">${t('admin.ov.activeUsers', { n: u.active })} · ${t('admin.ov.suspended', { n: u.suspended })}</div></div>
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.newUsers')}</span><span class="v">${u.newToday}</span></div>
        <div class="tiny muted">${t('admin.ov.newRange', { week: u.newWeek, month: u.newMonth })}</div></div>
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.withdrawable')}</span><span class="v">${moneyHtml(m.withdrawableCents)}</span></div>
        <div class="tiny muted">${t('admin.ov.pending', { amount: money(m.pendingCents) })}</div></div>
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.earned')}</span><span class="v">${moneyHtml(m.earnedCents)}</span></div>
        <div class="tiny muted">${t('admin.ov.confirmedRevenue', { amount: money(m.confirmedRevenueCents) })}</div></div>
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.paid')}</span><span class="v">${moneyHtml(m.paidCents)}</span></div>
        <div class="tiny muted">${t('admin.ov.fees', { amount: money(m.withdrawalFeesCents) })}</div></div>
      <div class="card"><div class="stat"><span class="k">${t('admin.ov.pendingWithdrawals')}</span><span class="v">${overview.withdrawals.pendingCount}</span></div>
        <div class="tiny muted">${money(overview.withdrawals.pendingCents)}</div></div>
    </div>

    ${alerts.unread ? `<div class="card mt" style="border-color:var(--gold)">
      <div class="row between" style="align-items:center;gap:12px;flex-wrap:wrap">
        <h3>${t('admin.alerts.title')} <span class="chip gold">${alerts.unread}</span></h3>
        <button class="btn btn-sm" data-action="admin-alerts-read">${t('admin.alerts.markRead')}</button>
      </div>
      <div class="scroll-x"><table class="table"><tbody>${alerts.alerts.filter((a) => !a.read_at).map((a) => `<tr>
        <td class="tiny muted">${esc((a.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td>${esc(a.title)}</td>
        <td class="tiny muted">${esc(a.body || '')}</td>
        <td><a class="btn btn-sm" href="${esc(a.link || '#/admin')}">${t('admin.alerts.open')}</a></td></tr>`).join('')}</tbody></table></div>
    </div>` : ''}

    <div class="card mt">
      <div class="row between" style="align-items:center;gap:12px;flex-wrap:wrap">
        <h3>${t('admin.ov.position')}</h3>
        <span class="chip ${m.funded ? 'on' : 'gold'}">${m.funded ? t('admin.ov.funded') : t('admin.ov.shortfall', { amount: money(m.shortfallCents) })}</span>
      </div>
      <div class="grid three mt-sm">
        <div class="stat"><span class="k">${t('admin.ov.liabilities')}</span><span class="v">${moneyHtml(m.liabilitiesCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.ov.reserve')}</span><span class="v">${moneyHtml(m.reserveCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.ov.collected')}</span><span class="v">${moneyHtml(m.collectedCents)}</span></div>
      </div>
      <p class="tiny muted mt-sm">${t('admin.ov.positionNote')}</p>
    </div>

    <div class="card mt">
      <div class="row between" style="align-items:center;gap:12px;flex-wrap:wrap">
        <h3>${t('admin.ov.charts')}</h3>${rangeTabs(range)}
      </div>
      <div class="mt-sm">
        <div class="tiny muted">${t('admin.ov.earnedChart')}</div>
        ${barChart(overview.series, { key: 'earnedCents', label: t('admin.ov.earnedChart') })}
      </div>
      <div class="mt">
        <div class="tiny muted">${t('admin.ov.usersChart')}</div>
        ${barChart(overview.series, { key: 'newUsers', label: t('admin.ov.usersChart'), tone: 'purple' })}
      </div>
      <div class="mt">
        <div class="tiny muted">${t('admin.ov.paidChart')}</div>
        ${barChart(overview.series, { key: 'paidCents', label: t('admin.ov.paidChart'), tone: 'green' })}
      </div>
    </div>

    <div class="card mt">
      <h3>${t('admin.support.title')}</h3>
      <div class="tiny muted">${(tickets.tickets || []).length}</div>
      <a class="btn btn-sm mt-sm" href="#/admin/support">${t('admin.nav.support')}</a>
    </div>`);
}

async function adminUsers(draw) {
  const focusId = location.hash.split('/')[3];
  if (focusId) return adminUserProfile(draw, focusId);
  const f = state.adminUserFilters || { search: '', status: '', role: '', country: '', sort: 'newest', offset: 0 };
  const qs = new URLSearchParams({ limit: '25' });
  for (const [key, value] of Object.entries(f)) if (value) qs.set(key, value);
  const data = await api(`/api/admin/users?${qs.toString()}`);
  const canWrite = adminCan('users.write');
  const countries = data.countries || [];
  draw(`
    <div class="card">
      <form data-action="admin-users-filter" class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="flex:2 1 220px"><label for="au-search">${t('admin.users.search')}</label>
          <input id="au-search" name="search" value="${esc(f.search)}" placeholder="${esc(t('admin.users.searchPlaceholder'))}" /></div>
        <div class="field"><label for="au-status">${t('admin.users.status')}</label>
          <select id="au-status" name="status" class="input">
            <option value="">${t('admin.users.any')}</option>
            <option value="active" ${f.status === 'active' ? 'selected' : ''}>${t('admin.users.active')}</option>
            <option value="suspended" ${f.status === 'suspended' ? 'selected' : ''}>${t('admin.users.suspended')}</option>
          </select></div>
        <div class="field"><label for="au-role">${t('th.role')}</label>
          <select id="au-role" name="role" class="input">
            <option value="">${t('admin.users.any')}</option>
            <option value="user" ${f.role === 'user' ? 'selected' : ''}>${t('admin.users.plainUser')}</option>
            <option value="admin" ${f.role === 'admin' ? 'selected' : ''}>${t('admin.users.admin')}</option>
          </select></div>
        <div class="field"><label for="au-country">${t('admin.users.country')}</label>
          <select id="au-country" name="country" class="input">
            <option value="">${t('admin.users.any')}</option>
            ${countries.map((c) => `<option value="${esc(c)}" ${f.country === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select></div>
        <div class="field"><label for="au-sort">${t('admin.users.sort')}</label>
          <select id="au-sort" name="sort" class="input">
            ${['newest', 'oldest', 'email', 'balance'].map((k) => `<option value="${k}" ${f.sort === k ? 'selected' : ''}>${t(`admin.users.sort.${k}`)}</option>`).join('')}
          </select></div>
        <button class="btn btn-gold" type="submit">${t('admin.users.apply')}</button>
      </form>
      <p class="tiny muted mt-sm">${t('admin.users.count', { n: data.total, shown: data.users.length })}</p>
    </div>

    <div class="card mt"><div class="scroll-x"><table class="table">
      <thead><tr><th>${t('th.user')}</th><th>${t('th.role')}</th><th>${t('th.status')}</th>
        <th>${t('admin.users.available')}</th><th>${t('admin.users.earned')}</th><th>${t('th.risk')}</th><th>${t('admin.users.joined')}</th><th></th></tr></thead>
      <tbody>${data.users.map((u) => `
        <tr><td><a href="#/admin/users/${esc(u.id)}"><div class="title">${esc(u.displayName)}</div>
          <div class="tiny muted">${esc(u.email)}</div></a></td>
          <td>${u.adminRole ? `<span class="chip gold">${esc(u.adminRole)}</span>` : esc(u.role)}</td>
          <td><span class="chip ${u.status === 'active' ? 'on' : 'off'}">${esc(u.status)}</span></td>
          <td>${moneyHtml(u.balances.availableCents)}</td>
          <td>${moneyHtml(u.balances.earnedCents)}</td>
          <td>${u.riskScore}</td>
          <td class="tiny muted">${esc((u.createdAt || '').slice(0, 10))}</td>
          <td class="row" style="gap:6px;flex-wrap:nowrap">
            <a class="btn btn-sm" href="#/admin/users/${esc(u.id)}">${t('admin.users.open')}</a>
            ${canWrite ? (u.status === 'active'
              ? `<button class="btn btn-sm" data-action="suspend" data-id="${esc(u.id)}">${t('admin.suspend')}</button>`
              : `<button class="btn btn-sm btn-gold" data-action="activate" data-id="${esc(u.id)}">${t('admin.activate')}</button>`) : ''}
          </td></tr>`).join('')}
      </tbody></table></div>
      ${data.total > data.users.length ? `<div class="row between mt-sm">
        <button class="btn btn-sm" data-action="admin-users-page" data-offset="${Math.max(0, f.offset - 25)}" ${f.offset === 0 ? 'disabled' : ''}>${t('admin.prev')}</button>
        <span class="tiny muted">${f.offset + 1}–${f.offset + data.users.length} / ${data.total}</span>
        <button class="btn btn-sm" data-action="admin-users-page" data-offset="${f.offset + 25}" ${f.offset + 25 >= data.total ? 'disabled' : ''}>${t('admin.next')}</button>
      </div>` : ''}
    </div>`);
}

async function adminUserProfile(draw, userId) {
  const p = await api(`/api/admin/users/${encodeURIComponent(userId)}`);
  const u = p.user;
  const b = p.balances;
  const canWrite = adminCan('users.write');
  draw(`
    <div class="card">
      <div class="row between" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <a class="tiny muted" href="#/admin/users">← ${t('admin.users.back')}</a>
          <h3 class="mt-sm">${esc(u.displayName)}</h3>
          <div class="tiny muted">${esc(u.email)} · ${esc(u.country || '—')} · ${t('admin.users.joined')} ${esc((u.createdAt || '').slice(0, 10))}</div>
        </div>
        <div class="row" style="gap:8px">
          <span class="chip ${u.status === 'active' ? 'on' : 'off'}">${esc(u.status)}</span>
          ${canWrite ? (u.status === 'active'
            ? `<button class="btn btn-sm" data-action="suspend" data-id="${esc(u.id)}">${t('admin.suspend')}</button>`
            : `<button class="btn btn-sm btn-gold" data-action="activate" data-id="${esc(u.id)}">${t('admin.activate')}</button>`) : ''}
        </div>
      </div>
      <div class="grid three mt">
        <div class="stat"><span class="k">${t('admin.users.available')}</span><span class="v">${moneyHtml(b.availableCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.users.pending')}</span><span class="v">${moneyHtml(b.pendingCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.users.reserved')}</span><span class="v">${moneyHtml(b.reservedCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.users.paid')}</span><span class="v">${moneyHtml(b.paidCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.users.earned')}</span><span class="v">${moneyHtml(b.earnedCents)}</span></div>
        <div class="stat"><span class="k">${t('th.risk')}</span><span class="v">${u.riskScore}</span></div>
      </div>
      <p class="tiny muted mt-sm">${t('admin.users.counts', { c: p.counts.completions, r: p.counts.referrals, tk: p.counts.tickets })}</p>
    </div>

    <div class="card mt"><h3>${t('admin.users.entries')}</h3>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>${t('admin.when')}</th><th>${t('admin.kind')}</th><th>${t('admin.amount')}</th><th>${t('admin.memo')}</th></tr></thead>
        <tbody>${p.entries.length ? p.entries.map((e) => `<tr>
          <td class="tiny muted">${esc((e.created_at || '').replace('T', ' ').slice(0, 16))}</td>
          <td>${esc(e.kind)}</td><td>${moneyHtml(e.amount_cents)}</td><td class="tiny muted">${esc(e.memo || '—')}</td></tr>`).join('')
          : `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
      </table></div></div>

    <div class="card mt"><h3>${t('admin.users.withdrawals')}</h3>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>${t('admin.when')}</th><th>${t('admin.amount')}</th><th>${t('admin.method')}</th><th>${t('th.status')}</th></tr></thead>
        <tbody>${p.withdrawals.length ? p.withdrawals.map((w) => `<tr>
          <td class="tiny muted">${esc((w.created_at || '').slice(0, 10))}</td><td>${moneyHtml(w.amount_cents)}</td>
          <td>${esc(w.method)}</td><td>${esc(w.status)}</td></tr>`).join('')
          : `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
      </table></div></div>

    <div class="card mt"><h3>${t('admin.users.referrals')} (${p.referrals.count})</h3>
      <div class="tiny muted">${t('admin.users.referralsRewarded', { n: p.referrals.rewarded })}</div>
      ${p.referrals.users.length ? `<div class="scroll-x mt-sm"><table class="table"><tbody>${p.referrals.users.map((r) => `<tr>
        <td>${esc(r.display_name)}</td><td class="tiny muted">${esc((r.created_at || '').slice(0, 10))}</td>
        <td class="tiny muted">${r.referral_rewarded_at ? t('admin.users.rewarded') : t('admin.users.notRewarded')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>

    <div class="card mt"><h3>${t('admin.users.activity')}</h3>
      ${p.activity.length ? `<div class="scroll-x"><table class="table"><tbody>${p.activity.map((a) => `<tr>
        <td class="tiny muted">${esc((a.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td>${esc(a.kind)}</td><td><span class="chip ${a.severity === 'info' ? 'off' : 'gold'}">${esc(a.severity)}</span></td>
        <td class="tiny muted">${esc(String(a.details || '').slice(0, 80))}</td></tr>`).join('')}</tbody></table></div>`
        : `<p class="tiny muted">${t('admin.empty')}</p>`}
    </div>`);
}

async function adminRewards(draw) {
  const data = await api('/api/admin/ledger?limit=100');
  draw(`<div class="section-title"><h2>${t('admin.rewards.title')}</h2><span class="chip">${data.entries.length}</span></div>
    <div class="card"><div class="scroll-x"><table class="table">
      <thead><tr><th>${t('th.when')}</th><th>${t('th.user')}</th><th>${t('th.action')}</th><th>${t('th.balance')}</th><th></th></tr></thead>
      <tbody>${data.entries.map((e) => `
        <tr><td class="tiny">${shortDate(e.createdAt)}</td>
          <td class="tiny">${esc(e.email || e.userId)}</td>
          <td>${esc(kindLabel(e.kind))}<div class="tiny muted" dir="auto">${esc(e.memo || '')}</div></td>
          <td class="${e.amountCents > 0 ? 'amount-pos' : 'amount-neg'} nowrap">${e.amountCents > 0 ? '+' : ''}${moneyHtml(e.amountCents)}</td>
          <td>${['task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward'].includes(e.kind)
            ? `<button class="btn btn-sm" data-action="reverse-entry" data-id="${esc(e.id)}">${t('admin.rewards.reverse')}</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div></div>`);
}

async function adminSystem(draw) {
  const data = await api('/api/admin/system');
  const countKeys = Object.keys(data.counts);
  draw(`
    <p class="small">${t('admin.sys.lede')}</p>
    <div class="card mt">
      <h3>${t('admin.sys.purgeTitle')}</h3>
      <p class="small">${t('admin.sys.purgeBody')}</p>
      <button class="btn btn-block mt-sm" data-action="purge-test-accounts">${t('admin.sys.purgeAction')}</button>
    </div>
    <div class="grid two mt">
      <div class="card">
        <h3>${t('admin.sys.schema')}</h3>
        <p class="tiny muted">${t('admin.sys.schemaNote', { n: data.migrations.length })}</p>
        <div class="tiny mt-sm">${data.migrations.map((m) => `#${m.version} · ${esc(String(m.appliedAt).slice(0, 10))}`).join(' · ')}</div>
      </div>
      <div class="card">
        <h3>${t('admin.sys.flags')}</h3>
        <div class="list mt-sm">
          <div class="item"><div><div class="title">${t('admin.sys.withdrawals')}</div></div>
            <span class="chip ${data.withdrawalsEnabled ? 'ok' : 'off'}">${data.withdrawalsEnabled ? t('admin.sys.on') : t('admin.sys.off')}</span></div>
          <div class="item"><div><div class="title">${t('admin.sys.min')}</div></div>
            <span class="chip">${money(data.settings.minWithdrawalCents)}</span></div>
          <div class="item"><div><div class="title">${t('admin.sys.fee')}</div></div>
            <span class="chip">${(data.settings.withdrawalFeeBp / 100).toFixed(2)}%</span></div>
          <div class="item"><div><div class="title">${t('admin.sys.hold')}</div></div>
            <span class="chip">${data.settings.rewardHoldDays} ${t('admin.sys.days')}</span></div>
          <div class="item"><div><div class="title">${t('admin.sys.fx')}</div></div>
            <span class="chip">${Number(data.settings.fxEgpPerUsd).toFixed(2)} EGP · ${esc(data.settings.fxSource || '')}</span></div>
        </div>
      </div>
    </div>
    <div class="card mt">
      <h3>${t('admin.sys.counts')}</h3>
      <div class="grid two mt-sm">
        ${countKeys.map((key) => `<div class="row between"><span class="small muted">${esc(key)}</span><span class="small">${data.counts[key].toLocaleString('en-US')}</span></div>`).join('')}
      </div>
    </div>
    <div class="card mt">
      <h3>${t('admin.sys.providers')}</h3>
      <div class="list mt-sm">
        ${data.providers.map((p) => `<div class="item"><div><div class="title">${esc(p.key)}</div>
          <div class="sub">${esc(p.status)}</div></div>
          <span class="chip ${p.canCredit ? 'ok' : 'off'}">${p.canCredit ? t('admin.prov.crediting') : t('admin.prov.notCrediting')}</span></div>`).join('')}
      </div>
    </div>
    <p class="tiny muted mt-sm">${data.lastAudit
      ? t('admin.sys.lastAudit', { action: data.lastAudit.action, at: String(data.lastAudit.at).slice(0, 19).replace('T', ' ') })
      : t('admin.sys.noAudit')}</p>`);
}

async function adminTasks(draw) {
  const data = await api('/api/admin/tasks');
  const canWrite = adminCan('settings.write');
  draw(`
    <p class="small">${t('admin.tasks.lede')}</p>
    <div class="card mt">
      <div class="list">
        ${data.tasks.map((task) => `
          <div class="item">
            <div>
              <div class="row wrap" style="gap:8px;align-items:center">
                <span class="title">${esc(task.title)}</span>
                <span class="chip ${task.status === 'active' ? 'ok' : 'off'}">${task.status === 'active' ? t('admin.tasks.active') : t('admin.tasks.paused')}</span>
                ${task.provider ? `<span class="chip off">${t('admin.tasks.provider', { p: task.provider })}</span>` : `<span class="chip ok">${t('admin.tasks.server')}</span>`}
              </div>
              <div class="sub">${esc(task.description || '')}</div>
              <div class="tiny muted mt-sm">${t('admin.tasks.meta', {
                reward: money(task.rewardCents), done: task.completions, paid: money(task.paidCents),
              })}</div>
            </div>
            <div class="nowrap">
              ${canWrite ? `<button class="btn btn-sm" data-action="admin-task-description"
                data-id="${esc(task.id)}" data-title="${esc(task.title)}"
                data-description="${esc(task.description || '')}" data-description-ar="${esc(task.descriptionAr || '')}">
                ${t('admin.tasks.descriptionEdit')}</button>
              <button class="btn btn-sm" data-action="admin-task-reward"
                data-id="${esc(task.id)}" data-reward="${task.rewardCents}" data-title="${esc(task.title)}">
                ${t('admin.tasks.rewardEdit')}</button>
              <button class="btn btn-sm" data-action="admin-task-status"
                data-id="${esc(task.id)}" data-status="${task.status === 'active' ? 'paused' : 'active'}">
                ${task.status === 'active' ? t('admin.tasks.pause') : t('admin.tasks.resume')}</button>` : ''}
            </div>
          </div>`).join('')}
      </div>
    </div>
    <p class="tiny muted mt-sm">${t('admin.tasks.rewardNote')}</p>`);
}

async function adminWithdrawals(draw) {
  const focusId = location.hash.split('/')[3];
  if (focusId) return adminWithdrawalDetail(draw, focusId);
  const f = state.adminWithdrawalFilters || { status: '', search: '' };
  const qs = new URLSearchParams({ limit: '50' });
  if (f.status) qs.set('status', f.status);
  if (f.search) qs.set('search', f.search);
  const data = await api(`/api/admin/withdrawals?${qs.toString()}`);
  const totals = data.totals || {};
  const statuses = ['requested', 'approved', 'paid', 'rejected', 'cancelled'];
  draw(`
    <div class="card">
      ${data.enabled ? '' : `<div class="card" style="border-color:#a35"><p class="tiny">${t('admin.wd.disabled')}</p></div>`}
      <form data-action="admin-wd-filter" class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="flex:2 1 220px"><label for="aw-search">${t('admin.users.search')}</label>
          <input id="aw-search" name="search" value="${esc(f.search)}" placeholder="${esc(t('admin.wd.searchPlaceholder'))}" /></div>
        <div class="field"><label for="aw-status">${t('th.status')}</label>
          <select id="aw-status" name="status" class="input">
            <option value="">${t('admin.users.any')}</option>
            ${statuses.map((st) => `<option value="${st}" ${f.status === st ? 'selected' : ''}>${t(`admin.wd.status.${st}`)} (${(totals[st] || {}).count || 0})</option>`).join('')}
          </select></div>
        <button class="btn btn-gold" type="submit">${t('admin.users.apply')}</button>
      </form>
      <div class="row mt-sm" style="gap:8px;flex-wrap:wrap">
        ${statuses.map((st) => `<span class="chip off">${t(`admin.wd.status.${st}`)}: ${(totals[st] || {}).count || 0} · ${money((totals[st] || {}).cents || 0)}</span>`).join('')}
      </div>
    </div>

    <div class="card mt"><div class="scroll-x"><table class="table">
      <thead><tr><th>${t('admin.when')}</th><th>${t('th.user')}</th><th>${t('admin.amount')}</th><th>${t('admin.method')}</th>
        <th>${t('admin.wd.due')}</th><th>${t('th.status')}</th><th>${t('admin.wd.reference')}</th><th></th></tr></thead>
      <tbody>${data.withdrawals.length ? data.withdrawals.map((w) => `<tr>
        <td class="tiny muted">${esc((w.created_at || '').slice(0, 10))}</td>
        <td><div class="title">${esc(w.user_name || '')}</div><div class="tiny muted">${esc(w.user_email || '')}</div></td>
        <td>${moneyHtml(w.amount_cents)}<div class="tiny muted">${t('admin.wd.net', { amount: money(w.net_cents == null ? w.amount_cents : w.net_cents) })}</div></td>
        <td>${esc(w.method)}${w.network ? `<div class="tiny muted">${esc(w.network)}</div>` : ''}</td>
        <td class="tiny muted">${esc((w.due_at || '—').slice(0, 10))}</td>
        <td><span class="chip ${w.status === 'paid' ? 'on' : w.status === 'rejected' ? 'off' : 'gold'}">${esc(w.status)}</span></td>
        <td class="tiny muted">${esc(w.paid_reference || '—')}</td>
        <td><a class="btn btn-sm" href="#/admin/withdrawals/${esc(w.id)}">${t('admin.wd.review')}</a></td></tr>`).join('')
        : `<tr><td colspan="8" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
    </table></div></div>`);
}

async function adminWithdrawalDetail(draw, id) {
  const d = await api(`/api/admin/withdrawals/${encodeURIComponent(id)}`);
  const w = d.request;
  const canDecide = adminCan('withdrawals.decide');
  const canPay = adminCan('withdrawals.pay');
  const net = w.net_cents == null ? w.amount_cents : w.net_cents;
  draw(`
    <div class="card">
      <a class="tiny muted" href="#/admin/withdrawals">← ${t('admin.wd.back')}</a>
      <div class="row between mt-sm" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div><h3>${moneyHtml(w.amount_cents)}</h3>
          <div class="tiny muted">${esc(w.user_name || '')} · ${esc(w.user_email || '')} · ${esc(w.method)}${w.network ? ` · ${esc(w.network)}` : ''}</div></div>
        <span class="chip ${w.status === 'paid' ? 'on' : w.status === 'rejected' ? 'off' : 'gold'}">${esc(w.status)}</span>
      </div>
      <div class="grid three mt">
        <div class="stat"><span class="k">${t('admin.wd.fee')}</span><span class="v">${moneyHtml(w.fee_cents || 0)}</span></div>
        <div class="stat"><span class="k">${t('admin.wd.netLabel')}</span><span class="v">${moneyHtml(net)}</span></div>
        <div class="stat"><span class="k">${t('admin.wd.due')}</span><span class="v">${esc((w.due_at || '—').slice(0, 10))}</span></div>
      </div>
      <p class="tiny muted mt-sm" dir="ltr">${esc(w.destination || '')}</p>
      <p class="tiny muted">${t('admin.wd.noAuto')}</p>
    </div>

    ${canDecide && ['requested'].includes(w.status) ? `<div class="card mt">
      <h3>${t('admin.wd.decide')}</h3>
      <form data-action="admin-wd-decision" data-id="${esc(w.id)}">
        <div class="field"><label for="wd-note">${t('admin.wd.note')}</label>
          <input id="wd-note" name="note" required placeholder="${esc(t('admin.wd.notePlaceholder'))}" /></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-gold" type="submit" name="decision" value="approve">${t('admin.wd.approve')}</button>
          <button class="btn" type="submit" name="decision" value="reject">${t('admin.wd.reject')}</button>
        </div>
      </form></div>` : ''}

    ${canPay && ['approved'].includes(w.status) ? `<div class="card mt">
      <h3>${t('admin.wd.record')}</h3>
      <p class="tiny muted">${t('admin.wd.recordNote')}</p>
      <form data-action="admin-wd-payment" data-id="${esc(w.id)}">
        <div class="field"><label for="wd-ref">${t('admin.wd.reference')}</label>
          <input id="wd-ref" name="providerRef" required placeholder="${esc(t('admin.wd.referencePlaceholder'))}" /></div>
        ${w.network ? `<div class="field"><label for="wd-network">${t('admin.wd.network')}</label>
          <input id="wd-network" name="network" required placeholder="${esc(w.network)}" /></div>` : ''}
        <div class="field"><label for="wd-proof-type">${t('admin.wd.proofType')}</label>
          <input id="wd-proof-type" name="proofType" required placeholder="txid / receipt" /></div>
        <div class="field"><label for="wd-proof">${t('admin.wd.proof')}</label>
          <input id="wd-proof" name="proofRef" required placeholder="${esc(t('admin.wd.proofPlaceholder'))}" /></div>
        <div class="field"><label for="wd-pay-note">${t('admin.wd.note')}</label>
          <input id="wd-pay-note" name="note" /></div>
        <button class="btn btn-gold" type="submit">${t('admin.wd.recordButton')}</button>
      </form></div>` : ''}

    <div class="card mt"><h3>${t('admin.users.entries')}</h3>
      ${d.entries.length ? `<div class="scroll-x"><table class="table"><tbody>${d.entries.map((e) => `<tr>
        <td class="tiny muted">${esc((e.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td>${esc(e.kind)}</td><td>${moneyHtml(e.amount_cents)}</td><td class="tiny muted">${esc(e.memo || '—')}</td></tr>`).join('')}</tbody></table></div>`
        : `<p class="tiny muted">${t('admin.empty')}</p>`}</div>

    ${d.payment ? `<div class="card mt"><h3>${t('admin.wd.paymentProof')}</h3>
      <p class="tiny muted">${t('admin.wd.reference')}: <span dir="ltr">${esc(d.payment.provider_ref || '')}</span></p>
      <p class="tiny muted">${esc(d.payment.proof_type || '')} ${esc(d.payment.proof_ref || '')}</p>
      <p class="tiny muted">${esc((d.payment.created_at || '').replace('T', ' ').slice(0, 16))}</p></div>` : ''}`);
}

async function adminSupport(draw) {
  const focusId = location.hash.split('/')[3];
  const [overview, report] = await Promise.all([
    api('/api/admin/support/overview'),
    api('/api/admin/notifications/report').catch(() => ({ batches: [], totals: { total: 0, read: 0 } })),
  ]);
  const canWrite = adminCan('support.write');
  if (focusId) return adminTicket(draw, focusId);
  draw(`
    <div class="card">
      <h3>${t('admin.sup.queue')}</h3>
      <div class="row mt-sm" style="gap:8px;flex-wrap:wrap">
        ${['open', 'awaiting_user', 'resolved', 'closed'].map((st) => `<span class="chip ${st === 'open' ? 'gold' : 'off'}">${t(`admin.sup.status.${st}`)}: ${(overview.counts || {})[st] || 0}</span>`).join('')}
      </div>
    </div>

    <div class="card mt"><div class="scroll-x"><table class="table">
      <thead><tr><th>${t('admin.sup.reference')}</th><th>${t('th.user')}</th><th>${t('admin.sup.subject')}</th>
        <th>${t('th.status')}</th><th>${t('admin.sup.messages')}</th><th>${t('admin.sup.updated')}</th><th></th></tr></thead>
      <tbody>${overview.tickets.length ? overview.tickets.map((tk) => `<tr>
        <td class="tiny muted">${esc(tk.reference)}</td>
        <td><div class="title">${esc(tk.user_name || '')}</div><div class="tiny muted">${esc(tk.user_email || '')}</div></td>
        <td>${esc(tk.subject)}<div class="tiny muted">${esc(tk.category)}</div></td>
        <td><span class="chip ${tk.status === 'open' ? 'gold' : tk.status === 'closed' ? 'off' : 'on'}">${t(`admin.sup.status.${tk.status}`)}</span></td>
        <td>${tk.messages}</td>
        <td class="tiny muted">${esc((tk.updated_at || '').slice(0, 10))}</td>
        <td><a class="btn btn-sm" href="#/admin/support/${esc(tk.id)}">${t('admin.sup.open')}</a></td></tr>`).join('')
        : `<tr><td colspan="7" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
    </table></div></div>

    ${canWrite ? `<div class="card mt">
      <h3>${t('admin.sup.send')}</h3>
      <p class="tiny muted">${t('admin.sup.sendNote')}</p>
      <form data-action="admin-notify" class="mt-sm">
        <div class="field"><label for="nt-audience">${t('admin.sup.audience')}</label>
          <select id="nt-audience" name="audience">
            <option value="user">${t('admin.sup.audienceUser')}</option>
            <option value="country">${t('admin.sup.audienceCountry')}</option>
            <option value="all">${t('admin.sup.audienceAll')}</option>
          </select></div>
        <div class="field"><label for="nt-user">${t('admin.sup.userId')}</label><input id="nt-user" name="userId" placeholder="usr_…" /></div>
        <div class="field"><label for="nt-country">${t('admin.users.country')}</label><input id="nt-country" name="country" placeholder="EG" /></div>
        <div class="field"><label for="nt-title">${t('admin.sup.title')}</label><input id="nt-title" name="title" required /></div>
        <div class="field"><label for="nt-body">${t('admin.sup.body')}</label><input id="nt-body" name="body" /></div>
        <div class="field"><label for="nt-link">${t('admin.sup.link')}</label><input id="nt-link" name="link" placeholder="#/wallet" /></div>
        <button class="btn btn-gold" type="submit">${t('admin.sup.sendButton')}</button>
      </form></div>` : ''}

    <div class="card mt"><h3>${t('admin.sup.sent')}</h3>
      <div class="tiny muted">${t('admin.sup.sentTotals', { total: report.totals.total, read: report.totals.read })}</div>
      <div class="scroll-x mt-sm"><table class="table"><thead><tr><th>${t('admin.when')}</th><th>${t('admin.sup.title')}</th>
        <th>${t('admin.sup.recipients')}</th><th>${t('admin.sup.read')}</th></tr></thead>
        <tbody>${report.batches.length ? report.batches.map((b) => `<tr>
          <td class="tiny muted">${esc((b.createdAt || '').replace('T', ' ').slice(0, 16))}</td>
          <td>${esc(b.title)}<div class="tiny muted">${esc(b.kind)}</div></td>
          <td>${b.recipients}</td><td>${b.read}</td></tr>`).join('')
          : `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody></table></div></div>`);
}

async function adminTicket(draw, ticketId) {
  const data = await api(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}`);
  const tk = data.ticket;
  const canWrite = adminCan('support.write');
  draw(`
    <div class="card">
      <a class="tiny muted" href="#/admin/support">← ${t('admin.sup.back')}</a>
      <div class="row between mt-sm" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div><h3>${esc(tk.subject)}</h3><div class="tiny muted">${esc(tk.reference || '')} · ${esc(tk.category || '')}</div></div>
        <span class="chip gold">${t(`admin.sup.status.${tk.status}`)}</span>
      </div>
      <div class="mt">
        ${(data.messages || []).map((m) => `<div class="card" style="margin-bottom:8px">
          <div class="tiny muted">${esc(m.author_role)} · ${esc((m.created_at || '').replace('T', ' ').slice(0, 16))}</div>
          <p class="small">${esc(m.body)}</p></div>`).join('')}
      </div>
      ${canWrite ? `<form data-action="admin-ticket-reply" data-id="${esc(ticketId)}" class="mt">
        <div class="field"><label for="tk-reply">${t('admin.sup.reply')}</label>
          <textarea id="tk-reply" name="message" rows="3"></textarea></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-gold" type="submit" name="status" value="awaiting_user">${t('admin.sup.reply')}</button>
          <button class="btn" type="submit" name="status" value="resolved">${t('admin.sup.resolve')}</button>
          <button class="btn" type="submit" name="status" value="closed">${t('admin.sup.close')}</button>
        </div></form>` : ''}
    </div>`);
}

async function adminFinance(draw) {
  const range = state.adminFinanceRange || 'daily';
  const [f, report] = await Promise.all([
    api('/api/admin/finance'),
    api(`/api/admin/finance/report?range=${range}`),
  ]);
  const canWrite = adminCan('finance.write');
  const st = report.states;
  const stateCards = [
    ['earned', st.earnedCents],
    ['confirmed', st.confirmedRevenueCents],
    ['available', st.availableCents],
    ['collected', st.collectedCents],
    ['paid', st.paidCents],
  ];
  draw(`
    <div class="card">
      <h3>${t('admin.fin.states')}</h3>
      <p class="tiny muted">${t('admin.fin.statesNote')}</p>
      <div class="grid three mt-sm">
        ${stateCards.map(([key, cents]) => `<div class="stat">
          <span class="k">${t(`admin.fin.state.${key}`)}</span><span class="v">${moneyHtml(cents)}</span>
          <div class="tiny muted">${t(`admin.fin.state.${key}.note`)}</div></div>`).join('')}
      </div>
    </div>

    <div class="grid two mt">
      <div class="card"><h3>${t('admin.fin.revenue')}</h3>
        <div class="stat mt-sm"><span class="k">${t('admin.fin.totalConfirmed')}</span><span class="v">${moneyHtml(report.revenue.totalConfirmedCents)}</span></div>
        <div class="tiny muted">${t('admin.fin.providerConfirmed')}: ${money(report.revenue.providerConfirmedCents)}</div>
        <div class="tiny muted">${t('admin.fin.platformFees')}: ${money(report.revenue.platformFeesCents)}</div>
        <div class="tiny muted">${t('admin.fin.providerPending')}: ${money(report.revenue.providerPendingCents)}</div>
        <p class="tiny muted mt-sm">${t('admin.fin.basis', { basis: report.revenue.basis })}</p></div>
      <div class="card"><h3>${t('admin.fin.expense')}</h3>
        <div class="stat mt-sm"><span class="k">${t('admin.fin.rewardsIssued')}</span><span class="v">${moneyHtml(report.expense.rewardsIssuedCents)}</span></div>
        <div class="tiny muted">${t('admin.fin.payouts')}: ${money(report.expense.payoutsRecordedCents)}</div>
        <p class="tiny muted mt-sm">${t('admin.fin.payoutNote')}</p></div>
    </div>

    <div class="card mt">
      <div class="row between" style="align-items:center;gap:12px;flex-wrap:wrap">
        <h3>${t('admin.fin.reports')}</h3>${rangeTabs(range, 'admin-fin-range')}
      </div>
      <div class="mt-sm"><div class="tiny muted">${t('admin.fin.revenueChart')}</div>
        ${barChart(report.series, { key: 'revenueCents', label: t('admin.fin.revenueChart'), tone: 'green' })}</div>
      <div class="mt"><div class="tiny muted">${t('admin.fin.expenseChart')}</div>
        ${barChart(report.series, { key: 'expenseCents', label: t('admin.fin.expenseChart') })}</div>
    </div>

    <div class="grid two mt">
      <div class="card"><h3>${t('admin.fin.reserve')}</h3>
        <div class="stat mt-sm"><span class="k">${t('admin.fin.reserveBalance')}</span><span class="v">${moneyHtml(report.reserve.balanceCents)}</span></div>
        <div class="tiny muted">${t('admin.fin.reserveIn')}: ${money(report.reserve.inCents)} · ${t('admin.fin.reserveOut')}: ${money(report.reserve.outCents)}</div>
        <div class="tiny muted">${t('admin.fin.reserveCount', { n: report.reserve.movements })}</div></div>
      <div class="card"><h3>${t('admin.fin.settlements')}</h3>
        <div class="stat mt-sm"><span class="k">${t('admin.fin.settled')}</span><span class="v">${moneyHtml(report.settlements.receivedCents)}</span></div>
        <div class="tiny muted">${t('admin.fin.settlementCount', { n: report.settlements.count })}</div></div>
    </div>

    <div class="card mt"><h3>${t('admin.fin.liabilities')}</h3>
      <div class="grid three mt-sm">
        <div class="stat"><span class="k">${t('admin.fin.available')}</span><span class="v">${moneyHtml(report.liabilities.availableCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.fin.pending')}</span><span class="v">${moneyHtml(report.liabilities.pendingCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.fin.reserved')}</span><span class="v">${moneyHtml(report.liabilities.reservedCents)}</span></div>
      </div>
      <div class="row between mt-sm" style="flex-wrap:wrap;gap:8px">
        <span class="chip ${report.coverage.funded ? 'on' : 'gold'}">${report.coverage.funded ? t('admin.fin.funded') : t('admin.fin.shortfall', { amount: money(report.coverage.shortfallCents) })}</span>
        <span class="tiny muted">${t('admin.fin.covered', { amount: money(report.coverage.coveredCents) })}</span>
      </div>
    </div>

    ${canWrite ? `<div class="card mt">
      <h3>${t('admin.finance.reserveTitle')}</h3>
      <p class="tiny muted">${t('admin.finance.reserveLede')}</p>
      <form data-action="admin-reserve" class="mt-sm">
        <div class="field"><label for="rs-amount">${t('admin.finance.amount')}</label>
          <input id="rs-amount" name="amount" inputmode="decimal" placeholder="100.00" /></div>
        <div class="field"><label for="rs-dir">${t('admin.finance.direction')}</label>
          <select id="rs-dir" name="direction"><option value="in">${t('admin.finance.in')}</option><option value="out">${t('admin.finance.out')}</option></select></div>
        <div class="field"><label for="rs-reason">${t('admin.finance.reason')}</label>
          <input id="rs-reason" name="reason" /></div>
        <div class="field"><label for="rs-ref">${t('admin.finance.reference')}</label>
          <input id="rs-ref" name="ref" /></div>
        <button class="btn btn-gold" type="submit">${t('admin.finance.record')}</button>
      </form></div>

    <div class="card mt"><h3>${t('admin.finance.settlementTitle')}</h3>
      <form data-action="admin-settlement" class="mt-sm">
        <div class="field"><label for="st-provider">${t('admin.fin.provider')}</label><input id="st-provider" name="provider" /></div>
        <div class="field"><label for="st-amount">${t('admin.finance.amount')}</label><input id="st-amount" name="amount" inputmode="decimal" /></div>
        <div class="field"><label for="st-ref">${t('admin.finance.reference')}</label><input id="st-ref" name="reference" /></div>
        <div class="field"><label for="st-source">${t('admin.fin.source')}</label><input id="st-source" name="source" value="bank" /></div>
        <div class="field"><label for="st-start">${t('admin.fin.periodStart')}</label><input id="st-start" name="periodStart" placeholder="2026-12-01" /></div>
        <div class="field"><label for="st-end">${t('admin.fin.periodEnd')}</label><input id="st-end" name="periodEnd" placeholder="2026-12-31" /></div>
        <button class="btn btn-gold" type="submit">${t('admin.finance.record')}</button>
      </form></div>` : ''}

    <div class="card mt"><h3>${t('admin.finance.reserveTitle')}</h3>
      <div class="scroll-x"><table class="table"><thead><tr><th>${t('admin.when')}</th><th>${t('admin.finance.direction')}</th><th>${t('admin.amount')}</th><th>${t('admin.finance.reason')}</th></tr></thead>
        <tbody>${(f.reserveMovements || []).map((m) => `<tr><td class="tiny muted">${esc((m.created_at || '').slice(0, 10))}</td>
          <td>${esc(m.direction)}</td><td>${moneyHtml(m.amount_cents)}</td><td class="tiny muted">${esc(m.reason || '')}</td></tr>`).join('')
          || `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody></table></div></div>

    <div class="card mt"><h3>${t('admin.finance.settlementTitle')}</h3>
      <div class="scroll-x"><table class="table"><thead><tr><th>${t('admin.when')}</th><th>${t('admin.fin.provider')}</th><th>${t('admin.amount')}</th><th>${t('admin.finance.reference')}</th></tr></thead>
        <tbody>${(f.settlements || []).map((m) => `<tr><td class="tiny muted">${esc((m.received_at || '').slice(0, 10))}</td>
          <td>${esc(m.provider)}</td><td>${moneyHtml(m.amount_cents)}</td><td class="tiny muted">${esc(m.reference || '')}</td></tr>`).join('')
          || `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody></table></div></div>`);
}

async function adminFraud(draw) {
  const data = await api('/api/admin/fraud');
  const alerts = data.alerts || [];
  draw(`<div class="section-title"><h2>${t('admin.nav.fraud')}</h2><span class="chip">${alerts.length}</span></div>
    ${alerts.length ? `<div class="list">${alerts.map((a) => `
      <div class="item"><div><div class="title">${esc(a.kind)}</div>
        <div class="sub">${shortDate(a.createdAt)}${a.ip ? ` · ${esc(a.ip)}` : ''}</div></div>
        <span class="chip ${a.severity === 'high' ? 'gold' : a.severity === 'warn' ? 'off' : ''}">${esc(a.severity)}</span></div>`).join('')}</div>`
      : `<div class="card"><div class="empty">${t('admin.fraud.empty')}</div></div>`}`);
}

async function adminProviders(draw) {
  const panel = await api('/api/admin/providers/panel');
  draw(`
    <div class="grid two">
      ${panel.providers.map((p) => `<div class="card">
        <div class="row between" style="align-items:center;gap:10px">
          <h3>${esc(p.label)}</h3>
          <span class="chip ${p.canCredit ? 'on' : 'off'}">${p.canCredit ? t('admin.prov.crediting') : t('admin.prov.notCrediting')}</span>
        </div>
        <p class="tiny muted mt-sm">${esc(p.note || '')}</p>
        <div class="mt-sm">${(p.conditions || []).map((c) => `<div class="tiny ${c.met ? 'ok' : 'muted'}">
          ${c.met ? '✔' : '✕'} ${esc((c.label && c.label[LANG]) || (c.label && c.label.en) || c.key)}</div>`).join('')}</div>
        <div class="row mt-sm" style="gap:8px;flex-wrap:wrap">
          <span class="chip off">${t('admin.prov.accepted')}: ${(panel.totals[p.key] || {}).accepted || 0}</span>
          <span class="chip off">${t('admin.prov.rejected')}: ${(panel.totals[p.key] || {}).rejected || 0}</span>
          <span class="chip off">${t('admin.prov.events')}: ${(panel.totals[p.key] || {}).total || 0}</span>
        </div>
      </div>`).join('')}
    </div>

    <div class="card mt">
      <h3>${t('admin.prov.duplicates')}</h3>
      <p class="tiny muted">${t('admin.prov.duplicatesNote', { n: panel.duplicates })}</p>
    </div>

    <div class="card mt"><h3>${t('admin.prov.postback')}</h3>
      <p class="tiny muted">${t('admin.prov.postbackNote')}</p>
      <p class="tiny" dir="ltr" style="word-break:break-all">${esc(panel.postbackTemplates.offerwallgg || '')}</p>
    </div>

    <div class="card mt"><h3>${t('admin.prov.events')}</h3>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>${t('admin.when')}</th><th>${t('admin.fin.provider')}</th><th>${t('admin.prov.signature')}</th>
          <th>${t('admin.prov.outcome')}</th><th>${t('admin.memo')}</th></tr></thead>
        <tbody>${panel.events.length ? panel.events.map((e) => `<tr>
          <td class="tiny muted">${esc((e.received_at || '').replace('T', ' ').slice(0, 16))}</td>
          <td>${esc(e.provider)}</td>
          <td>${e.signature_valid ? `<span class="chip on">${t('admin.prov.valid')}</span>` : `<span class="chip off">${t('admin.prov.invalid')}</span>`}</td>
          <td>${e.processed ? t('admin.prov.processed') : t('admin.prov.notProcessed')}</td>
          <td class="tiny muted">${esc(String(e.note || '').slice(0, 80))}</td></tr>`).join('')
          : `<tr><td colspan="5" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
      </table></div></div>

    <div class="card mt"><h3>${t('admin.prov.revenue')}</h3>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>${t('admin.fin.provider')}</th><th>${t('th.status')}</th><th>${t('admin.prov.count')}</th><th>${t('admin.amount')}</th></tr></thead>
        <tbody>${panel.revenue.length ? panel.revenue.map((r) => `<tr><td>${esc(r.provider)}</td><td>${esc(r.status)}</td>
          <td>${r.count}</td><td>${moneyHtml(r.cents)}</td></tr>`).join('')
          : `<tr><td colspan="4" class="tiny muted">${t('admin.empty')}</td></tr>`}</tbody>
      </table></div></div>`);
}

async function adminPolicies(draw) {
  const data = await api('/api/admin/policies');
  const accepted = await api('/api/admin/policies/acceptances');
  draw(`
    <div class="card">
      <h3>${t('admin.policies.versions')}</h3>
      <div class="list mt-sm">
        ${data.versions.map((v) => `<div class="item">
          <div><div class="title">${esc(v.key)} · ${t('policies.version', { v: v.version })}</div>
            <div class="sub">${esc(v.lang.toUpperCase())} · ${shortDate(v.createdAt)}</div></div>
          <span class="chip ${v.published ? 'ok' : 'off'}">${v.published ? t('chip.live') : t('chip.notEnabled')}</span>
        </div>`).join('')}
      </div>
    </div>
    <div class="card mt">
      <h3>${t('admin.policies.review')}</h3>
      <div class="list mt-sm">
        ${data.reviewItems.map((i) => `<div class="item"><div>
          <div class="title">${esc(i.docKey)}</div><div class="sub">${esc(i.note)}</div></div></div>`).join('')}
      </div>
    </div>
    <div class="card mt">
      <h3>${t('admin.policies.acceptances')}</h3>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>${t('th.user')}</th><th>${t('th.action')}</th><th>${t('th.when')}</th></tr></thead>
        <tbody>${accepted.acceptances.slice(0, 50).map((a) => `
          <tr><td class="tiny">${esc(a.email)}</td><td>${esc(a.docKey)} v${a.version}</td>
            <td class="tiny">${shortDate(a.acceptedAt)}</td></tr>`).join('')
          || `<tr><td colspan="3" class="muted">—</td></tr>`}</tbody></table></div>
    </div>`);
}

async function adminSettings(draw) {
  const [settings, providers] = await Promise.all([
    api('/api/admin/settings'),
    api('/api/admin/providers/panel').catch(() => ({ providers: [] })),
  ]);
  const st = settings.settings || settings;
  const canWrite = adminCan('settings.write');
  draw(`
    <div class="card">
      <h3>${t('admin.set.money')}</h3>
      <p class="tiny muted">${t('admin.set.moneyNote')}</p>
      <div class="grid three mt-sm">
        <div class="stat"><span class="k">${t('admin.set.fee')}</span><span class="v">${st.withdrawalFeePercent ?? 0}%</span></div>
        <div class="stat"><span class="k">${t('admin.set.min')}</span><span class="v">${st.minWithdrawalCents == null ? t('admin.set.fromDeploy') : money(st.minWithdrawalCents)}</span></div>
        <div class="stat"><span class="k">${t('admin.set.hold')}</span><span class="v">${st.rewardHoldDays == null ? t('admin.set.fromDeploy') : `${st.rewardHoldDays} ${t('admin.set.days')}`}</span></div>
        <div class="stat"><span class="k">${t('admin.set.fx')}</span><span class="v">${st.fxEgpPerUsd == null ? '—' : st.fxEgpPerUsd}</span>
          <div class="tiny muted">${esc(st.fxSource || '')} ${esc((st.fxUpdatedAt || '').slice(0, 10))}</div></div>
      </div>
    </div>

    ${canWrite ? `<div class="card mt">
      <h3>${t('admin.set.change')}</h3>
      <form data-action="admin-settings" class="mt-sm">
        <div class="field"><label for="se-fee">${t('admin.set.feeBp')}</label>
          <input id="se-fee" name="withdrawalFeeBp" inputmode="numeric" value="${esc(String(st.withdrawalFeeBp ?? 300))}" /></div>
        <div class="field"><label for="se-min">${t('admin.set.minCents')}</label>
          <input id="se-min" name="minWithdrawalCents" inputmode="numeric" placeholder="${esc(String(st.minWithdrawalCents ?? ''))}" /></div>
        <div class="field"><label for="se-hold">${t('admin.set.holdDays')}</label>
          <input id="se-hold" name="rewardHoldDays" inputmode="numeric" placeholder="${esc(String(st.rewardHoldDays ?? ''))}" /></div>
        <div class="field"><label for="se-fx">${t('admin.set.fxRate')}</label>
          <input id="se-fx" name="fxEgpPerUsd" inputmode="decimal" placeholder="${esc(String(st.fxEgpPerUsd ?? ''))}" /></div>
        <p class="tiny muted">${t('admin.set.emptyNote')}</p>
        <button class="btn btn-gold" type="submit">${t('admin.set.save')}</button>
      </form></div>` : ''}

    <div class="card mt">
      <h3>${t('admin.set.currencies')}</h3>
      <p class="tiny muted">${t('admin.set.currenciesNote')}</p>
    </div>

    <div class="card mt">
      <h3>${t('admin.set.notifications')}</h3>
      <p class="tiny muted">${t('admin.set.notificationsNote')}</p>
      <a class="btn btn-sm mt-sm" href="#/admin/support">${t('admin.nav.support')}</a>
    </div>

    <div class="card mt">
      <h3>${t('admin.fin.provider')}</h3>
      <div class="mt-sm">${(providers.providers || []).map((p) => `<div class="row between" style="gap:8px;flex-wrap:wrap">
        <span>${esc(p.label)}</span>
        <span class="chip ${p.canCredit ? 'on' : 'off'}">${p.canCredit ? t('admin.prov.crediting') : t('admin.prov.notCrediting')}</span></div>`).join('')}</div>
    </div>`);
}

async function adminAudit(draw) {
  const audit = await api('/api/admin/audit-log');
  draw(`<div class="section-title"><h2>${t('admin.audit')}</h2><span class="chip">${audit.entries.length}</span></div>
    <div class="card"><div class="scroll-x"><table class="table">
      <thead><tr><th>${t('th.when')}</th><th>${t('th.admin')}</th><th>${t('th.action')}</th><th>${t('th.target')}</th></tr></thead>
      <tbody>${audit.entries.map((a) => `
        <tr><td class="tiny">${shortDate(a.created_at)}</td><td class="tiny">${esc(a.admin_email || '')}</td>
          <td>${esc(a.action)}</td><td class="tiny">${esc(a.target_id || '')}</td></tr>`).join('')
          || `<tr><td colspan="4" class="muted">${t('admin.noAudit')}</td></tr>`}
      </tbody></table></div></div>`);
}


/* --------------------------- content pages ------------------------------ */
/* About, how to earn, withdrawals, security and contact. The text lives in
 * content.js so the same source builds the static pages; this renders it
 * inside the app, in the language the visitor is reading. */

function contentSectionHtml(section) {
  const parts = [`<h3 class="mt-sm">${esc(section.h)}</h3>`];
  for (const para of section.p || []) parts.push(`<p class="small">${esc(para)}</p>`);
  if (section.steps) {
    parts.push(`<ol class="doc-list">${section.steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>`);
  }
  if (section.list) {
    parts.push(`<ul class="doc-list">${section.list.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`);
  }
  return parts.join('');
}

/** Every public page, in one place, so a page never links to a page that is not there. */
function contentLinks() {
  return [
    ...CONTENT_PAGES.map((page) => ({ href: `#/${page.path}`, label: page.nav[LANG] })),
    { href: '#/faq', label: t('nav.faq') },
    { href: '#/policies/terms', label: t('doc.terms') },
    { href: '#/policies/privacy', label: t('doc.privacy') },
  ];
}

function contentFooter() {
  return `<nav class="card mt doc-links" aria-label="${esc(t('doc.more'))}">
    <h3>${t('doc.more')}</h3>
    <div class="doc-links-grid">
      ${contentLinks().map((link) => `<a class="link small" href="${link.href}">${esc(link.label)}</a>`).join('')}
    </div>
    <p class="tiny muted mt-sm">${t('doc.updated', { date: CONTENT_UPDATED })}</p>
  </nav>`;
}

async function renderContentPage(key) {
  const page = CONTENT_PAGES.find((item) => item.key === key);
  const body = contentFor(key, LANG);
  if (!page || !body) {
    view.innerHTML = `<div class="card"><h2>${t('error.title')}</h2></div>`;
    return;
  }
  view.innerHTML = `
    <div class="doc-main">
      ${pageHead(esc(body.title), esc(body.lede))}
      <div class="card">${body.sections.map(contentSectionHtml).join('')}</div>
      ${contentFooter()}
    </div>`;
}

/* ------------------------------ policies -------------------------------- */

async function renderPolicies() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const key = parts[1];
  if (key) {
    const data = await api(`/api/policies/${encodeURIComponent(key)}?lang=${LANG}`);
    const doc = data.document;
    view.innerHTML = `
      <a class="small link" href="#/policies">${t('policies.back')}</a>
      <div class="page-head mt-sm">
        <div><h1 class="page-title">${esc(doc.title)}</h1>
          <p class="page-sub">${t('policies.effective', { date: dateOnly(doc.effectiveAt) })}</p></div>
        <span class="chip">${t('policies.version', { v: doc.version })}</span>
      </div>
      <div class="card mt">
        ${doc.sections.map((sec) => `
          <h3 class="mt-sm">${esc(sec.heading)}</h3>
          ${sec.paragraphs.map((para) => `<p class="small">${esc(para)}</p>`).join('')}`).join('')}
      </div>`;
    return;
  }

  const data = await api(`/api/policies?lang=${LANG}`);
  let status = null;
  if (state.user) {
    status = await api(`/api/policies/status?lang=${LANG}`).catch(() => null);
  }
  const pending = status && status.needsAcceptance.length ? status.needsAcceptance : [];
  view.innerHTML = `
    ${pageHead(t('policies.title'), t('policies.subtitle'))}
    ${pending.length ? `<div class="card gold mt">
      <p class="small">${t('policies.acceptRequired')}</p>
      <button class="btn btn-gold btn-block mt-sm" data-action="accept-policies" data-keys="${esc(pending.join(','))}">${t('policies.accept')}</button>
    </div>` : ''}
    <div class="list mt">
      ${data.documents.map((d) => `
        <a class="card tight" href="#/policies/${esc(d.key)}">
          <div class="row between">
            <div><div class="title">${esc(d.title)}</div>
              <div class="sub">${esc(d.summary || '')}</div></div>
            <span class="chip">${t('policies.version', { v: d.version })}</span>
          </div>
        </a>`).join('')}
    </div>`;
}

/* -------------------- notifications / faq / support --------------------- */

async function renderNotifications() {
  const data = await api('/api/notifications');
  state.unread = Number(data.unread || 0);
  const items = data.notifications || [];
  view.innerHTML = `
    ${pageHead(t('notif.title'), '', items.length
      ? `<button class="btn btn-sm" data-action="notif-read-all">${icon('check')}${t('notif.markAll')}</button>`
      : '')}
    ${items.length ? `<div class="list">${items.map((n) => `
      <div class="card tight${n.readAt ? '' : ' unread'}">
        <div class="row top between" style="gap:10px">
          <div class="grow"><div class="title" style="font-weight:650" dir="auto">${esc(n.title)}</div>
            ${n.body ? `<div class="sub" dir="auto">${esc(n.body)}</div>` : ''}
            <div class="tiny muted mt-sm">${shortDate(n.createdAt)}</div></div>
          ${n.readAt ? `<span class="chip off">${icon('check')}</span>`
            : `<button class="btn btn-sm" data-action="notif-read" data-id="${esc(n.id)}" aria-label="${esc(t('notif.markAll'))}">${icon('check')}</button>`}
        </div>
      </div>`).join('')}</div>`
      : `<div class="card">${emptyState('bell', t('notif.empty'))}</div>`}`;
}

async function renderFaq() {
  const data = await api(`/api/faq?lang=${LANG}`);
  view.innerHTML = `
    ${pageHead(t('faq.title'), t('faq.subtitle'))}
    <div class="list">
      ${data.entries.map((entry) => `
        <details class="card tight faq">
          <summary>${esc(entry.question)}</summary>
          <p class="small">${esc(entry.answer)}</p>
        </details>`).join('')}
    </div>
    <div class="card mt">
      <div class="row" style="gap:10px">
        <span class="icon-tile info">${icon('ticket')}</span>
        <div class="grow"><h3 style="margin:0">${t('nav.support')}</h3></div>
      </div>
      <a class="btn btn-block mt-sm" href="#/support">${t('support.new')}</a>
    </div>`;
}

const SUPPORT_CATEGORIES = ['missing_reward', 'rejected_survey', 'account', 'withdrawal', 'privacy', 'other'];

async function renderSupport() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const ticketId = parts[1];
  if (ticketId) return renderTicket(ticketId);

  const data = await api('/api/support/tickets');
  const tickets = data.tickets || [];
  view.innerHTML = `
    ${pageHead(t('support.title'), t('support.subtitle'), `<span class="chip">${tickets.length}</span>`)}
    <div class="card">
      <h3>${t('support.new')}</h3>
      <form id="ticket-form" data-action="ticket-create" class="mt-sm">
        <div class="field"><label for="category">${t('support.category')}</label>
          <select id="category" name="category">
            ${SUPPORT_CATEGORIES.map((c) => `<option value="${c}">${t(`support.cat.${c}`)}</option>`).join('')}
          </select></div>
        <div class="field"><label for="subject">${t('support.subject')}</label>
          <input id="subject" name="subject" required minlength="4" maxlength="160" /></div>
        <div class="field"><label for="message">${t('support.message')}</label>
          <textarea id="message" name="message" rows="4" required minlength="10" maxlength="4000"></textarea></div>
        <button class="btn btn-primary btn-block" type="submit">${t('support.submit')}</button>
      </form>
    </div>

    <div class="card mt">
      <div class="row between"><h3 style="margin:0">${t('support.title')}</h3><span class="chip">${tickets.length}</span></div>
      ${tickets.length ? `<div class="list mt-sm">${tickets.map((tk) => `
        <a class="item" href="#/support/${esc(tk.id)}">
          <span class="icon-tile ${tk.status === 'resolved' || tk.status === 'closed' ? '' : 'gold'}">${icon('ticket')}</span>
          <div class="grow"><div class="title" dir="auto">${esc(tk.subject)}</div>
            <div class="sub">${t('support.reference', { ref: esc(tk.reference) })} · ${shortDate(tk.createdAt)}</div></div>
          <span class="chip ${tk.status === 'resolved' || tk.status === 'closed' ? 'off' : 'ok'}">${t(`support.status.${tk.status}`)}</span>
        </a>`).join('')}</div>`
        : emptyState('ticket', t('support.empty'))}
    </div>`;
}

async function renderTicket(ticketId) {
  const data = await api(`/api/support/tickets/${encodeURIComponent(ticketId)}`);
  const tk = data.ticket;
  view.innerHTML = `
    <div class="section-title"><h2 dir="auto">${esc(tk.subject)}</h2>
      <span class="chip ${tk.status === 'resolved' || tk.status === 'closed' ? 'off' : 'ok'}">${t(`support.status.${tk.status}`)}</span></div>
    <p class="small">${t('support.reference', { ref: esc(tk.reference) })} · ${t(`support.cat.${tk.category}`)}</p>
    <div class="list mt">
      ${data.messages.map((m) => `
        <div class="card tight${m.role === 'admin' ? ' gold' : ''}">
          <div class="tiny muted">${m.role === 'admin' ? 'EarnHub' : esc(state.user?.displayName || '')} · ${shortDate(m.createdAt)}</div>
          <p class="small mt-sm" dir="auto">${esc(m.body)}</p>
        </div>`).join('')}
    </div>
    <div class="card mt">
      <form id="reply-form" data-action="ticket-reply" data-id="${esc(tk.id)}">
        <div class="field"><label for="reply">${t('support.reply')}</label>
          <textarea id="reply" name="message" rows="3" required maxlength="4000"></textarea></div>
        <button class="btn btn-primary btn-block" type="submit">${t('support.sendReply')}</button>
      </form>
    </div>`;
}

async function renderSettings() {
  const data = await api('/api/settings');
  const st = data.settings;
  view.innerHTML = `
    ${pageHead(t('settings.title'))}
    <div class="card">
      <form id="settings-form" data-action="settings-save">
        <div class="field"><label for="language">${t('settings.language')}</label>
          <select id="language" name="language">
            <option value="ar"${st.language === 'ar' ? ' selected' : ''}>العربية</option>
            <option value="en"${st.language === 'en' ? ' selected' : ''}>English</option>
          </select></div>
        <label class="check"><input type="checkbox" name="emailNotifications" ${st.emailNotifications ? 'checked' : ''} />
          <span><b>${t('settings.emailNotifications')}</b><br /><span class="tiny muted">${t('settings.emailHint')}</span></span></label>
        <label class="check mt-sm"><input type="checkbox" name="marketingConsent" ${st.marketingConsent ? 'checked' : ''} />
          <span><b>${t('settings.marketing')}</b><br /><span class="tiny muted">${t('settings.marketingHint')}</span></span></label>
        <button class="btn btn-primary btn-block mt" type="submit">${t('settings.save')}</button>
      </form>
    </div>
    <div class="card mt">
      <div class="row between"><a class="small link" href="#/faq">${t('nav.faq')}</a>
        <a class="small link" href="#/support">${t('nav.support')}</a></div>
    </div>`;
}

/* ------------------------------- actions -------------------------------- */

async function handleAction(action, node, form, submitter = null) {
  if (action === 'toggle-lang') {
    setLang(LANG === 'ar' ? 'en' : 'ar');
    return;
  }
  if (state.mode === 'preview' && !['copy', 'preview-login', 'logout', 'retry'].includes(action)) {
    toast(t('toast.previewReadOnly'), 'err');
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
    if (action === 'export-data') {
      // The same document the API returns, saved to the device as JSON. Nothing
      // leaves the browser and nothing on the account changes.
      const data = await api('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `earnhub-account-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(t('profile.dataSaved'));
      return;
    }
    if (action === 'retry') { render(); return; }
    if (action === 'admin-task-description') {
      const currentEn = node.dataset.description || '';
      const currentAr = node.dataset.descriptionAr || '';
      const nextEn = await askText({
        title: t('admin.tasks.descTitle', { title: node.dataset.title }),
        hint: t('admin.tasks.descHintEn'),
        label: t('admin.tasks.descLabelEn'),
        required: true,
        value: currentEn,
      });
      if (nextEn === null) return;
      const nextAr = await askText({
        title: t('admin.tasks.descTitle', { title: node.dataset.title }),
        hint: t('admin.tasks.descHintAr'),
        label: t('admin.tasks.descLabelAr'),
        required: false,
        value: currentAr,
      });
      if (nextAr === null) return;
      if (nextEn.trim() === currentEn.trim() && nextAr.trim() === currentAr.trim()) return;
      if (!window.confirm(t('admin.tasks.descConfirm', { title: node.dataset.title }))) return;
      await api(`/api/admin/tasks/${encodeURIComponent(node.dataset.id)}/description`, {
        method: 'POST', body: { description: nextEn.trim(), descriptionAr: nextAr.trim() },
      });
      toast(t('admin.tasks.descSaved'));
      render();
      return;
    }
    if (action === 'admin-task-reward') {
      const current = Number(node.dataset.reward);
      const answer = await askText({
        title: t('admin.tasks.rewardTitle', { title: node.dataset.title }),
        hint: t('admin.tasks.rewardHint', { current: money(current) }),
        label: t('admin.tasks.rewardLabel'),
        required: true,
        value: String(current),
      });
      if (answer === null) return;
      const nova = Number(String(answer).replace(',', '.'));
      if (!Number.isFinite(nova) || nova < 0) { toast(t('admin.tasks.rewardBad')); return; }
      const rewardCents = Math.round(nova);
      if (rewardCents === current) return;
      if (!window.confirm(t('admin.tasks.rewardConfirm', { from: money(current), to: money(rewardCents) }))) return;
      await api(`/api/admin/tasks/${encodeURIComponent(node.dataset.id)}/reward`, {
        method: 'POST', body: { rewardCents },
      });
      toast(t('admin.tasks.rewardSaved'));
      render();
      return;
    }
    if (action === 'admin-task-status') {
      const status = node.dataset.status;
      const verb = status === 'paused' ? t('admin.tasks.pause') : t('admin.tasks.resume');
      if (!window.confirm(t('admin.tasks.confirm', { action: verb }))) return;
      await api(`/api/admin/tasks/${encodeURIComponent(node.dataset.id)}/status`, { method: 'POST', body: { status } });
      toast(t('admin.tasks.saved'));
      render();
      return;
    }
    if (action === 'purge-test-accounts') {
      const word = await askText({
        title: t('admin.sys.purgeTitle'),
        hint: t('admin.sys.purgeBody'),
        label: t('admin.sys.purgeWord'),
        required: true,
      });
      if (word === null) return;
      const res = await api('/api/admin/users/purge-test-accounts', { method: 'POST', body: { confirm: word } });
      toast(t('admin.sys.purged', { n: res.purged }));
      render();
      return;
    }
    if (action === 'revoke-admin') {
      const id = node.dataset.id;
      const note = await askText({
        title: t('admin.roles.revoke'),
        hint: t('admin.roles.revokeConfirm'),
        label: t('admin.roles.revokeNote'),
        required: true,
      });
      if (!note) return;
      await api(`/api/admin/users/${encodeURIComponent(id)}/revoke-admin`, { method: 'POST', body: { note } });
      toast(t('admin.roles.revoked'));
      render();
      return;
    }
    if (action === 'method-config') {
      const fd = Object.fromEntries(new FormData(node).entries());
      const body = {};
      for (const [key, value] of Object.entries(fd)) {
        const text = String(value ?? '').trim();
        if (text === '') continue;
        body[key] = key === 'instructions' ? text : Number(text);
      }
      await api(`/api/admin/withdrawal-methods/${encodeURIComponent(node.dataset.id)}/config`, { method: 'POST', body });
      toast(t('admin.methods.saved'));
      render();
      return;
    }
    if (action === 'method-state') {
      const next = node.dataset.state;
      const reason = await askText({
        title: t('admin.methods.stateChange'),
        label: t('admin.methods.reasonPrompt', { state: t(`admin.methods.state.${next}`) }),
        required: next === 'live',
      });
      if (reason === null) return;
      const body = { state: next };
      if (reason) body.reason = reason;
      if (next === 'live') {
        const ref = await askText({ title: t('admin.methods.stateChange'), label: t('admin.methods.testReferencePrompt'), required: true });
        if (!ref) { toast(t('admin.methods.testReferenceNeeded'), 'err'); return; }
        body.testReference = ref;
      }
      const endpoint = `/api/admin/withdrawal-methods/${encodeURIComponent(node.dataset.id)}/state`;
      try {
        await api(endpoint, { method: 'POST', body });
      } catch (err) {
        if (err.code !== 'ROUTE_NOT_CONFIRMED') throw err;
        const confirmedBy = await askText({
          title: t('admin.methods.routeConfirmTitle'),
          hint: t('admin.methods.routeConfirmHint'),
          label: t('admin.methods.routeConfirmReason'),
          required: true,
        });
        if (!confirmedBy) return;
        await api(endpoint, { method: 'POST', body: { ...body, reason: confirmedBy, confirmRoute: true } });
      }
      toast(t('admin.methods.stateChanged'));
      render();
      return;
    }
    if (action === 'mfa-enrol') {
      state.mfaEnrolment = await api('/api/admin/mfa/enrol', { method: 'POST' });
      render();
      return;
    }
    if (action === 'mfa-confirm') {
      const fd = Object.fromEntries(new FormData(node).entries());
      await api('/api/admin/mfa/confirm', { method: 'POST', body: { code: String(fd.code || '').trim() } });
      state.mfaEnrolment = null;
      toast(t('admin.mfa.confirmed'));
      render();
      return;
    }
    if (action === 'mfa-disable') {
      const fd = Object.fromEntries(new FormData(node).entries());
      await api('/api/admin/mfa/disable', {
        method: 'POST', body: {}, headers: { 'x-mfa-code': String(fd.code || '').trim() },
      });
      toast(t('admin.mfa.disabled'));
      render();
      return;
    }
    if (action === 'admin-settings') {
      const fd = Object.fromEntries(new FormData(node).entries());
      const body = {};
      for (const key of ['withdrawalFeeBp', 'minWithdrawalCents', 'rewardHoldDays', 'fxEgpPerUsd']) {
        const value = String(fd[key] ?? '').trim();
        if (value === '') continue;
        body[key] = Number(value);
      }
      await api('/api/admin/settings', { method: 'POST', body });
      toast(t('admin.set.saved'));
      render();
      return;
    }
    if (action === 'admin-notify') {
      const fd = Object.fromEntries(new FormData(node).entries());
      const res = await api('/api/admin/notifications/send', { method: 'POST', body: fd });
      toast(t('admin.sup.sentToast', { n: res.recipients }));
      render();
      return;
    }
    if (action === 'admin-ticket-reply') {
      const fd = Object.fromEntries(new FormData(node).entries());
      const message = String(fd.message || '').trim();
      const status = (submitter && submitter.value) || 'awaiting_user';
      if (message) {
        await api(`/api/admin/support/tickets/${encodeURIComponent(node.dataset.id)}/messages`, { method: 'POST', body: { message } });
      }
      await api(`/api/admin/support/tickets/${encodeURIComponent(node.dataset.id)}/status`, { method: 'POST', body: { status } });
      toast(t('admin.sup.replied'));
      render();
      return;
    }
    if (action === 'admin-fin-range') {
      state.adminFinanceRange = node.dataset.range;
      render();
      return;
    }
    if (action === 'admin-wd-filter') {
      state.adminWithdrawalFilters = {
        status: node.querySelector('#aw-status').value,
        search: node.querySelector('#aw-search').value.trim(),
      };
      render();
      return;
    }
    if (action === 'admin-wd-decision') {
      const decision = (submitter && submitter.value) ? submitter.value : (node.dataset.decision || 'approve');
      const note = (node.querySelector('#wd-note') || {}).value || '';
      // The API takes the verb, not the resulting state: approve or reject.
      const body = { decision: decision === 'approve' ? 'approve' : 'reject', note };
      await api(`/api/admin/withdrawals/${encodeURIComponent(node.dataset.id)}/decision`, { method: 'POST', body });
      toast(t('admin.wd.decided'));
      render();
      return;
    }
    if (action === 'admin-alerts-read') {
      await api('/api/admin/alerts/read', { method: 'POST', body: {} });
      toast(t('admin.alerts.marked'));
      render();
      return;
    }
    if (action === 'admin-wd-payment') {
      const val = (id) => { const el2 = node.querySelector(id); return el2 ? el2.value.trim() : ''; };
      const body = {
        providerRef: val('#wd-ref'),
        proofType: val('#wd-proof-type') || undefined,
        proofRef: val('#wd-proof') || undefined,
        note: val('#wd-pay-note') || undefined,
        network: val('#wd-network') || undefined,
        idempotencyKey: `admin-pay:${node.dataset.id}:${val('#wd-ref')}`,
      };
      const res = await api(`/api/admin/withdrawals/${encodeURIComponent(node.dataset.id)}/payment`, { method: 'POST', body });
      toast(res.duplicate ? t('admin.wd.duplicate') : t('admin.wd.recorded'));
      render();
      return;
    }
    if (action === 'admin-users-filter') {
      const form = node;
      state.adminUserFilters = {
        search: form.querySelector('#au-search').value.trim(),
        status: form.querySelector('#au-status').value,
        role: form.querySelector('#au-role').value,
        country: form.querySelector('#au-country').value,
        sort: form.querySelector('#au-sort').value,
        offset: 0,
      };
      render();
      return;
    }
    if (action === 'admin-users-page') {
      state.adminUserFilters = { ...(state.adminUserFilters || { search: '', status: '', role: '', country: '', sort: 'newest', offset: 0 }), offset: Number(node.dataset.offset) || 0 };
      render();
      return;
    }
    if (action === 'admin-range') {
      state.adminRange = node.dataset.range;
      render();
      return;
    }
    if (action === 'set-admin-role') {
      const role = node.value;
      await api(`/api/admin/roles/${encodeURIComponent(node.dataset.id)}`, { method: 'POST', body: { role } });
      toast(t('admin.roles.saved'));
      render();
      return;
    }
    if (action === 'copy') {
      await navigator.clipboard.writeText(node.dataset.value || '');
      toast(t('toast.codeCopied'));
      return;
    }
    if (action === 'preview-login') {
      const snap = await loadSnapshot();
      state.user = snap.user;
      toast(t('toast.previewSession'));
      location.hash = homeHash();
      render();
      return;
    }
    if (action === 'verify-email-request') {
      const result = await api('/api/auth/verify-email/request', { method: 'POST' });
      toast(result.alreadyVerified ? t('verify.done') : t('verify.sent'));
      return;
    }
    if (action === 'forgot-password') {
      const payload = Object.fromEntries(new FormData(form).entries());
      await api('/api/auth/password-reset/request', { method: 'POST', body: { email: String(payload.email || '').trim() } });
      // The server answers the same way whether or not the address has an
      // account, and the screen repeats that: no way to test who is registered.
      view.innerHTML = `<div class="card" style="max-width:460px;margin:18px auto">
        <h2>${t('forgot.title')}</h2>
        <p class="small">${t('forgot.sent')}</p>
        <a class="btn btn-primary btn-block mt-sm" href="#/login">${t('forgot.back')}</a>
      </div>`;
      return;
    }
    if (action === 'reset-password') {
      const fd = new FormData(form);
      const newPassword = String(fd.get('newPassword') || '');
      const confirmPassword = String(fd.get('confirmPassword') || '');
      if (newPassword !== confirmPassword) {
        toast(t('reset.mismatch'), 'err');
        return;
      }
      await api('/api/auth/password-reset/confirm', {
        method: 'POST', body: { token: hashParam('token'), newPassword, lang: LANG },
      });
      state.user = null;
      toast(t('reset.done'));
      location.hash = '#/login';
      render();
      return;
    }
    if (action === 'login' || action === 'register') {
      const payload = Object.fromEntries(new FormData(form).entries());
      if (action === 'register') {
        if (!payload.consent) {
          toast(t('policies.signupConsentRequired'), 'err');
          return;
        }
        // The server records this acceptance against the published version.
        payload.acceptedPolicies = ['terms', 'privacy'];
        delete payload.consent;
      }
      const path = action === 'login' ? '/api/auth/login' : '/api/auth/register';
      const result = await api(path, { method: 'POST', body: payload });
      state.user = result.user;
      toast(action === 'login' ? t('toast.signedIn') : t('toast.accountCreated'));
      location.hash = homeHash();
      render();
      return;
    }
    if (action === 'admin-reserve' || action === 'admin-settlement') {
      const fd = Object.fromEntries(new FormData(form).entries());
      const amountCents = Math.round(Number(fd.amount || 0) * 100);
      if (action === 'admin-reserve') {
        await api('/api/admin/finance/reserve', {
          method: 'POST',
          body: { amountCents, direction: fd.direction, reason: fd.reason, ref: fd.ref || null },
        });
        toast(t('admin.finance.reserveSaved'));
      } else {
        await api('/api/admin/finance/settlements', {
          method: 'POST',
          body: { provider: fd.provider, amountCents, reference: fd.reference, source: fd.source, note: fd.note || null },
        });
        toast(t('admin.finance.settlementSaved'));
      }
      render();
      return;
    }
    if (action === 'withdraw') {
      const fd = new FormData(form);
      const method = String(fd.get('method') || '');
      const network = String(fd.get('network') || '');
      const amountCents = Math.round(Number(fd.get('amount') || 0) * 100);
      if (!method) { toast(t('wd.pickMethod'), 'err'); return; }
      if (form.querySelector('input[name="network"]') && !network) { toast(t('wd.pickNetworkFirst'), 'err'); return; }
      if (!fd.get('confirm')) { toast(t('wd.confirmFirst'), 'err'); return; }
      const created = await api('/api/withdrawals', {
        method: 'POST',
        body: { amountCents, method, network: network || undefined, destination: String(fd.get('destination') || ''), networkConfirmed: true },
      });
      toast(t('wd.created', { amount: money(created.withdrawal.amount_cents) }));
      render();
      return;
    }
    if (action === 'accept-policies') {
      const keys = String(node.dataset.keys || '').split(',').filter(Boolean);
      await api('/api/policies/accept', { method: 'POST', body: { keys } });
      toast(t('policies.accepted'));
      render();
      return;
    }
    if (action === 'notif-read') {
      await api(`/api/notifications/${encodeURIComponent(node.dataset.id)}/read`, { method: 'POST' });
      render();
      return;
    }
    if (action === 'notif-read-all') {
      await api('/api/notifications/read-all', { method: 'POST' });
      toast(t('notif.allRead'));
      render();
      return;
    }
    if (action === 'ticket-create') {
      const payload = Object.fromEntries(new FormData(form).entries());
      const result = await api('/api/support/tickets', { method: 'POST', body: payload });
      toast(t('support.created', { ref: result.ticket.reference }));
      location.hash = `#/support/${result.ticket.id}`;
      render();
      return;
    }
    if (action === 'ticket-reply') {
      const payload = Object.fromEntries(new FormData(form).entries());
      await api(`/api/support/tickets/${encodeURIComponent(node.dataset.id)}/messages`, { method: 'POST', body: payload });
      toast(t('support.sent'));
      render();
      return;
    }
    if (action === 'settings-save') {
      const fd = new FormData(form);
      const body = {
        language: fd.get('language'),
        emailNotifications: fd.get('emailNotifications') === 'on',
        marketingConsent: fd.get('marketingConsent') === 'on',
      };
      await api('/api/settings', { method: 'PATCH', body });
      toast(t('settings.saved'));
      if (body.language !== LANG) { setLang(body.language); return; }
      render();
      return;
    }
    if (action === 'claim') {
      const key = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
      const result = await api(`/api/tasks/${encodeURIComponent(node.dataset.id)}/claim`, {
        method: 'POST', body: { idempotencyKey: key },
      });
      toast(t('toast.claimed', { amount: money(result.rewardCents) }));
      render();
      return;
    }
    if (action === 'profile') {
      const payload = Object.fromEntries(new FormData(form).entries());
      const result = await api('/api/me', { method: 'PATCH', body: payload });
      state.user = result.user;
      toast(t('toast.profileSaved'));
      render();
      return;
    }
    if (action === 'password') {
      const payload = Object.fromEntries(new FormData(form).entries());
      await api('/api/me/password', { method: 'POST', body: payload });
      toast(t('toast.passwordChanged'));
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
      toast(t('toast.adjustPosted', { amount: money(result.balanceCents) }));
      render();
      return;
    }
    if (action === 'suspend' || action === 'activate') {
      await api(`/api/admin/users/${encodeURIComponent(node.dataset.id)}/status`, {
        method: 'POST', body: { status: action === 'suspend' ? 'suspended' : 'active' },
      });
      toast(action === 'suspend' ? t('toast.suspended') : t('toast.activated'));
      render();
      return;
    }
    if (action === 'reverse-entry') {
      const reason = window.prompt(t('admin.rewards.reason'));
      if (!reason) return;
      await api(`/api/admin/ledger/${encodeURIComponent(node.dataset.id)}/reverse`, {
        method: 'POST', body: { reason },
      });
      toast(t('admin.rewards.reversed'));
      render();
      return;
    }
    if (action === 'admin-reply') {
      const payload = Object.fromEntries(new FormData(form).entries());
      await api(`/api/admin/support/tickets/${encodeURIComponent(node.dataset.id)}/messages`, {
        method: 'POST', body: payload,
      });
      toast(t('support.sent'));
      render();
      return;
    }
    if (action === 'admin-resolve') {
      await api(`/api/admin/support/tickets/${encodeURIComponent(node.dataset.id)}/status`, {
        method: 'POST', body: { status: 'resolved' },
      });
      render();
      return;
    }
    if (action === 'wd-approve' || action === 'wd-reject') {
      await api(`/api/admin/withdrawals/${encodeURIComponent(node.dataset.id)}/decision`, {
        method: 'POST', body: { decision: action === 'wd-approve' ? 'approve' : 'reject' },
      });
      toast(t('toast.decision'));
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
  handleAction(action, node, node.closest('form'), null);
});

document.addEventListener('change', (event) => {
  const node = event.target.closest('select[data-action]');
  if (!node) return;
  handleAction(node.dataset.action, node, node.closest('form'));
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-action]');
  if (!form) return;
  event.preventDefault();
  handleAction(form.dataset.action, form, form, event.submitter);
});

window.addEventListener('hashchange', render);

/* -------------------------------- boot ---------------------------------- */

(async function boot() {
  // A link from a static content page carries the language it was read in.
  const requested = new URLSearchParams(location.search).get('lang');
  if (requested) {
    LANG = normalizeLang(requested);
    try { localStorage.setItem('earnhub.lang', LANG); } catch { /* private mode */ }
  }
  applyLang();
  previewBanner();
  // A direct visit to /about (the Worker serves the app shell for every path)
  // renders that page instead of dropping the visitor on the landing screen.
  // On the static host these paths are real pages and this never runs.
  const direct = location.pathname.replace(/^\/+|\/+$/g, '').replace(/^ar\//, '');
  if (!location.hash && direct) {
    const match = ROUTES[direct] ? direct : (direct === 'how' ? 'how-to-earn' : null);
    if (match) { location.hash = `#/${match}`; }
  }
  if (state.mode === 'live') {
    // Whether this deployment has Google sign-in configured. Asked once per
    // load; a deployment without it never renders the button.
    try {
      const g = await api('/api/auth/google/available');
      state.googleEnabled = Boolean(g && g.enabled);
    } catch {
      state.googleEnabled = false;
    }
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
    } catch {
      state.user = null;
    }
    await refreshConsent();
    // The callback comes back to the app root with the outcome in the query.
    const params = new URLSearchParams(location.search);
    const googleError = params.get('google_error');
    if (googleError) {
      const key = googleError === 'GOOGLE_LINK_REQUIRES_PASSWORD' ? 'auth.googleLinkNeedsPassword' : 'auth.googleFailed';
      toast(t(key), 'err');
    }
    if (params.get('google') || googleError) {
      params.delete('google');
      params.delete('google_error');
      const qs = params.toString();
      history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash || '#/dashboard'}`);
    }
  }
  if (!location.hash) {
    location.hash = ADMIN_ONLY ? (state.user ? '#/admin' : '#/login') : (state.user ? '#/dashboard' : '#/');
  }
  render();
})();
