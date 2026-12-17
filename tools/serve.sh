#!/usr/bin/env bash
# Builds and opens Streamr on this computer only: http://localhost:8080/streamr.html
# Phones can't join this way: cameras need HTTPS. Use a Cloudflare Pages preview for that.
set -euo pipefail
cd "$(dirname "$0")/.."
bash tools/build.sh
exec python3 -m http.server "${PORT:-8080}" --bind 127.0.0.1 --directory dist
