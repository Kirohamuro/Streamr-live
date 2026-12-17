// SPDX-License-Identifier: AGPL-3.0-only
// Streamr settings. This is the only file you need to edit before deploying.
window.STUDIO_CONFIG = {
	// REQUIRED before you share the site (AGPL-3.0 section 13): the public repository
	// holding the exact code this site runs. It must be public before the site is.
	sourceUrl: "https://github.com/kirohamuro/streamr-live",

	// Camera size asked of each phone: 0 = 1080p, 1 = 720p, 2 = 360p.
	// 720p is a sensible ceiling for one iPad decoding three or four phones.
	phoneQuality: 1,

	// The outgoing program, for Record and Go live. Height is 720 or 1080.
	outputHeight: 720,
	outputKbps: 4000,

	// Address of your relay, filled in for you under Go live. See the Streamr project's relay/README.md.
	// Never put the stream key here: this file is public.
	outputWhip: "",

	// Only needed if the relay is not directly reachable, e.g. [{ urls: "stun:stun.example.com" }]
	outputIceServers: [],

	// Extra VDO.Ninja URL parameters added to BOTH the program frame and the phone link.
	// Use for your own servers, e.g. { wss2: "wss.example.com", turn: "user;pass;turn:host:3478" }
	extraParams: {}
};
