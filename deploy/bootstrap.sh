#!/usr/bin/env bash
# Provision (or re-provision) the production server from this workstation.
# Idempotent: safe to re-run. Usage: bun run server:provision
# Caddy only (no apt upgrade, no SSH changes): bun run server:caddy
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
. "$ROOT/deploy/production.env"
KEY="${DEPLOY_SSH_KEY/#\~/$HOME}"
SSH_OPTS=(-i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new)
DEPLOY_TARGET="$DEPLOY_USER@$DEPLOY_HOST"

run_root() { ssh "${SSH_OPTS[@]}" "root@$DEPLOY_HOST" "$@"; }

# sudo over ssh. -t so a password prompt works once NOPASSWD is gone.
# Do not pass -n: passwordless sudo still succeeds, and a required password can be typed.
run_privileged() {
  if [ -n "$SUDO" ]; then
    ssh -t "${SSH_OPTS[@]}" "$DEPLOY_TARGET" "$@"
  else
    run_root "$@"
  fi
}

# After hardening, root login is closed: go through deploy + sudo instead.
if ssh "${SSH_OPTS[@]}" -o BatchMode=yes -o ConnectTimeout=10 "root@$DEPLOY_HOST" true 2>/dev/null; then
  REMOTE=(run_root)
  SUDO=""
else
  echo "==> root login closed; using deploy with sudo"
  REMOTE=(ssh "${SSH_OPTS[@]}" "$DEPLOY_TARGET")
  SUDO="sudo"
fi

STAGE="/tmp/copt-provision"
echo "==> Uploading provisioning files"
"${REMOTE[@]}" "rm -rf $STAGE && mkdir -p $STAGE"
tar -C "$ROOT/deploy" -cf - provision.sh production.env Caddyfile | "${REMOTE[@]}" "tar -C $STAGE -xf -"

PHASE="${1:-system}"
if [ "$PHASE" = "caddy" ]; then
  echo "==> Running provision.sh caddy"
  run_privileged "$SUDO bash $STAGE/provision.sh caddy && $SUDO rm -rf $STAGE"
  echo "==> Caddy updated"
  exit 0
fi

echo "==> Running provision.sh system"
set +e
# ACME_EMAIL (optional after first run) is forwarded, never stored in the repo.
ENV_FWD=""
[ -n "${ACME_EMAIL:-}" ] && ENV_FWD="env ACME_EMAIL=$(printf %q "$ACME_EMAIL")"
run_privileged "$SUDO $ENV_FWD bash $STAGE/provision.sh system"
rc=$?
set -e
if [ "$rc" -eq 3 ]; then
  echo "==> Waiting on the GitHub deploy key above. Add it, then re-run: bun run server:provision"
  exit 3
fi
[ "$rc" -eq 0 ] || exit "$rc"

echo "==> Verifying deploy login before closing root/password SSH"
ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$DEPLOY_TARGET" 'sudo -n true && echo deploy-login-ok'
ssh -t "${SSH_OPTS[@]}" "$DEPLOY_TARGET" "sudo bash $STAGE/provision.sh harden-ssh && sudo rm -rf $STAGE"
echo "==> Provisioning complete"
