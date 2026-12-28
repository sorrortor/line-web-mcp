#!/usr/bin/env bash
# Stop line-web-mcp started by start-pro2011-cap.sh.
set -euo pipefail
cd "$(dirname "$0")"
pidfile="data/server.pid"
if [[ ! -f "$pidfile" ]]; then
  echo "Not running (no $pidfile)"
  exit 0
fi
pid="$(cat "$pidfile" 2>/dev/null || true)"
if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
  echo "Not running (stale pid file)"
  rm -f "$pidfile"
  exit 0
fi
# Only signal it if it is really our node server.
if ! ps -o command= -p "$pid" | grep -q "dist/index.js"; then
  echo "pid $pid is not the line-web-mcp server; leaving it alone" >&2
  rm -f "$pidfile"
  exit 1
fi
kill -TERM "$pid"
for _ in $(seq 1 20); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
if kill -0 "$pid" 2>/dev/null; then
  echo "Did not exit after SIGTERM; sending SIGKILL"
  kill -KILL "$pid" 2>/dev/null || true
fi
rm -f "$pidfile"
echo "Stopped line-web-mcp (pid $pid)"
