#!/usr/bin/env bash
# Idempotent server provisioning for copt.dev. Run as root on the server.
# Normally invoked by deploy/bootstrap.sh from a workstation; safe to re-run.
#
#   provision.sh system      # packages, deploy user, firewall, postgres, caddy, runtimes, app checkout, .env
#   provision.sh harden-ssh  # disable root + password SSH (bootstrap runs this only after deploy login works)
#   provision.sh caddy       # only (re)install /etc/caddy/Caddyfile + the sites/ folder, validate, reload
#
# Expects production.env and Caddyfile next to this script.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
. "$HERE/production.env"

DEPLOY_HOME="/home/$DEPLOY_USER"
APP_DIR="$DEPLOY_HOME/$DEPLOY_APP_DIR"
DB_NAME="coptdev"
DB_USER="coptdev"
export DEBIAN_FRONTEND=noninteractive

log() { printf '\n==> %s\n' "$*"; }
as_deploy() { sudo -iu "$DEPLOY_USER" bash -lc "$1"; }

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

phase_base() {
  log "Base packages"
  apt-get update -q
  apt-get upgrade -yq
  apt-get install -yq curl ca-certificates gnupg git build-essential unzip \
    ufw fail2ban unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https
  timedatectl set-timezone UTC
  systemctl enable --now fail2ban unattended-upgrades

  local mem_mb
  mem_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  if [ "$mem_mb" -lt 4096 ] && [ ! -f /swapfile ]; then
    log "Adding 4G swapfile (RAM ${mem_mb}MB)"
    fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    echo '/swapfile none swap sw 0 0' >>/etc/fstab
  fi
}

phase_user() {
  log "Deploy user: $DEPLOY_USER"
  id "$DEPLOY_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$DEPLOY_USER"
  usermod -aG sudo "$DEPLOY_USER"
  # A later, joint change will replace NOPASSWD with a scoped helper. Once that
  # file exists, do not put the blanket rule back on every provision.
  if [ -e "/etc/sudoers.d/${DEPLOY_USER}-scoped" ]; then
    log "sudoers: /etc/sudoers.d/${DEPLOY_USER}-scoped exists; leaving sudoers untouched"
  else
    echo "$DEPLOY_USER ALL=(ALL) NOPASSWD:ALL" >"/etc/sudoers.d/$DEPLOY_USER"
    chmod 0440 "/etc/sudoers.d/$DEPLOY_USER"
  fi
  install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$DEPLOY_HOME/.ssh"
  # Merge root's authorized keys into deploy's (never removes existing keys).
  touch "$DEPLOY_HOME/.ssh/authorized_keys"
  cat /root/.ssh/authorized_keys "$DEPLOY_HOME/.ssh/authorized_keys" | sort -u >"$DEPLOY_HOME/.ssh/authorized_keys.new"
  mv "$DEPLOY_HOME/.ssh/authorized_keys.new" "$DEPLOY_HOME/.ssh/authorized_keys"
  chown "$DEPLOY_USER:$DEPLOY_USER" "$DEPLOY_HOME/.ssh/authorized_keys"
  chmod 600 "$DEPLOY_HOME/.ssh/authorized_keys"
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$DEPLOY_HOME/apps" "$DEPLOY_HOME/logs" "$DEPLOY_HOME/data"
}

phase_firewall() {
  log "Firewall (ufw)"
  sed -i 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw
  ufw default deny incoming
  ufw default allow outgoing
  ufw allow 22/tcp
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
}

