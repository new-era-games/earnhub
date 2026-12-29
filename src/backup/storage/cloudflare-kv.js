// Storage adapter for Cloudflare Workers KV.
//
// One KV key per file: `<backup>.sql.enc` and `<backup>.sql.enc.json`. The
// upload carries metadata {createdAt} so retention can sort keys without
// downloading them. Values are capped at 25 MiB, far above a D1 dump of this
// project.
//
// The token only needs Account -> Workers KV Storage -> Edit (plus D1 -> Edit
// for the export). No Workers Scripts, no Pages.
const API = 'https://api.cloudflare.com/client/v4';

export function cloudflareKvStorage({ accountId, namespaceId, token }) {
  if (!accountId || !namespaceId || !token) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID, BACKUP_KV_NAMESPACE_ID and BACKUP_CLOUDFLARE_API_TOKEN are required');
  }
  const base = `${API}/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`;
  const headers = { authorization: `Bearer ${token}` };

  async function json(res, what) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) {
      throw new Error(`KV ${what} failed: ${res.status} ${JSON.stringify(body.errors || body)}`);
    }
    return body.result;
  }

  return {
    name: 'cloudflare-kv',
    describe: () => ({ adapter: 'cloudflare-kv', namespaceId, accountId }),
    async list() {
      const result = await json(await fetch(`${base}/keys?limit=1000`, { headers }), 'list');
      return result
        .filter((k) => k.name.endsWith('.enc') || k.name.endsWith('.enc.json'))
        .map((k) => ({
          key: k.name,
          size: Number(k.metadata?.size ?? 0),
          createdAt: k.metadata?.createdAt || new Date(k.expiration ?? Date.now()).toISOString(),
        }));
    },
    async put(key, buffer) {
      const form = new FormData();
      form.append('metadata', JSON.stringify({ createdAt: new Date().toISOString(), size: buffer.length }));
      form.append('value', new Blob([buffer]));
      const res = await fetch(`${base}/values/${encodeURIComponent(key)}`, { method: 'PUT', headers, body: form });
      await json(res, `put ${key}`);
      return { key, size: buffer.length };
    },
    async get(key) {
      const res = await fetch(`${base}/values/${encodeURIComponent(key)}`, { headers });
      if (res.status === 404) throw new Error(`Backup not found in storage: ${key}`);
      if (!res.ok) throw new Error(`KV get ${key} failed: ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async delete(key) {
      const res = await fetch(`${base}/values/${encodeURIComponent(key)}`, { method: 'DELETE', headers });
      if (res.status === 404) return { deleted: false };
      await json(res, `delete ${key}`);
      return { deleted: true };
    },
  };
}
