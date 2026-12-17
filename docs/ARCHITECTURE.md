# How Streamr works

```
camera phones ──WebRTC──> VDO.Ninja scene (iframe) ──> mixer.js ──> Record (file)
                                  ▲                        │
                          deck.js (layouts)                └──WHIP──> relay ──RTMPS──> YouTube / Facebook
```

| File | Job |
|---|---|
| `site/streamr.html` | The host page |
| `site/streamr-app/config.js` | All settings |
| `site/streamr-app/deck.js` | Cameras, cuts, layouts, dialogs. Drives VDO.Ninja through its IFRAME API |
| `site/streamr-app/mixer.js` | Gives the renderer the cameras, mixes their sound, and makes one stream. Its canvas is also the monitor |
| `site/streamr-app/render.js` | Draws every frame: cameras, transitions, break slides and graphics. Knows nothing about the page |
| `site/streamr-app/graphics.js` | The Graphics tab: settings (kept on the device), what is showing now, timers |
| `site/streamr-app/output.js` | Record, and Go live over WHIP |
| `site/streamr-app/qr-helper.js` | Room names, links, QR code |
| `site/streamr-app/wakelock-helper.js` | Keeps the host awake |
| `relay/` | MediaMTX and ffmpeg: WHIP in, RTMPS out |

## Decisions, and what breaks if you undo them

- **Camera videos stay muted; all sound goes through `mixer.js`.** With strict autoplay rules, a camera that joins with its sound on freezes. One tap unlocks the mixer for every later camera.
- **Off-air cameras sit in a small box behind the main picture.** If they are left out of the layout or pushed off screen, the browser holds back their video and a cut lands on black.
- **While recording or live, every camera sends full size.** VDO.Ninja otherwise matches each picture to its box, so a cut would start blurry.
- **`scene=0`, not `scene=1`.** Scene 1 stays empty until a director page adds cameras.
- **Assets are in `streamr-app/`, not `streamr/`.** Cloudflare Pages serves `streamr.html` as `/streamr`, and a folder of the same name would be confusing.
- **The build removes files over 25 MiB.** Cloudflare Pages refuses them, and VDO.Ninja ships one.
- **The relay re-encodes.** YouTube and Facebook want AAC sound, a steady size and a keyframe every 2 seconds. WebRTC guarantees none of these.

- **The canvas covers the iframe; the iframe stays visible underneath.** The host sees exactly what viewers get. Hiding the iframe would let the browser stop its videos.
- **What is on air is never saved.** After a reload the settings return, but no graphic does.

## IFRAME API messages used

Send each in its own `postMessage`: some VDO.Ninja handlers stop after the first command. Reference: `examples/iframeapi.md` upstream.

| Purpose | Message |
|---|---|
| List cameras | `{ getStreamInfo: true, cib: "roster" }` |
| Layout | `{ layout: { "<streamID>": { x, y, w, h, z, cover } } }`, in percent |
| Full size | `{ scale: 100, target: "*" }`, then `{ targetWidth, targetHeight, UUID }` per camera |
| Automatic size | `{ scale: false, target: "*" }` |

## Updating VDO.Ninja

Put the new commit in `UPSTREAM`, run `bash tests/run.sh`, then test on a real iPad.

## Limits to respect

- Never edit or replace `webrtc.js` while using VDO.Ninja's hosted servers. Their use is separate from the licence and can be withdrawn. For your own servers, set `extraParams` in `config.js`.
- Keep the VDO.Ninja credit and the source link visible. Don't use its name or logo as a brand.
