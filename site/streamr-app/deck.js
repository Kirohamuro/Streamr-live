// SPDX-License-Identifier: AGPL-3.0-only
// Streamr: drives an unmodified VDO.Ninja scene through its IFRAME API.
// API reference: examples/iframeapi.md. Do not edit webrtc.js while using the hosted
// signaling service (see AGENTS.md).
(function () {
	"use strict";
	var config = window.STUDIO_CONFIG;
	var STORE_KEY = "streamr";

	function $(id) {
		return document.getElementById(id);
	}

	var frame = $("program");
	var sources = []; // { id: streamID, uuid: connection, label, muted, waiting } in the order they joined
	var letIn = {}; // stream IDs that may go on air; a phone that reconnects keeps its ID
	var ready = false; // the frame has answered, so commands will be heard
	var lastLayout = "";
	var state = {
		room: null,
		preset: "full",
		onAir: [], // stream IDs; the first is the main picture
		fill: true, // true crops to fill the box, false shows the whole picture
		follow: true // audio follows video
	};

	// Boxes are percentages of the program picture, one per camera, main picture first.
	var PRESETS = {
		full: [{ x: 0, y: 0, w: 100, h: 100, z: 0 }],
		split: [
			{ x: 0, y: 0, w: 50, h: 100, z: 0 },
			{ x: 50, y: 0, w: 50, h: 100, z: 0 }
		],
		pip: [
			{ x: 0, y: 0, w: 100, h: 100, z: 0 },
			{ x: 69, y: 66, w: 28, h: 28, z: 1 }
		],
		grid: [
			{ x: 0, y: 0, w: 66.667, h: 100, z: 0 },
			{ x: 66.667, y: 0, w: 33.333, h: 50, z: 0 },
			{ x: 66.667, y: 50, w: 33.333, h: 50, z: 0 }
		]
	};

	// Off-air cameras wait hidden behind the middle of the main picture. If they were left
	// out of the layout or pushed off screen, the browser would hold back their muted
	// video, and a cut could land on a frozen black frame. The small box also makes
	// VDO.Ninja request a small, cheap picture from that phone.
	function standbyBox(main) {
		return { x: main.x + main.w / 2 - 5, y: 45, w: 10, h: 10, z: -1 };
	}

	// ---------- room ----------

	function loadRoom() {
		var saved = null;
		try {
			saved = JSON.parse(localStorage.getItem(STORE_KEY));
		} catch (e) {}
		if (saved && saved.name && saved.password) {
			return saved; // a reload mid-show must come back to the same room
		}
		return newRoom();
	}

	function newRoom() {
		var room = { name: "str" + StudioQR.randomId(10), password: StudioQR.randomId(12) };
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(room));
		} catch (e) {}
		return room;
	}

	function openRoom(room) {
		state.room = room;
		state.onAir = [];
		sources = [];
		letIn = {};
		lastLayout = "";
		sizedFor = "";
		ready = false;
		frame.src = StudioQR.programUrl(room, config);
		render();
	}

	// ---------- IFRAME API ----------

	// One command per message: some upstream handlers return early and skip the rest.
	function send(command) {
		if (frame.contentWindow) {
			frame.contentWindow.postMessage(command, window.location.origin);
		}
	}

	var refreshTimer = null;
	function refreshSoon() {
		clearTimeout(refreshTimer);
		refreshTimer = setTimeout(function () {
			send({ getStreamInfo: true, cib: "roster" });
		}, 200);
	}

	window.addEventListener("message", function (e) {
		if (e.source !== frame.contentWindow || e.origin !== window.location.origin) {
			return;
		}
		var data = e.data;
		if (!data || typeof data !== "object") {
			return;
		}
		if (data.cib === "roster" && data.streamInfo) {
			updateRoster(data.streamInfo);
		} else if (data.action === "view-connection" || data.action === "view-connection-info" || data.action === "video-element-created" || data.action === "new-stream-added") {
			refreshSoon();
		}
	});

	// Events drive the roster; this catches anything they miss. It asks the local frame
	// only and sends nothing to any server.
	setInterval(refreshSoon, 5000);

	function updateRoster(info) {
		if (!ready) {
			ready = true;
		}
		var live = {};
		Object.keys(info).forEach(function (uuid) {
			if (info[uuid].streamID) {
				live[info[uuid].streamID] = { uuid: uuid, label: info[uuid].label || "" };
			}
		});
		sources = sources.filter(function (s) {
			return s.id in live;
		});
		Object.keys(live).forEach(function (id) {
			var known = find(id);
			if (known) {
				known.label = live[id].label;
				known.uuid = live[id].uuid;
			} else {
				// Anyone with the QR code can join. During a show, nobody new goes on air unasked.
				letIn[id] = letIn[id] || !wantFullSize;
				sources.push({ id: id, uuid: live[id].uuid, label: live[id].label, muted: false, waiting: !letIn[id] });
			}
		});
		apply();
	}

	function find(id) {
		return sources.filter(function (s) {
			return s.id === id;
		})[0];
	}

	// ---------- switching ----------

	// Fill every box of the preset: keep who is on air, then top up in join order.
	function settleOnAir() {
		var ids = state.onAir.filter(find);
		sources.forEach(function (s) {
			if (ids.indexOf(s.id) === -1) {
				ids.push(s.id);
			}
		});
		// Waiting cameras go last, where they only ever get the hidden box.
		state.onAir = ids.filter(allowed).concat(
			ids.filter(function (id) {
				return !allowed(id);
			})
		);
	}

	function allowed(id) {
		var source = find(id);
		return !!source && !source.waiting;
	}

	function visibleIds() {
		return state.onAir.slice(0, PRESETS[state.preset].length).filter(allowed);
	}

	function apply() {
		if (!ready) {
			render();
			return;
		}
		settleOnAir();
		var boxes = PRESETS[state.preset];
		var layout = {};
		state.onAir.forEach(function (id, i) {
			var box = (allowed(id) && boxes[i]) || standbyBox(boxes[0]);
			layout[id] = { x: box.x, y: box.y, w: box.w, h: box.h, z: box.z, cover: state.fill };
		});
		var key = JSON.stringify(layout);
		if (key !== lastLayout) {
			lastLayout = key;
			send({ layout: layout }); // {} means nothing on air
		}
		applySize();
		render();
		listeners.forEach(function (listener) {
			listener();
		});
	}

	function audibleIds() {
		var onAir = visibleIds();
		return sources
			.filter(function (s) {
				return !s.muted && !s.waiting && (!state.follow || onAir.indexOf(s.id) !== -1);
			})
			.map(function (s) {
				return s.id;
			});
	}

	// While recording or live, every phone sends full size so a cut is sharp at once.
	// Otherwise VDO.Ninja matches each picture to its size on screen.
	var wantFullSize = false;
	var sizedFor = "";
	function applySize() {
		var key = wantFullSize + sources.map(function (s) {
			return s.uuid;
		}).join();
		if (key === sizedFor) {
			return;
		}
		sizedFor = key;
		if (!wantFullSize) {
			send({ scale: false, target: "*" });
			return;
		}
		send({ scale: 100, target: "*" }); // stops the automatic sizing
		var longSide = config.outputHeight === 1080 ? 1920 : 1280;
		sources.forEach(function (s) {
			send({ targetWidth: longSide, targetHeight: longSide, UUID: s.uuid }); // lifts the last size asked for
		});
	}

	// What output.js needs to know, and nothing more.
	var listeners = [];
	window.Studio = {
		frame: frame,
		ids: function () {
			return sources.map(function (s) {
				return s.id;
			});
		},
		scene: function () {
			return visibleIds().map(function (id, i) {
				return { id: id, box: PRESETS[state.preset][i] };
			});
		},
		cover: function () {
			return state.fill;
		},
		audible: audibleIds,
		fullSize: function (on) {
			wantFullSize = on;
			applySize();
		},
		onChange: function (listener) {
			listeners.push(listener);
		}
	};

	// Cut: this camera becomes the main picture and swaps places with the old one.
	function cutTo(id) {
		var list = state.onAir;
		var from = list.indexOf(id);
		if (from > 0) {
			list[from] = list[0];
			list[0] = id;
		}
		apply();
	}

	function step(by) {
		var list = sources.filter(function (s) {
			return !s.waiting;
		});
		if (list.length < 2) {
			return;
		}
		var at = list.indexOf(find(state.onAir[0]));
		cutTo(list[(at + by + list.length) % list.length].id);
	}

	function solo(id) {
		state.preset = "full";
		cutTo(id);
	}

	// ---------- deck ----------

	function nameOf(source, index) {
		return source.label || "Camera " + (index + 1);
	}

	function button(className, text, label, onTap) {
		var b = document.createElement("button");
		b.type = "button";
		b.className = className;
		b.textContent = text; // camera names come from guests: never use innerHTML
		b.setAttribute("aria-label", label);
		b.addEventListener("click", onTap);
		return b;
	}

	var rendered = "";
	function render() {
		var onAir = visibleIds();
		var view = JSON.stringify([sources, onAir, state.preset, state.fill, state.follow]);
		if (view === rendered) {
			return; // don't rebuild keys under a finger
		}
		rendered = view;
		var list = $("sources");
		list.textContent = "";
		sources.forEach(function (s, i) {
			var name = nameOf(s, i);
			var place = onAir.indexOf(s.id);
			var card = document.createElement("div");
			card.className = "source" + (place === 0 ? " main" : place > 0 ? " live" : "");

			if (s.waiting) {
				var ask = button("key cut", "Let in " + name, "Let in " + name, function () {
					s.waiting = false;
					letIn[s.id] = true;
					apply();
				});
				var why = document.createElement("small");
				why.textContent = "Joined during the show. Not on air";
				ask.appendChild(why);
				card.appendChild(ask);
				list.appendChild(card);
				return;
			}

			var cut = button("key cut", name, "Cut to " + name, function () {
				cutTo(s.id);
			});
			cut.setAttribute("aria-pressed", String(place === 0));
			var tally = document.createElement("small");
			tally.textContent = place === 0 ? "Main" : place > 0 ? "On air" : "Standby";
			cut.appendChild(tally);

			var mute = button("key" + (s.muted ? " warn" : ""), s.muted ? "Muted" : "Mute", "Mute " + name, function () {
				s.muted = !s.muted;
				apply();
			});
			mute.setAttribute("aria-pressed", String(s.muted));

			card.appendChild(cut);
			card.appendChild(
				button("key", "Solo", "Solo " + name, function () {
					solo(s.id);
				})
			);
			card.appendChild(mute);
			list.appendChild(card);
		});
		$("empty").hidden = sources.length > 0;

		document.querySelectorAll("[data-preset]").forEach(function (b) {
			b.setAttribute("aria-pressed", String(b.dataset.preset === state.preset));
		});
		$("fit").textContent = state.fill ? "Fill frame" : "Show whole";
		$("follow").setAttribute("aria-pressed", String(state.follow));
	}

	document.querySelectorAll("[data-preset]").forEach(function (b) {
		b.addEventListener("click", function () {
			state.preset = b.dataset.preset;
			apply();
		});
	});
	document.querySelectorAll("[data-tab]").forEach(function (tab) {
		tab.addEventListener("click", function () {
			document.querySelectorAll("[data-tab]").forEach(function (other) {
				other.setAttribute("aria-selected", String(other === tab));
				$(other.dataset.tab).hidden = other !== tab;
			});
		});
	});
	$("fit").addEventListener("click", function () {
		state.fill = !state.fill;
		apply();
	});
	$("follow").addEventListener("click", function () {
		state.follow = !state.follow;
		apply();
	});

	// ---------- dialogs ----------

	function showInvite() {
		var url = StudioQR.phoneUrl(state.room, config);
		StudioQR.draw($("qr"), url, 280);
		$("copy").textContent = "Copy link";
		$("invite").showModal();
	}
	document.querySelectorAll("[data-invite]").forEach(function (b) {
		b.addEventListener("click", showInvite);
	});
	$("copy").addEventListener("click", function () {
		navigator.clipboard.writeText(StudioQR.phoneUrl(state.room, config)).then(
			function () {
				$("copy").textContent = "Link copied";
			},
			function () {
				$("copy").textContent = "Copy failed, use the QR code";
			}
		);
	});
	$("newroom").addEventListener("click", function () {
		if (window.confirm("Start a new room? Every phone is disconnected and must scan again.")) {
			openRoom(newRoom());
			showInviteAgain();
		}
	});
	function showInviteAgain() {
		$("invite").close();
		showInvite();
	}
	document.querySelectorAll("[data-about]").forEach(function (b) {
		b.addEventListener("click", function () {
			$("about").showModal();
		});
	});
	document.querySelectorAll("[data-close]").forEach(function (b) {
		b.addEventListener("click", function () {
			b.closest("dialog").close();
		});
	});
	if (/^https:\/\//.test(config.sourceUrl)) {
		document.querySelectorAll("[data-source]").forEach(function (a) {
			a.href = config.sourceUrl;
			a.hidden = false;
		});
	} else {
		$("nosource").hidden = false;
	}

	// ---------- clean view ----------

	var lastTap = 0;
	function cleanView(on) {
		document.body.classList.toggle("clean", on);
		if (on && document.documentElement.requestFullscreen) {
			document.documentElement.requestFullscreen().catch(function () {});
		} else if (!on && document.fullscreenElement) {
			document.exitFullscreen();
		}
	}
	$("clean").addEventListener("click", function () {
		$("cleanhelp").showModal();
	});
	$("goclean").addEventListener("click", function () {
		$("cleanhelp").close();
		lastTap = 0;
		cleanView(true);
	});
	// On one device the viewers see this screen, so cuts here show nothing but the cut:
	// swipe left for the next camera, right for the previous one. Double-tap leaves.
	var swipeFrom = null;
	$("shield").addEventListener("pointerdown", function (e) {
		swipeFrom = e.clientX;
	});
	$("shield").addEventListener("pointerup", function (e) {
		var moved = swipeFrom === null ? 0 : e.clientX - swipeFrom;
		swipeFrom = null;
		if (Math.abs(moved) > 50) {
			lastTap = -1; // the click that follows this swipe is not a tap
			step(moved < 0 ? 1 : -1);
		}
	});
	$("shield").addEventListener("click", function () {
		if (lastTap === -1) {
			lastTap = 0;
			return;
		}
		var now = Date.now();
		if (now - lastTap < 450) {
			cleanView(false);
		}
		lastTap = now;
	});
	document.addEventListener("fullscreenchange", function () {
		if (!document.fullscreenElement) {
			document.body.classList.remove("clean");
		}
	});

	// ---------- start ----------

	// This one tap unlocks sound for every camera that joins later.
	$("start").addEventListener("click", function () {
		$("gate").hidden = true;
		$("desk").inert = false;
		StudioMixer.start();
		StudioWakeLock.start(function (status) {
			$("awake").textContent = { on: "Screen stays awake", off: "Screen may sleep: tap anywhere", unsupported: "Set Auto-Lock to Never" }[status];
		});
		if (!sources.length) {
			showInvite();
		}
	});
	var speakerOn = true;
	$("sound").addEventListener("click", function () {
		speakerOn = !speakerOn;
		StudioMixer.start(); // also wakes the sound if a phone call silenced it
		StudioMixer.setSpeaker(speakerOn);
		$("sound").setAttribute("aria-pressed", String(speakerOn));
	});

	openRoom(loadRoom());
})();
