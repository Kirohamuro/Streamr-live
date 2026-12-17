// SPDX-License-Identifier: AGPL-3.0-only
// Records the program from mixer.js, or sends it to a relay over WHIP.
(function () {
	"use strict";
	var config = window.STUDIO_CONFIG;
	var ADDRESS_KEY = "streamr-whip";
	var FPS = 30;

	function $(id) {
		return document.getElementById(id);
	}

	function clock(since) {
		var s = Math.floor((Date.now() - since) / 1000);
		return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
	}

	// ---------- record ----------

	var recorder = null;
	var recordedAt = 0;

	function startRecording() {
		var type = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"].filter(function (t) {
			return window.MediaRecorder && MediaRecorder.isTypeSupported(t);
		})[0];
		if (!type) {
			say("This browser can't record video.");
			return;
		}
		var chunks = [];
		recorder = new MediaRecorder(StudioMixer.open(), { mimeType: type, videoBitsPerSecond: config.outputKbps * 1000, audioBitsPerSecond: 128000 });
		recorder.ondataavailable = function (e) {
			if (e.data.size) {
				chunks.push(e.data);
			}
		};
		recorder.onstop = function () {
			recorder = null;
			StudioMixer.close();
			offerFile(new Blob(chunks, { type: type.split(";")[0] }));
			show();
		};
		recordedAt = Date.now();
		recorder.start(2000);
		show();
	}

	function offerFile(blob) {
		var link = $("savefile");
		if (link.href) {
			URL.revokeObjectURL(link.href);
		}
		var stamp = new Date(recordedAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
		link.href = URL.createObjectURL(blob);
		link.download = "Streamr " + stamp + (blob.type === "video/mp4" ? ".mp4" : ".webm");
		$("savesize").textContent = (blob.size / 1048576).toFixed(1) + " MB";
		$("saved").showModal();
	}

	$("record").addEventListener("click", function () {
		if (recorder) {
			recorder.stop();
		} else {
			startRecording();
		}
	});

	// ---------- live (WHIP, RFC 9725) ----------

	var live = null; // { program, address, key, pc, resource, retry, since }

	function preferH264(transceiver) {
		// The relay passes H.264 on to RTMP services; Safari also encodes it in hardware.
		if (!transceiver.setCodecPreferences || !window.RTCRtpSender || !RTCRtpSender.getCapabilities) {
			return;
		}
		var codecs = RTCRtpSender.getCapabilities("video").codecs;
		var isH264 = function (c) {
			return c.mimeType.toLowerCase() === "video/h264";
		};
		transceiver.setCodecPreferences(
			codecs.filter(isH264).concat(
				codecs.filter(function (c) {
					return !isH264(c);
				})
			)
		);
	}

	function gathered(pc) {
		return new Promise(function (resolve) {
			if (pc.iceGatheringState === "complete") {
				resolve();
				return;
			}
			pc.addEventListener("icegatheringstatechange", function () {
				if (pc.iceGatheringState === "complete") {
					resolve();
				}
			});
			setTimeout(resolve, 2500);
		});
	}

	async function connect(session) {
		var stream = session.program;
		var pc = new RTCPeerConnection({ iceServers: config.outputIceServers });
		session.pc = pc;
		var video = pc.addTransceiver(stream.getVideoTracks()[0], {
			direction: "sendonly",
			streams: [stream],
			sendEncodings: [{ maxBitrate: config.outputKbps * 1000, maxFramerate: FPS }]
		});
		pc.addTransceiver(stream.getAudioTracks()[0], { direction: "sendonly", streams: [stream] });
		preferH264(video);
		pc.addEventListener("connectionstatechange", function () {
			if (live !== session || session.pc !== pc) {
				return;
			}
			if (pc.connectionState === "connected") {
				session.since = session.since || Date.now();
				session.up = true;
				show();
			} else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
				again(session);
			}
		});
		await pc.setLocalDescription(await pc.createOffer());
		await gathered(pc);
		var headers = { "Content-Type": "application/sdp" };
		if (session.key) {
			headers.Authorization = "Bearer " + session.key;
		}
		var reply = await fetch(session.address, { method: "POST", headers: headers, body: pc.localDescription.sdp });
		if (!reply.ok) {
			var refused = new Error(reply.status === 401 || reply.status === 403 ? "The server refused the stream key." : "The server answered with error " + reply.status + ".");
			refused.final = reply.status >= 400 && reply.status < 500 && reply.status !== 409 && reply.status !== 429;
			throw refused;
		}
		var resource = reply.headers.get("Location"); // needed to hang up politely
		resource = resource ? new URL(resource, session.address) : null;
		// The key goes there again, so it must be the same server.
		session.resource = resource && resource.origin === new URL(session.address).origin ? resource.href : null;
		if (live !== session) {
			hangUp(session); // stopped while connecting
			return;
		}
		await pc.setRemoteDescription({ type: "answer", sdp: await reply.text() });
	}

	function again(session) {
		if (live !== session || session.retry) {
			return;
		}
		session.up = false;
		hangUp(session);
		show();
		session.retry = setTimeout(function () {
			session.retry = null;
			attempt(session);
		}, 3000);
	}

	function attempt(session) {
		connect(session).catch(function (e) {
			if (live !== session) {
				return;
			}
			// Before the first picture, or on a refusal, stop and say why. Mid-show, keep trying.
			if (e.final || !session.since) {
				stopLive();
				say(e instanceof TypeError ? "Can't reach that address. Check it starts with https:// and the relay is running." : e.message);
			} else {
				again(session);
			}
		});
	}

	function hangUp(session) {
		if (session.pc) {
			session.pc.close();
		}
		if (session.resource) {
			fetch(session.resource, { method: "DELETE", keepalive: true, headers: session.key ? { Authorization: "Bearer " + session.key } : {} }).catch(function () {});
			session.resource = null;
		}
	}

	function stopLive() {
		var session = live;
		live = null;
		if (session) {
			clearTimeout(session.retry);
			hangUp(session);
			StudioMixer.close();
		}
		show();
	}

	function say(text) {
		$("liveerror").textContent = text;
		$("liveerror").hidden = !text;
		if (text && !$("golive").open) {
			$("golive").showModal();
		}
	}

	$("live").addEventListener("click", function () {
		if (live) {
			if (window.confirm("End the live stream?")) {
				stopLive();
			}
			return;
		}
		try {
			$("whip").value = $("whip").value || localStorage.getItem(ADDRESS_KEY) || config.outputWhip;
		} catch (e) {}
		say("");
		$("golive").showModal();
	});

	$("liveform").addEventListener("submit", function (e) {
		e.preventDefault();
		var address = $("whip").value.trim();
		if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(address)) {
			say("The relay address must start with https://, or your key could be read on the way.");
			return;
		}
		try {
			localStorage.setItem(ADDRESS_KEY, address); // the key is never stored
		} catch (err) {}
		$("golive").close();
		var program = StudioMixer.open();
		live = { program: program, address: address, key: $("whipkey").value.trim(), pc: null, resource: null, retry: null, since: 0, up: false };
		show();
		attempt(live);
	});

	// ---------- status ----------

	function show() {
		$("record").textContent = recorder ? "Stop " + clock(recordedAt) : "Record";
		$("record").classList.toggle("hot", !!recorder);
		$("live").textContent = !live ? "Go live" : live.up ? "Live " + clock(live.since) : live.since ? "Reconnecting" : "Connecting";
		$("live").classList.toggle("hot", !!live && live.up);
		$("live").classList.toggle("warn", !!live && !live.up);
	}
	setInterval(show, 1000);

	window.addEventListener("beforeunload", function (e) {
		if (recorder || live) {
			e.preventDefault();
			e.returnValue = "";
		}
	});
	window.addEventListener("pagehide", function () {
		if (live) {
			hangUp(live);
		}
	});
})();
