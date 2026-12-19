# Shipyard

Shipyard is a small web dashboard for running deploy scripts from `~/bin`. Each app in `apps.yaml` gets a card with a Deploy button, live logs, its deployed version and a run history. You can run several apps in parallel or in sequence, and stop a running deploy. Access is limited to one GitHub account.

## Requirements

- Node 20+
- Ubuntu with systemd and nginx

## Setup

1. Create a GitHub OAuth app. Set the callback URL to `https://<your-domain>/api/auth/callback/github`.
2. Find your numeric GitHub ID:

   ```bash
   gh api user --jq .id
   ```

3. Copy the example files and fill them in:

   ```bash
   cp .env.example .env
   cp apps.example.yaml apps.yaml
   ```

   Add `repo: owner/name` (or a list of them) to an app to show links to its GitHub repositories on the card.

   Set `SHIPYARD_ALLOWED_GITHUB_ID` to your numeric ID, plus the OAuth client ID and secret. Generate `AUTH_SECRET` with `openssl rand -base64 32`.

4. Install and build:

   ```bash
   npm ci && npm run build
   ```

5. Install the systemd user unit, so scripts run as your user:

   ```bash
   mkdir -p ~/.config/systemd/user && cp deploy/shipyard.service ~/.config/systemd/user/ && systemctl --user enable --now shipyard && loginctl enable-linger $USER
   ```

   The unit expects the repository in `~/shipyard`. With nvm or another user-local Node, add `Environment=PATH=<node bin dir>:/usr/local/bin:/usr/bin:/bin` to the unit so `node` resolves.

   `AUTH_URL` must be the public https origin (for example `https://shipyard.example.com`). Shipyard runs behind nginx on plain http, so without it the login redirect and the auth callbacks would point at `http://127.0.0.1:3000`.

6. Put nginx in front. Adapt `deploy/nginx.conf` (server name, certificates) and enable it. It rate-limits `/api/auth/` and sets `X-Forwarded-Host`, which the app uses for its Origin check.

## Tests

Run unit and API tests one file at a time:

```bash
npx vitest run tests/lib/<file>
```

Run the end-to-end suite (builds the app and starts it on port 3100):

```bash
npx playwright install chromium
npm run test:e2e
```

## Deploying on the home server

The server runs Shipyard as a systemd service on `127.0.0.1:5010`. Clone the repo to `~/shipyard`, create `.env` and `apps.yaml` there (both are gitignored), and install the launcher:

```bash
printf '#!/usr/bin/env bash\nexec python3 /home/alex/shipyard/scripts/deploy-shipyard.py "$@"\n' > ~/bin/shipyard
chmod +x ~/bin/shipyard
shipyard            # deploy; also: restart | status | logs | stop
```

A deploy builds the new version in `~/shipyard/releases/<commit>-<time>` while the current one keeps running, starts it on port 5011 as a smoke test, then switches the `~/shipyard/current` link and restarts the service. If the new version does not answer after the switch, the previous release is restored. Only the three newest releases are kept. `.env`, `apps.yaml` and `data/` are shared by all releases through symlinks. A failed deploy sends an email (when `SHIPYARD_SMTP_*` is set) and writes a result file that Shipyard shows as the run status.

### Redeploying from the website

Add Shipyard to `apps.yaml` with `selfDeploy: true`, script `~/bin/shipyard` and `versionUrl: http://127.0.0.1:5010/api/version`. Its Deploy button starts the launcher as a separate systemd unit (`shipyard-deploy-<run>`), so the restart does not kill it. Shipyard has no Stop buttons, and it cannot be deployed in the same batch as other apps. The checkout in `~/shipyard` is moved to `origin/main` after a successful deploy, so a changed deploy script is used from the next deploy on.

Run `python3 -m unittest tests/deploy_shipyard_test.py` for the launcher tests.

### Starting Docker from the website

The dashboard shows whether Docker is active and whether the drive at `SHIPYARD_HDD_MOUNT` (default `/srv/hdd`) is mounted. When Docker is inactive a Start Docker button appears; it asks for confirmation and runs `sudo -n systemctl start docker`. Each attempt is appended to `data/docker-control.log`, and a failure sends an email (when `SHIPYARD_SMTP_*` is set). The button is Linux-only and is hidden elsewhere.

The service user needs passwordless sudo for that command (the home server already has it). If the drive is missing, mount it (`sudo mount -a`) before starting Docker, otherwise containers that bind-mount it fail again.

### Under-construction mode

Every project except Shipyard has an Under construction action in its three-dot menu. Once its Nginx gate is installed, it closes public access while allowing your home network to keep using the app and APIs. Open to public restores access. Deploying or restarting the app does not reset the mode. The app stays running, so scheduled/background jobs continue.

Unconfigured projects show a disabled setup button. Shipyard writes a persistent flag; **the flag alone cannot block traffic**. Install the gate on every website, API and SDK listener before adding `maintenance` to that project's `apps.yaml` entry:

```yaml
maintenance:
  flagFile: /var/lib/shipyard-maintenance/blog.enabled
```

Create the directory owned by the Shipyard service user, readable by Nginx, outside a release directory. Each app needs its own flag. Shipyard only creates/deletes that flag, with no sudo or Nginx reload. Attempts that successfully change the flag are recorded in `data/maintenance.log`. Restart Shipyard after changing `apps.yaml`.

