#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT/.run"
DB_PORT="${DB_PORT:-3100}"
UI_PORT="${UI_PORT:-5173}"

kill_pid() {
  local pid="$1"
  local label="$2"

  if ! kill -0 "$pid" 2>/dev/null; then
    return
  fi

  kill "$pid" 2>/dev/null || true
  for _ in {1..25}; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Stopped $label ($pid)"
      return
    fi
    sleep 0.2
  done

  kill -9 "$pid" 2>/dev/null || true
  echo "Stopped $label ($pid)"
}

kill_pidfile() {
  local name="$1"
  local pidfile="$RUN_DIR/$name.pid"

  if [[ -f "$pidfile" ]]; then
    local pid
    pid="$(cat "$pidfile" 2>/dev/null || true)"
    if [[ -n "${pid:-}" ]]; then
      kill_pid "$pid" "$name"
    fi
    rm -f "$pidfile"
  fi
}

kill_matching() {
  local pattern="$1"
  local label="$2"
  local pids

  pids="$(pgrep -f "$pattern" 2>/dev/null || true)"
  for pid in $pids; do
    kill_pid "$pid" "$label"
  done
}

kill_on_port() {
  local port="$1"
  local label="$2"
  local pids

  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  for pid in $pids; do
    kill_pid "$pid" "$label on port $port"
  done
}

mkdir -p "$RUN_DIR"

kill_pidfile "runner"
kill_pidfile "ui"
kill_pidfile "db"

kill_matching "$ROOT/.*runner\\.ts" "runner"
kill_matching "$ROOT/.*/vite .*--port ${UI_PORT}" "ui"
kill_matching "\\.run/spacetime-data.*${DB_PORT}" "db"

kill_on_port "$UI_PORT" "ui"
kill_on_port "$DB_PORT" "db"

rm -f "$RUN_DIR"/runner.log "$RUN_DIR"/ui.log "$RUN_DIR"/db.log "$RUN_DIR"/publish.log

echo "Stack is down."

