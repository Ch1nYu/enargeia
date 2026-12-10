// Sampling plans for audit and shots, derived from the built film itself:
// beats come from scene.json, motion windows from the data-* attributes
// film.js animates (entries, tracks, exits, dims, highlights, counters).

/** In-page: every [start, end] window in which something moves. */
export function collectMotion() {
  const stage = document.querySelector(".en-stage");
  const num = (el, n, d) => {
    const v = el.getAttribute(n);
    return v == null || v === "" ? d : Number(v);
  };
  const out = [];
  const push = (kind, at, dur, el) => {
    // A zero-length key at t <= 0 is a starting pose, not motion.
    if (Number.isFinite(at) && !(at <= 0 && dur <= 0)) out.push({ kind, start: at, end: at + Math.max(0, dur), id: el.id || el.getAttribute("class") || el.tagName });
  };
  for (const el of stage.querySelectorAll("[data-in]")) {
    const kind = el.getAttribute("data-in");
    if (kind && kind !== "none") push(`in:${kind}`, num(el, "data-at", 0), num(el, "data-dur", 0.6), el);
  }
  for (const el of stage.querySelectorAll("[data-track]")) {
    try {
      for (const k of JSON.parse(el.getAttribute("data-track"))) push("track", k.at, k.dur ?? 0.6, el);
    } catch {}
  }
  for (const el of stage.querySelectorAll("[data-out]")) push("out", num(el, "data-out", NaN), num(el, "data-out-dur", 0.4), el);
  for (const el of stage.querySelectorAll("[data-dim-at]")) push("dim", num(el, "data-dim-at", NaN), num(el, "data-dim-dur", 0.6), el);
  for (const el of stage.querySelectorAll("[data-hl-at]")) push("hl", num(el, "data-hl-at", NaN), num(el, "data-hl-dur", 0.5), el);
  for (const el of stage.querySelectorAll("[data-num]")) {
    try {
      for (const k of JSON.parse(el.getAttribute("data-num")).keys || []) push("num", k.at, k.dur ?? 0.6, el);
    } catch {}
  }
  // Timed captions (narrated films) fade in over 0.2 s (film.js ramp): a
  // caption mid-fade is a transition, not a settled frame.
  try {
    const data = JSON.parse(document.getElementById("en-data").textContent);
    for (const c of data.captions || []) if (c.start > 0) out.push({ kind: "caption", start: c.start, end: c.start + 0.2, id: "en-caption" });
  } catch {}
  return out;
}

const r3 = (x) => Math.round(x * 1000) / 1000;

/** Beat windows [{ i, start, end, title }] covering 0..duration. */
export function beatWindows(scene) {
  const beats = scene.beats.length ? scene.beats : [{ start: 0, title: scene.title }];
  return beats.map((b, i) => ({ i, start: b.start, end: i + 1 < beats.length ? beats[i + 1].start : scene.duration, title: b.title || "" }));
}

/** True when no motion window (with a small margin) contains t. */
export function isSettled(motion, t, margin = 0.02) {
  return !motion.some((m) => t > m.start - margin && t < m.end + margin);
}

/**
 * Contact-sheet times: for every beat (step) its end - 0.2 s and the middle
 * of its first transition, then more transition middles (spread evenly)
 * until the sheets are full (12 per 3x4 sheet).
 * @returns {{ t: number, label: string }[]}
 */
export function shotPlan(scene, motion, { perSheet = 12 } = {}) {
  const beats = beatWindows(scene);
  const picks = [];
  const near = (t) => picks.some((p) => Math.abs(p.t - t) < 0.15);
  const add = (t, label) => {
    t = r3(Math.min(scene.duration, Math.max(0, t)));
    if (!near(t)) picks.push({ t, label });
  };
  const entries = motion.filter((m) => m.end > m.start && m.kind !== "caption").sort((a, b) => a.start - b.start || a.end - b.end);
  for (const b of beats) {
    const first = entries.find((m) => m.start >= b.start - 1e-9 && m.start < b.end);
    if (first) add((first.start + Math.min(first.end, b.end)) / 2, `step ${b.i + 1} · transition`);
    add(Math.max(b.start, b.end - 0.2), `step ${b.i + 1} · end`);
  }
  const target = Math.ceil(picks.length / perSheet) * perSheet;
  // Extra transition middles, evenly spread over the film.
  const mids = [...new Set(entries.map((m) => r3((m.start + m.end) / 2)))].filter((t) => !near(t));
  const want = target - picks.length;
  for (let k = 0; k < want && mids.length; k++) {
    const idx = Math.min(mids.length - 1, Math.round((k + 0.5) * (mids.length / want) - 0.5));
    const t = mids.splice(idx, 1)[0];
    const beat = beats.findLast((b) => b.start <= t + 1e-9) ?? beats[0];
    if (!near(t)) picks.push({ t, label: `step ${beat.i + 1} · motion` });
  }
  // Still short (few motions): evenly spaced frames keep the sheet full.
  for (let k = 1; picks.length < target && k <= 64; k++) {
    const n = target - picks.length;
    for (let j = 0; j < n && picks.length < target; j++) {
      const t = r3(((j + 0.5) / n) * scene.duration + (k - 1) * 0.07);
      if (t > scene.duration || near(t)) continue;
      const beat = beats.findLast((b) => b.start <= t + 1e-9) ?? beats[0];
      picks.push({ t, label: `step ${beat.i + 1} · hold` });
    }
  }
  return picks.sort((a, b) => a.t - b.t);
}

/**
 * Held compositions: every stretch >= min s in which nothing on the stage
 * moves (captions excluded). Returns the time 0.2 s before each hold ends,
 * the frame a viewer has been looking at longest.
 */
export function holdFrames(scene, motion, min = 1.5) {
  const wins = motion.filter((m) => m.kind !== "caption" && m.end > m.start).map((m) => [m.start, m.end]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const w of wins) {
    const last = merged[merged.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else merged.push([...w]);
  }
  const out = [];
  let from = 0;
  for (const [a, b] of [...merged, [scene.duration, scene.duration]]) {
    if (a - from >= min) out.push(Math.round((a - 0.2) * 1000) / 1000);
    from = Math.max(from, b);
  }
  return out.filter((t) => t >= 0 && t <= scene.duration);
}
