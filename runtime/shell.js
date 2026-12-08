/* ===========================================================================
   enargeia player shell (MIT) - standalone offline playback only.

   Adds wall-clock playback on top of film.js: requestAnimationFrame is used
   purely as a clock that feeds window.seek(t), so every displayed frame is
   still the deterministic seek(t) frame. Space play/pause, scrubber drag,
   chapter ticks, keyboard nudges, fit-to-window scaling.
   Never shipped inside the HyperFrames composition.
   =========================================================================== */
(function () {
  "use strict";

  var api = window.__enargeia;
  if (!api) return;
  var DURATION = api.duration;
  var chapters = api.chapters;
  var FRAME = 1 / 60;
  var root = document.querySelector(".en-root");

  // ------------------------------------------------ playback (rAF) ----
  // With a soundtrack (<audio id="en-audio">), the audio element is the
  // master clock: rAF keeps a smooth wall clock and re-locks to
  // audio.currentTime whenever they drift apart by more than 80 ms. Every
  // displayed frame is still the deterministic seek(t) frame.
  var audio = document.getElementById("en-audio");
  var playing = false, rafId = 0, clockStart = 0, timeStart = 0;
  function audioUsable() {
    return audio && !audio.paused && !audio.seeking && audio.readyState >= 2 && audio.currentTime < (audio.duration || 0) - 0.05;
  }
  function syncAudio(t) {
    if (!audio) return;
    try { if (Math.abs(audio.currentTime - t) > 0.02) audio.currentTime = Math.min(t, audio.duration || t); } catch (err) {}
  }
  function frameLoop(now) {
    if (!playing) return;
    var t = timeStart + (now - clockStart) / 1000;
    if (audioUsable() && Math.abs(audio.currentTime - t) > 0.08) {
      t = audio.currentTime;
      timeStart = t;
      clockStart = now;
    }
    if (t >= DURATION) { api.seek(DURATION); pause(); return; }
    api.seek(t);
    rafId = requestAnimationFrame(frameLoop);
  }
  function play() {
    if (playing || document.documentElement.classList.contains("en-hf")) return;
    if (api.getTime() >= DURATION - 1e-6) api.seek(0);
    playing = true;
    clockStart = performance.now();
    timeStart = api.getTime();
    if (audio) {
      syncAudio(timeStart);
      var p = audio.play();
      // Autoplay refused or no audio device: keep playing silently on the wall clock.
      if (p && p.catch) p.catch(function () {});
    }
    rafId = requestAnimationFrame(frameLoop);
    updateChrome();
  }
  function pause() {
    playing = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (audio && !audio.paused) audio.pause();
    updateChrome();
  }
  function toggle() { if (playing) pause(); else play(); }
  function jump(t) {
    var was = playing;
    pause();
    api.seek(t);
    syncAudio(api.getTime());
    if (was) play();
  }
  function setMuted(m) {
    if (!audio) return;
    audio.muted = m;
    if (ui && ui.mute) {
      ui.mute.textContent = m ? "Unmute" : "Mute";
      ui.mute.setAttribute("aria-pressed", m ? "true" : "false");
    }
  }
  function chapterIndex(t) {
    var idx = -1;
    for (var i = 0; i < chapters.length; i++) if (chapters[i].start <= t + 1e-9) idx = i;
    return idx;
  }
  function chapterJump(delta) {
    if (!chapters.length) return;
    var t = api.getTime();
    var ci = chapterIndex(t);
    // "previous" from inside a chapter (>0.5 s in) returns to its start.
    if (delta < 0 && ci >= 0 && t - chapters[ci].start > 0.5) delta = 0;
    var ni = Math.max(0, Math.min(chapters.length - 1, ci + delta));
    jump(chapters[ni].start);
  }

  // --------------------------------------------------- frame scaling ----
  function fit() {
    var w = window.innerWidth, h = window.innerHeight;
    var s = Math.min(w / 1920, h / 1080);
    if (w === 1920 && h === 1080) { root.style.transform = ""; return; }
    var ox = (w - 1920 * s) / 2, oy = (h - 1080 * s) / 2;
    root.style.transform = "translate(" + ox + "px, " + oy + "px) scale(" + s + ")";
  }

  // ------------------------------------------------- player chrome ----
  var chrome = document.querySelector(".en-chrome");
  var ui = chrome ? {
    btn: chrome.querySelector(".en-play"),
    mute: chrome.querySelector(".en-mute"),
    time: chrome.querySelector(".en-time"),
    scrub: chrome.querySelector(".en-scrub"),
    fill: chrome.querySelector(".en-scrub .fill"),
    knob: chrome.querySelector(".en-scrub .knob")
  } : null;
  function fmt(t) {
    var m = Math.floor(t / 60), s = t - m * 60;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
  }
  function updateChrome() {
    if (!ui) return;
    var t = api.getTime();
    var pct = (t / DURATION) * 100;
    ui.fill.style.width = pct + "%";
    ui.knob.style.left = pct + "%";
    ui.time.textContent = fmt(t) + " / " + fmt(DURATION);
    ui.btn.textContent = playing ? "Pause" : "Play";
  }
  var idleTimer = 0;
  function wake() {
    var html = document.documentElement;
    if (html.classList.contains("en-hf")) return;
    html.classList.add("en-interactive");
    html.classList.remove("en-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { if (playing) html.classList.add("en-idle"); }, 2500);
  }
  if (ui) {
    chapters.forEach(function (ch) {
      var tick = document.createElement("span");
      tick.className = "tickmark";
      tick.title = ch.label;
      tick.style.left = (ch.start / DURATION) * 100 + "%";
      tick.addEventListener("pointerdown", function (e) { e.stopPropagation(); jump(ch.start); });
      ui.scrub.appendChild(tick);
    });
    ui.btn.addEventListener("click", function () { toggle(); });
    if (ui.mute) ui.mute.addEventListener("click", function () { setMuted(!audio.muted); });
    var dragging = false, resume = false;
    var scrubTo = function (e) {
      var r = ui.scrub.getBoundingClientRect();
      api.seek(((e.clientX - r.left) / Math.max(1, r.width)) * DURATION);
      syncAudio(api.getTime());
    };
    ui.scrub.addEventListener("pointerdown", function (e) {
      dragging = true;
      resume = playing;
      pause();
      ui.scrub.setPointerCapture(e.pointerId);
      scrubTo(e);
    });
    ui.scrub.addEventListener("pointermove", function (e) { if (dragging) scrubTo(e); });
    var endDrag = function () {
      if (!dragging) return;
      dragging = false;
      if (resume) play();
    };
    ui.scrub.addEventListener("pointerup", endDrag);
    ui.scrub.addEventListener("pointercancel", endDrag);
  }

  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var k = e.key, t = api.getTime(), handled = true;
    if (k === " " || k === "k") toggle();
    else if (k === "ArrowRight") jump(t + (e.shiftKey ? 5 : 1));
    else if (k === "ArrowLeft") jump(t - (e.shiftKey ? 5 : 1));
    else if (k === ".") jump(t + FRAME);
    else if (k === ",") jump(t - FRAME);
    else if (k === "Home") jump(0);
    else if (k === "End") jump(DURATION);
    else if (k === "PageDown" || k === "]") chapterJump(1);
    else if (k === "PageUp" || k === "[") chapterJump(-1);
    else if (/^[1-9]$/.test(k) && chapters[Number(k) - 1]) jump(chapters[Number(k) - 1].start);
    else if ((k === "m" || k === "M") && audio) setMuted(!audio.muted);
    else handled = false;
    if (handled) { e.preventDefault(); wake(); }
  });
  document.addEventListener("pointermove", wake);
  document.addEventListener("pointerdown", wake);
  window.addEventListener("hf-seek", function () {
    pause();
    document.documentElement.classList.remove("en-interactive");
  });

  api.play = play;
  api.pause = pause;
  api.toggle = toggle;
  api.isPlaying = function () { return playing; };
  api.audio = audio || null;
  api.setMuted = setMuted;
  api.onSeek(updateChrome);

  fit();
  window.addEventListener("resize", fit);
  updateChrome();
})();
