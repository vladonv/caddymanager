# Installing without Docker (pm2 + Caddy)

These files run CaddyManager directly on a host: the backend under
[pm2](https://pm2.keymetrics.io/), the frontend as static files served by
Caddy, which also proxies `/api/*` to the backend.

| File | Purpose |
|------|---------|
| `caddymanager-deploy.sh` | Pull, install, generate build info, build the frontend, restart the backend |
| `ecosystem.config.example.js` | pm2 process definition and backend environment |
| `Caddyfile.example` | Caddy site for the UI and the API proxy |

## Requirements

- Node.js ≥ 22 (tested with Node 26 / npm 12). No compiler is needed: the
  SQLite driver ships prebuilt binaries.
- pm2 (`npm install -g pm2`)
- Caddy 2
- git

## First install

```sh
git clone https://github.com/vladonv/caddymanager.git /opt/caddymanager

# backend configuration (kept outside the repository)
install -d -m 700 /etc/caddymanager
install -m 600 /opt/caddymanager/deploy/ecosystem.config.example.js /etc/caddymanager/ecosystem.config.js
(umask 077; openssl rand -hex 32 > /etc/caddymanager/jwt_secret)
install -d /var/lib/caddymanager
$EDITOR /etc/caddymanager/ecosystem.config.js      # CORS_ORIGIN, paths, ...

# install + build (no pm2 process yet, so skip the restart step)
cd /opt/caddymanager/backend  && npm ci && NODE_ENV=production npm run generate-build-info
cd /opt/caddymanager/frontend && npm ci && NODE_ENV=production npm run build

# start the backend and make pm2 start it on boot
pm2 start /etc/caddymanager/ecosystem.config.js
pm2 save
pm2 startup systemd

# web server
cp /opt/caddymanager/deploy/Caddyfile.example /etc/caddy/Caddyfile
$EDITOR /etc/caddy/Caddyfile                         # site address
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy

# optional: make the deploy script available as a command
ln -s /opt/caddymanager/deploy/caddymanager-deploy.sh /usr/local/sbin/caddymanager-deploy
```

Open the UI and sign in as `admin` / `caddyrocks`, then **change the password
right away**.

## Updating

```sh
caddymanager-deploy
```

It runs `git pull --ff-only`, `npm ci` for both parts, regenerates build info,
rebuilds the frontend and restarts the backend. `APP_DIR`, `PM2_APP` and
`NO_PULL=1` change its defaults; see the script header.

## Notes

- The backend listens on `127.0.0.1:3000` (`HOST`), so it is reachable only
  through Caddy.
- npm ≥ 12 runs dependency install scripts only when they are listed in
  `allowScripts` in `package.json`; the scripts that are not needed are
  explicitly denied there.
- If the Caddy instance serving the UI is also managed by CaddyManager,
  applying a configuration to it replaces the UI site too (see
  `Caddyfile.example`).
