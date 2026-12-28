#!/usr/bin/env bash
# Start line-web-mcp detached with MacBook Pro 2011-style resource caps.
# Works with Node 18.18+/20 (Pro 2011, macOS 10.13.6) and Node 24 (Mac M3).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
chmod 700 data

# Pick a Node >= 18: explicit NODE_BIN, then PATH, then common install locations
# (nvm Node 24 on the M3, Homebrew/Intel paths, nvm dirs on the Pro 2011).
node_major() {
  "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0
}
NODE_BIN_RESOLVED=""
candidates=()
[[ -n "${NODE_BIN:-}" ]] && candidates+=("$NODE_BIN")
if command -v node >/dev/null 2>&1; then candidates+=("$(command -v node)"); fi
candidates+=(/usr/local/bin/node /opt/homebrew/bin/node /usr/bin/node)
for d in "$HOME"/.nvm/versions/node/*/bin/node; do
  [[ -x "$d" ]] && candidates+=("$d")
done
for c in "${candidates[@]}"; do
  [[ -x "$c" ]] || continue
  if (( $(node_major "$c") >= 18 )); then
    NODE_BIN_RESOLVED="$c"
    break
  fi
done
if [[ -z "$NODE_BIN_RESOLVED" ]]; then
  echo "No Node.js >= 18 found" >&2
  exit 1
fi
export PATH="$(dirname "$NODE_BIN_RESOLVED"):$PATH"

if [[ -f data/server.pid ]]; then
  old="$(cat data/server.pid 2>/dev/null || true)"
  if [[ -n "$old" ]] && kill -0 "$old" 2>/dev/null; then
    echo "Already running (pid $old)"
    exit 0
  fi
  rm -f data/server.pid
fi

# Pro 2011-style caps: 384 MB V8 heap, dual-core libuv threadpool, 1024 open files.
export NODE_OPTIONS="--max-old-space-size=384"
export UV_THREADPOOL_SIZE=2
ulimit -n 1024

# --disable-warning exists only on Node >= 20.11 / 21.3; skip it on older Node.
NODE_ARGS=()
if "$NODE_BIN_RESOLVED" --disable-warning=ExperimentalWarning -e '' >/dev/null 2>&1; then
  NODE_ARGS+=(--disable-warning=ExperimentalWarning)
fi

# Moderate priority without utility-QoS throttling so image decode & HTTP stay snappy.
nohup nice -n 5 "$NODE_BIN_RESOLVED" ${NODE_ARGS[@]+"${NODE_ARGS[@]}"} dist/index.js >> data/server.log 2>&1 < /dev/null &
echo $! > data/server.pid
sleep 1
pid="$(cat data/server.pid)"
if kill -0 "$pid" 2>/dev/null; then
  echo "Started line-web-mcp (pid $pid) with $NODE_BIN_RESOLVED ($("$NODE_BIN_RESOLVED" -v)), log: data/server.log"
else
  echo "Server exited during startup; see data/server.log" >&2
  tail -n 20 data/server.log >&2 || true
  rm -f data/server.pid
  exit 1
fi
