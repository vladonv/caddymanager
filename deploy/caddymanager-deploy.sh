#!/bin/sh
# Deploy CaddyManager from a git checkout, without Docker:
# git pull, install dependencies, generate build info, build the frontend
# and restart the backend under pm2.
#
# Usage:  deploy/caddymanager-deploy.sh
#
# Environment (all optional):
#   APP_DIR   git checkout to deploy           (default: /opt/caddymanager)
#   PM2_APP   pm2 process name of the backend  (default: caddymanager-backend)
#   NO_PULL   set to 1 to skip `git pull`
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
	PM2_APP=${PM2_APP:-caddymanager-backend}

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
