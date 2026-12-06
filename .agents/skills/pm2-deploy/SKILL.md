---
name: pm2-deploy
description: PM2 process management and deployment for copt.dev production server. Covers SSH access (key path, nvm/PATH setup for non-interactive sessions), deploying code, managing PM2 processes, checking server status/logs, restarting the app, rolling back deployments, or troubleshooting the production environment. Use this skill whenever you need to SSH into the server, deploy, or run any remote command. Triggers on "deploy", "pm2", "server status", "production logs", "restart app", "rollback", "server health", "ssh", "server".
---

# PM2 Deploy — copt.dev

App-specific deployment and PM2 operations for `copt.dev`. Shared server conventions (layout, Caddy, onboarding other apps): `docs/deployment/shared-server-app.md`.

## Host & Access

Host facts (IPv4/IPv6, user, key, paths, runtime pins) live **only** in `deploy/production.env`. Read it; don't copy the IP into prose.

SSH aliases (in the operator's `~/.ssh/config`, multiplexed via ControlMaster so repeated commands reuse one connection):

```bash
ssh copt-prod 'pm2 status'        # deploy user (root login is disabled after provisioning)
```

Alias missing? Use `ssh -i ~/.ssh/id_ed25519_hetzner deploy@<DEPLOY_HOST>`. The key is passphrase-protected; it must already be in the agent (`ssh-add -l`). Ask the user to run `! ssh-add --apple-use-keychain ~/.ssh/id_ed25519_hetzner` rather than handling the passphrase.

Non-interactive SSH sessions still load nvm via `~/.bashrc` in practice, but scripts must not rely on it: source `$HOME/.nvm/nvm.sh` and prepend `$HOME/.bun/bin` to `PATH` (see `deploy.sh`).

## Rebuild the Server From Zero

`bun run server:provision` (`deploy/bootstrap.sh` → `deploy/provision.sh` on the host). Idempotent. Installs packages, deploy user, ufw, PostgreSQL (PGDG), Caddy (`deploy/Caddyfile`), nvm/Node, Bun, PM2, clones the repo, and generates the server `.env` (DB password + Server Actions key) once. It closes root/password SSH only after it confirms deploy login works. Then run `ssh copt-prod 'cd ~/apps/copt-dev && ./deploy.sh'`.

## Deploy

```bash
bun run deploy
```

Runs `scripts/deploy-remote.sh` which pushes to main, SSHes in, runs `deploy.sh`, and verifies HTTP 200.

Remote `deploy.sh` steps:

1. `git pull --ff-only origin main`
2. `bun install`
3. `bun run db:migrate:deploy` (Prisma migrations)
4. `bun run db:sync-posts` (sync MDX posts to DB)
5. Build to `.next-builds/<timestamp>/`, symlink `.next-builds/current`
6. `pm2 reload` (zero-downtime cluster reload)
7. Prune old builds, keeping last 3

## PM2 Quick Ref

```bash
pm2 status
pm2 describe copt-dev
pm2 logs copt-dev --lines 200
pm2 reload copt-dev                     # zero-downtime
pm2 restart copt-dev                    # hard restart
pm2 reload ecosystem.config.cjs --update-env
pm2 scale copt-dev 2
pm2 save
```

## Ecosystem Config

Key settings in `ecosystem.config.cjs`:

- `instances: 2` — cluster mode, zero-downtime reload
- `exec_mode: "cluster"`
- `max_memory_restart: "1G"` (Next 16 on Node 24 idles at ~450-650 MB per worker; 512M caused daily restarts)
- `BUILD_DIR: ".next-builds/current"`

## Rollback

Build rollback:

```bash
cd ~/apps/copt-dev/.next-builds
ls -lt
ln -sfn <previous-timestamp> current
pm2 reload copt-dev
```

Code rollback:

```bash
cd ~/apps/copt-dev
git log --oneline -5
git checkout <commit> -- .
pm2 reload copt-dev
```

## Troubleshooting

### App not responding

```bash
pm2 status
pm2 logs copt-dev --lines 50
pm2 restart copt-dev
```

### Fork-to-cluster migration

```bash
pm2 delete copt-dev
pm2 start ecosystem.config.cjs
pm2 save
```

### Env var changes

Adding/changing: `pm2 reload ecosystem.config.cjs --update-env`

Removing: `pm2 delete <app> && pm2 start ecosystem.config.cjs --only "$PM2_APPS" && pm2 save`.

## Validation Checklist

```bash
ssh copt-prod true                                    # access + alias
ssh copt-prod 'pm2 status'                            # copt-dev online
ssh copt-prod 'curl -s -o /dev/null -w "%{http_code}\n" 127.0.0.1:3000'
curl -sI https://copt.dev | head -1                   # 200
```

## Canonical Docs

1. `deploy/production.env` (host facts) and `deploy/provision.sh` (server setup)
2. `docs/deployment/shared-server-app.md`
3. `deploy.sh`
4. `ecosystem.config.cjs`
5. `scripts/deploy-remote.sh`

## Resources

For PM2 command reference, see `references/api_reference.md`.
