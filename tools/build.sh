#!/usr/bin/env bash
# Builds dist/: upstream VDO.Ninja at the commit in UPSTREAM, plus our site/ folder on top.
# Cloudflare Pages runs this too (build command: bash tools/build.sh, output: dist).
set -euo pipefail
cd "$(dirname "$0")/.."
commit="$(cat UPSTREAM)"
src=".cache/vdo.ninja"

if [ "$(git -C "$src" rev-parse HEAD 2>/dev/null || true)" != "$commit" ]; then
	mkdir -p "$src"
	[ -d "$src/.git" ] || git init -q "$src"
	git -C "$src" fetch -q --depth 1 https://github.com/steveseguin/vdo.ninja.git "$commit"
	git -C "$src" checkout -q --force FETCH_HEAD
fi

# Our files must never replace one of upstream's. _headers is ours alone.
clash="$(cd site && find . -type f | while read -r f; do [ -e "../$src/$f" ] && echo "$f"; done || true)"
[ -z "$clash" ] || { echo "These files would overwrite upstream: $clash" >&2; exit 1; }

rm -rf dist
mkdir dist
git -C "$src" archive HEAD | tar -x -C dist
cp -R site/. dist/
cp UPSTREAM dist/streamr-app/UPSTREAM.txt

# VDO.Ninja ships about 70 other pages (tools, demos, sign-in). Streamr uses none of them, and
# every page on our address is one more way in.
find dist -name '*.html' ! -path dist/index.html ! -path dist/streamr.html -delete

# Cloudflare Pages refuses files over 25 MiB. Streamr uses none of them.
find dist -type f -size +25M -print -delete | sed 's/^/Left out, over 25 MiB: /'

# The licence needs a link to the exact source that is running.
config=dist/streamr-app/config.js
sha="${CF_PAGES_COMMIT_SHA:-${VERCEL_GIT_COMMIT_SHA:-}}"
if [ -n "$sha" ]; then
	grep -Eq 'sourceUrl: "https://github.com/[^"]+"' "$config" || { echo "Set sourceUrl in site/streamr-app/config.js to this public repository." >&2; exit 1; }
	sed -i.bak -E "s#(sourceUrl: \"https://github.com/[^\"]+)\"#\1/tree/$sha\"#" "$config"
	rm "$config.bak"
fi
echo "Built dist/ from upstream ${commit:0:7}."
