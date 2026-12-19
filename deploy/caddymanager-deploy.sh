#!/bin/sh
# Deploy CaddyManager from a git checkout, without Docker:
# git pull, install dependencies, generate build info, build the frontend
# and restart the backend under pm2.
#
# Usage:  deploy/caddymanager-deploy.sh
#
# Environment (all optional):
#   APP_DIR   git checkout to deploy           (default: /opt/caddymanager)
#   APP_USER  user owning APP_DIR and pm2      (default: caddymanager)
#   PM2_APP   pm2 process name of the backend  (default: caddymanager-backend)
#   NO_PULL   set to 1 to skip `git pull`
#
# Run it as APP_USER, or as root: root re-runs it as APP_USER (if that user
# exists), so the checkout, npm cache and pm2 daemon all stay unprivileged.
#
# The pm2 process must already exist (pm2 start <ecosystem file>); this script
# only restarts it. The frontend is built into frontend/dist, to be served by
# a web server (e.g. Caddy) that proxies /api/* to the backend.
#
# Requires Node.js >= 22 (npm >= 12 honours "allowScripts" in package.json).

# Everything runs inside main(): `git pull` may rewrite this very file, and
# the shell has already parsed the whole function body before running it.
main() {
	set -eu

	APP_DIR=${APP_DIR:-/opt/caddymanager}
	APP_USER=${APP_USER:-caddymanager}
	PM2_APP=${PM2_APP:-caddymanager-backend}

	if [ "$(id -u)" = 0 ] && id "$APP_USER" >/dev/null 2>&1; then
		app_home=$(getent passwd "$APP_USER" | cut -d: -f6)
		script=$(readlink -f "$0")
		# the caller's cwd (e.g. /root) may be unreadable for APP_USER, and
		# processes spawned by pm2 inherit it
		cd "$app_home"
		exec runuser -u "$APP_USER" -- env HOME="$app_home" \
			APP_DIR="$APP_DIR" APP_USER="$APP_USER" PM2_APP="$PM2_APP" \
			NO_PULL="${NO_PULL:-0}" sh "$script" "$@"
	fi

	cd "$APP_DIR"

	if [ "${NO_PULL:-0}" != 1 ]; then
		git pull --ff-only
	fi

	echo "==> backend"
	cd "$APP_DIR/backend"
	npm ci --no-audit --no-fund
	NODE_ENV=production npm run generate-build-info

	echo "==> frontend"
	cd "$APP_DIR/frontend"
	npm ci --no-audit --no-fund
	# prebuild regenerates the frontend build info
	NODE_ENV=production npm run build

	echo "==> restart $PM2_APP"
	pm2 restart "$PM2_APP" --update-env
	pm2 save

	echo "Deployed $(git -C "$APP_DIR" rev-parse --short HEAD)"
}

main "$@"
