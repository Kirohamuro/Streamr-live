// SPDX-License-Identifier: AGPL-3.0-only
// Draws one finished picture onto a canvas: cameras, transitions, break slides and graphics.
// Give it a scene with set(); it works out what changed and animates it. It knows nothing
// about the deck, so the same code draws the live picture and any preview.
//
// scene = {
//   items: [{ id, box: { x, y, w, h } in percent }], cover: true,
//   slide: null | { key, title, sub, look, endsAt },
//   lower: null | { key, name, title }, comment: null | { key, name, text },
//   ticker: null | { key, label, text }, qr: null | { key, image, caption, corner },
//   logo: null | { key, image, text, corner },
//   brand: { accent, style, font }, transition: "fade"
// }
(function () {
	"use strict";

	var FONTS = {
		modern: '"Avenir Next", "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif',
		classic: 'Charter, "Iowan Old Style", Georgia, "Times New Roman", serif',
		condensed: '"Avenir Next Condensed", "DIN Condensed", "Roboto Condensed", "Arial Narrow", sans-serif'
	};
	var DURATION = { cut: 0, fade: 450, slide: 650, wipe: 700, zoom: 600, sting: 1300 };
	var ENTER = 1100;
	var LEAVE = 420;

	function clamp(v) {
		return v < 0 ? 0 : v > 1 ? 1 : v;
	}
	// The part of a 0..1 animation between a and b, as its own eased 0..1.
	function part(p, a, b) {
		var t = clamp((p - a) / (b - a));
		return 1 - Math.pow(1 - t, 4);
	}
	function smooth(t) {
		t = clamp(t);
		return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
	}
	function rgb(hex) {
		var n = parseInt(hex.slice(1), 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}
	function tint(hex, alpha) {
		return "rgba(" + rgb(hex).join(",") + "," + alpha + ")";
	}
	function mix(hex, other, amount) {
		var a = rgb(hex);
		var b = rgb(other);
		return (
			"rgb(" +
			a
				.map(function (v, i) {
					return Math.round(v + (b[i] - v) * amount);
				})
				.join(",") +
			")"
		);
	}
	// Black or white, whichever reads better on the accent colour (WCAG luminance).
	function inkOn(hex) {
		var l = rgb(hex).map(function (v) {
			v /= 255;
			return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
		});
		return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] > 0.179 ? "#11161b" : "#ffffff";
	}

	window.StreamrRenderer = function (canvas, pictureOf) {
		var g = canvas.getContext("2d", { alpha: false });
		var layer = document.createElement("canvas");
		var lg = layer.getContext("2d", { alpha: false });
		var W, H, U; // U: one pixel of a 720-high picture
		var scene = null;
		var before = null; // the scene a transition is leaving
		var changedAt = 0;
		var slideAt = 0;
		var slots = {}; // graphic name -> { key, value, at }
		var leaving = []; // { slot, value, at }
		var brand = { accent: "#2f6bff", style: "line", font: "modern" };
		var tickerLift = 0;
		var ctx = g;

		function font(weight, size) {
			return weight + " " + Math.round(size) + "px " + (FONTS[brand.font] || FONTS.modern);
		}
		// Sets the font at the largest size that fits; returns the size used.
		function fit(text, weight, size, width) {
			ctx.font = font(weight, size);
			var w = ctx.measureText(text).width;
			if (w > width) {
				size = (size * width) / w;
				ctx.font = font(weight, size);
			}
			return size;
		}
		function round(x, y, w, h, r) {
			r = Math.max(0, Math.min(r, w / 2, h / 2));
			ctx.beginPath();
			ctx.moveTo(x + r, y);
			ctx.arcTo(x + w, y, x + w, y + h, r);
			ctx.arcTo(x + w, y + h, x, y + h, r);
			ctx.arcTo(x, y + h, x, y, r);
			ctx.arcTo(x, y, x + w, y, r);
			ctx.closePath();
		}
		function clipTo(x, y, w, h, paint) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(x, y, Math.max(0, w), Math.max(0, h));
			ctx.clip();
			paint();
			ctx.restore();
		}

		// ---------- what changed ----------

		function track(slot, value, now) {
			var was = slots[slot];
			var key = value ? value.key : null;
			if (was && was.key === key) {
				was.value = value || was.value;
				return;
			}
			if (was && was.key !== null) {
				leaving.push({ slot: slot, value: was.value, at: now, since: was.at });
			}
			slots[slot] = { key: key, value: value, at: now + (was && was.key !== null && value ? LEAVE * 0.7 : 0) };
		}

		function baseKey(s) {
			return JSON.stringify([s.items, s.cover, s.slide && s.slide.key]);
		}

		// ---------- base picture ----------

		function drawItem(item, cover) {
			var pic = pictureOf(item.id);
			var x = (item.box.x / 100) * W;
			var y = (item.box.y / 100) * H;
			var w = (item.box.w / 100) * W;
			var h = (item.box.h / 100) * H;
			ctx.fillStyle = "#000";
			ctx.fillRect(x, y, w, h);
			if (!pic || !pic.w) {
				return;
			}
			var scale = cover ? Math.max(w / pic.w, h / pic.h) : Math.min(w / pic.w, h / pic.h);
			if (cover) {
				ctx.drawImage(pic.el, (pic.w - w / scale) / 2, (pic.h - h / scale) / 2, w / scale, h / scale, x, y, w, h);
			} else {
				ctx.drawImage(pic.el, x + (w - pic.w * scale) / 2, y + (h - pic.h * scale) / 2, pic.w * scale, pic.h * scale);
			}
		}

		function drawBase(s, now) {
			ctx.fillStyle = "#000";
			ctx.fillRect(0, 0, W, H);
			if (s.slide) {
				drawSlide(s.slide, now);
				return;
			}
			s.items.forEach(function (item) {
				drawItem(item, s.cover);
			});
		}

		function glow(x, y, r, color, alpha) {
			var f = ctx.createRadialGradient(x, y, 0, x, y, r);
			f.addColorStop(0, tint(color, alpha));
			f.addColorStop(1, tint(color, 0));
			ctx.fillStyle = f;
			ctx.fillRect(0, 0, W, H);
		}

		function drawSlide(v, now) {
			var t = now / 1000;
			var big = Math.max(W, H);
			ctx.fillStyle = mix(brand.accent, "#0c1116", 0.88);
			ctx.fillRect(0, 0, W, H);
			if (v.look === "lines") {
				ctx.lineWidth = 1.5 * U;
				for (var n = 0; n < 14; n++) {
					ctx.strokeStyle = tint(brand.accent, 0.1 + 0.03 * n);
					ctx.beginPath();
					for (var x = 0; x <= W; x += 16 * U) {
						var y = H * 0.62 + (n - 7) * 15 * U + Math.sin(x / (210 * U) + t * 0.35 + n * 0.22) * (26 + n * 5) * U;
						if (x) {
							ctx.lineTo(x, y);
						} else {
							ctx.moveTo(x, y);
						}
					}
					ctx.stroke();
				}
			} else if (v.look !== "plain") {
				glow(W * (0.25 + 0.12 * Math.sin(t * 0.21)), H * (0.2 + 0.15 * Math.cos(t * 0.17)), big * 0.6, brand.accent, 0.55);
				glow(W * (0.85 + 0.1 * Math.cos(t * 0.19)), H * (0.9 + 0.1 * Math.sin(t * 0.23)), big * 0.5, brand.accent, 0.3);
			}
			var p = (now - slideAt) / 1500;
			var left = Math.max(0, Math.ceil((v.endsAt - Date.now()) / 1000));
			var timed = !!v.endsAt;
			var mid = H * (timed ? 0.4 : 0.48);
			ctx.textAlign = "center";
			ctx.textBaseline = "alphabetic";
			var size = fit(v.title, 600, 84 * U, W * 0.86);
			var up = part(p, 0.15, 0.7);
			clipTo(0, mid - size, W, size * 1.28, function () {
				ctx.fillStyle = "#fff";
				ctx.fillText(v.title, W / 2, mid + (1 - up) * size * 1.2);
			});
			var line = part(p, 0.35, 0.85) * 72 * U;
			ctx.fillStyle = mix(brand.accent, "#ffffff", 0.25);
			ctx.fillRect(W / 2 - line / 2, mid + 34 * U, v.title ? line : 0, 4 * U);
			if (v.sub) {
				ctx.globalAlpha *= part(p, 0.5, 1);
				fit(v.sub, 400, 30 * U, W * 0.8);
				ctx.fillStyle = "rgba(255,255,255,.82)";
				ctx.fillText(v.sub, W / 2, mid + 88 * U);
				ctx.globalAlpha = 1;
			}
			if (timed) {
				var text = Math.floor(left / 60) + ":" + ("0" + (left % 60)).slice(-2);
				ctx.save();
				ctx.globalAlpha *= part(p, 0.55, 1);
				ctx.font = font(300, 120 * U);
				ctx.fillStyle = "#fff";
				// Each digit has its own place, so the clock doesn't jitter.
				var step = 70 * U;
				var start = W / 2 - ((text.length - 1) * step) / 2;
				for (var i = 0; i < text.length; i++) {
					ctx.fillText(text[i], start + i * step, mid + 238 * U);
				}
				ctx.restore();
			}
			ctx.textAlign = "left";
		}

		// ---------- transitions ----------

		function drawTransition(p, now) {
			var kind = scene.transition;
			var e = smooth(p);
			if (kind === "sting") {
				drawBase(p < 0.5 ? before : scene, now); // the panels come later, over the graphics
				return;
			}
			drawBase(before, now);
			ctx = lg;
			drawBase(scene, now);
			ctx = g;
			ctx.save();
			if (kind === "slide") {
				ctx.drawImage(canvas, 0, 0, W, H, -e * W * 0.25, 0, W, H);
				ctx.fillStyle = "rgba(0,0,0," + 0.45 * e + ")";
				ctx.fillRect(0, 0, W, H);
				ctx.drawImage(layer, (1 - e) * W, 0);
			} else if (kind === "wipe") {
				var lean = H * 0.28;
				var x = e * (W + lean * 2) - lean;
				ctx.beginPath();
				ctx.moveTo(0, 0);
				ctx.lineTo(x + lean / 2, 0);
				ctx.lineTo(x - lean / 2, H);
				ctx.lineTo(0, H);
				ctx.clip();
				ctx.drawImage(layer, 0, 0);
				ctx.restore();
				ctx.save();
				ctx.strokeStyle = brand.accent;
				ctx.lineWidth = 10 * U * Math.sin(Math.PI * clamp(p));
				ctx.beginPath();
				ctx.moveTo(x + lean / 2, -5);
				ctx.lineTo(x - lean / 2, H + 5);
				ctx.stroke();
			} else if (kind === "zoom") {
				var s = 1.12 - 0.12 * e;
				ctx.globalAlpha = e;
				ctx.drawImage(layer, (W - W * s) / 2, (H - H * s) / 2, W * s, H * s);
			} else {
				ctx.globalAlpha = e;
				ctx.drawImage(layer, 0, 0);
			}
			ctx.restore();
		}

		// Panels in the brand colours cross the picture; the cut hides behind them.
		function sting(p) {
			var lean = H * 0.3;
			var full = W + lean * 2;
			[
				[mix(brand.accent, "#0c1116", 0.75), 0],
				[mix(brand.accent, "#ffffff", 0.35), 0.06],
				[brand.accent, 0.11]
			].forEach(function (panel) {
				var a = smooth((p - panel[1]) / 0.36) * full - lean;
				var b = smooth((p - 0.52 - panel[1]) / 0.36) * full - lean;
				ctx.fillStyle = panel[0];
				ctx.beginPath();
				ctx.moveTo(b, 0);
				ctx.lineTo(a, 0);
				ctx.lineTo(a - lean, H);
				ctx.lineTo(b - lean, H);
				ctx.closePath();
				ctx.fill();
			});
			var logo = slots.logo && slots.logo.value;
			if (logo) {
				ctx.save();
				ctx.globalAlpha = part(p, 0.28, 0.45) * (1 - part(p, 0.6, 0.72));
				logoInto(logo, W / 2, H / 2, W * 0.36, H * 0.3, "center", inkOn(brand.accent));
				ctx.restore();
			}
		}

		// ---------- graphics ----------

		function safeBottom() {
			// Phone apps cover the bottom of a vertical video with their own buttons.
			return H - (H > W ? H * 0.17 : 56 * U) - tickerLift;
		}

		var LOWER = {
			line: function (v, p, x, y, max) {
				var bar = part(p, 0, 0.4);
				ctx.fillStyle = mix(brand.accent, "#ffffff", 0.12);
				ctx.fillRect(x, y - 45 * U - 45 * U * bar, 6 * U, 90 * U * bar);
				shade();
				clipTo(x + 22 * U, y - 100 * U, max, 110 * U, function () {
					ctx.fillStyle = "#fff";
					fit(v.name, 650, 48 * U, max - 30 * U);
					ctx.globalAlpha *= part(p, 0.2, 0.6);
					ctx.fillText(v.name, x + 22 * U - (1 - part(p, 0.2, 0.75)) * 70 * U, y - 46 * U);
					ctx.fillStyle = "rgba(255,255,255,.9)";
					fit(v.title, 400, 27 * U, max - 30 * U);
					ctx.globalAlpha *= part(p, 0.35, 0.75);
					ctx.fillText(v.title, x + 22 * U - (1 - part(p, 0.32, 0.9)) * 70 * U, y - 8 * U);
				});
			},
			card: function (v, p, x, y, max) {
				var size = fit(v.name, 650, 42 * U, max - 70 * U);
				var w = ctx.measureText(v.name).width;
				fit(v.title, 450, 25 * U, max - 70 * U);
				w = Math.max(w, ctx.measureText(v.title).width) + 68 * U;
				var h = (v.title ? 112 : 78) * U;
				clipTo(x, y - h, w * part(p, 0, 0.55), h, function () {
					ctx.fillStyle = "#fbfcfc";
					ctx.fillRect(x, y - h, w, h);
					ctx.fillStyle = brand.accent;
					ctx.fillRect(x, y - h, 10 * U, h);
					ctx.font = font(650, size);
					ctx.fillStyle = "#151b21";
					ctx.fillText(v.name, x + 36 * U, y - h + 52 * U + (1 - part(p, 0.28, 0.7)) * 50 * U);
					fit(v.title, 450, 25 * U, max - 70 * U);
					ctx.fillStyle = "#4b5660";
					ctx.globalAlpha *= part(p, 0.5, 0.95);
					ctx.fillText(v.title, x + 36 * U, y - h + 90 * U);
				});
			},
			glass: function (v, p, x, y, max) {
				var size = fit(v.name, 600, 38 * U, max - 100 * U);
				var w = ctx.measureText(v.name).width;
				fit(v.title, 400, 24 * U, max - 100 * U);
				w = Math.max(w, ctx.measureText(v.title).width) + 92 * U;
				var h = (v.title ? 106 : 72) * U;
				var e = part(p, 0, 0.6);
				ctx.globalAlpha *= e;
				y += (1 - e) * 30 * U;
				ctx.fillStyle = "rgba(14,19,24,.78)";
				round(x, y - h, w, h, 18 * U);
				ctx.fill();
				ctx.fillStyle = mix(brand.accent, "#ffffff", 0.2);
				var dot = part(p, 0.25, 0.7) * 7 * U;
				ctx.beginPath();
				ctx.arc(x + 32 * U, y - h + 38 * U, dot, 0, Math.PI * 2);
				ctx.fill();
				ctx.globalAlpha *= part(p, 0.2, 0.7);
				ctx.font = font(600, size);
				ctx.fillStyle = "#fff";
				ctx.fillText(v.name, x + 54 * U, y - h + 50 * U);
				fit(v.title, 400, 24 * U, max - 100 * U);
				ctx.globalAlpha *= part(p, 0.4, 0.95);
				ctx.fillStyle = "rgba(255,255,255,.82)";
				ctx.fillText(v.title, x + 54 * U, y - h + 84 * U);
			},
			underline: function (v, p, x, y, max) {
				var size = fit(v.name, 700, 58 * U, max);
				var w = Math.max(ctx.measureText(v.name).width, 160 * U);
				shade();
				clipTo(x - 6 * U, y - 50 * U - size * 1.15, max + 20 * U, size * 1.15 + 6 * U, function () {
					ctx.font = font(700, size);
					ctx.fillStyle = "#fff";
					ctx.fillText(v.name, x, y - 58 * U + (1 - part(p, 0.2, 0.7)) * size * 1.2);
				});
				ctx.fillStyle = mix(brand.accent, "#ffffff", 0.12);
				ctx.fillRect(x, y - 43 * U, w * part(p, 0, 0.5), 5 * U);
				clipTo(x - 6 * U, y - 36 * U, max + 20 * U, 44 * U, function () {
					fit(v.title, 450, 26 * U, max);
					ctx.fillStyle = "rgba(255,255,255,.92)";
					ctx.fillText(v.title, x, y - 6 * U - (1 - part(p, 0.4, 0.9)) * 40 * U);
				});
			},
			block: function (v, p, x, y, max) {
				var size = fit(v.name.toUpperCase(), 750, 42 * U, max - 48 * U);
				var w = ctx.measureText(v.name.toUpperCase()).width + 48 * U;
				var top = y - (v.title ? 112 : 66) * U;
				clipTo(x, top, w * part(p, 0, 0.45), 66 * U, function () {
					ctx.fillStyle = brand.accent;
					ctx.fillRect(x, top, w, 66 * U);
					ctx.font = font(750, size);
					ctx.fillStyle = inkOn(brand.accent);
					ctx.fillText(v.name.toUpperCase(), x + 24 * U - (1 - part(p, 0.15, 0.6)) * 40 * U, top + 48 * U);
				});
				if (v.title) {
					fit(v.title, 550, 25 * U, max - 48 * U);
					var tw = ctx.measureText(v.title).width + 48 * U;
					clipTo(x, top + 66 * U, tw * part(p, 0.3, 0.85), 46 * U, function () {
						ctx.fillStyle = "#12181e";
						ctx.fillRect(x, top + 66 * U, tw, 46 * U);
						ctx.fillStyle = "#fff";
						ctx.fillText(v.title, x + 24 * U, top + 98 * U);
					});
				}
			},
			centre: function (v, p, x, y) {
				var max = W * 0.8;
				var size = fit(v.name, 600, 50 * U, max);
				var w = Math.max(ctx.measureText(v.name).width, 240 * U) * part(p, 0, 0.5);
				shade();
				ctx.textAlign = "center";
				clipTo(0, y - 52 * U - size * 1.2, W, size * 1.2 + 4 * U, function () {
					ctx.fillStyle = "#fff";
					ctx.fillText(v.name, W / 2, y - 62 * U + (1 - part(p, 0.25, 0.75)) * size * 1.2);
				});
				ctx.fillStyle = mix(brand.accent, "#ffffff", 0.2);
				ctx.fillRect(W / 2 - w / 2, y - 46 * U, w, 3 * U);
				clipTo(0, y - 40 * U, W, 48 * U, function () {
					fit(v.title, 400, 26 * U, max);
					ctx.fillStyle = "rgba(255,255,255,.92)";
					ctx.fillText(v.title, W / 2, y - 8 * U - (1 - part(p, 0.4, 0.95)) * 44 * U);
				});
				ctx.textAlign = "left";
			}
		};

		// Soft shadow so white text reads over any camera picture.
		function shade() {
			ctx.shadowColor = "rgba(0,0,0,.65)";
			ctx.shadowBlur = 14 * U;
			ctx.shadowOffsetY = 1 * U;
		}

		function corner(name, w, h, margin) {
			return {
				x: name.indexOf("r") > 0 ? W - w - margin : margin,
				y: name[0] === "t" ? margin : safeBottom() - h
			};
		}

		// Fits a picture or a name into a space; anchor is "center" or a corner.
		function logoInto(v, x, y, w, h, anchor, ink) {
			if (v.image && v.image.width) {
				var s = Math.min(w / v.image.width, h / v.image.height);
				var iw = v.image.width * s;
				var ih = v.image.height * s;
				var ox = anchor === "center" ? -iw / 2 : anchor.indexOf("r") > 0 ? -iw : 0;
				var oy = anchor === "center" ? -ih / 2 : anchor[0] === "b" ? -ih : 0;
				ctx.drawImage(v.image, x + ox, y + oy, iw, ih);
			} else if (v.text) {
				var size = fit(v.text, 700, h * 0.42, w);
				ctx.fillStyle = ink;
				ctx.textAlign = anchor === "center" ? "center" : anchor.indexOf("r") > 0 ? "right" : "left";
				ctx.fillText(v.text, x, anchor === "center" ? y + size * 0.35 : anchor[0] === "t" ? y + size * 0.8 : y);
				ctx.textAlign = "left";
			}
		}

		var GRAPHIC = {
			lower: function (v, p) {
				var x = (H > W ? 44 : 64) * U;
				(LOWER[brand.style] || LOWER.line)(v, p, x, safeBottom(), Math.min(W - x * 2, 820 * U));
			},

			comment: function (v, p) {
				var x = (H > W ? 44 : 64) * U;
				var w = Math.min(W - x * 2, 760 * U);
				ctx.font = font(450, 30 * U);
				var lines = [""];
				v.text.split(/\s+/).forEach(function (word) {
					var line = lines[lines.length - 1];
					var longer = line ? line + " " + word : word;
					if (line && ctx.measureText(longer).width > w - 72 * U) {
						lines.push(word);
					} else {
						lines[lines.length - 1] = longer;
					}
				});
				if (lines.length > 4) {
					lines.length = 4;
					lines[3] = lines[3].slice(0, -1) + "…";
				}
				var h = (84 + lines.length * 40) * U;
				var e = part(p, 0, 0.6);
				var y = safeBottom() - h + (1 - e) * 46 * U;
				ctx.globalAlpha *= e;
				ctx.fillStyle = "rgba(251,252,252,.97)";
				round(x, y, w, h, 20 * U);
				ctx.fill();
				ctx.fillStyle = brand.accent;
				round(x + 28 * U, y + 24 * U, part(p, 0.2, 0.7) * 44 * U, 6 * U, 3 * U);
				ctx.fill();
				ctx.fillStyle = "#4b5660";
				fit(v.name, 650, 24 * U, w - 130 * U);
				ctx.fillText(v.name, x + 86 * U, y + 35 * U);
				ctx.font = font(450, 30 * U);
				ctx.fillStyle = "#151b21";
				lines.forEach(function (line, i) {
					ctx.save();
					ctx.globalAlpha *= part(p, 0.25 + i * 0.08, 0.7 + i * 0.08);
					ctx.fillText(line, x + 28 * U, y + (82 + i * 40) * U);
					ctx.restore();
				});
			},

			ticker: function (v, p, now, since) {
				var h = 46 * U;
				var y = H - h * part(p, 0, 0.5);
				ctx.fillStyle = "rgba(14,19,24,.92)";
				ctx.fillRect(0, y, W, h);
				ctx.font = font(500, 24 * U);
				var run = v.text + "     •     ";
				var w = ctx.measureText(run).width || 1;
				var x = -(((now - since) / 1000) * 95 * U) % w;
				ctx.fillStyle = "#fff";
				for (; x < W; x += w) {
					ctx.fillText(run, x, y + 31 * U);
				}
				if (v.label) {
					ctx.font = font(700, 22 * U);
					var lw = ctx.measureText(v.label).width + 44 * U;
					ctx.fillStyle = brand.accent;
					ctx.fillRect(0, y, lw, h);
					ctx.fillStyle = inkOn(brand.accent);
					ctx.fillText(v.label, 22 * U, y + 31 * U);
				}
			},

			qr: function (v, p) {
				var s = 176 * U;
				var pad = 16 * U;
				var w = s + pad * 2;
				var h = w + (v.caption ? 42 * U : 0);
				var at = corner(v.corner, w, h, 44 * U);
				var e = part(p, 0, 0.55);
				var side = v.corner.indexOf("r") > 0 ? 1 : -1;
				ctx.globalAlpha *= e;
				ctx.translate(side * (1 - e) * 120 * U, 0);
				ctx.fillStyle = "#fff";
				round(at.x, at.y, w, h, 18 * U);
				ctx.fill();
				// Revealed from the top, like it is being printed.
				clipTo(at.x, at.y, w, pad + s * part(p, 0.25, 0.8), function () {
					ctx.imageSmoothingEnabled = false;
					ctx.drawImage(v.image, at.x + pad, at.y + pad, s, s);
					ctx.imageSmoothingEnabled = true;
				});
				if (v.caption) {
					ctx.textAlign = "center";
					fit(v.caption, 650, 23 * U, w - 20 * U);
					ctx.fillStyle = "#151b21";
					ctx.globalAlpha *= part(p, 0.55, 1);
					ctx.fillText(v.caption, at.x + w / 2, at.y + h - 19 * U);
					ctx.textAlign = "left";
				}
			},

			logo: function (v, p) {
				var m = 40 * U;
				var right = v.corner.indexOf("r") > 0;
				ctx.globalAlpha *= part(p, 0, 0.8);
				shade();
				logoInto(v, right ? W - m : m, v.corner[0] === "t" ? m : safeBottom(), 190 * U, 84 * U, v.corner, "#fff");
			}
		};
		var ORDER = ["logo", "qr", "lower", "comment", "ticker"];

		function drawGraphic(slot, value, p, now, since) {
			ctx.save();
			ctx.textBaseline = "alphabetic";
			GRAPHIC[slot](value, p, now, since);
			ctx.restore();
		}

		// ---------- public ----------

		return {
			set: function (next) {
				var now = performance.now();
				brand = next.brand;
				if (scene && baseKey(next) !== baseKey(scene)) {
					before = scene;
					changedAt = now;
				}
				if (next.slide && !(scene && scene.slide && scene.slide.key === next.slide.key)) {
					slideAt = now;
				}
				scene = next;
				ORDER.forEach(function (slot) {
					track(slot, next[slot], now);
				});
			},
			draw: function (now) {
				if (!scene) {
					return;
				}
				W = canvas.width;
				H = canvas.height;
				U = Math.min(W, H) / 720;
				if (layer.width !== W || layer.height !== H) {
					layer.width = W;
					layer.height = H;
				}
				ctx = g;
				ctx.globalAlpha = 1;
				var length = DURATION[scene.transition] || 0;
				var p = length ? (now - changedAt) / length : 1;
				if (before && p < 1) {
					drawTransition(p, now);
				} else {
					before = null;
					drawBase(scene, now);
				}
				leaving = leaving.filter(function (l) {
					return now - l.at < LEAVE;
				});
				var t = slots.ticker;
				tickerLift = 46 * U * (t && t.key !== null ? part((now - t.at) / ENTER, 0, 0.5) : 0);
				leaving.forEach(function (l) {
					if (l.slot === "ticker" && !(t && t.key !== null)) {
						tickerLift = 46 * U * part(1 - (now - l.at) / LEAVE, 0, 0.5);
					}
				});
				ORDER.forEach(function (slot) {
					leaving.forEach(function (l) {
						if (l.slot === slot) {
							// Out is the entrance played backwards, faster.
							drawGraphic(slot, l.value, 1 - smooth((now - l.at) / LEAVE), now, l.since);
						}
					});
					var s = slots[slot];
					if (s && s.key !== null && now > s.at) {
						drawGraphic(slot, s.value, clamp((now - s.at) / ENTER), now, s.at);
					}
				});
				if (before && scene.transition === "sting") {
					ctx.save();
					sting(p);
					ctx.restore();
				}
			},
			// How long the current transition takes, so sound can follow it.
			seconds: function () {
				return scene ? (DURATION[scene.transition] || 0) / 1000 : 0;
			}
		};
	};
})();
