# Installing without Docker (pm2 + Caddy)

These files run CaddyManager directly on a host: the backend under
[pm2](https://pm2.keymetrics.io/) as an unprivileged `caddymanager` user, the
frontend as static files served by Caddy, which also proxies `/api/*` to the
backend.

| File | Purpose |
|------|---------|
| `caddymanager-deploy.sh` | Pull, install, generate build info, build the frontend, restart the backend |
| `ecosystem.config.example.js` | pm2 process definition and backend environment |
| `Caddyfile.example` | Caddy site for the UI and the API proxy |
| `caddy-resume.conf` | systemd drop-in for `caddy.service` when the local Caddy is managed in sites mode |

## Requirements

- Node.js ≥ 22 (tested with Node 26 / npm 12). No compiler is needed: the
  SQLite driver ships prebuilt binaries.
- pm2 (`npm install -g pm2`)
- Caddy 2
- git

## First install

As root:

```sh
# unprivileged user; its home holds the SQLite database, npm cache and pm2 state
useradd --system --home-dir /var/lib/caddymanager --create-home \
        --shell /usr/sbin/nologin caddymanager

install -d -o caddymanager -g caddymanager /opt/caddymanager
runuser -u caddymanager -- git clone https://github.com/vladonv/caddymanager.git /opt/caddymanager

# backend configuration (outside the repository, readable by the app user only)
install -d -m 750 -g caddymanager /etc/caddymanager
install -m 640 -g caddymanager /opt/caddymanager/deploy/ecosystem.config.example.js /etc/caddymanager/ecosystem.config.js
(umask 027; openssl rand -hex 32 > /etc/caddymanager/jwt_secret)
chgrp caddymanager /etc/caddymanager/jwt_secret
$EDITOR /etc/caddymanager/ecosystem.config.js      # CORS_ORIGIN, paths, ...

# install + build as the app user (no pm2 process yet: skip the restart step).
# Always run its commands from a directory it can read (not /root): processes
# spawned by pm2 inherit the working directory.
cd /var/lib/caddymanager
runuser -u caddymanager -- env HOME=/var/lib/caddymanager sh -c '
  cd /opt/caddymanager/backend  && npm ci && NODE_ENV=production npm run generate-build-info &&
  cd /opt/caddymanager/frontend && npm ci && NODE_ENV=production npm run build &&
  pm2 start /etc/caddymanager/ecosystem.config.js && pm2 save && pm2 kill'

# run that user's pm2 (and the backend) from systemd: unit pm2-caddymanager.
# `pm2 startup` only enables the unit; start it now.
pm2 startup systemd -u caddymanager --hp /var/lib/caddymanager
systemctl start pm2-caddymanager

# web server
cp /opt/caddymanager/deploy/Caddyfile.example /etc/caddy/Caddyfile
$EDITOR /etc/caddy/Caddyfile                         # site address
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy

# optional: make the deploy script available as a command
ln -s /opt/caddymanager/deploy/caddymanager-deploy.sh /usr/local/sbin/caddymanager-deploy
```

Open the UI and sign in as `admin` / `caddyrocks`, then **change the password
right away**.

## Managing the local Caddy (the one serving the UI)

The same Caddy can be managed by CaddyManager in **sites** mode, with the UI
site kept as a locked site so it is always part of what gets applied:

1. **Servers → Add Server**: API URL `http://127.0.0.1`, port `2019`, admin
   API path `/config/`.
2. On the server page, **Sites → Import Caddyfile**: paste
   `/etc/caddy/Caddyfile`. It becomes one site per block.
3. **Sites**: edit the UI site and tick **Locked**, so it cannot be disabled,
   unlinked or deleted by accident.
4. Switch the server to **Sites** mode and open **Preview & apply**: the
   changes should be at most one line, the `hide` list of `file_server`
   (`/etc/caddy/Caddyfile` → `./Caddyfile`). Caddy hides its own config file
   from file servers and names it after the file it was loaded from; the
   adapt API has no file name. Apply it once, so CaddyManager records what it
   applied and reports drift from then on.
5. Make Caddy keep what was applied across restarts. By default the packaged
   `caddy.service` loads `/etc/caddy/Caddyfile` on every start and reload, and
   throws away whatever CaddyManager applied. Override it:

   ```sh
   install -d /etc/systemd/system/caddy.service.d
   cp /opt/caddymanager/deploy/caddy-resume.conf /etc/systemd/system/caddy.service.d/caddymanager.conf
   systemctl daemon-reload && systemctl restart caddy
   ```

   With `--resume`, Caddy starts from the last config it was given
   (`autosave.json`); `/etc/caddy/Caddyfile` is only used when there is none,
   so leave the UI site in it as a fallback. `systemctl reload caddy` then
   re-loads `autosave.json` instead of the Caddyfile.

To go back: remove the drop-in, `systemctl daemon-reload && systemctl restart
caddy`, and switch the server back to **Config** mode.

## Updating

```sh
caddymanager-deploy
```

It runs `git pull --ff-only`, `npm ci` for both parts, regenerates build info,
rebuilds the frontend and restarts the backend. Started as root, it re-runs
itself as `caddymanager`. `APP_DIR`, `APP_USER`, `PM2_APP` and `NO_PULL=1`
change its defaults; see the script header.

pm2 commands for the backend must run as the app user, e.g.:

```sh
cd /var/lib/caddymanager && runuser -u caddymanager -- env HOME=/var/lib/caddymanager pm2 logs caddymanager-backend
```

## Notes

- The backend listens on `127.0.0.1:3000` (`HOST`), so it is reachable only
  through Caddy.
- npm ≥ 12 runs dependency install scripts only when they are listed in
  `allowScripts` in `package.json`; the scripts that are not needed are
  explicitly denied there.
- If the Caddy instance serving the UI is managed by CaddyManager in
  **config** mode, applying a configuration to it replaces the UI site too.
  Use sites mode as described above.
