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
printf '#!/usr/bin/env bash\nexec bash "$HOME/shipyard/scripts/start-shipyard.sh" "$@"\n' > ~/bin/start-shipyard
chmod +x ~/bin/start-shipyard
start-shipyard            # also: restart | status | logs | stop
```

The script resets the checkout to `origin/main`, builds with the owner's Node (nvm is supported), writes `/etc/systemd/system/shipyard.service` and waits for a healthy `/login`.

## Limitations

Shipyard must not deploy itself in v1. Restarting its own service would kill the running script.
