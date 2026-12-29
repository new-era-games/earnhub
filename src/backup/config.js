// The five values the backup jobs need, and nothing else.
//
// Secrets (GitHub Actions -> Settings -> Secrets and variables -> Actions -> Secrets):
//   BACKUP_CLOUDFLARE_API_TOKEN   Cloudflare token: Account D1:Edit + Workers KV Storage:Edit
//   BACKUP_ENCRYPTION_KEY         32 random bytes, base64
//
// Variables (GitHub Actions -> Settings -> Secrets and variables -> Actions -> Variables):
//   CLOUDFLARE_ACCOUNT_ID         account id, not a secret
//   BACKUP_KV_NAMESPACE_ID        KV namespace that holds the backups, not a secret
//
// Optional, non-secret, all with safe defaults: BACKUP_STORAGE, BACKUP_D1_ID,
// BACKUP_RETENTION_DAYS, BACKUP_KEEP_MIN.
export const REQUIRED_SECRETS = ['BACKUP_CLOUDFLARE_API_TOKEN', 'BACKUP_ENCRYPTION_KEY'];
export const REQUIRED_VARS = ['CLOUDFLARE_ACCOUNT_ID', 'BACKUP_KV_NAMESPACE_ID'];
export const REQUIRED_NAMES = [...REQUIRED_VARS, ...REQUIRED_SECRETS];

export function missingConfig(env = process.env, { storage = env.BACKUP_STORAGE || 'cloudflare-kv' } = {}) {
  if (storage === 'local') return ['BACKUP_ENCRYPTION_KEY', 'BACKUP_DIR'].filter((n) => !String(env[n] || '').trim());
  if (storage === 'github-private-repo') {
    return [...REQUIRED_NAMES, 'BACKUP_GITHUB_TOKEN', 'BACKUP_REPO'].filter((n) => !String(env[n] || '').trim());
  }
  return REQUIRED_NAMES.filter((name) => !String(env[name] || '').trim());
}

export function loadBackupConfig(env = process.env, options = {}) {
  const missing = missingConfig(env, options);
  if (missing.length) {
    // Names only: never print a value, and report every missing name at once so
    // one run of the job tells the operator everything it needs.
    throw new Error(`Missing required configuration: ${missing.join(', ')}`);
  }
  const storage = env.BACKUP_STORAGE || 'cloudflare-kv';
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    apiToken: env.BACKUP_CLOUDFLARE_API_TOKEN,
    storageToken: env.BACKUP_GITHUB_TOKEN || '',
    encryptionKey: env.BACKUP_ENCRYPTION_KEY,
    kvNamespaceId: env.BACKUP_KV_NAMESPACE_ID || '',
    repo: env.BACKUP_REPO || '',
    storage,
    databaseId: env.BACKUP_D1_ID || 'b712c14f-fb80-4428-8a09-19c9f149e9ce',
    retentionDays: Number(env.BACKUP_RETENTION_DAYS || 14),
    keepMin: Number(env.BACKUP_KEEP_MIN || 7),
    dir: env.BACKUP_DIR || '',
  };
}
