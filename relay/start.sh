#!/bin/sh
# Starts the relay on a Mac or Linux machine that has mediamtx and ffmpeg installed.
set -eu
cd "$(dirname "$0")"
set -a
. ./output.env
set +a
[ -n "${MTX_AUTHINTERNALUSERS_0_PASS:-}" ] || { echo "Set the relay password in output.env first." >&2; exit 1; }
if command -v caffeinate >/dev/null; then exec caffeinate -i mediamtx ./mediamtx.yml; fi
exec mediamtx ./mediamtx.yml
