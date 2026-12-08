/* ===========================================================================
   enargeia film runtime (MIT) - the deterministic part of the player.

   Contract
   --------
   window.seek(t)  Render the frame at t seconds. Synchronous, idempotent and
                   order-independent: the DOM state after seek(t) depends on
                   t alone (never on the previous frame or a clock).
   window.__enargeia  { version, duration, chapters, seek, getTime, onSeek,
                   ready } (shell.js adds play / pause / toggle / isPlaying)
   hf-seek         HyperFrames seek protocol (root has data-no-timeline): the
                   renderer dispatches hf-seek with e.detail.time per frame.

   This file never reads a clock and never schedules frames, so it is the
   only script shipped inside the HyperFrames composition. Wall-clock
   playback lives in shell.js (standalone player only).
   =========================================================================== */
(function () {
  "use strict";

  var VERSION = "0.2.0";
  var dataEl = document.getElementById("en-data");
  var DATA = JSON.parse(dataEl ? dataEl.textContent : "{}");
  var DURATION = Math.max(0.001, Number(DATA.duration) || 0.001);

  var root = document.querySelector(".en-root");
  var stage = root.querySelector(".en-stage");
  var hud = {
    chapter: root.querySelector(".en-chapter"),
    title: root.querySelector(".en-title"),
    dots: root.querySelector(".en-dots")
  };
  var captionEl = root.querySelector(".en-caption");
  var footEl = root.querySelector(".en-footnote");

  // ------------------------------------------------------------ math ----
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function lerp(a, b, p) { return a + (b - a) * p; }
  function round(x) { return Math.round(x * 1000) / 1000; }

  // cubic-bezier(0.65, 0, 0.35, 1), solved deterministically (fixed
  // bisection steps, no early exit that depends on float noise).
  function bezier(x1, y1, x2, y2) {
    function a(p1, p2) { return 1 - 3 * p2 + 3 * p1; }
    function b(p1, p2) { return 3 * p2 - 6 * p1; }
    function c(p1) { return 3 * p1; }
    function at(t, p1, p2) { return ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t; }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var lo = 0, hi = 1, t = x;
      for (var i = 0; i < 24; i++) {
        t = (lo + hi) / 2;
        if (at(t, x1, x2) < x) lo = t; else hi = t;
      }
      return at((lo + hi) / 2, y1, y2);
    };
  }
  var ease = bezier(0.65, 0, 0.35, 1);
  function progress(t, start, dur) {
    if (dur <= 0) return t >= start ? 1 : 0;
    return ease(clamp01((t - start) / dur));
  }

  // ------------------------------------------------- timeline lookup ----
  function activeIndex(list, t) {
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].start <= t + 1e-9) idx = i;
    return idx;
  }
  function spanEnd(list, i) {
    return list[i].end != null ? list[i].end : (i + 1 < list.length ? list[i + 1].start : DURATION);
  }

  // Layout box of an element relative to the stage, from offset* geometry,
  // which ignores CSS transforms. This keeps measurement independent of the
  // frame currently on screen, so seek order cannot change the result.
  function stageBox(el) {
    var x = 0, y = 0, n = el;
    while (n && n !== stage && n !== root) {
      x += n.offsetLeft || 0;
      y += n.offsetTop || 0;
      n = n.offsetParent;
    }
    return { cx: x + (el.offsetWidth || 0) / 2, cy: y + (el.offsetHeight || 0) / 2 };
  }

  // ------------------------------------------------ authored elements ----
  function num(el, name, dflt) {
    var v = el.getAttribute(name);
    return v == null || v === "" ? dflt : Number(v);
  }
  var actors = Array.prototype.map.call(
    stage.querySelectorAll("[data-in],[data-track],[data-out],[data-dim-at]"),
    function (el) {
      var track = [];
      if (el.hasAttribute("data-track")) {
        try { track = JSON.parse(el.getAttribute("data-track")); } catch (err) {
          console.error("[enargeia] bad data-track JSON on", el, err);
        }
      }
      track.sort(function (p, q) { return p.at - q.at; });
      var kind = el.getAttribute("data-in") || "none";
      if (kind === "draw") {
        Array.prototype.forEach.call(el.querySelectorAll("path,line,polyline,circle"), function (p) {
          p.setAttribute("pathLength", "1");
          p.style.strokeDasharray = "1";
        });
      }
      return {
        el: el,
        kind: kind,
        at: num(el, "data-at", 0),
        dur: num(el, "data-dur", 0.6),
        from: el.getAttribute("data-from"),
        out: num(el, "data-out", null),
        outDur: num(el, "data-out-dur", 0.4),
        dimAt: num(el, "data-dim-at", null),
        dimDur: num(el, "data-dim-dur", 0.6),
        dimMode: el.getAttribute("data-dim-mode") || "color",
        dimTo: num(el, "data-dim-to", 0.3),
        sx: num(el, "data-sx", 1),
        sy: num(el, "data-sy", 1),
        track: track
      };
    }
  );
  var highlights = Array.prototype.map.call(stage.querySelectorAll("[data-hl-at]"), function (el) {
    return { el: el, at: num(el, "data-hl-at", 0), dur: num(el, "data-hl-dur", 0.5) };
  });
  // Counters: data-num='{"from":0,"decimals":2,"keys":[{"at":1,"dur":0.6,"to":0.7}]}'
  var counters = [];
  Array.prototype.forEach.call(stage.querySelectorAll("[data-num]"), function (el) {
    try {
      var spec = JSON.parse(el.getAttribute("data-num"));
      var keys = (spec.keys || []).slice().sort(function (p, q) { return p.at - q.at; });
      counters.push({ el: el, from: Number(spec.from) || 0, decimals: spec.decimals == null ? 0 : spec.decimals, keys: keys });
    } catch (err) {
      console.error("[enargeia] bad data-num JSON on", el, err);
    }
  });
  function counterValue(c, t) {
    var v = c.from;
    for (var i = 0; i < c.keys.length; i++) {
      var k = c.keys[i];
      if (t < k.at) break;
      v = lerp(v, Number(k.to), progress(t, k.at, k.dur == null ? 0.6 : k.dur));
    }
    return v;
  }

  function entryState(a, t, depth) {
    var p = progress(t, a.at, a.dur);
    var s = { x: 0, y: 0, scale: 1, sx: a.sx, sy: a.sy, opacity: 1, clip: null, draw: null };
    switch (a.kind) {
      case "emerge": {
        var dx = 0, dy = 0;
        var src = a.from ? stage.querySelector(a.from) : null;
        if (src) {
          var me = stageBox(a.el), from = stageBox(src);
          // Follow the source's own animated offset at the same t, so the
          // element grows out of where the source is drawn right now.
          var srcActor = depth < 4 ? actorOf(src) : null;
          var ss = srcActor ? stateAt(srcActor, t, depth + 1) : null;
          dx = from.cx + (ss ? ss.x : 0) - me.cx;
          dy = from.cy + (ss ? ss.y : 0) - me.cy;
          // Leave from the source's edge that faces the destination, not
          // from its middle: the seed (scale 0.2) starts just touching the
          // source box, so it never draws on top of what it grows out of.
          // A zero-size source (an anchor point) keeps the centre start.
          var sw = src.offsetWidth || 0, sh = src.offsetHeight || 0, L = Math.sqrt(dx * dx + dy * dy);
          if (sw > 0 && sh > 0 && L > 0) {
            var sk = ss ? ss.scale : 1;
            var hx = (sw / 2) * sk * (ss ? ss.sx : 1) + ((a.el.offsetWidth || 0) / 2) * 0.2 * a.sx;
            var hy = (sh / 2) * sk * (ss ? ss.sy : 1) + ((a.el.offsetHeight || 0) / 2) * 0.2 * a.sy;
            var ux = -dx / L, uy = -dy / L;
            var k = Math.min(ux ? hx / Math.abs(ux) : Infinity, uy ? hy / Math.abs(uy) : Infinity, L);
            dx += ux * k;
            dy += uy * k;
          }
        }
        s.x = lerp(dx, 0, p);
        s.y = lerp(dy, 0, p);
        s.scale = lerp(0.2, 1, p);
        s.opacity = p;
        break;
      }
      case "rise": s.y = lerp(24, 0, p); s.opacity = p; break;
      case "fade": s.opacity = p; break;
      case "grow": s.sy = lerp(0, a.sy, p); s.opacity = t >= a.at ? 1 : 0; break;
      case "wipe": s.opacity = t >= a.at ? 1 : 0; s.clip = 1 - p; break;
      case "draw": s.opacity = t >= a.at ? 1 : 0; s.draw = p; break;
      default: break; // "none": visible from t=0
    }
    return s;
  }

  function actorOf(el) {
    for (var i = 0; i < actors.length; i++) if (actors[i].el === el) return actors[i];
    return null;
  }
  function stateAt(a, t, depth) {
    var s = entryState(a, t, depth || 0);
    // emerge lands on the actor's tracked rest pose (a track key at t = 0
    // with dur 0 sets a starting offset), so the flight never jumps.
    if (a.kind === "emerge" && a.track.length) {
      var rest = applyTrack(a, { x: 0, y: 0, scale: 1, sx: s.sx, sy: s.sy, opacity: 1 }, t);
      var p = progress(t, a.at, a.dur);
      s.x += rest.x * p; // entry gives dx * (1 - p): lerp(dx, rest.x, p)
      s.y += rest.y * p;
      s.scale = s.scale * rest.scale;
      s.sx = rest.sx;
      s.sy = rest.sy;
      s.opacity = s.opacity * rest.opacity;
    } else {
      applyTrack(a, s, t);
    }
    if (a.out != null) s.opacity *= 1 - progress(t, a.out, a.outDur);
    s.dim = a.dimAt != null ? progress(t, a.dimAt, a.dimDur) : 0;
    if (a.dimMode === "opacity") s.opacity *= lerp(1, a.dimTo, s.dim);
    return s;
  }
  function applyTrack(a, s, t) {
    for (var i = 0; i < a.track.length; i++) {
      var k = a.track[i];
      if (t < k.at) break;
      var p = progress(t, k.at, k.dur == null ? 0.6 : k.dur);
      var to = k.to || {};
      if (to.x != null) s.x = lerp(s.x, to.x, p);
      if (to.y != null) s.y = lerp(s.y, to.y, p);
      if (to.scale != null) s.scale = lerp(s.scale, to.scale, p);
      if (to.sx != null) s.sx = lerp(s.sx, to.sx, p);
      if (to.sy != null) s.sy = lerp(s.sy, to.sy, p);
      if (to.opacity != null) s.opacity = lerp(s.opacity, to.opacity, p);
    }
    return s;
  }

  function renderActor(a, t) {
    var s = stateAt(a, t, 0);
    var st = a.el.style;
    st.opacity = String(round(s.opacity));
    var scale = s.sx === 1 && s.sy === 1 ? round(s.scale) : round(s.scale * s.sx) + ", " + round(s.scale * s.sy);
    st.transform = "translate(" + round(s.x) + "px, " + round(s.y) + "px) scale(" + scale + ")";
    st.visibility = s.opacity <= 0.001 ? "hidden" : "visible";
    if (s.clip != null) st.clipPath = "inset(-10% " + round(s.clip * 100) + "% -10% 0)";
    if (s.draw != null) {
      var off = String(round(1 - s.draw));
      // An arrowhead (.head) draws only once the shaft reaches it (last
      // 20 % of the stroke), so the tip never shows ahead of the line.
      var headOff = String(round(1 - clamp01((s.draw - 0.8) / 0.2)));
      Array.prototype.forEach.call(a.el.querySelectorAll("path,line,polyline,circle"), function (p) {
        p.style.strokeDashoffset = p.classList.contains("head") ? headOff : off;
      });
    }
    if (a.dimAt != null) {
      // --dim (0..1) lets nested semantic colours step back too (film.css).
      st.setProperty("--dim", String(round(s.dim)));
      if (a.dimMode === "color") {
        st.color = s.dim > 0 ? "color-mix(in srgb, var(--ink-soft) " + round(s.dim * 100) + "%, var(--ink))" : "";
      }
    }
  }

  // ------------------------------------------------------------- HUD ----
  var chapters = (DATA.chapters || []).slice().sort(function (p, q) { return p.start - q.start; });
  var beats = (DATA.beats || []).slice().sort(function (p, q) { return p.start - q.start; });
  var captions = (DATA.captions || []).slice().sort(function (p, q) { return p.start - q.start; });
  var dotStyle = (DATA.hud && DATA.hud.style) || "circle";
  var SVGNS = "http://www.w3.org/2000/svg";
  var SHAPES = {
    circle: "M11 4 A9 9 0 1 1 10.99 4 Z",
    droplet: "M11 2 C11 2 3 11.5 3 16.5 A8 8 0 0 0 19 16.5 C19 11.5 11 2 11 2 Z",
    check: "M11 4 A9 9 0 1 1 10.99 4 Z"
  };
  var dotEls = chapters.map(function (ch, i) {
    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "en-dot en-dot--" + dotStyle);
    svg.setAttribute("viewBox", "0 0 22 26");
    var id = "en-dot-clip-" + i;
    var shape = SHAPES[dotStyle] || SHAPES.circle;
    svg.innerHTML =
      '<clipPath id="' + id + '"><path d="' + shape + '"/></clipPath>' +
      '<rect class="fill" x="0" y="26" width="22" height="0" clip-path="url(#' + id + ')"/>' +
      '<path class="shape" d="' + shape + '"/>' +
      (dotStyle === "check" ? '<path class="tick" d="M6.8 13.6 L9.8 16.6 L15.4 10.2"/>' : "");
    hud.dots.appendChild(svg);
    return { svg: svg, fill: svg.querySelector(".fill") };
  });
  hud.dots.setAttribute("data-style", dotStyle);

  function setText(el, text) {
    if (el.__enText !== text) { el.textContent = text; el.__enText = text; }
  }
  function setChapterLabel(label) {
    if (hud.chapter.__enText === label) return;
    hud.chapter.__enText = label;
    hud.chapter.textContent = "";
    var m = /^(\d+)\s+(.*)$/.exec(label || "");
    if (m) {
      var n = document.createElement("span");
      n.className = "num";
      n.textContent = m[1];
      hud.chapter.appendChild(n);
      hud.chapter.appendChild(document.createTextNode(m[2]));
    } else {
      hud.chapter.textContent = label || "";
    }
  }
  // Fade-in ramp for timed text; content present at t=0 shows at full
  // strength so frame 0 is never empty.
  function ramp(t, start, dur) { return start <= 0 ? 1 : progress(t, start, dur); }

  function renderHud(t) {
    var ci = activeIndex(chapters, t);
    if (ci >= 0) {
      setChapterLabel(chapters[ci].label);
      hud.chapter.style.opacity = String(round(ramp(t, chapters[ci].start, 0.35)));
    } else {
      setChapterLabel("");
    }
    for (var i = 0; i < dotEls.length; i++) {
      var f = i < ci ? 1 : i > ci ? 0 : clamp01((t - chapters[i].start) / Math.max(0.001, spanEnd(chapters, i) - chapters[i].start));
      var d = dotEls[i];
      d.svg.setAttribute("class", "en-dot en-dot--" + dotStyle + (i < ci ? " is-done" : i === ci ? " is-current" : ""));
      d.fill.setAttribute("y", String(round(26 * (1 - f))));
      d.fill.setAttribute("height", String(round(26 * f)));
    }
    var bi = activeIndex(beats, t);
    var beat = bi >= 0 ? beats[bi] : null;
    setText(hud.title, beat && beat.title ? beat.title : "");
    hud.title.style.opacity = String(beat ? round(ramp(t, beat.start, 0.45)) : 0);

    var fn = beat && beat.footnote ? beat.footnote : null;
    if (fn) {
      var key = fn.kind + "|" + fn.text;
      if (footEl.__enText !== key) {
        footEl.__enText = key;
        footEl.className = "en-footnote" + (fn.kind === "illustrative" ? " is-illustrative" : "");
        footEl.textContent = "";
        var tagText = fn.tag || (fn.kind === "illustrative" ? "ILLUSTRATIVE" : "");
        if (tagText) {
          var tag = document.createElement("span");
          tag.className = "tag";
          tag.textContent = tagText;
          footEl.appendChild(tag);
        }
        footEl.appendChild(document.createTextNode(fn.text || ""));
      }
      footEl.style.opacity = String(round(ramp(t, beat.start, 0.45)));
    } else {
      footEl.__enText = "";
      footEl.textContent = "";
      footEl.style.opacity = "0";
    }

    var ki = activeIndex(captions, t);
    // A caption that runs to the end of the film stays on the final frame.
    var capEnd = ki >= 0 ? spanEnd(captions, ki) : 0;
    var cap = ki >= 0 && (t < capEnd || capEnd >= DURATION - 1e-9) ? captions[ki] : null;
    setText(captionEl, cap ? cap.text : "");
    captionEl.style.opacity = String(cap ? round(ramp(t, cap.start, 0.2)) : 0);
  }

  // ------------------------------------------------------------ seek ----
  var current = 0;
  var seekListeners = [];
  function seek(t) {
    t = Number(t);
    if (!isFinite(t)) t = 0;
    t = Math.min(DURATION, Math.max(0, t));
    current = t;
    for (var i = 0; i < actors.length; i++) renderActor(actors[i], t);
    for (var j = 0; j < highlights.length; j++) {
      highlights[j].el.style.setProperty("--p", String(round(progress(t, highlights[j].at, highlights[j].dur))));
    }
    for (var c = 0; c < counters.length; c++) {
      setText(counters[c].el, counterValue(counters[c], t).toFixed(counters[c].decimals));
    }
    renderHud(t);
    document.documentElement.setAttribute("data-en-time", t.toFixed(3));
    for (var k = 0; k < seekListeners.length; k++) seekListeners[k](t);
    return t;
  }

  // ------------------------------------------- HyperFrames protocol ----
  window.addEventListener("hf-seek", function (e) {
    document.documentElement.classList.add("en-hf");
    if (window.__enargeia.pause) window.__enargeia.pause();
    var detail = e.detail || {};
    seek(detail.time);
    if (typeof detail.waitUntil === "function" && document.fonts && document.fonts.status !== "loaded") {
      detail.waitUntil(document.fonts.ready.then(function () { seek(detail.time); }));
    }
  });

  // ------------------------------------------------------------ init ----
  var ready = (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve())
    .then(function () { seek(current); return true; });

  window.seek = seek;
  window.__enargeia = {
    version: VERSION,
    duration: DURATION,
    chapters: chapters.map(function (c) { return { label: c.label, start: c.start }; }),
    seek: seek,
    getTime: function () { return current; },
    onSeek: function (fn) { seekListeners.push(fn); },
    ready: ready
  };

  var hashT = /(?:^|[#&])t=([\d.]+)/.exec(location.hash || "");
  seek(hashT ? Number(hashT[1]) : 0);
})();
