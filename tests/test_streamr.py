"""Drives the deck with three simulated phones and checks what a viewer would get."""
import json
import re
import subprocess
import urllib.request
from pathlib import Path
from urllib.parse import quote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SITE = "http://localhost:8789"
CACHE = ROOT / ".cache"
failures = []

VIDEOS = """() => Object.fromEntries([...document.querySelectorAll('video')].filter(v => v.dataset.sid).map(v => {
    const r = v.getBoundingClientRect();
    return [v.dataset.sid, {paused: v.paused, muted: v.muted, width: v.videoWidth, x: r.x, w: r.width, fit: getComputedStyle(v).objectFit}];
}))"""


def check(name, ok, seen=""):
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   saw: {seen}"), flush=True)
    if not ok:
        failures.append(name)


def until(page, test, timeout=30000):
    """Playwright's own wait_for_function needs eval, which the site's security policy blocks."""
    for _ in range(timeout // 200):
        if page.evaluate(test):
            return
        page.wait_for_timeout(200)
    raise TimeoutError(test)


def get(path):
    return urllib.request.urlopen("http://127.0.0.1:8890" + path).read()


def loudness(path, start, length):
    out = subprocess.run(["ffmpeg", "-ss", str(start), "-t", str(length), "-i", str(path), "-af", "volumedetect", "-vn", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    found = re.search(r"mean_volume: (-?[\d.]+)", out)
    return float(found.group(1)) if found else -999


def brightness(path, at):
    """Average brightness of one frame; a black picture is about 0."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(at), "-i", str(path), "-frames:v", "1", "-vf", "scale=32:18,format=gray", "-f", "rawvideo", "-"],
                         capture_output=True).stdout
    return sum(raw) / max(1, len(raw))


config = (ROOT / "site/streamr-app/config.js").read_text()
config = config.replace("extraParams: {}", 'extraParams: {wss: "localhost:8443"}')

with sync_playwright() as p:
    browser = p.chromium.launch(args=[
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--ignore-certificate-errors",
        "--disable-features=WebRtcHideLocalIpsWithMdns",
        "--autoplay-policy=user-gesture-required",  # as strict as Safari: this caught a frozen camera once
    ])

    def context(width, height):
        c = browser.new_context(ignore_https_errors=True, viewport={"width": width, "height": height})
        c.grant_permissions(["camera", "microphone"], origin=SITE)
        c.route("**/streamr-app/config.js", lambda r: r.fulfill(body=config, content_type="text/javascript"))
        return c

    page = context(820, 1180).new_page()
    crashes = []
    page.on("pageerror", lambda e: crashes.append(str(e)))
    page.goto(SITE + "/streamr.html")
    page.wait_for_timeout(5000)
    page.click("#start")
    check("QR code opens when no camera is on", page.is_visible("#invite"))
    link = page.evaluate("StudioQR.phoneUrl(JSON.parse(localStorage['streamr']), STUDIO_CONFIG)")
    page.add_script_tag(url=SITE + "/thirdparty/jsqr.min.js")
    read = page.evaluate("""() => { const c = document.querySelector('#qr canvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return (jsQR(d.data, d.width, d.height) || {}).data; }""")
    check("QR code holds the phone link", read == link, read)
    check("the password is never sent to the web host", "password" not in link.split("#")[0] and "password=" in link.split("#")[1], link)
    page.click("#invite [data-close]")

    phones = []
    for name in ["Wide", "Close up", "Desk"]:
        phone = context(390, 844).new_page()
        phone.goto(link.replace("label=", "label=" + quote(name)))
        until(phone, "!document.getElementById('gowebcam').disabled")
        phone.evaluate("document.getElementById('gowebcam').click()")
        phones.append(phone)
        until(page, f"document.querySelectorAll('.source').length === {len(phones)}", 20000)
    page.wait_for_timeout(3000)

    def videos():
        page.wait_for_timeout(1500)
        return page.frame_locator("#program").locator("body").evaluate(VIDEOS)

    def on_air():
        return [s["id"] for s in page.evaluate("Studio.scene()")]

    def main_name():
        return page.inner_text(".source.main .cut").split("\n")[0]

    seen = videos()
    check("every camera plays, on air or not", len(seen) == 3 and not any(v["paused"] for v in seen.values()), seen)
    for preset, count in [("split", 2), ("pip", 2), ("grid", 3), ("full", 1)]:
        page.click(f"[data-preset={preset}]")
        seen = videos()
        frame = page.evaluate("document.querySelector('#program').getBoundingClientRect().width")
        boxes = {s["id"]: s["box"] for s in page.evaluate("Studio.scene()")}
        fits = all(abs(seen[i]["w"] - frame * b["w"] / 100) < 2 and abs(seen[i]["x"] - frame * b["x"] / 100) < 2 for i, b in boxes.items())
        check(f"layout {preset}", len(boxes) == count and fits, seen)
    page.locator(".cut").nth(2).click()
    check("cut makes the tapped camera main", main_name() == "Desk", main_name())
    check("sound follows the cut", page.evaluate("Studio.audible()") == on_air()[:1])
    page.click("#fit")
    check("show whole picture", videos()[on_air()[0]]["fit"] == "contain")
    page.click("#fit")

    # Graphics. The monitor is the finished picture, so its pixels are what viewers get.
    def pixels(x, y, w, h):
        """Average red, green, blue of a part of the 1280x720 program."""
        return page.evaluate("""([x, y, w, h]) => { const d = document.querySelector('#picture').getContext('2d').getImageData(x, y, w, h).data;
            const s = [0, 0, 0]; for (let i = 0; i < d.length; i++) if (i % 4 < 3) s[i % 4] += d[i]; return s.map(v => Math.round(v / (w * h))); }""", [x, y, w, h])

    def graphic(name):
        page.locator("#graphics").get_by_role("button", name=name, exact=True).click()

    check("monitor shows the camera", sum(pixels(300, 100, 600, 400)) > 60, pixels(300, 100, 600, 400))
    page.click("[data-tab=graphics]")
    graphic("Colour, font and style")
    page.click("#lookstyles >> text=Card")
    page.click("#look [data-close]")
    graphic("Your name")
    page.wait_for_timeout(1500)
    check("lower third appears", min(pixels(82, 560, 6, 90)) > 200 or min(pixels(82, 600, 6, 40)) > 200, pixels(82, 600, 6, 40))
    page.wait_for_timeout(8500)
    check("lower third hides by itself", page.locator("#graphics .show[aria-pressed=true]").count() == 0)
    graphic("QR code")
    page.fill("#formfields input[type=url]", "https://example.com/join")
    page.click("#formbody [type=submit]")
    page.wait_for_timeout(1800)
    read = page.evaluate("""() => { const c = document.querySelector('#picture');
        const d = c.getContext('2d').getImageData(960, 300, 320, 420); return (jsQR(d.data, d.width, d.height) || {}).data; }""")
    check("on-screen QR code can be scanned", read == "https://example.com/join", read)
    graphic("QR code")
    graphic("Starting soon")
    page.wait_for_timeout(1500)
    check("break slide covers the cameras and silences them", page.evaluate("StreamrGraphics.silent()") and page.is_visible("#onairnote"))
    page.click("#endslide")
    for kind in ["Cut", "Slide", "Wipe", "Zoom", "Sting", "Fade"]:
        graphic(kind)
        page.evaluate("document.querySelector('[data-preset=split]').click()")
        page.wait_for_timeout(350)
        page.evaluate("document.querySelector('[data-preset=full]').click()")
        page.wait_for_timeout(350)
    page.wait_for_timeout(1200)
    check("the camera is back after every transition", sum(pixels(300, 100, 600, 400)) > 60)
    page.click("[data-tab=cameras]")

    # Going live
    page.click("#live")
    page.fill("#whip", "http://127.0.0.1:8890/whip")
    page.fill("#whipkey", "studio:wrong")
    page.click("#liveform [type=submit]")
    page.wait_for_selector("#liveerror:not([hidden])", timeout=15000)
    check("a wrong key says so", "refused" in page.inner_text("#liveerror"), page.inner_text("#liveerror"))
    page.fill("#whipkey", "studio:right")
    page.click("#liveform [type=submit]")
    until(page, "document.querySelector('#live').textContent.startsWith('Live')", 20000)
    check("goes live", True)
    check("the key is not stored", not page.evaluate("JSON.stringify({...localStorage, ...sessionStorage}).includes('studio:right')"))

    # Recording at the same time
    page.click("#record")
    page.wait_for_timeout(9000)
    seen = videos()
    check("every camera sends full size while live", all(v["width"] >= 900 for v in seen.values()), seen)
    for i in range(3):
        page.locator(".source").nth(i).get_by_text("Mute").click()
    page.wait_for_timeout(5000)
    with page.expect_download() as download:
        page.click("#record")
        page.click("#savefile")
    recording = CACHE / "recording.mp4"
    download.value.save_as(recording)
    page.click("#saved [data-close]")
    info = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(recording)], capture_output=True, text=True).stdout)
    size = [(s.get("width"), s.get("height")) for s in info["streams"] if s["codec_type"] == "video"]
    check("recording is 1280x720 with sound", size == [(1280, 720)] and len(info["streams"]) == 2, size)
    check("recording shows the camera", brightness(recording, 6) > 20, brightness(recording, 6))
    check("recording has the camera's sound", loudness(recording, 2, 4) > -50, loudness(recording, 2, 4))
    end = float(info["format"].get("duration") or 14)
    check("muted cameras are silent in it", loudness(recording, end - 2, 1.5) < -80, loudness(recording, end - 2, 1.5))

    # Someone new joins in the middle of the show
    page.click("[data-preset=grid]")
    phones[2].close()
    until(page, "document.querySelectorAll('.source').length === 2", 40000)
    late = context(390, 844).new_page()
    late.goto(link.replace("label=", "label=Stranger"))
    until(late, "!document.getElementById('gowebcam').disabled")
    late.evaluate("document.getElementById('gowebcam').click()")
    until(page, "document.querySelectorAll('.source').length === 3", 20000)
    page.wait_for_timeout(1500)
    check("a newcomer during the show waits off air", len(on_air()) == 2 and page.locator("text=Let in Stranger").count() == 1, on_air())
    page.click("text=Let in Stranger")
    check("and goes on air once let in", len(on_air()) == 3)
    page.click("[data-preset=full]")
    phones[2] = late

    get("/drop")
    until(page, "document.querySelector('#live').textContent === 'Reconnecting'", 60000)
    until(page, "document.querySelector('#live').textContent.startsWith('Live')", 30000)
    check("reconnects after the relay drops", json.loads(get("/status"))["total"] == 2, get("/status"))
    page.evaluate("window.confirm = () => true")
    page.click("#live")
    page.wait_for_timeout(1500)
    check("ending hangs up at the relay", json.loads(get("/status"))["open"] == 0, get("/status"))
    check("what the relay received shows the camera", brightness(CACHE / "live1.mp4", 8) > 20)

    # A phone as the host, in clean view
    page.set_viewport_size({"width": 390, "height": 760})
    check("phone size has no sideways scroll", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    page.set_viewport_size({"width": 760, "height": 360})
    before = main_name()
    page.click("#clean")
    page.click("#goclean")
    page.wait_for_timeout(700)
    page.mouse.move(500, 180)
    page.mouse.down()
    page.mouse.move(300, 180, steps=5)
    page.mouse.up()
    check("swipe cuts in clean view", main_name() != before and page.evaluate("document.body.classList.contains('clean')"))
    page.mouse.dblclick(300, 180)
    check("double-tap brings the deck back", not page.evaluate("document.body.classList.contains('clean')"))

    phones[0].close()
    until(page, "document.querySelectorAll('.source').length === 2", 40000)
    check("a phone that leaves is removed", True)
    check("credit to VDO.Ninja is visible", page.locator("footer a[href*='steveseguin/vdo.ninja']").count() == 1)
    check("no page errors", not [c for c in crashes if "TURN" not in c], crashes)

    # A link or a page made by someone else
    evil = "/?room=abc&webcam&%s#password=abc"
    stranger = context(820, 1180).new_page()
    stranger.goto(SITE + "/")
    check("the bare address opens the deck", stranger.url.endswith("/streamr.html"), stranger.url)
    stranger.route("**/outside.js", lambda r: r.fulfill(body="window.hacked=1", content_type="text/javascript", headers={"Access-Control-Allow-Origin": "*"}))
    stranger.goto(SITE + "/streamr.html")
    for name, option in [("outside script", "js=" + quote("https://example.com/outside.js", safe="")), ("script inside the link", "base64js=d2luZG93LmhhY2tlZD0x")]:
        ran = stranger.evaluate("""async (url) => { const f = document.createElement('iframe'); f.src = url; document.body.append(f);
            await new Promise(r => setTimeout(r, 5000)); const ran = !!f.contentWindow.hacked; const up = !!f.contentWindow.session; f.remove(); return [ran, up]; }""", evil % option)
        check(f"a link can't run a {name}", ran == [False, True], ran)
    stranger.goto("http://127.0.0.1:8890/status")
    stranger.evaluate("url => { const f = document.createElement('iframe'); f.src = url; document.body.append(f); }", SITE + "/streamr.html")
    stranger.wait_for_timeout(2000)
    check("another site can't frame the deck", not any(f.url.startswith(SITE) for f in stranger.frames), [f.url for f in stranger.frames])
    check("other VDO.Ninja pages are not published", stranger.request.get(SITE + "/obs.html").status == 404)
    browser.close()

print(f"\n{len(failures)} failed" if failures else "\nAll passed")
raise SystemExit(bool(failures))