phase_postgres() {
  log "PostgreSQL $POSTGRES_MAJOR (PGDG)"
  local codename
  codename="$(. /etc/os-release && echo "$VERSION_CODENAME")"
  if [ ! -f /etc/apt/sources.list.d/pgdg.list ]; then
    install -d /usr/share/postgresql-common/pgdg
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main" \
      >/etc/apt/sources.list.d/pgdg.list
    apt-get update -q
  fi
  apt-get install -yq "postgresql-$POSTGRES_MAJOR" "postgresql-client-$POSTGRES_MAJOR"
  systemctl enable --now postgresql
  # Default listen_addresses is 'localhost'; assert it hasn't been widened.
  local listen
  listen="$(sudo -u postgres psql -tAc 'SHOW listen_addresses')"
  [ "$listen" = "localhost" ] || echo "WARNING: postgres listen_addresses=$listen" >&2

  if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'" | grep -q 1; then
    local pw
    pw="$(openssl rand -hex 24)"
    sudo -u postgres psql -q -c "CREATE ROLE $DB_USER LOGIN PASSWORD '$pw';"
    # Hand the password to phase_env via a root-only file; never echoed.
    (umask 077 && echo "$pw" >/root/.coptdev-db-password)
  fi
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 ||
    sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
}

phase_caddy() {
  log "Caddy"
  if [ ! -f /etc/apt/sources.list.d/caddy-stable.list ]; then
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
      gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt >/etc/apt/sources.list.d/caddy-stable.list
    chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -q
  fi
  apt-get install -yq caddy

  # ACME contact email: server-only (repo is public). Pass ACME_EMAIL once; kept afterwards.
  local acme_env=/etc/caddy/acme.env
  if [ -n "${ACME_EMAIL:-}" ]; then
    install -m 640 -o root -g caddy /dev/null "$acme_env.new"
    echo "ACME_EMAIL=$ACME_EMAIL" >"$acme_env.new"
    mv "$acme_env.new" "$acme_env"
  fi
  [ -s "$acme_env" ] || {
    echo "Missing $acme_env. First provision needs: ACME_EMAIL=you@example.com bun run server:provision" >&2
    exit 1
  }
  install -d /etc/systemd/system/caddy.service.d
  printf '[Service]\nEnvironmentFile=%s\n' "$acme_env" >/etc/systemd/system/caddy.service.d/acme-env.conf
  # Creates /run/caddy before start so the admin socket in the Caddyfile can bind.
  printf '[Service]\nRuntimeDirectory=caddy\n' >/etc/systemd/system/caddy.service.d/admin-sock.conf
  systemctl daemon-reload

  # Per-app site files live here (imported by the main Caddyfile). Root-owned:
  # apps install their own file with sudo, never by editing the main Caddyfile.
  install -d -m 755 -o root -g root /etc/caddy/sites

  install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile.new
  caddy fmt --overwrite /etc/caddy/Caddyfile.new >/dev/null 2>&1 || true
  (set -a && . "$acme_env" && caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile.new)
  mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
  systemctl enable caddy
  # The admin address is fixed when the process starts. Restart only while the
  # old TCP listener is still up; after that a reload is enough and stays brief.
  if ss -ltn | awk '$4 ~ /:2019$/ { found=1 } END { exit (found ? 0 : 1) }'; then
    log "Restarting Caddy so the admin socket replaces 127.0.0.1:2019"
    systemctl restart caddy
  else
    systemctl reload-or-restart caddy
  fi
}

phase_runtimes() {
  log "Node $NODE_MAJOR (nvm), Bun, PM2 for $DEPLOY_USER"
  as_deploy '[ -s "$HOME/.nvm/nvm.sh" ] || curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash'
  as_deploy ". \$HOME/.nvm/nvm.sh && nvm install $NODE_MAJOR && nvm alias default $NODE_MAJOR"
  as_deploy '[ -x "$HOME/.bun/bin/bun" ] || curl -fsSL https://bun.sh/install | bash'
  as_deploy '. $HOME/.nvm/nvm.sh && (command -v pm2 >/dev/null || npm install -g pm2)'

  local node_bin
  node_bin="$(as_deploy '. $HOME/.nvm/nvm.sh >/dev/null && dirname "$(command -v node)"')"
  if [ ! -f "/etc/systemd/system/pm2-$DEPLOY_USER.service" ]; then
    env PATH="$PATH:$node_bin" "$node_bin/pm2" startup systemd -u "$DEPLOY_USER" --hp "$DEPLOY_HOME"
  fi
  as_deploy '. $HOME/.nvm/nvm.sh && pm2 install pm2-logrotate >/dev/null 2>&1 || true'
}

