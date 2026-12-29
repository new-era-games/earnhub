import { localStorageAdapter } from './local.js';
import { githubRepoStorage } from './github-repo.js';

// Storage selection. Order of preference for this project:
//   1. a private GitHub repository (free, no payment method, encrypted at rest)
//   2. a local private directory on a mounted volume
// R2 is deliberately not implemented as a fallback: enabling it needs an R2
// subscription checkout, which needs a payment method, and this project has a
// zero-budget rule. See docs/BACKUPS.md.
export function getStorage(env = process.env) {
  const kind = env.BACKUP_STORAGE || 'github-private-repo';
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
