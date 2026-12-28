#!/usr/bin/env bash
set -euo pipefail

rand() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32 | tr -d '\n'
  else
    node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  fi
}

PASSWORD="$(rand)"
MCP="$(rand)"
SESSION="$(rand)"

HASH="$(
  PASSWORD="$PASSWORD" node -e "
    const { randomBytes, scryptSync } = require('crypto');
    const salt = randomBytes(16);
    const hash = scryptSync(process.env.PASSWORD, salt, 32);
    process.stdout.write('scrypt\$' + salt.toString('hex') + '\$' + hash.toString('hex'));
  "
)"

cat <<EOF
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ)
# Store this file privately. The web password is shown once below.

DOMAIN=line.example.com
WEB_PASSWORD=
WEB_PASSWORD_HASH=${HASH}
MCP_BEARER_TOKEN=${MCP}
SESSION_SECRET=${SESSION}
HOST=0.0.0.0
PORT=3000
DATA_DIR=/data
PUBLIC_DIR=/app/public
COOKIE_SECURE=true
TRUST_PROXY=true
LOGIN_MAX_ATTEMPTS=8
LOGIN_WINDOW_MS=900000
LINE_MIN_INTERVAL_MS=350

# Web UI password (save this, it is not stored in .env):
# ${PASSWORD}
EOF
