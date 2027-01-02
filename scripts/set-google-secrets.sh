#!/usr/bin/env bash
# Put the Google OAuth client id and secret on the EarnHub Worker as secrets.
#
# The secret is never typed here and never printed: it is read from the vault
# into a private file, piped into `wrangler secret put`, and the file is removed
# in the same command. Run this after the OAuth client exists in Google Cloud
# Console and its secret is saved in the vault entry
# "Google OAuth client secret — EarnHub".
#
# Usage:
#   scripts/set-google-secrets.sh <worker-config> <redirect-uri>
# Example (staging):
#   scripts/set-google-secrets.sh wrangler.toml https://earnhub-staging.pages.dev/api/auth/google/callback
# Example (production, only when the owner says so):
#   scripts/set-google-secrets.sh wrangler.production.toml https://getearnhub.pages.dev/api/auth/google/callback
set -euo pipefail

CONFIG="${1:?worker config, e.g. wrangler.toml}"
REDIRECT_URI="${2:?redirect URI registered in Google Cloud Console}"
VAULT_NAME="${GOOGLE_VAULT_ITEM:-Google OAuth client secret — EarnHub}"

cd "$(dirname "$0")/.."

# The redirect URI and the client id are not secrets; the redirect URI is config
# because staging and production answer on different origins.
python3 - "$CONFIG" "$REDIRECT_URI" <<'PY'
import re, sys
config, uri = sys.argv[1], sys.argv[2]
text = open(config, encoding='utf-8').read()
line = f'GOOGLE_REDIRECT_URI = "{uri}"\n'
if re.search(r'^GOOGLE_REDIRECT_URI\s*=', text, re.M):
    text = re.sub(r'^GOOGLE_REDIRECT_URI\s*=.*$', line.strip(), text, flags=re.M)
else:
    text = text.replace('[vars]\n', '[vars]\n' + line, 1)
open(config, 'w', encoding='utf-8').write(text)
print(f'{config}: GOOGLE_REDIRECT_URI = {uri}')
PY

echo "Next: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Worker secrets."
echo "  Client id (not a secret) — paste it when prompted:"
npx wrangler secret put GOOGLE_CLIENT_ID --config "$CONFIG"
echo "  Client secret — read from the vault into a private file, never printed:"
SECRET_FILE="$(tools vault write-file --key password --name "$VAULT_NAME" --return-channel app_chat --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["path"])')"
npx wrangler secret put GOOGLE_CLIENT_SECRET --config "$CONFIG" < "$SECRET_FILE"
rm -f "$SECRET_FILE"
echo "Done. Deploy the Worker, then the Pages project, and check /api/auth/google/available returns {\"enabled\":true}."
