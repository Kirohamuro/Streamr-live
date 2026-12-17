#!/usr/bin/env bash
# Full browser test with three simulated phones. Uses its own local signaling server, so it
# never touches VDO.Ninja's hosted service.
# Needs: node, openssl, ffmpeg, and: pip install -r tests/requirements.txt && playwright install chromium
set -euo pipefail
cd "$(dirname "$0")/.."
bash tools/build.sh
sig=.cache/signaling
if [ ! -d "$sig/node_modules" ]; then
	[ -d "$sig" ] || git clone -q --depth 1 https://github.com/steveseguin/websocket_server.git "$sig"
	(cd "$sig" && npm ci --silent)
fi
[ -f .cache/test.pem ] || openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost -keyout .cache/test.pem -out .cache/test-cert.pem 2>/dev/null
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
KEY_PATH="$PWD/.cache/test.pem" CERT_PATH="$PWD/.cache/test-cert.pem" PORT=8443 node "$sig/vdoninja.js" >.cache/signaling.log 2>&1 &
python3 -m http.server 8789 --bind 127.0.0.1 --directory dist >.cache/web.log 2>&1 &
OUT_DIR="$PWD/.cache" python3 tests/whip_receiver.py >.cache/whip.log 2>&1 &
sleep 2
python3 tests/test_streamr.py
