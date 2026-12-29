// Central configuration. Everything security-relevant is explicit and defaults to the safe side.
const bool = (v, dflt = false) => (v === undefined ? dflt : String(v).toLowerCase() === 'true');

export function loadConfig(overrides = {}) {
  const base = typeof process !== 'undefined' && process.env ? process.env : {};
  const env = { ...base, ...overrides };
  const provider = (key, label, note) => ({
    key,
    label,
    note,
    secret: env[`PROVIDER_${key.toUpperCase()}_SECRET`] || '',
  });
  return {
    appName: 'EarnHub',
    env: env.NODE_ENV || 'development',
    currency: 'USD',
    allowedOrigins: (env.CLIENT_ORIGIN || 'http://localhost:8787')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    cookieName: 'eh_session',
    cookieSecure: bool(env.COOKIE_SECURE, true),
    cookieSameSite: env.COOKIE_SAMESITE || 'None',
    sessionTtlHours: Number(env.SESSION_TTL_HOURS || 24 * 7),
    passwordCost: Number(env.PASSWORD_ITERATIONS || env.PASSWORD_SCRYPT_COST || 100000),
    bootstrapSecret: env.BOOTSTRAP_SECRET || '',
    withdrawalsEnabled: bool(env.WITHDRAWALS_ENABLED, false),
    minWithdrawalCents: Number(env.MIN_WITHDRAWAL_CENTS || 500),
    dailyEarningCapCents: Number(env.DAILY_EARNING_CAP_CENTS || 500),
    maxLoginAttemptsPerWindow: Number(env.MAX_LOGIN_ATTEMPTS || 8),
    loginWindowMinutes: Number(env.LOGIN_WINDOW_MINUTES || 15),
    duplicateSignupWindowHours: Number(env.DUPLICATE_SIGNUP_WINDOW_HOURS || 24),
    duplicateSignupThreshold: Number(env.DUPLICATE_SIGNUP_THRESHOLD || 3),
    cpx: {
      secret: env.CPX_SECRET || '',
      // CPX does not publish the postback hash template explicitly; it is
      // configurable and must be set from the app's own postback URL.
      hashMode: env.CPX_HASH_MODE || 'trans_id', // 'trans_id' | 'user_id'
      localCurrency: env.CPX_LOCAL_CURRENCY || 'USD',
    },
    providers: {
      ads: provider('ads', 'Rewarded Ads', 'Only networks whose terms allow incentivized traffic.'),
      surveys: provider('surveys', 'Paid Surveys', 'Survey walls that permit reward-based traffic only.'),
      offers: provider('offers', 'Sponsored Offers', 'Offerwalls that permit incentivized completion.'),
    },
    now: () => new Date(),
  };
}
