// Retention policy for stored backups. Pure function so it can be tested
// against many shapes without touching any storage.
//
// Rules:
//  - the newest backup is never removed;
//  - a backup newer than retentionDays is never removed;
//  - at least keepMin backups are kept, even if they are older than the window;
//  - the plan is only applied after a new backup has been stored and verified.
export function planRetention(items, { retentionDays = 14, keepMin = 7, now = Date.now() } = {}) {
  const sorted = [...items].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  if (sorted.length === 0) return { keep: [], remove: [] };
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  const keep = [];
  const remove = [];
  sorted.forEach((item, index) => {
    const isNewest = index === 0;
    const inWindow = new Date(item.createdAt).getTime() >= cutoff;
    const withinMinimum = keep.length < keepMin;
    if (isNewest || inWindow || withinMinimum) keep.push(item);
    else remove.push(item);
  });
  return { keep, remove };
}

// A backup is only worth keeping if it is complete: both the encrypted file and
// its manifest, with matching keys.
export function pairBackups(files) {
  const byKey = new Map();
  for (const file of files) {
    const isManifest = file.key.endsWith('.json');
    const base = isManifest ? file.key.slice(0, -5) : file.key;
    const entry = byKey.get(base) || { key: base, createdAt: file.createdAt, complete: false };
    if (isManifest) entry.manifestKey = file.key;
    else entry.size = file.size;
    entry.createdAt = entry.createdAt || file.createdAt;
    byKey.set(base, entry);
  }
  for (const entry of byKey.values()) entry.complete = Boolean(entry.manifestKey && entry.size > 0);
  return [...byKey.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
