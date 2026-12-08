#!/usr/bin/env bash
set -euo pipefail

# Deploy this app from the local machine.
# Pattern: push -> SSH -> remote deploy.sh -> HTTP 200 verify.

# Host facts live in deploy/production.env; DEPLOY_* already in the env win.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
_env_before="$(env | grep '^DEPLOY_' || true)"
# shellcheck disable=SC1091
. "$ROOT/deploy/production.env"
while IFS='=' read -r k v; do [ -n "$k" ] && export "$k=$v"; done <<<"$_env_before"

APP_NAME="$DEPLOY_APP_NAME"
BRANCH="$DEPLOY_BRANCH"
SERVER="${DEPLOY_SERVER:-$DEPLOY_USER@$DEPLOY_HOST}"
SSH_KEY="${DEPLOY_SSH_KEY/#\~/$HOME}"
APP_DIR="$DEPLOY_APP_DIR"
VERIFY_URL="$DEPLOY_VERIFY_URL"

echo "==> Pushing $APP_NAME to origin/$BRANCH"
git push origin "$BRANCH"

echo "==> Running remote deploy.sh for $APP_NAME"
ssh -i "$SSH_KEY" -o IdentitiesOnly=yes "$SERVER" "cd ~/$APP_DIR && git pull --ff-only origin $BRANCH && bash ./deploy.sh"

echo "==> Verifying $VERIFY_URL"
STATUS_CODE="$(curl -fsS -o /dev/null -w "%{http_code}" "$VERIFY_URL" || true)"
echo "HTTP $STATUS_CODE"

if [ "$STATUS_CODE" = "200" ]; then
  echo "==> Deploy successful"
  exit 0
fi

echo "==> Deploy failed verification"
exit 1
