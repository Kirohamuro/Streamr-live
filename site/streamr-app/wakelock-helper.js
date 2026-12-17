// SPDX-License-Identifier: AGPL-3.0-only
// Keeps the studio (host) screen awake.
// Phones do not need this file: they join through upstream's index.html, which already
// requests a wake lock itself (lib.js acquireWakeLock) with a silent-video fallback.
(function () {
	"use strict";
	var lock = null;
	var wanted = false;
	var pending = false;
	var notify = function () {};

	// States: "on", "off" (will retry on the next tap), "unsupported".
	async function acquire() {
		if (!wanted || lock || pending || document.visibilityState !== "visible") {
			return;
		}
		if (!("wakeLock" in navigator)) {
			notify("unsupported");
			return;
		}
		pending = true;
		try {
			var next = await navigator.wakeLock.request("screen");
			if (!wanted) {
				next.release();
				return;
			}
			lock = next;
			lock.addEventListener("release", function () {
				// The system drops the lock when the page is hidden or the battery is low.
				if (lock === next) {
					lock = null;
					notify("off");
				}
			});
			notify("on");
		} catch (e) {
			notify("off");
		} finally {
			pending = false;
		}
	}

	document.addEventListener("visibilitychange", acquire);
	document.addEventListener("pointerup", acquire);

	window.StudioWakeLock = {
		// Call from a tap: some Safari versions refuse the request otherwise.
		start: function (onChange) {
			wanted = true;
			notify = onChange || notify;
			return acquire();
		},
		stop: function () {
			wanted = false;
			if (lock) {
				lock.release();
				lock = null;
			}
			notify("off");
		}
	};
})();