1. Adapt [maintenance-http.conf](deploy/maintenance-http.conf) and include it once inside Nginx's `http {}` block. Configure the actual home subnet. The current home server was checked over SSH: `192.168.0.16/24`, so its LAN allowlist is `192.168.0.0/24`.
2. Configure trusted client IP handling **before enabling the gate**. Cloudflare Tunnel connects locally: allowing its socket address would let every public visitor through. Use [Nginx's real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html) with `CF-Connecting-IP` and trust only the actual tunnel peer addresses. Keep tunnel origin ports bound to loopback. Do not trust arbitrary incoming forwarded headers or allow whole Docker subnets as home clients. Add the specific local Docker gateway to the allowlist only when it is needed for headerless local health checks and the origin is loopback-only.
3. Requests from home to the public Cloudflare domains carry the home's **public internet IP**, rather than `192.168.0.x`. Add the verified home public address as a `/32` entry to the geo allowlist too (and a verified home IPv6 prefix if used), or configure split DNS so home clients connect directly over the LAN. Obtain the current IPv4 on the server with `curl -4 -fsS https://www.cloudflare.com/cdn-cgi/trace | sed -n 's/^ip=//p'`. Refresh this entry and reload Nginx if the ISP changes the address.
4. Copy [maintenance-server.conf](deploy/maintenance-server.conf) per project, replace the `blog.enabled` flag path, and include it **at the beginning** of every relevant `server {}` block, before existing server-level rewrites/returns. Both separate API ports and website ports must be covered. Preserve the normal proxy locations. Nginx needs read access to the flag at exactly the path in the snippet. For containers, bind-mount the entire flag directory read-only at `/var/lib/shipyard-maintenance`; mount the gate snippets too, and retain these mounts in the Compose files used by deploy scripts. Never mount just the flag file: it is created/deleted dynamically. A container recreation is required to add mounts initially.
5. Run `nginx -t`, reload Nginx, then add the `maintenance` config and restart Shipyard. Test from a device off your home network and from home. Include API calls with GET, POST and OPTIONS on every public API origin, plus asset URLs and WebSocket handshakes. Public browser navigation redirects to `/under-construction`; that page and rejected API/asset requests return 503 with `Cache-Control: no-store`. Home requests reach the normal app. For an API-only listener, use [maintenance-api-server.conf](deploy/maintenance-api-server.conf) instead; it rejects every public path and method with JSON and HTTP 503, including browser-like SDK requests. Use the same project flag in both snippets.

The home server has maintenance gates installed for Belot (5008), Intercon (5006/5007), Dream Car (5004/5005), CV (5009), Toggle Ctrl (5002/5003), and Friendo (5000/5001). Friendo now has an edge proxy; its app containers no longer publish ports directly. All gates start open. Do not use the older Toggle Ctrl construction override, which could replace this gate.

The home installation keeps Nginx configs, per-project Compose overrides, flags, and private rollback backups in `~/.local/state/shipyard-maintenance/`, outside app checkouts and Shipyard release folders. Each app's private environment selects its original Compose files plus the maintenance override via `COMPOSE_FILE`. Regular deploys therefore retain the gates even when their scripts reset the app repositories. Host ports stay bound to loopback, and Nginx trusts `CF-Connecting-IP` only from the exact host gateway addresses. The installer copies the existing routing into its managed directory; review/update that copy when intentionally changing upstream routes.

The `shipyard-home-ip.timer` system service checks the home's public IPv4 every five minutes. When it changes, the helper updates every allowlist, validates all Nginx configs, and reloads the edges. It leaves project maintenance flags unchanged. Inspect it with `systemctl status shipyard-home-ip.timer`, or refresh immediately with `sudo systemctl start shipyard-home-ip.service`.

[scripts/install-home-maintenance.py](scripts/install-home-maintenance.py) records and installs this existing home-server topology. It requires Docker Compose and `python3-yaml`. Preparation creates configs/backups without changing live traffic; apply validates all configs before replacing edges, uses existing images without builds or database migrations, verifies public rejection and home access, and restores prior routing on failure. For a fresh installation of the same topology:

```bash
sudo python3 ~/shipyard/scripts/install-home-maintenance.py --home /home/alex
sudo python3 ~/shipyard/scripts/install-home-maintenance.py --home /home/alex --apply
sudo python3 ~/shipyard/scripts/install-home-maintenance.py --home /home/alex --install-refresh-timer
```

Run the installed verification with `sudo python3 ~/.local/state/shipyard-maintenance/installer.py --home /home/alex --verify`. It briefly closes and reopens each project to simulate public requests; it refuses to change a project that is already under construction. Configuration preparation intentionally refuses to overwrite an existing plan or its rollback backups.

Normal app responses retain their original cache headers so browser and Cloudflare caching work normally. Do not install an always-on Cloudflare cache bypass for these hosts. For full public closure, a project needs a temporary CDN bypass while it is under construction; the current Shipyard switch controls only the origin flag and does not manage Cloudflare rules. Cached responses can otherwise be served without reaching Nginx, including assets and any cached API responses. Until conditional CDN control is integrated, leave maintenance off if maintaining normal CDN caching is the priority. Already downloaded offline content cannot be withdrawn. Existing WebSocket/stream connections are not closed by a file toggle; terminate them separately if immediate disconnection is required. Local/home access is intentional in maintenance mode.

Run the flag/API tests with `npx vitest run tests/lib/maintenance.test.ts tests/api/maintenance.test.ts`. For real Nginx integration checks, set `SHIPYARD_TEST_NGINX` to an Nginx executable and run `npx vitest run tests/lib/maintenance-nginx.test.ts`. The integration suite uses isolated loopback ports and checks public blocking, home access, separate API origins and reopening without a reload.
