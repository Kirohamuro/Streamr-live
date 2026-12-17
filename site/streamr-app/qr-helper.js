// SPDX-License-Identifier: AGPL-3.0-only
// Room names, links and QR drawing. Uses upstream's bundled thirdparty/qrcode.min.js (MIT).
(function () {
	"use strict";
	// No 0/o/1/l/i, so a name can be read out loud.
	var ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

	function randomId(length) {
		var out = "";
		var limit = 256 - (256 % ALPHABET.length); // reject the tail to stay unbiased
		while (out.length < length) {
			var bytes = crypto.getRandomValues(new Uint8Array(length * 2));
			for (var i = 0; i < bytes.length && out.length < length; i++) {
				if (bytes[i] < limit) {
					out += ALPHABET[bytes[i] % ALPHABET.length];
				}
			}
		}
		return out;
	}

	// The password goes after the #, which browsers never send to a server, so it stays out of
	// the host's logs. Upstream reads options from there too.
	function buildUrl(room, params, extra) {
		// "./" is upstream's index.html, on this same site.
		var url = new URL("./", window.location.href);
		[params, extra || {}].forEach(function (set) {
			Object.keys(set).forEach(function (key) {
				url.searchParams.set(key, set[key]);
			});
		});
		url.searchParams.set("room", room.name);
		url.hash = "password=" + encodeURIComponent(room.password);
		return url.href;
	}

	window.StudioQR = {
		randomId: randomId,

		// The link a phone opens. No push ID: upstream gives each phone its own, so one
		// QR code works for every phone.
		phoneUrl: function (room, config) {
			return buildUrl(
				room,
				{
					webcam: "", // go straight to the camera
					label: "", // ask for a camera name
					facing: "environment", // start on the back camera
					quality: config.phoneQuality,
					view: "" // send only: phones don't download each other
				},
				config.extraParams
			);
		},

		// The program picture. scene=0 takes every camera in the room automatically;
		// scene=1 would stay black until a director page added cameras to it.
		programUrl: function (room, config) {
			return buildUrl(
				room,
				{
					scene: 0,
					cleanoutput: "",
					mutespeaker: 1, // sound goes through mixer.js instead
					iframetarget: window.location.origin
				},
				config.extraParams
			);
		},

		draw: function (element, text, size) {
			element.textContent = "";
			new QRCode(element, {
				text: text,
				width: size,
				height: size,
				colorDark: "#000000",
				colorLight: "#ffffff",
				correctLevel: QRCode.CorrectLevel.M
			});
			element.removeAttribute("title"); // the library puts the private link in a tooltip
		}
	};
})();
