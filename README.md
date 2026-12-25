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

### Version checks

Each app's version response is cached in Shipyard's database, including failed checks. Dashboard updates and additional browser tabs reuse that response without polling the app's version endpoint. The first lookup fetches it; after a deploy or stop attempt finishes, the next dashboard update refreshes only that app. Failed and cancelled attempts also refresh it because they may have changed the running service. Cached versions survive Shipyard restarts. Changing an app's configured version URL also refreshes its entry. The service badge reflects the cached check, not continuous health monitoring; deployments outside Shipyard are not detected automatically.

### Backend logs

Open **Logs** from an app’s **More** menu. **Requests** shows HTTP methods, route templates, status codes, response times, and status counts for the selected time range. Select a status count to filter the list. **Runtime** shows application output such as startup messages and error details. The [local Grafana stack](deploy/logging/README.md) collects both from Docker and the Shipyard systemd journal.

### Starting Docker from the website

The dashboard shows whether Docker is active and whether the drive at `SHIPYARD_HDD_MOUNT` (default `/srv/hdd`) is mounted. When Docker is inactive a Start Docker button appears; it asks for confirmation and runs `sudo -n systemctl start docker`. Each attempt is appended to `data/docker-control.log`, and a failure sends an email (when `SHIPYARD_SMTP_*` is set). The button is Linux-only and is hidden elsewhere.

The service user needs passwordless sudo for that command (the home server already has it). If the drive is missing, mount it (`sudo mount -a`) before starting Docker, otherwise containers that bind-mount it fail again.
