#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT/.run"
DB_PORT="${DB_PORT:-3100}"
UI_PORT="${UI_PORT:-5173}"
DB_NAME="${DB_NAME:-personal-dev-g2z43}"

mkdir -p "$RUN_DIR"
cd "$ROOT"

detect_tailnet_ip() {
  if command -v tailscale >/dev/null 2>&1; then
    tailscale ip -4 2>/dev/null | head -n 1
    return 0
  fi

  ifconfig 2>/dev/null | awk '/inet 100\./ {print $2; exit}'
}

wait_for_http() {
  local url="$1"
  local label="$2"
  local attempts="${3:-50}"

  for _ in $(seq 1 "$attempts"); do
    if curl -sS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done

  echo "Timed out waiting for $label at $url" >&2
  return 1
}

wait_for_process() {
  local pid="$1"
  local label="$2"

  sleep 1
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "$label exited early." >&2
    return 1
  fi
}

"$ROOT/scripts/dev-down.sh" >/dev/null

TAILNET_IP="$(detect_tailnet_ip || true)"
BROWSER_DB_HOST="${TAILNET_IP:-127.0.0.1}"

DB_PID="$(python3 "$ROOT/scripts/spawn_detached.py" "$ROOT" "$RUN_DIR/db.log" \
  spacetime start \
  --listen-addr "0.0.0.0:${DB_PORT}" \
  --data-dir "$RUN_DIR/spacetime-data" \
  --non-interactive)"
echo "$DB_PID" >"$RUN_DIR/db.pid"

wait_for_http "http://127.0.0.1:${DB_PORT}/" "SpacetimeDB"

spacetime publish "$DB_NAME" \
  --module-path spacetimedb \
  --server "http://127.0.0.1:${DB_PORT}" \
  -y \
  >"$RUN_DIR/publish.log" 2>&1

RUNNER_PID="$(python3 "$ROOT/scripts/spawn_detached.py" "$ROOT" "$RUN_DIR/runner.log" \
  env \
  SPACETIMEDB_URI="ws://127.0.0.1:${DB_PORT}" \
  SPACETIMEDB_DB_NAME="$DB_NAME" \
  npm run runner)"
echo "$RUNNER_PID" >"$RUN_DIR/runner.pid"
wait_for_process "$RUNNER_PID" "Runner"

UI_PID="$(python3 "$ROOT/scripts/spawn_detached.py" "$ROOT" "$RUN_DIR/ui.log" \
  env \
  VITE_SPACETIMEDB_HOST="ws://${BROWSER_DB_HOST}:${DB_PORT}" \
  VITE_SPACETIMEDB_DB_NAME="$DB_NAME" \
  npm run dev -- --host 0.0.0.0 --port "$UI_PORT")"
echo "$UI_PID" >"$RUN_DIR/ui.pid"

wait_for_http "http://127.0.0.1:${UI_PORT}/" "UI"
wait_for_process "$UI_PID" "UI"

echo
echo "Stack is up."
echo "  Database name:      $DB_NAME"
echo "  SpacetimeDB (HTTP): http://127.0.0.1:${DB_PORT}"
echo "  SpacetimeDB (WS):   ws://127.0.0.1:${DB_PORT}"
echo "  UI (local):         http://127.0.0.1:${UI_PORT}"

if [[ -n "${TAILNET_IP:-}" ]]; then
  echo "  UI (Tailscale):     http://${TAILNET_IP}:${UI_PORT}"
  echo "  WS (Tailscale):     ws://${TAILNET_IP}:${DB_PORT}"
else
  echo "  UI (Tailscale):     unavailable (no Tailscale IP detected)"
  echo "  WS (Tailscale):     unavailable (no Tailscale IP detected)"
fi

echo
echo "Logs:"
echo "  DB:     $RUN_DIR/db.log"
echo "  Publish:$RUN_DIR/publish.log"
echo "  Runner: $RUN_DIR/runner.log"
echo "  UI:     $RUN_DIR/ui.log"
