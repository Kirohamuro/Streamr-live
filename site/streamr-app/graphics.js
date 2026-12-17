// SPDX-License-Identifier: AGPL-3.0-only
// The Graphics tab: lower thirds, comment, ticker, QR code, logo, break slides, transitions
// and the brand look. Keeps the settings on this device and tells the mixer what to draw.
(function () {
	"use strict";
	var STORE = "streamr-graphics";
	var ACCENTS = ["#2f6bff", "#0f9d8a", "#7a4df3", "#e0563b", "#d99a1c", "#1f2a35"];
	var STYLES = { line: "Line", card: "Card", glass: "Glass", underline: "Underline", block: "Block", centre: "Centre" };
	var FONT_NAMES = { modern: "Modern", classic: "Classic", condensed: "Condensed" };
	var TRANSITIONS = { cut: "Cut", fade: "Fade", slide: "Slide", wipe: "Wipe", zoom: "Zoom", sting: "Sting" };
	var CORNERS = { tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };

	var DEFAULTS = {
		brand: { accent: "#2f6bff", style: "line", font: "modern" },
		transition: "fade",
		lowers: [{ id: "host", name: "Your name", title: "What you do" }],
		lowerSeconds: 8,
		comment: { name: "Viewer", text: "Paste a viewer's comment here" },
		ticker: { label: "LIVE", text: "Thanks for watching" },
		qr: { link: "", caption: "Scan me", corner: "br", mode: "stay", every: 5, seconds: 20 },
		logo: { text: "", image: "", corner: "tr" },
		slides: [
			{ id: "soon", title: "Starting soon", sub: "Grab a seat, we'll be right with you", look: "glow", minutes: 5, back: false },
			{ id: "break", title: "Be right back", sub: "Short break", look: "lines", minutes: 0, back: false },
			{ id: "thanks", title: "Thank you", sub: "See you next time", look: "glow", minutes: 0, back: false }
		],
		slideSilent: true
	};

	var saved = load();
	// What is showing now. Never saved: a reload must not put graphics on air.
	var on = { lower: null, comment: false, ticker: false, qr: false, logo: false, slide: null };
	var lowerTimer = null;
	var slideEnds = 0;
	var qrFrom = 0;
	var shownTimes = 0; // makes each showing a new one, so it animates again
	var qrPicture = null;
	var logoPicture = null;

	function $(id) {
		return document.getElementById(id);
	}

	function load() {
		var all = JSON.parse(JSON.stringify(DEFAULTS));
		try {
			var mine = JSON.parse(localStorage.getItem(STORE)) || {};
			Object.keys(all).forEach(function (key) {
				if (key in mine) {
					var isGroup = all[key] && typeof all[key] === "object" && !Array.isArray(all[key]);
					all[key] = isGroup ? Object.assign(all[key], mine[key]) : mine[key];
				}
			});
		} catch (e) {}
		return all;
	}

	function save() {
		try {
			localStorage.setItem(STORE, JSON.stringify(saved));
		} catch (e) {
			window.alert("This device is out of space for settings. Use a smaller logo.");
		}
		changed();
	}

	function changed() {
		StudioMixer.update();
		render();
	}

	function byId(list, id) {
		return list.filter(function (item) {
			return item.id === id;
		})[0];
	}

	// ---------- pictures ----------

	function makeQr() {
		qrPicture = null;
		if (!saved.qr.link) {
			return;
		}
		var box = document.createElement("div");
		new QRCode(box, { text: saved.qr.link, width: 352, height: 352, correctLevel: QRCode.CorrectLevel.M });
		qrPicture = box.querySelector("canvas");
	}

	function makeLogo() {
		logoPicture = null;
		if (!saved.logo.image) {
			return;
		}
		var img = new Image();
		img.onload = function () {
			logoPicture = img;
			changed();
		};
		img.src = saved.logo.image;
	}

	// Shrinks an uploaded logo so it fits in this device's settings storage.
	function shrink(file, done) {
		var url = URL.createObjectURL(file);
		var img = new Image();
		img.onload = function () {
			var s = Math.min(1, 640 / Math.max(img.width, img.height));
			var c = document.createElement("canvas");
			c.width = Math.max(1, Math.round(img.width * s));
			c.height = Math.max(1, Math.round(img.height * s));
			c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
			URL.revokeObjectURL(url);
			done(c.toDataURL("image/png"));
		};
		img.onerror = function () {
			URL.revokeObjectURL(url);
			window.alert("That file isn't a picture this browser can open. Try a PNG or JPG.");
		};
		img.src = url;
	}

	// ---------- what the mixer draws ----------

	function qrVisible() {
		if (!on.qr || !qrPicture) {
			return false;
		}
		if (saved.qr.mode !== "repeat") {
			return true;
		}
		return ((Date.now() - qrFrom) / 1000) % (saved.qr.every * 60) < saved.qr.seconds;
	}

	function layers() {
		var slide = on.slide && byId(saved.slides, on.slide);
		var lower = !slide && on.lower && byId(saved.lowers, on.lower);
		return {
			brand: saved.brand,
			transition: saved.transition,
			slide: slide ? { key: slide.id + slide.look + shownTimes, title: slide.title, sub: slide.sub, look: slide.look, endsAt: slide.minutes ? slideEnds : 0 } : null,
			lower: lower ? { key: lower.id + lower.name + lower.title + saved.brand.style + shownTimes, name: lower.name, title: lower.title } : null,
			comment: !slide && on.comment ? { key: saved.comment.name + saved.comment.text, name: saved.comment.name, text: saved.comment.text } : null,
			ticker: on.ticker && saved.ticker.text ? { key: saved.ticker.label + saved.ticker.text, label: saved.ticker.label, text: saved.ticker.text } : null,
			qr: qrVisible() ? { key: saved.qr.link + saved.qr.corner, image: qrPicture, caption: saved.qr.caption, corner: saved.qr.corner } : null,
			logo: on.logo && (logoPicture || saved.logo.text) ? { key: saved.logo.corner + saved.logo.text + !!logoPicture, image: logoPicture, text: saved.logo.text, corner: saved.logo.corner } : null
		};
	}

	function showLower(id) {
		clearTimeout(lowerTimer);
		on.lower = on.lower === id ? null : id;
		on.comment = on.lower ? false : on.comment; // they share the same place
		shownTimes++;
		if (on.lower && saved.lowerSeconds) {
			lowerTimer = setTimeout(function () {
				on.lower = null;
				changed();
			}, saved.lowerSeconds * 1000);
		}
		changed();
	}

	function showSlide(id) {
		on.slide = on.slide === id ? null : id;
		shownTimes++;
		var slide = on.slide && byId(saved.slides, on.slide);
		slideEnds = slide && slide.minutes ? Date.now() + slide.minutes * 60000 : 0;
		changed();
	}

	var lastQr = false;
	setInterval(function () {
		var slide = on.slide && byId(saved.slides, on.slide);
		if (slide && slide.back && slideEnds && Date.now() >= slideEnds) {
			showSlide(slide.id); // the countdown is over: back to the cameras
		}
		if (qrVisible() !== lastQr) {
			lastQr = qrVisible();
			changed();
		}
	}, 500);

	// ---------- small builders ----------

	function make(tag, props, children) {
		var e = document.createElement(tag);
		Object.keys(props || {}).forEach(function (key) {
			if (key.indexOf("aria-") === 0) {
				e.setAttribute(key, props[key]);
			} else {
				e[key] = props[key];
			}
		});
		(children || []).forEach(function (child) {
			e.appendChild(child);
		});
		return e;
	}

	function key(text, pressed, onTap, extra) {
		return make("button", { type: "button", className: "key" + (extra ? " " + extra : ""), textContent: text, "aria-pressed": String(!!pressed), onclick: onTap });
	}

	function edit(label, onTap) {
		return make("button", { type: "button", className: "key edit", textContent: "Edit", "aria-label": "Edit " + label, onclick: onTap });
	}

	function pair(text, pressed, onTap, onEdit) {
		return make("div", { className: "pair" }, [key(text, pressed, onTap, "show"), edit(text, onEdit)]);
	}

	// fields: [{ name, label, kind: text|long|url|number|choice|check|file, options, max }]
	function form(title, values, fields, onSave, onDelete) {
		var box = $("formfields");
		box.textContent = "";
		$("form-title").textContent = title;
		var inputs = {};
		fields.forEach(function (f) {
			var input;
			if (f.kind === "choice") {
				input = make(
					"select",
					{},
					Object.keys(f.options).map(function (value) {
						return make("option", { value: value, textContent: f.options[value] });
					})
				);
				input.value = values[f.name];
			} else if (f.kind === "long") {
				input = make("textarea", { rows: 3, value: values[f.name], maxLength: f.max || 300 });
			} else if (f.kind === "check") {
				input = make("input", { type: "checkbox", checked: values[f.name] });
			} else if (f.kind === "file") {
				input = make("input", { type: "file", accept: "image/*" });
			} else {
				input = make("input", { type: f.kind || "text", value: values[f.name] });
				if (f.kind === "number") {
					input.min = f.min || 0;
					input.max = f.max || 60;
				} else {
					input.maxLength = f.max || 80;
				}
			}
			if (f.hint) {
				input.placeholder = f.hint;
			}
			inputs[f.name] = input;
			var label = make("label", { className: f.kind === "check" ? "check" : "" });
			label.appendChild(document.createTextNode(f.label));
			label.appendChild(input);
			box.appendChild(label);
		});
		$("formdelete").hidden = !onDelete;
		$("formdelete").onclick = function () {
			$("form").close();
			onDelete();
		};
		$("formbody").onsubmit = function (e) {
			e.preventDefault();
			var out = {};
			var file = null;
			fields.forEach(function (f) {
				var input = inputs[f.name];
				if (f.kind === "file") {
					file = input.files[0];
				} else if (f.kind === "check") {
					out[f.name] = input.checked;
				} else if (f.kind === "number") {
					out[f.name] = Math.min(f.max || 60, Math.max(f.min || 0, Number(input.value) || 0));
				} else {
					out[f.name] = input.value.trim();
				}
			});
			$("form").close();
			onSave(out, file);
		};
		$("form").showModal();
	}

	// ---------- editors ----------

	function editLower(lower) {
		var isNew = !lower;
		form(
			isNew ? "New lower third" : "Lower third",
			lower || { name: "", title: "" },
			[
				{ name: "name", label: "Name", max: 60 },
				{ name: "title", label: "Second line", max: 80 }
			],
			function (v) {
				if (!v.name) {
					return;
				}
				if (isNew) {
					saved.lowers.push({ id: "l" + Date.now(), name: v.name, title: v.title });
				} else {
					Object.assign(lower, v);
				}
				save();
			},
			isNew
				? null
				: function () {
						saved.lowers.splice(saved.lowers.indexOf(lower), 1);
						on.lower = on.lower === lower.id ? null : on.lower;
						save();
				  }
		);
	}

	function editSlide(slide) {
		form(
			"Break slide",
			slide,
			[
				{ name: "title", label: "Title", max: 40 },
				{ name: "sub", label: "Second line", max: 80 },
				{ name: "look", label: "Background", kind: "choice", options: { glow: "Glow", lines: "Lines", plain: "Plain" } },
				{ name: "minutes", label: "Countdown, in minutes (0 for none)", kind: "number", max: 120 },
				{ name: "back", label: "Return to the cameras when it ends", kind: "check" }
			],
			function (v) {
				Object.assign(slide, v);
				if (on.slide === slide.id) {
					slideEnds = v.minutes ? Date.now() + v.minutes * 60000 : 0;
				}
				save();
			}
		);
	}

	function editQr(then) {
		form(
			"QR code",
			saved.qr,
			[
				{ name: "link", label: "Link", kind: "url", hint: "https://", max: 500 },
				{ name: "caption", label: "Words under it", max: 24 },
				{ name: "corner", label: "Corner", kind: "choice", options: CORNERS },
				{ name: "mode", label: "When", kind: "choice", options: { stay: "Stays until turned off", repeat: "Comes and goes by itself" } },
				{ name: "every", label: "Comes back every (minutes)", kind: "number", min: 1, max: 60 },
				{ name: "seconds", label: "Stays for (seconds)", kind: "number", min: 5, max: 59 }
			],
			function (v) {
				saved.qr = v;
				makeQr();
				if (!v.link) {
					on.qr = false;
				} else if (then) {
					then();
				}
				save();
			}
		);
	}

	function turnOnQr() {
		on.qr = true;
		qrFrom = Date.now();
	}

	function editLogo(then) {
		form(
			"Logo",
			saved.logo,
			[
				{ name: "file", label: saved.logo.image ? "Replace the picture" : "Picture (PNG with a clear background is best)", kind: "file" },
				{ name: "text", label: "Or a name, if you have no picture", max: 24 },
				{ name: "corner", label: "Corner", kind: "choice", options: CORNERS }
			],
			function (v, file) {
				saved.logo.text = v.text;
				saved.logo.corner = v.corner;
				if (then) {
					then();
				}
				if (file) {
					shrink(file, function (image) {
						saved.logo.image = image;
						makeLogo();
						save();
					});
				}
				save();
			},
			saved.logo.image
				? function () {
						saved.logo.image = "";
						on.logo = !!saved.logo.text && on.logo;
						makeLogo();
						save();
				  }
				: null
		);
	}

	function editTicker() {
		form(
			"Ticker",
			saved.ticker,
			[
				{ name: "label", label: "Label", max: 16 },
				{ name: "text", label: "Scrolling text", kind: "long", max: 400 }
			],
			function (v) {
				saved.ticker = { label: v.label, text: v.text.replace(/\s+/g, " ") };
				save();
			}
		);
	}

	function editComment(then) {
		form(
			"Comment",
			saved.comment,
			[
				{ name: "name", label: "From", max: 40 },
				{ name: "text", label: "Comment", kind: "long", max: 240 }
			],
			function (v) {
				saved.comment = v;
				if (then && v.text) {
					then();
				}
				save();
			}
		);
	}

	// ---------- look ----------

	var lookTimer = null;
	function openLook() {
		var sample = $("looksample");
		var renderer = StreamrRenderer(sample, function () {
			return null;
		});
		var lower = saved.lowers[0] || DEFAULTS.lowers[0];
		var round = 0;
		function set() {
			renderer.set({
				items: [],
				cover: true,
				slide: { key: "look", title: "", sub: "", look: "glow", endsAt: 0 },
				lower: { key: "r" + round, name: lower.name, title: lower.title },
				comment: null,
				ticker: null,
				qr: null,
				logo: null,
				brand: saved.brand,
				transition: "cut"
			});
		}
		function frame(now) {
			if (!$("look").open) {
				return;
			}
			renderer.draw(now);
			requestAnimationFrame(frame);
		}
		function pick() {
			round++;
			set();
			fill();
			save();
		}
		function fill() {
			$("lookstyles").textContent = "";
			Object.keys(STYLES).forEach(function (id) {
				$("lookstyles").appendChild(
					key(STYLES[id], saved.brand.style === id, function () {
						saved.brand.style = id;
						pick();
					})
				);
			});
			$("lookfonts").textContent = "";
			Object.keys(FONT_NAMES).forEach(function (id) {
				$("lookfonts").appendChild(
					key(FONT_NAMES[id], saved.brand.font === id, function () {
						saved.brand.font = id;
						pick();
					})
				);
			});
			$("lookcolours").textContent = "";
			ACCENTS.forEach(function (colour) {
				var swatch = key("", saved.brand.accent === colour, function () {
					saved.brand.accent = colour;
					pick();
				}, "swatch");
				swatch.style.background = colour;
				swatch.setAttribute("aria-label", "Colour " + colour);
				$("lookcolours").appendChild(swatch);
			});
			$("lookcustom").value = saved.brand.accent;
		}
		$("lookcustom").oninput = function () {
			saved.brand.accent = this.value;
			set();
		};
		$("lookcustom").onchange = pick;
		$("look").showModal();
		fill();
		set();
		clearInterval(lookTimer);
		lookTimer = setInterval(function () {
			if (!$("look").open) {
				clearInterval(lookTimer);
				return;
			}
			round++;
			set();
		}, 3600);
		requestAnimationFrame(frame);
	}

	// ---------- panel ----------

	function group(title, children, extra) {
		return make("section", { className: "group" }, [make("h3", { textContent: title }), make("div", { className: "row" + (extra || "") }, children)]);
	}

	function render() {
		var panel = $("graphics");
		panel.textContent = "";
		panel.appendChild(
			group(
				"Lower thirds",
				saved.lowers
					.map(function (lower) {
						return pair(
							lower.name,
							on.lower === lower.id,
							function () {
								showLower(lower.id);
							},
							function () {
								editLower(lower);
							}
						);
					})
					.concat([
						key("New", false, function () {
							editLower(null);
						}),
						key(saved.lowerSeconds ? "Hides after " + saved.lowerSeconds + " s" : "Stays on", false, function () {
							saved.lowerSeconds = { 0: 5, 5: 8, 8: 15, 15: 0 }[saved.lowerSeconds] || 0;
							save();
						})
					])
			)
		);
		panel.appendChild(
			group("On screen", [
				pair(
					"QR code",
					on.qr,
					function () {
						if (on.qr) {
							on.qr = false;
							changed();
						} else if (!saved.qr.link) {
							editQr(turnOnQr);
						} else {
							turnOnQr();
							changed();
						}
					},
					function () {
						editQr();
					}
				),
				pair(
					"Ticker",
					on.ticker,
					function () {
						on.ticker = !on.ticker;
						changed();
					},
					editTicker
				),
				pair(
					"Logo",
					on.logo,
					function () {
						if (!on.logo && !saved.logo.image && !saved.logo.text) {
							editLogo(function () {
								on.logo = true;
							});
							return;
						}
						on.logo = !on.logo;
						changed();
					},
					function () {
						editLogo();
					}
				),
				pair(
					"Comment",
					on.comment,
					function () {
						on.comment = !on.comment;
						if (on.comment) {
							on.lower = null;
						}
						changed();
					},
					function () {
						editComment();
					}
				)
			])
		);
		panel.appendChild(
			group(
				"Break slides",
				saved.slides
					.map(function (slide) {
						return pair(
							slide.title,
							on.slide === slide.id,
							function () {
								showSlide(slide.id);
							},
							function () {
								editSlide(slide);
							}
						);
					})
					.concat([
						key(saved.slideSilent ? "Cameras silent" : "Cameras heard", saved.slideSilent, function () {
							saved.slideSilent = !saved.slideSilent;
							save();
						})
					])
			)
		);
		panel.appendChild(
			group(
				"Transition",
				Object.keys(TRANSITIONS).map(function (id) {
					return key(TRANSITIONS[id], saved.transition === id, function () {
						saved.transition = id;
						save();
					});
				}),
				" even"
			)
		);
		panel.appendChild(group("Look", [key("Colour, font and style", false, openLook)]));
		$("onairnote").hidden = !on.slide;
	}

	window.StreamrGraphics = {
		layers: layers,
		// True while a break slide should keep the cameras quiet.
		silent: function () {
			return !!on.slide && saved.slideSilent;
		},
		endSlide: function () {
			if (on.slide) {
				showSlide(on.slide);
			}
		}
	};

	makeQr();
	makeLogo();
	$("endslide").addEventListener("click", window.StreamrGraphics.endSlide);
	changed();
})();
