// Storage adapter for a PRIVATE GitHub repository holding encrypted backups.
//
// The token only needs contents:write on that one repository, so it is
// separate from the deployment credentials and cannot touch the application
// repository. The repository is private: backups are never published as public
// Actions artifacts.
const API = 'https://api.github.com';

export function githubRepoStorage({ repo, token, branch = 'main', path = 'backups' }) {
  if (!repo || !token) throw new Error('BACKUP_REPO and BACKUP_GITHUB_TOKEN are required');
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'earnhub-backup',
  };
  const contentsUrl = (key) => `${API}/repos/${repo}/contents/${path ? `${path}/` : ''}${encodeURIComponent(key)}`;

  async function readFile(key) {
    const res = await fetch(`${contentsUrl(key)}?ref=${branch}`, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub read failed for ${key}: ${res.status}`);
    return res.json();
  }

  return {
    name: 'github-private-repo',
    describe: () => ({ adapter: 'github-private-repo', repo, path, branch }),
    async list() {
      const res = await fetch(`${API}/repos/${repo}/contents/${path}?ref=${branch}`, { headers });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`GitHub list failed: ${res.status}`);
      const items = await res.json();
      return items
        .filter((i) => i.type === 'file' && (i.name.endsWith('.enc') || i.name.endsWith('.enc.json')))
        .map((i) => ({ key: i.name, size: i.size, createdAt: new Date().toISOString(), sha: i.sha }));
    },
    async put(key, buffer) {
      const existing = await readFile(key);
      const body = {
        message: `backup: ${key}`,
        content: Buffer.from(buffer).toString('base64'),
        branch,
      };
      if (existing?.sha) body.sha = existing.sha;
      const res = await fetch(contentsUrl(key), { method: 'PUT', headers, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`GitHub upload failed for ${key}: ${res.status} ${await res.text()}`);
      return { key, size: buffer.length };
    },
    async get(key) {
      const meta = await readFile(key);
      if (!meta) throw new Error(`Backup not found in storage: ${key}`);
      if (meta.content) return Buffer.from(meta.content, 'base64');
      const res = await fetch(meta.download_url, { headers });
      if (!res.ok) throw new Error(`GitHub download failed for ${key}: ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async delete(key) {
      const meta = await readFile(key);
      if (!meta) return { deleted: false };
      const res = await fetch(contentsUrl(key), {
        method: 'DELETE', headers,
        body: JSON.stringify({ message: `retention: remove ${key}`, sha: meta.sha, branch }),
      });
      if (!res.ok) throw new Error(`GitHub delete failed for ${key}: ${res.status}`);
      return { deleted: true };
    },
  };
}
