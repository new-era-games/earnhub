# Backups — encrypted, private, restorable

Production data lives in D1 (`earnhub`, `b712c14f-fb80-4428-8a09-19c9f149e9ce`). A backup is a D1 SQL
dump, encrypted where it is produced, stored in a **private** repository, and paired with a manifest
that proves what the file is.

## Where backups live

| | |
| --- | --- |
| Storage | `new-era-games/earnhub-backups` — a **private** GitHub repository |
| Path | `backups/` |
| Files | `<timestamp>-<suffix>.sql.enc` and `<timestamp>-<suffix>.sql.enc.json` |
| Public exposure | none: no Actions artifacts, no public repository, no link |

The application repository is public. Backups must never be attached to it: not as an artifact, not
as a release asset, not as a committed file. `test/backup-storage.test.js` fails the build if
`backup.yml` grows an `upload-artifact` step.

Cloudflare R2 is deliberately **not** used: enabling R2 requires completing an R2 subscription
checkout, which needs a payment method. That is out of scope for a zero-budget project, so the
storage layer throws `Unsupported BACKUP_STORAGE: r2` instead of pretending to support it.

## What a backup contains

- `EHENC1` header, random 12-byte IV, 16-byte GCM auth tag, AES-256-GCM ciphertext
- manifest: created time, source (`d1:<id>` plus bookmark), key fingerprint (first 12 hex of the
  SHA-256 of the key, never the key), plaintext and ciphertext SHA-256, byte sizes, table list and
  row counts

## Order of operations (this is the safety property)

1. export, encrypt, build the manifest;
2. upload both files to private storage;
3. **download them again** and compare hashes and key fingerprint;
4. only after step 3 succeeds, apply retention.

A failed export, upload or read-back exits non-zero and prunes nothing. A backup that cannot be read
back is treated as no backup at all.

## Retention

- window: **14 days** (`BACKUP_RETENTION_DAYS`)
- floor: **7 backups** (`BACKUP_KEEP_MIN`), even if they are older than the window
- the newest backup is never removed
- retention runs against the storage listing, so it works across separate scheduled runs, not only
  inside one runner

Current state after the first day of runs: **8 backups stored, all 8 verified** (see the evidence
below). The floor of 7 is met; pruning starts once backups age past 14 days.

## Keys

`BACKUP_ENCRYPTION_KEY` is 32 random bytes, base64. It lives in:

- the vault (entry "EarnHub backup encryption key"), which is the recovery copy;
- the GitHub repository secret `BACKUP_ENCRYPTION_KEY` used by the scheduled job.

It is never committed, never printed, never uploaded. Generate one with
`node -e "import('./src/backup/crypto.js').then(c=>console.log(c.newKey()))"`.

### Key rotation

Rotation re-encrypts nothing automatically. The safe sequence:

1. Generate a new key and add it as `BACKUP_ENCRYPTION_KEY_NEXT` (vault + repository secret).
2. Run one backup with the new key; its manifest carries a new `keyFingerprint`.
3. Keep the old key available (vault) until every backup encrypted with it has aged out of the
   retention window.
4. Swap `BACKUP_ENCRYPTION_KEY` to the new value and drop the old one from the vault.

### Key recovery

If the key is lost, the encrypted backups are unreadable. There is no escrow and no backdoor. The
recovery path is the vault copy; if the vault copy is also lost, the only remaining source of truth
is the production database, so take a fresh backup with a new key immediately and treat older
backups as unreadable. The manifest's `keyFingerprint` tells you which key a file needs without
revealing it.

## Running a backup

```bash
export CLOUDFLARE_ACCOUNT_ID=5e2bb8e2f063c5c43ba0ef7a14ea67c6
export CLOUDFLARE_API_TOKEN=<D1:Edit token, backup-only>
export BACKUP_STORAGE=github-private-repo
export BACKUP_REPO=new-era-games/earnhub-backups
export BACKUP_GITHUB_TOKEN=<token with contents:write on that repo only>
export BACKUP_ENCRYPTION_KEY=<base64 key>
node scripts/backup.mjs
```

Scheduled: `.github/workflows/backup.yml`, daily 03:15 UTC, plus manual dispatch.

## Restore drill (automatic)

```bash
node scripts/backup-restore.mjs          # newest backup
node scripts/backup-restore.mjs --file <key>   # a specific one
```

It fetches the backup from private storage, verifies the manifest and both hashes, decrypts in
memory to a temporary file, creates a throwaway D1 database, imports every statement, compares all
14 tables plus the ledger count and total against production, prints the comparison, deletes the
throwaway database and removes the temporary file. It never writes to production.
`.github/workflows/restore-drill.yml` runs it weekly.

### Evidence — 2026-12-29

```
storage:      github-private-repo new-era-games/earnhub-backups (private)
backup:       earnhub-2026-12-29_19-20-58-9ffa37.sql.enc
keyFingerprint: f4b9ed0cb518
plaintextSha256: 6edc92a54768fa1e2b061607f21ac9d3b7391f55e11456f983b6b4d5b710ffdd
ciphertextSha256: e5dfc516abc72c75665cccaeca737b806a94a672eb01bddfed52bbfd5cfee4c7
tables in dump: 14, statements executed: 146
isolated database: aa76ecde-b61c-463e-abd1-d0e8a2750587 (deleted after the drill)
all 14 tables matched production; ledger 8 entries / 160 cents in both
retained backups: 8, all 8 decrypt and match their manifests
failed-run drill: an invalid GitHub token exits non-zero and removes nothing (6 files before, 6 after)
```

## Credentials

| Secret | Scope | Used by |
| --- | --- | --- |
| `BACKUP_CLOUDFLARE_API_TOKEN` | Account **D1: Edit** only | backup export and restore drill |
| `BACKUP_GITHUB_TOKEN` | contents read/write on `earnhub-backups` only | storage adapter |
| `BACKUP_ENCRYPTION_KEY` | encryption key | both scripts |
| `CLOUDFLARE_ACCOUNT_ID` | identifier, not a secret | both scripts |

None of these is the application deploy credential, which keeps Workers Scripts and Pages
permissions and is not used by the backup path.
