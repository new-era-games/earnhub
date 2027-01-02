// Central configuration. Everything security-relevant is explicit and defaults to the safe side.
const bool = (v, dflt = false) => (v === undefined ? dflt : String(v).toLowerCase() === 'true');

function parseParamMap(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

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
    cookieSameSite: env.COOKIE_SAMESITE || 'Lax',
    sessionTtlHours: Number(env.SESSION_TTL_HOURS || 24 * 7),
    passwordCost: Number(env.PASSWORD_ITERATIONS || env.PASSWORD_SCRYPT_COST || 100000),
    bootstrapSecret: env.BOOTSTRAP_SECRET || '',
    // Sign in with Google. Both values are Worker secrets; the redirect URI is
    // config because staging and production answer on different origins. With
    // either secret missing the feature is off and the button never renders.
    google: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
      redirectUri: env.GOOGLE_REDIRECT_URI || '',
    },
    withdrawalsEnabled: bool(env.WITHDRAWALS_ENABLED, false),
    // The incident switch. When it is on, every API route except /api/health
    // answers 503 and nothing is written: a security incident or a bad deploy
    // is paused, not half-served.
    maintenanceMode: bool(env.MAINTENANCE_MODE, false),
    // Test-data cleanup is only offered on a deployment that says it is a
    // staging build: purging accounts must never be one click away in production.
    // A second factor for every admin, not only the ones who chose it. Off by
    // default so an existing deployment keeps working; turned on for staging
    // and production once the owner's account is enrolled.
    adminMfaEnforced: bool(env.ADMIN_MFA_ENFORCED, false),
    stagingTestData: bool(env.STAGING_TEST_DATA, false),
    minWithdrawalCents: Number(env.MIN_WITHDRAWAL_CENTS || 600),
    // A reward is withdrawable only after this many days. The provider pays us a
    // month after the month closes, so a reward earned on the 1st can arrive as
    // late as day 60; the owner set the user-facing window to 50 days.
    rewardMaturityDays: Number(env.REWARD_MATURITY_DAYS || 50),
    // The payout schedule: the first request per account is due this many days
    // after it is made, every later one after its own. 40/10 is the published
    // rule; the values are deployment config so a staging build can run the
    // manual payout cycle on the day it is written instead of waiting six
    // weeks. Production leaves them at the defaults.
    firstPayoutDays: Number(env.FIRST_PAYOUT_DAYS ?? 40),
    laterPayoutDays: Number(env.LATER_PAYOUT_DAYS ?? 10),
    dailyEarningCapCents: Number(env.DAILY_EARNING_CAP_CENTS || 500),
    maxLoginAttemptsPerWindow: Number(env.MAX_LOGIN_ATTEMPTS || 8),
    loginWindowMinutes: Number(env.LOGIN_WINDOW_MINUTES || 15),
    duplicateSignupWindowHours: Number(env.DUPLICATE_SIGNUP_WINDOW_HOURS || 24),
    duplicateSignupThreshold: Number(env.DUPLICATE_SIGNUP_THRESHOLD || 3),
    cpx: {
      secret: env.CPX_SECRET || '',
      // CPX does not publish the postback hash template explicitly; it is
      // configurable and must be set from the app's own postback URL.
      // CPX publishes secure_hash = md5(user_id + '-' + app_secure_hash) for the
      // outbound request; the postback hash itself is not publicly documented,
      // so this stays configurable and the integration stays OFF by default.
      hashMode: env.CPX_HASH_MODE || 'user_id', // 'trans_id' | 'user_id'
      enabled: (env.CPX_ENABLED || 'false').toLowerCase() === 'true',
      localCurrency: env.CPX_LOCAL_CURRENCY || 'USD',
    },
    bitlabs: {
      // BitLabs stays off until the publisher app is approved and the owner
      // turns it on: BITLABS_ENABLED must be true AND the App Secret must be
      // present. Nothing in this repository can enable a provider by itself.
      enabled: bool(env.BITLABS_ENABLED, false),
      secret: env.BITLABS_SECRET || '',
      // Parameter names are chosen in the BitLabs dashboard. These are the
      // documented defaults; BITLABS_PARAM_MAP (JSON) overrides them.
      params: parseParamMap(env.BITLABS_PARAM_MAP),
      enforceIpAllowlist: bool(env.BITLABS_ENFORCE_IP_ALLOWLIST, false),
      ipAllowlist: (env.BITLABS_IP_ALLOWLIST
        || '20.76.54.40/29,18.199.243.90,18.157.62.114,18.193.24.206')
        .split(',').map((s) => s.trim()).filter(Boolean),
    },
    offerwallgg: {
      // Offerwall.GG stays off until a publisher account exists and the owner
      // turns it on. OFFERWALLGG_ENABLED must be true AND the secret present.
      // The secret is a Worker secret (wrangler secret put OFFERWALLGG_SECRET),
      // never a value in this repository.
      enabled: bool(env.OFFERWALLGG_ENABLED, false),
      // live: the placement is approved and users may be sent to the wall.
      live: bool(env.OFFERWALLGG_LIVE, false),
      secret: env.OFFERWALLGG_SECRET || '',
      // The placement's display currency, in units per USD. Offerwall.GG sends
      // currencyAmount in that currency, so this is what turns it into cents.
      // Must match the "Units per USD earned" value set on the placement.
      unitsPerUsd: Number(env.OFFERWALLGG_UNITS_PER_USD || 100),
    },
    policies: {
      // Documents every user must hold a current acceptance of, on top of the
      // built-in terms and privacy. Empty by default: adding `rewards` here is
      // what would make a rewards wording change require a fresh acceptance
      // from every existing user, so it is a switch, not an edit.
      extraRequired: (env.POLICIES_EXTRA_REQUIRED || '')
        .split(',').map((s) => s.trim()).filter(Boolean),
    },
    moonetix: {
      // Moonetix stays off until an offerwall exists and the owner turns it on.
      // MOONETIX_ENABLED must be true AND the postback key present. The key is
      // a Worker secret (wrangler secret put MOONETIX_POSTBACK_KEY) and is a
      // different secret from the link hash salt that signs the offerwall link.
      enabled: bool(env.MOONETIX_ENABLED, false),
      live: bool(env.MOONETIX_LIVE, false),
      secret: env.MOONETIX_POSTBACK_KEY || '',
      linkSalt: env.MOONETIX_LINK_SALT || '',
      appId: env.MOONETIX_APP_ID || '',
      currency: env.MOONETIX_CURRENCY || 'USD',
      // Coins per USD on the offerwall. Their wall is set to 100, and 100 Coins
      // is 1 USD is 100 Nova here. Must match the panel setting.
      unitsPerUsd: Number(env.MOONETIX_UNITS_PER_USD || 100),
      // Macro names are chosen in the offerwall's Postback section; these are
      // the documented defaults and MOONETIX_PARAM_MAP (JSON) overrides them.
      params: parseParamMap(env.MOONETIX_PARAM_MAP),
      enforceIpAllowlist: bool(env.MOONETIX_ENFORCE_IP_ALLOWLIST, false),
      ipAllowlist: (env.MOONETIX_IP_ALLOWLIST || '187.124.177.111,2a02:4780:79:782c::1')
        .split(',').map((s) => s.trim()).filter(Boolean),
    },
    email: {
      // 'none' until a real provider (API key + verified sender) is configured.
      transport: env.EMAIL_TRANSPORT || 'none',
      apiKey: env.EMAIL_API_KEY || '',
      from: env.EMAIL_FROM || 'no-reply@earnhub.invalid',
      verifyTtlHours: Number(env.EMAIL_VERIFY_TTL_HOURS || 24),
      resetTtlMinutes: Number(env.PASSWORD_RESET_TTL_MINUTES || 30),
      // A hung or slow provider must not hold a request open, and a retry must
      // not turn into a loop: three attempts, ten seconds each, at most.
      timeoutMs: Number(env.EMAIL_TIMEOUT_MS || 10000),
      maxAttempts: Number(env.EMAIL_MAX_ATTEMPTS || 3),
      retryBaseMs: Number(env.EMAIL_RETRY_BASE_MS || 500),
    },
    providers: {
      ads: provider('ads', 'Rewarded Ads', 'Only networks whose terms allow incentivized traffic.'),
      surveys: provider('surveys', 'Paid Surveys', 'Survey walls that permit reward-based traffic only.'),
      offers: provider('offers', 'Sponsored Offers', 'Offerwalls that permit incentivized completion.'),
    },
    now: () => new Date(),
  };
}
