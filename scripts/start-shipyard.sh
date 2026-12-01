#!/usr/bin/env bash
# Deploys Shipyard on the home server. Called through ~/bin/start-shipyard.
set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
ROOT="$(dirname "$(dirname "$SCRIPT_PATH")")"
PORT="${SHIPYARD_PORT:-5010}"
UNIT=shipyard.service
UNIT_FILE="/etc/systemd/system/$UNIT"

if (( EUID != 0 )); then
    exec sudo -- bash "$SCRIPT_PATH" "$@"
fi

exec 9>/run/lock/shipyard-start.lock
flock -n 9 || { echo "Shipyard deployment is already running." >&2; exit 1; }

OWNER="$(stat -c %U "$ROOT")"
as_owner() { runuser -u "$OWNER" -- "$@"; }

action="${1:-start}"
case "$action" in
    status) exec systemctl status "$UNIT" --no-pager ;;
    logs) exec journalctl -u "$UNIT" -n 100 --no-pager ;;
    stop) exec systemctl stop "$UNIT" ;;
    start | restart) ;;
    *) echo "Use start, restart, status, logs, or stop" >&2; exit 1 ;;
esac

for file in .env apps.yaml; do
    [[ -f "$ROOT/$file" ]] || { echo "Create $ROOT/$file first; see README." >&2; exit 1; }
done

as_owner git -C "$ROOT" fetch --prune origin
as_owner git -C "$ROOT" checkout --force -B main origin/main
as_owner git -C "$ROOT" reset --hard origin/main

NODE_BIN="$(as_owner bash -lc 'command -v node' || true)"
[[ -n "$NODE_BIN" ]] || { echo "Node is not installed for $OWNER." >&2; exit 1; }
NODE_DIR="$(dirname "$NODE_BIN")"
(( $("$NODE_BIN" -p 'process.versions.node.split(".")[0]') >= 20 )) \
    || { echo "Node 20 or newer is required." >&2; exit 1; }

if ss -ltn "sport = :$PORT" | grep -q LISTEN && ! systemctl is-active --quiet "$UNIT"; then
    echo "Port $PORT is busy; refusing to use another port." >&2
    exit 1
fi

as_owner env "PATH=$NODE_DIR:$PATH" bash -c 'cd "$1" && npm ci && npm run build' _ "$ROOT"

cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Shipyard
After=network.target

[Service]
User=$OWNER
WorkingDirectory=$ROOT
Environment=PATH=$NODE_DIR:/usr/local/bin:/usr/bin:/bin
ExecStart=$NODE_BIN node_modules/next/dist/bin/next start -p $PORT -H 127.0.0.1
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$UNIT" >/dev/null
systemctl restart "$UNIT"

for _ in $(seq 1 45); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login"; then
        echo "Shipyard is running on 127.0.0.1:$PORT"
        exit 0
    fi
    sleep 2
done
echo "Health check failed; run: start-shipyard logs" >&2
exit 1
