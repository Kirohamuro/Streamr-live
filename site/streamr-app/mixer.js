// SPDX-License-Identifier: AGPL-3.0-only
// Turns the program into ONE real video stream: draws the on-air cameras onto a canvas and
// mixes their sound. Nothing is screen-captured, so the deck, notifications and browser bars
// can never appear in it. The same mixer plays the sound on this device.
(function () {
	"use strict";
	var config = window.STUDIO_CONFIG;

	var WIDTH = config.outputHeight === 1080 ? 1920 : 1280;
	var HEIGHT = config.outputHeight === 1080 ? 1080 : 720;
	var FPS = 30;
	var canvas = document.getElementById("picture");
	canvas.width = WIDTH;
	canvas.height = HEIGHT;
	var stream = null; // the finished program: one video track, one audio track
	var audio = null;
	var bus = null; // everything on air
	var speaker = null; // what this device plays
	var inputs = {}; // stream ID -> { track, source, gain }
	var lastDraw = 0;
	var users = 0; // recording and live each hold full-size cameras
	var renderer = StreamrRenderer(canvas, pictureOf);

	// Same-origin read of the <video> elements upstream already plays. Nothing is modified.
	function videoOf(id) {
		var doc = Studio.frame.contentDocument;
		var all = doc ? doc.querySelectorAll("video") : [];
		for (var i = 0; i < all.length; i++) {
			if (all[i].dataset.sid === id) {
				return all[i];
			}
		}
		return null;
	}

	function pictureOf(id) {
		var video = videoOf(id);
		return video && video.readyState >= 2 ? { el: video, w: video.videoWidth, h: video.videoHeight } : null;
	}

	// This canvas is also the monitor, so the host always sees exactly what goes out.
	function draw(now) {
		requestAnimationFrame(draw);
		if (now - lastDraw >= 1000 / FPS - 4) {
			lastDraw = now;
			renderer.draw(now);
		}
	}

	function update() {
		var scene = window.StreamrGraphics ? StreamrGraphics.layers() : { brand: { accent: "#2f6bff", style: "line", font: "modern" }, transition: "cut" };
		scene.items = Studio.scene();
		scene.cover = Studio.cover();
		renderer.set(scene);
		mixAudio();
	}

	// Follows the deck. This is also how the host hears the cameras: the video elements stay
	// muted for good, because Safari freezes a video that joins with its sound on, while an
	// audio engine unlocked by one tap may play anything that arrives later.
	function mixAudio() {
		if (!audio) {
			return;
		}
		var heard = window.StreamrGraphics && StreamrGraphics.silent() ? [] : Studio.audible();
		var present = {};
		Studio.ids().forEach(function (id) {
			var video = videoOf(id);
			var track = video && video.srcObject && video.srcObject.getAudioTracks()[0];
			if (!track || track.readyState !== "live") {
				return;
			}
			present[id] = true;
			if (inputs[id] && inputs[id].track !== track) {
				unplug(id); // the phone reconnected
			}
			if (!inputs[id]) {
				var source = audio.createMediaStreamSource(new MediaStream([track]));
				var gain = audio.createGain();
				gain.gain.value = 0;
				source.connect(gain);
				gain.connect(bus);
				inputs[id] = { track: track, source: source, gain: gain };
			}
			// Sound crosses over with the picture; under 10 ms it would click.
			inputs[id].gain.gain.setTargetAtTime(heard.indexOf(id) === -1 ? 0 : 1, audio.currentTime, Math.min(0.15, Math.max(0.01, renderer.seconds() / 4)));
		});
		Object.keys(inputs).forEach(function (id) {
			if (!present[id]) {
				unplug(id);
			}
		});
	}

	function unplug(id) {
		inputs[id].source.disconnect();
		inputs[id].gain.disconnect();
		delete inputs[id];
	}

	// Call from a tap: Safari keeps the audio engine silent otherwise.
	function start() {
		if (!audio) {
			if (navigator.audioSession) {
				navigator.audioSession.type = "playback"; // play even with the silent switch on
			}
			audio = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
			bus = audio.createGain();
			speaker = audio.createGain();
			bus.connect(speaker);
			speaker.connect(audio.destination);
			var program = audio.createMediaStreamDestination();
			bus.connect(program);
			// A constant silent input keeps the audio track running while nobody is on air.
			var silence = audio.createConstantSource();
			silence.offset.value = 0;
			silence.connect(bus);
			silence.start();
			stream = new MediaStream([canvas.captureStream(FPS).getVideoTracks()[0], program.stream.getAudioTracks()[0]]);
		}
		audio.resume();
		mixAudio();
	}

	// Recording and live each open the mixer, and close it when done.
	function open() {
		start();
		users++;
		Studio.fullSize(true);
		return stream;
	}

	function close() {
		users = Math.max(0, users - 1);
		if (!users) {
			Studio.fullSize(false);
		}
	}

	Studio.onChange(update);
	setInterval(mixAudio, 1000); // a camera's sound can arrive after its picture
	document.addEventListener("visibilitychange", function () {
		if (audio && document.visibilityState === "visible") {
			audio.resume();
		}
	});

	window.StudioMixer = {
		start: start,
		update: update,
		open: open,
		close: close,
		// Turning the speaker off avoids howling when the phones are in the same room.
		// It does not change what is recorded or sent.
		setSpeaker: function (on) {
			speaker.gain.setTargetAtTime(on ? 1 : 0, audio.currentTime, 0.01);
		}
	};

	update();
	requestAnimationFrame(draw);
})();
