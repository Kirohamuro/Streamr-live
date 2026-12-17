"""Serves dist/ with the headers and redirects of vercel.json, so the tests see the live rules."""
import json
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent.parent
rules = json.loads((ROOT / "vercel.json").read_text())


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        for r in rules["redirects"]:
            if url.path == r["source"] and not any(m["key"] in parse_qs(url.query, keep_blank_values=True) for m in r["missing"]):
                self.send_response(307)
                self.send_header("Location", r["destination"])
                self.end_headers()
                return
        super().do_GET()

    def end_headers(self):
        for r in rules["headers"]:
            if re.fullmatch(r["source"], urlsplit(self.path).path):
                for h in r["headers"]:
                    # The test relay has no HTTPS.
                    self.send_header(h["key"], h["value"].replace("https: wss:", "https: wss: http://127.0.0.1:8890"))
        super().end_headers()


ThreadingHTTPServer(("127.0.0.1", 8789), partial(Handler, directory=str(ROOT / "dist"))).serve_forever()
