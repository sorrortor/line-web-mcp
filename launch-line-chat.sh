#!/bin/bash
# Start LINE Chat (if needed) and open it in the browser.
# Used by "LINE Chat.app" and "เปิด LINE Chat.command".
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="http://127.0.0.1:3000"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
cd "$DIR" || exit 1

healthy() {
  curl -fsS --max-time 2 "$URL/healthz" >/dev/null 2>&1
}

if ! healthy; then
  ./start-pro2011-cap.sh >> data/launcher.log 2>&1
  for _ in $(seq 1 60); do
    healthy && break
    sleep 0.5
  done
fi

if ! healthy; then
  echo "LINE Chat did not start. See $DIR/data/server.log" >&2
  exit 1
fi

if [ "${LINE_CHAT_NO_OPEN:-}" != "1" ]; then
  open "$URL"
fi
echo "LINE Chat is ready at $URL"
