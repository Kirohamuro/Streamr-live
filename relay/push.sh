#!/bin/sh
# Reads the program from the relay and sends it to every address in output.env at once:
# OUTPUT_URL, OUTPUT_URL_2, OUTPUT_URL_3 and OUTPUT_URL_4. It is encoded once, and if one
# platform drops, the others carry on.
# Usage for a test: OUTPUT_URL=rtmp://127.0.0.1:1935/live/test INPUT=file.mp4 sh push.sh
INPUT="${INPUT:-rtsp://127.0.0.1:8554/program}"
case "$INPUT" in rtsp:*) FROM="-rtsp_transport tcp" ;; *) FROM="-re" ;; esac

targets=""
for url in "$OUTPUT_URL" "$OUTPUT_URL_2" "$OUTPUT_URL_3" "$OUTPUT_URL_4"; do
	[ -n "$url" ] || continue
	# The tee output treats \ ' and | as special, so escape them.
	safe="$(printf '%s' "$url" | sed "s/[\\\\'|]/\\\\&/g")"
	targets="${targets:+$targets|}[f=flv:onfail=ignore]$safe"
done
[ -n "$targets" ] || { echo "Set OUTPUT_URL in output.env first." >&2; exit 1; }

# shellcheck disable=SC2086
exec ffmpeg -hide_banner -loglevel warning $FROM -i "$INPUT" -map 0:v:0 -map 0:a:0 \
	-vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:-1:-1,fps=30,format=yuv420p" \
	-c:v libx264 -preset veryfast -tune zerolatency -profile:v main \
	-b:v 4000k -maxrate 4000k -bufsize 8000k -g 60 -keyint_min 60 -sc_threshold 0 \
	-af "aresample=async=1000" -c:a aac -b:a 128k -ar 48000 -ac 2 \
	-flags +global_header -f tee -use_fifo 1 "$targets"
