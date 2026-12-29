import { localStorageAdapter } from './local.js';
import { githubRepoStorage } from './github-repo.js';
import { cloudflareKvStorage } from './cloudflare-kv.js';

// Storage selection. The default is Cloudflare Workers KV: it is on the free
// plan, needs no payment method, no extra credential (the same Cloudflare token
// covers it) and keeps the backup inside the account that owns the data.
// A private GitHub repository stays available as a secondary option, and a
// local directory for tests. R2 is deliberately not implemented: enabling it
// needs a subscription checkout with a payment method.
export function getStorage(env = process.env) {
  const kind = env.BACKUP_STORAGE || 'cloudflare-kv';
  if (kind === 'cloudflare-kv') {
    return cloudflareKvStorage({
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      namespaceId: env.BACKUP_KV_NAMESPACE_ID,
      token: env.BACKUP_CLOUDFLARE_API_TOKEN,
    });
  }
  if (kind === 'local') {
    if (!env.BACKUP_DIR) throw new Error('BACKUP_DIR is required for local storage');
    return localStorageAdapter(env.BACKUP_DIR);
  }
  if (kind === 'github-private-repo') {
    return githubRepoStorage({
      repo: env.BACKUP_REPO,
      token: env.BACKUP_GITHUB_TOKEN,
      branch: env.BACKUP_REPO_BRANCH || 'main',
      path: env.BACKUP_REPO_PATH || 'backups',
    });
  }
  throw new Error(`Unsupported BACKUP_STORAGE: ${kind}`);
}
