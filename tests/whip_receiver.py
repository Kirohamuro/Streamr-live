"""A tiny stand-in for the relay: accepts the live stream over WHIP and saves it. Tests only."""
import os
import uuid

from aiohttp import web
from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
from aiortc.contrib.media import MediaRecorder

KEY = "Bearer studio:right"
HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "*",
    "Access-Control-Expose-Headers": "Location",
}
sessions = {}
count = 0


async def publish(request):
    global count
    if request.headers.get("Authorization") != KEY:
        return web.Response(status=401, headers=HEADERS)
    count += 1
    pc = RTCPeerConnection(RTCConfiguration(iceServers=[]))
    recorder = MediaRecorder(f"{os.environ['OUT_DIR']}/live{count}.mp4")
    pc.on("track", recorder.addTrack)
    await pc.setRemoteDescription(RTCSessionDescription(await request.text(), "offer"))
    await pc.setLocalDescription(await pc.createAnswer())
    await recorder.start()
    key = uuid.uuid4().hex
    sessions[key] = (pc, recorder)
    return web.Response(status=201, text=pc.localDescription.sdp, content_type="application/sdp",
                        headers={**HEADERS, "Location": f"/session/{key}"})


async def close(key):
    pc, recorder = sessions.pop(key)
    await recorder.stop()
    await pc.close()


async def hang_up(request):
    if request.match_info["key"] in sessions:
        await close(request.match_info["key"])
    return web.Response(headers=HEADERS)


async def drop_everyone(request):
    for key in list(sessions):
        await close(key)
    return web.Response(text="ok")


async def status(request):
    return web.json_response({"open": len(sessions), "total": count})


async def preflight(request):
    return web.Response(headers=HEADERS)


app = web.Application()
app.router.add_post("/whip", publish)
app.router.add_delete("/session/{key}", hang_up)
app.router.add_get("/drop", drop_everyone)
app.router.add_get("/status", status)
app.router.add_options("/{any:.*}", preflight)
web.run_app(app, host="127.0.0.1", port=8890, print=None)
