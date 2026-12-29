# Backups — encrypted, scheduled, restorable

Production data lives in D1 (`earnhub`, `b712c14f-fb80-4428-8a09-19c9f149e9ce`). A backup is a
D1 SQL dump, encrypted on the machine that produced it, plus a manifest that proves what the file is.

## What a backup contains

- `<timestamp>.sql.enc` — `EHENC1` header, 12-byte IV, 16-byte GCM auth tag, AES-256-GCM ciphertext
- `<timestamp>.sql.enc.json` — manifest: created time, source, key fingerprint (first 12 hex of
  SHA-256 of the key, never the key), plaintext and ciphertext SHA-256, byte sizes, table list and
  row counts

Nothing is written into the repository. `BACKUP_DIR` must point outside it; the scripts refuse
nothing there, so the guard is the deploy workflow and the retention job, plus `.gitignore`
(`*.db`, `data/`, `.env`).

## Key

`BACKUP_ENCRYPTION_KEY` is 32 random bytes, base64. It is a secret:

- stored in the vault (entry "EarnHub backup encryption key") and in the GitHub repository secret
  `BACKUP_ENCRYPTION_KEY` used by the scheduled job;
- never committed, never printed, never placed in an artifact;
- the manifest only carries `keyFingerprint`, so a restore can check it has the right key without
  the key ever leaving the secret store.

Generate one: `node -e "import('./src/backup/crypto.js').then(c=>console.log(c.newKey()))"`.

## Running a backup

```bash
export CLOUDFLARE_ACCOUNT_ID=5e2bb8e2f063c5c43ba0ef7a14ea67c6
export CLOUDFLARE_API_TOKEN=<token with D1:Edit>
export BACKUP_ENCRYPTION_KEY=<base64 key>
export BACKUP_DIR=/workspace/backups
node scripts/backup.mjs
```

The script exports D1, encrypts, writes the file and manifest, then decrypts what it just wrote and
compares hashes before it reports success. A failure exits non-zero and prints nothing sensitive.

Scheduled: `.github/workflows/backup.yml` runs daily at 03:15 UTC and on demand. It needs three
repository secrets: `CLOUDFLARE_ACCOUNT_ID`, `BACKUP_CLOUDFLARE_API_TOKEN` (D1:Edit),
`BACKUP_ENCRYPTION_KEY`. Artifacts are kept 14 days; the script also prunes the local directory
(14-day retention, at least 7 files kept).

## Restore procedure

1. Pick the backup and check its manifest: `cat <file>.json`.
2. Decrypt and verify:
   ```bash
   export BACKUP_ENCRYPTION_KEY=<key>
   node scripts/backup-restore.mjs --file /workspace/backups/<file>.sql.enc
   ```
   It refuses to continue if the ciphertext hash, plaintext hash or key fingerprint do not match,
   and it fails on a tampered file because of the GCM tag.
3. Create an **isolated** database and import into it — never production:
   ```bash
   curl -s -X POST "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database" \
     -H "authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' \
     -d '{"name":"earnhub-restore-test"}'
   npx wrangler d1 execute earnhub-restore-test --remote --file=/tmp/<decrypted>.sql -y
   ```
4. Compare row counts with the manifest, then delete the isolated database:
   ```bash
   curl -s -X DELETE "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database/<test-id>" \
     -H "authorization: Bearer $CLOUDFLARE_API_TOKEN"
   ```
5. Only if production is lost: point the Worker at a restored database, or import the dump into the
   production database after taking a fresh backup of whatever is left. That step needs the owner.

## Restore test log

See `docs/RUNBOOK.md` — "Restore evidence" for the tested run and the row counts that matched.
