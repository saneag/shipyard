# Backend logs

Run this Compose stack on the Linux host that runs the backends. Grafana Alloy reads their existing output and sends it to Loki. Open **Logs** from any app’s **More** menu in Shipyard to search that app’s runtime logs.

| Grafana `service_name` | Log source |
| --- | --- |
| `belot` | Compose `belot` / `api` |
| `personal-cv` | Compose `personal-cv` / `web`, which also serves the API |
| `toggle-ctrl` | Compose `toggle-ctrl` / `api` |
| `dream-car` | Compose `dream-car` / `api` |
| `shipyard` | The systemd unit `shipyard.service` (system or user) |
| `commercial-review` | Compose `commercial-review` / `api` |
| `friendo` | Compose `friendo-be` or `friendo` / `api` |

## Start the stack

In this directory, create a Compose `.env` file with a unique `GRAFANA_ADMIN_PASSWORD`. Keep its permissions restricted. If the host uses a volatile journal, set `SHIPYARD_JOURNAL_DIR=/run/log/journal` in the same file. The default is `/var/log/journal`.

```sh
docker compose up -d
docker compose ps
```

Shipyard connects to Loki at `http://127.0.0.1:3102` by default. Set `SHIPYARD_LOKI_URL` in Shipyard’s environment if Loki is at a different address. Shipyard uses each app’s ID as the Loki `service_name`, with `cv` mapped to `personal-cv` and `intercon` to `commercial-review`. Set `logService` on an app in `apps.yaml` to override that label.

You can also open http://127.0.0.1:3101 and sign in as `admin` with the password from `.env`, then go to **Explore → Backend Logs**. For a remote host, run `ssh -N -L 3101:127.0.0.1:3101 home-server` on your machine first. Grafana and Loki listen on host loopback, and Alloy uses the local Docker socket and journal.

Use `{service_name=~".+"}` to browse all collected logs or `{service_name="belot"}` to select a backend. A service appears after Alloy reads its first entry in the selected time range. For a missing stream, compare `docker logs <backend-container>` or `journalctl -u shipyard.service` with `docker compose logs alloy loki`. Add `--user` to `journalctl` for a user installation.

Loki retains logs for seven days. Named volumes preserve the log store, Alloy’s read positions, and Grafana settings. Use `docker compose down` to stop the stack while keeping that data.

## Validate the configuration

```sh
docker compose config --quiet
docker compose run --rm --no-deps alloy validate /etc/alloy/config.alloy
docker compose run --rm --no-deps loki -config.file=/etc/loki/backend-logs.yaml -verify-config=true
```
