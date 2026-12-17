"""Writes the security headers and redirects into vercel.json and site/_headers.

Run it after changing UPSTREAM (after tools/build.sh): python3 tools/headers.py
tests/run.sh runs it with --check, which fails if the files are out of date.

Why it matters: VDO.Ninja has URL options (js=, base64js=) that run any script a link names.
Here such a script would run on our address and could read the room and the relay address.
The policy lets only our own files and VDO.Ninja's known inline scripts run.
"""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
page = (ROOT / "dist/index.html").read_bytes().decode()
inline = [body for attrs, body in re.findall(r"<script([^>]*)>(.*?)</script>", page, re.S) if "src=" not in attrs]
# A browser normalises line endings before it hashes a script.
hashes = ["'sha256-" + base64.b64encode(hashlib.sha256(s.replace("\r\n", "\n").encode()).digest()).decode() + "'" for s in inline]

POLICY = "; ".join([
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' " + " ".join(hashes),
    "script-src-attr 'unsafe-inline'",  # VDO.Ninja's own buttons use onclick=
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' data: blob: https: wss:",  # signaling, TURN lists and your own relay
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
])
HEADERS = {
    "Content-Security-Policy": POLICY,
    "X-Frame-Options": "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
    "X-Robots-Tag": "noindex",
    "Cache-Control": "no-cache",
}
no_room = [{"type": "query", "key": "room"}]
files = {
    "vercel.json": json.dumps({
        "framework": None,
        "installCommand": "",
        "buildCommand": "bash tools/build.sh",
        "outputDirectory": "dist",
        # Without a room, VDO.Ninja's own front page would open here. Show the deck instead.
        "redirects": [{"source": s, "missing": no_room, "destination": "/streamr.html", "permanent": False} for s in ("/", "/index.html")],
        "headers": [{"source": "/(.*)", "headers": [{"key": k, "value": v} for k, v in HEADERS.items()]}],
    }, indent="\t") + "\n",
    "site/_headers": "/*\n" + "".join(f"  {k}: {v}\n" for k, v in HEADERS.items()),
}
stale = [name for name, text in files.items() if (ROOT / name).read_text() != text]
if "--check" in sys.argv:
    if stale:
        sys.exit("Out of date: " + ", ".join(stale) + ". Run python3 tools/headers.py")
else:
    for name, text in files.items():
        (ROOT / name).write_text(text)
    print("Updated: " + (", ".join(stale) or "nothing"))
