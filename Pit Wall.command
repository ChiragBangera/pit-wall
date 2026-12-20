#!/bin/zsh
# Double-click in Finder to start Pit Wall. Closing this terminal stops the local engine.
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
url="http://127.0.0.1:${F1_PORT:-8742}"
running() {
  curl -fsS --max-time 2 "$url/api/archive" 2>/dev/null | grep -q '"pending"'
}
if running; then
  open "$url"
  exit 0
fi
if [[ ! -d web/node_modules || ! -x engine/.venv/bin/f1engine ]]; then
  npm run setup
fi
if [[ ! -f web/dist/index.html ]] || [[ -n "$(find web/src web/public web/index.html web/package-lock.json web/vite.config.ts -newer web/dist/index.html -print -quit)" ]]; then
  npm run build
fi
(
  for attempt in {1..40}; do
    if running; then
      open "$url"
      exit 0
    fi
    sleep 0.5
  done
) &
exec npm start
