# Relay: from Streamr to YouTube or Facebook

Browsers can't speak RTMPS, which is what YouTube and Facebook accept. Streamr sends its
program once by WHIP to this small relay, and the relay passes it on to up to four places at the same time.

    iPad or phone (Streamr) --WHIP--> MediaMTX on your server --RTMPS--> YouTube + Facebook + ...

These steps keep the relay on your Tailscale network, with no public ports.

## Set up once

Use any machine that stays awake during the show: a Mac at home or a Linux server.

1. Copy this folder to it. In `mediamtx.yml`, set your Streamr address and the machine's Tailscale IP.
2. Copy `output.env.example` to `output.env` and fill in an RTMPS address with its stream key for each platform (`OUTPUT_URL`, then `OUTPUT_URL_2` to `OUTPUT_URL_4`), and a long relay password. Run `chmod 600 output.env`. Never commit it.
3. Start it from this folder.

   On a Mac, with `brew install mediamtx ffmpeg` done once:

   ```sh
   ./start.sh
   ```

   On Linux with Docker:

   ```sh
   grep -q '^MTX_AUTHINTERNALUSERS_0_PASS=.' output.env && \
   docker run -d --name streamr-relay --restart unless-stopped --network host \
     --env-file output.env -v "$PWD:/relay:ro" -w /relay \
     bluenviron/mediamtx:1-ffmpeg ./mediamtx.yml
   ```

   The first line stops you starting a relay with no password.
4. Give it HTTPS inside your tailnet. Port 8444 is an example; pick one you don't use:

   ```sh
   tailscale serve --bg --https=8444 http://127.0.0.1:8889
   ```

## Go live

1. Connect the host iPad or phone to Tailscale. The camera phones don't need it.
2. In Streamr, tap **Go live**:
   - Relay address: `https://MACHINE.TAILNET.ts.net:8444/program/whip`
   - Relay key: `studio:YOUR-RELAY-PASSWORD`
3. Check the preview in YouTube Studio before you tell anyone the link.

## Several platforms at once

The picture is encoded once and copied, so a second platform costs upload speed, not much more work: allow about 5 Mbit/s of upload for each. If one platform drops, the others carry on, but the dropped one does not rejoin until you tap **Live** to stop and go live again. Check each platform's own rules: some accounts may not stream elsewhere at the same time.

## If something is wrong

If Streamr says Live but YouTube shows nothing, read the relay's output
(`docker logs streamr-relay` on Linux). To change where it goes, edit `output.env` and start the relay again.