# Returns 0 when the checkout exists. Prints the deploy key and returns 1 when GitHub access is missing.
phase_checkout() {
  log "GitHub access + checkout"
  local key="$DEPLOY_HOME/.ssh/id_ed25519_github"
  if [ ! -f "$key" ]; then
    as_deploy "ssh-keygen -q -t ed25519 -N '' -C '$DEPLOY_USER@$DEPLOY_APP_NAME-$PROVIDER' -f ~/.ssh/id_ed25519_github"
    as_deploy "printf 'Host github.com\n  IdentityFile ~/.ssh/id_ed25519_github\n  IdentitiesOnly yes\n' >>~/.ssh/config && chmod 600 ~/.ssh/config"
    as_deploy 'ssh-keyscan -t ed25519 github.com >>~/.ssh/known_hosts 2>/dev/null'
  fi
  if [ -d "$APP_DIR/.git" ]; then
    echo "checkout present: $APP_DIR"
    return 0
  fi
  if as_deploy "git ls-remote '$DEPLOY_REPO' HEAD >/dev/null 2>&1"; then
    as_deploy "git clone '$DEPLOY_REPO' ~/$DEPLOY_APP_DIR"
    return 0
  fi
  # Public repo: read-only HTTPS clone needs no credentials.
  if as_deploy "GIT_TERMINAL_PROMPT=0 git ls-remote '$DEPLOY_REPO_HTTPS' HEAD >/dev/null 2>&1"; then
    as_deploy "git clone '$DEPLOY_REPO_HTTPS' ~/$DEPLOY_APP_DIR"
    return 0
  fi
  cat <<MSG

!! ACTION NEEDED: add this READ-ONLY deploy key to GitHub
!! (repo -> Settings -> Deploy keys -> Add deploy key, leave "Allow write access" unchecked),
!! then re-run provisioning.

$(cat "$key.pub")

MSG
  return 1
}

phase_env() {
  log "App .env"
  if [ -f "$APP_DIR/.env" ]; then
    echo ".env exists; leaving it untouched"
    return 0
  fi
  [ -f /root/.coptdev-db-password ] || {
    echo "No stored DB password and no .env. Reset the coptdev role password manually, then write .env." >&2
    return 1
  }
  local pw key
  pw="$(cat /root/.coptdev-db-password)"
  key="$(openssl rand -base64 32)"
  install -m 600 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /dev/null "$APP_DIR/.env"
  cat >"$APP_DIR/.env" <<ENV
# Production env for $DEPLOY_APP_NAME. Generated by deploy/provision.sh. Never commit.
DATABASE_URL="postgresql://$DB_USER:$pw@localhost:5432/$DB_NAME?schema=public"
NEXT_PUBLIC_APP_URL=https://$DEPLOY_DOMAIN
NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$key
# PM2 apps started by deploy.sh. Add copt-dev-ingest once INGEST_*/GEMINI_API_KEY are set.
PM2_APPS=copt-dev
ENV
  rm -f /root/.coptdev-db-password
}

harden_ssh() {
  log "SSH hardening"
  cat >/etc/ssh/sshd_config.d/00-copt-hardening.conf <<'CONF'
# Managed by copt-dev deploy/provision.sh
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
CONF
  sshd -t
  systemctl reload ssh
  sshd -T | grep -E '^(permitrootlogin|passwordauthentication)'
}

case "${1:-system}" in
  system)
    phase_base
    phase_user
    phase_firewall
    phase_postgres
    phase_caddy
    phase_runtimes
    if phase_checkout; then
      phase_env
      log "System provisioned. Next: first deploy (ssh copt-prod 'cd ~/$DEPLOY_APP_DIR && ./deploy.sh')"
    else
      exit 3
    fi
    ;;
  harden-ssh) harden_ssh ;;
  caddy) phase_caddy ;;
  *) echo "usage: $0 [system|harden-ssh|caddy]" >&2; exit 2 ;;
esac
