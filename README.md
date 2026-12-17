# Streamr

Turn an iPad or phone into a live video switcher, with other phones as wireless cameras. It runs in the browser: scan a QR code to add a camera, tap to cut, record the show, or send it live.

Built on [VDO.Ninja](https://github.com/steveseguin/vdo.ninja) by Steve Seguin. Not affiliated with or endorsed by VDO.Ninja.

## Use it

1. Open `/streamr.html` on the host (iPad, phone or computer) and tap to start.
2. Scan the QR code with each camera phone, name it, allow camera and microphone, and press Start.
3. Tap a camera to cut to it. Choose a layout: Full, Split, Inset or Three.
4. Open **Graphics** for lower thirds, a QR code, a ticker, a logo, a viewer's comment, break slides with a countdown, and transitions. **Look** sets one colour, font and style for all of them. Red means it is on the picture now.
5. **Record** saves the show on the host. **Go live** sends it to a relay that passes it to YouTube or Facebook: see [relay/README.md](relay/README.md).

Keep Streamr on screen while recording or live: iOS pauses pages in the background. If the phones are in the same room, turn **Speaker** off so they don't howl.

## Build and test

```sh
bash tools/serve.sh   # build, then open http://localhost:8080/streamr.html
bash tests/run.sh     # browser test with three simulated phones
```

To host it on Vercel, import the repository and change nothing. On Cloudflare Pages: framework preset **None**, build command `bash tools/build.sh`, output directory `dist`.

## How it fits together

`tools/build.sh` takes VDO.Ninja at the commit in `UPSTREAM` and adds the files in `site/`. No VDO.Ninja file is changed. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Licence

GNU AGPL, version 3 only ([LICENSE](LICENSE)), like VDO.Ninja. If you run a changed version for others, offer them its source: set `sourceUrl` in `site/streamr-app/config.js`.
