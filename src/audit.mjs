// enargeia audit: seek the built film through time and check what a viewer
// would see. Runs in HyperFrames' Chrome on both build targets (offline
// player + HyperFrames composition).
//
// Checks (code -> severity):
//   zone_*            header / stage / footnote / caption content stays in its band (error)
//   caption_lines     captions are one line (error)
//   overlap_text      ink boxes of two text runs intersect - includes KaTeX
//                     sub/superscripts such as p_i^2 (error, settled frames)
//   overlap_graphic   text ink touches a mark, bar, stroke or arrow (error, settled frames)
//   type_floor        rendered size < 28 px (24 px for math scripts / sub / sup) (error, settled)
//   subject_small     the subject spans < 50 % of the stage width and height (error, settled)
//   card              border, box-shadow, text-shadow, drop-shadow filter, or a filled box behind text (error)
//   contrast          WCAG 2.1 contrast below 4.5:1 (3:1 for large text) (error; warning when receded)
//   determinism       seek(t) differs by seek order or between player and composition (error)
//   first_frame_empty nothing visible at t = 0 (error); stage empty at t = 0 (info)
//   static_segment    no visible change for >= 3 s (warning)
//   clearance         two visible actor groups on the stage sit closer than
//                     CLEAR_MIN (48 px) on a settled frame (error); groups
//                     tied by a declared data-bind (an arrow and its nodes)
//                     are exempt
//   collision         two visible actor groups intersect at any sampled
//                     frame, transitions sampled every 0.1 s (error); an
//                     emerging element is exempt only against its declared
//                     data-from source, and only until it first clears it
//   console_error     page errors / console.error while seeking (error)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openFilm, serializeState, statesAt } from "./browser.mjs";
import { beatWindows, collectMotion, holdFrames, isSettled } from "./timeline.mjs";
import { auditCaptions } from "./captions.mjs";

export const STAGE = { x0: 120, x1: 1800, y0: 210, y1: 860 };
export const ZONES = { header: [56, 180], stage: [210, 860], footnote: [860, 890], caption: [890, 1030] };
export const STATIC_MAX = 3.0;
const TOL = 0.75; // px of slack for zone edges
const OVERLAP_MIN = 1.5; // px: ink boxes must intersect by more than this in x AND y
export const CLEAR_MIN = 48; // px: breathing room between actor groups (EXPLAINER-STANDARD grid gutter x 2)
export const VISIBLE_MIN = 0.15; // effective opacity above which a group counts as on screen
export const MOTION_STEP = 0.1; // s: sampling step inside every motion window
export const BLOCK_GAP = 32; // px: breathing room between blocks inside one actor group
export const FORMULA_GAP = 40; // px: a display formula vs any figure mark (bar, stroke, image)
export const FORMULA_TEXT_GAP = 24; // px: a display formula vs other text
export const BALANCE = { warn: 0.2, error: 0.4 }; // |centroid offset| / half-stage
export const HOLE = { union: 0.3, stage: 0.14 }; // largest empty rectangle inside the content box
export const CROWD = { error: 0.12, warn: 0.25 }; // vertical gap between stacked labels / font size

// ---------------------------------------------------------- in-page probe --

/** In-page: everything the rules need about the current frame. */
export function probeFrame(opts = {}) {
  const root = document.querySelector(".en-root");
  const stage = root.querySelector(".en-stage");
  const ctx = (window.__enAuditCanvas ??= document.createElement("canvas")).getContext("2d");
  const r1 = (x) => Math.round(x * 10) / 10;

  const effOpacity = (el) => {
    let o = 1;
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") return 0;
      o *= Number(cs.opacity);
      if (o < 0.005) return 0;
    }
    return o;
  };
  const zoneOf = (el) =>
    el.closest(".en-hud") ? "header" : el.closest(".en-footnote") ? "footnote" : el.closest(".en-captions") ? "caption" : el.closest(".en-stage") ? "stage" : "frame";
  const describe = (el) => {
    const owner = el.closest("[id]");
    const cls = (el.getAttribute("class") || "").split(/\s+/).filter((c) => c && !/^(mord|mathnormal|mtight|vlist.*|pstrut|katex.*|mspace|mbin|mrel|mopen|mclose|base|strut)$/.test(c))[0];
    return `${owner && owner !== root ? `#${owner.id} ` : ""}${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
  };
  const parseColor = (c) => {
    let m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(c);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] == null ? 1 : Number(m[4])];
    m = /color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+))?\)/.exec(c);
    if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] == null ? 1 : Number(m[4])];
    m = /^#([0-9a-f]{6})$/i.exec(c.trim());
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), 1];
    return null;
  };
  const themeBg = parseColor(getComputedStyle(root).getPropertyValue("--bg")) || [255, 255, 255, 1];
  const bgOf = (el) => {
    for (let n = el; n && n !== root; n = n.parentElement) {
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0.5) return c;
    }
    return themeBg;
  };

  // ---- actor groups: nearest [data-actor], else the top-level stage child ----
  const topOf = (el) => {
    let n = el;
    while (n && n.parentElement && n.parentElement !== stage) n = n.parentElement;
    return n && n.parentElement === stage ? n : null;
  };
  const unitEl = (el) => (el.closest(".en-stage [data-actor]") || topOf(el));
  const actorIndexes = new Map([...stage.querySelectorAll("[data-actor]")].map((el, i) => [el, i]));
  const unitId = (u) => {
    if (!u) return null;
    if (u.id) return `#${u.id}`;
    const actor = actorIndexes.get(u);
    return actor == null ? `stage>${[...stage.children].indexOf(u)}` : `actor>${actor}`;
  };
  const emergeOf = (el, uid) => {
    for (let n = el; n && n !== stage; n = n.parentElement) {
      if (n.getAttribute("data-in") !== "emerge" || !n.getAttribute("data-from")) continue;
      let src = null;
      try { src = stage.querySelector(n.getAttribute("data-from")); } catch {}
      const su = src ? unitId(unitEl(src)) : null;
      if (!su || su === uid) return null;
      const at = Number(n.getAttribute("data-at") || 0);
      const d = n.getAttribute("data-dur");
      return { src: su, at, dur: d == null || d === "" ? 0.6 : Number(d) };
    }
    return null;
  };
  // Blocks: semantic sub-groups inside one actor group (the outermost
  // [data-block] / layout cell / primitive / display formula / image below it).
  const BLOCK_SEL = "[data-block], .en-area, .en-prim, [data-math=display], img, video, canvas";
  const blockNames = new Map();
  const blockOf = (el, u) => {
    let found = null;
    for (let n = el; n && n !== u && n !== stage; n = n.parentElement) {
      if (n.matches(BLOCK_SEL) || (n.parentElement === u && u.matches(".en-area"))) found = n;
    }
    if (!found) return null;
    if (!blockNames.has(found)) blockNames.set(found, found.id ? `#${found.id}` : `${describe(found)}~${blockNames.size + 1}`);
    return blockNames.get(found);
  };
  const MATH_SEL = "[data-math=display], .en-derivation";
  const mathRoots = [...stage.querySelectorAll(MATH_SEL)].filter((m) => !m.parentElement.closest(MATH_SEL));
  const mathOf = (el) => {
    const m = el.closest(MATH_SEL);
    if (!m) return -1;
    return mathRoots.findIndex((r) => r.contains(m));
  };
  const unitInfo = (el) => {
    if (!el.closest(".en-stage")) return {};
    const u = unitEl(el);
    const uid = unitId(u);
    return { unit: uid, emerge: uid ? emergeOf(el, uid) : null, block: u ? blockOf(el, u) : null, math: mathOf(el) };
  };
  const binds = {};
  for (const el of stage.querySelectorAll("[data-bind]")) {
    const uid = unitId(unitEl(el));
    for (const sel of el.getAttribute("data-bind").split(/[\s,]+/).filter(Boolean)) {
      let other = null;
      try { other = stage.querySelector(sel); } catch {}
      const oid = other ? unitId(unitEl(other)) : null;
      if (!uid || !oid || oid === uid) continue;
      (binds[uid] ??= []).push(oid);
      (binds[oid] ??= []).push(uid);
    }
  }

  // ---- text runs with ink boxes (canvas metrics, scaled by transforms) ----
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const raw = node.textContent.replace(/[\s\u200b\u00a0]+/g, " ");
    if (!raw.trim()) continue;
    const el = node.parentElement;
    const opacity = effOpacity(el);
    if (opacity < 0.02) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const cs = getComputedStyle(el);
    const fontSize = parseFloat(cs.fontSize);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
    const text = node.textContent.replace(/[\u200b]/g, "");
    const m = ctx.measureText(text.trim() ? text : raw);
    const fontH = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const r = rects.length === 1 ? rects[0] : null;
    let ink;
    let scale = 1;
    if (r && fontH > 0) {
      scale = r.height / fontH;
      const lead = text.length - text.trimStart().length ? ctx.measureText(text.slice(0, text.length - text.trimStart().length)).width : 0;
      ink = {
        left: r.left + (lead - m.actualBoundingBoxLeft) * scale,
        right: r.left + Math.min(m.actualBoundingBoxRight, r.width / scale + 2) * scale,
        top: r.top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * scale,
        bottom: r.top + (m.fontBoundingBoxAscent + m.actualBoundingBoxDescent) * scale,
      };
      if (!(ink.right > ink.left && ink.bottom > ink.top)) ink = null;
    }
    const box = ink ?? {
      left: Math.min(...rects.map((x) => x.left)),
      right: Math.max(...rects.map((x) => x.right)),
      top: Math.min(...rects.map((x) => x.top)),
      bottom: Math.max(...rects.map((x) => x.bottom)),
    };
    const inMath = !!el.closest(".katex");
    const plainMath = !inMath && zoneOf(el) === "stage" && (!!el.closest("sub, sup") || /[√∑∫∏ᵢⱼₖₙₘₓ₀-₉⁰¹²³⁴-⁹⁺⁻]/u.test(raw));
    const script = inMath ? !!el.closest(".mtight") : el.closest("sub,sup") != null;
    const color = parseColor(cs.color) || [0, 0, 0, 1];
    const bg = bgOf(el);
    texts.push({
      id: texts.length,
      draw: r && fontH > 0 ? { font: `${cs.fontStyle} ${cs.fontWeight} ${fontSize * scale}px ${cs.fontFamily}`, ls: ctx.letterSpacing, text, x: r.left, y: r.top + m.fontBoundingBoxAscent * scale } : null,
      text: raw.trim().slice(0, 40),
      who: describe(el),
      zone: zoneOf(el),
      box: { left: r1(box.left), right: r1(box.right), top: r1(box.top), bottom: r1(box.bottom) },
      lines: rects.length,
      size: r1(fontSize * scale),
      bold: Number(cs.fontWeight) >= 600,
      script,
      inMath,
      plainMath,
      opacity: Math.round(opacity * 1000) / 1000,
      color,
      bg,
      owner: el.closest("[data-in],[data-track],.en-prim,.en-hud > *,.en-footnote,.en-caption") ? describe(el.closest("[data-in],[data-track],.en-prim,.en-hud > *,.en-footnote,.en-caption")) : "",
      ...unitInfo(el),
    });
  }

  // ---- graphics: filled marks (boxes) and SVG strokes (sampled points) ----
  const graphics = [];
  for (const el of root.querySelectorAll(".en-stage *:not(svg *)")) {
    if (el.tagName === "svg") continue;
    const cs = getComputedStyle(el);
    const media = /^(IMG|VIDEO|CANVAS)$/.test(el.tagName);
    const painted = cs.backgroundImage !== "none" && !el.classList.contains("hl");
    const filled = (parseColor(cs.backgroundColor)?.[3] ?? 0) > 0.05;
    if (!(filled || media || painted) || el.closest(".katex")) continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText) continue;
    const o = effOpacity(el);
    if (o < 0.02) continue;
    const b = el.getBoundingClientRect();
    if (b.width < 0.5 || b.height < 0.5) continue;
    graphics.push({ who: describe(el), kind: media || (painted && !filled) ? "image" : "box", opacity: o, box: { left: b.left, right: b.right, top: b.top, bottom: b.bottom }, ...unitInfo(el) });
  }
  for (const shape of stage.querySelectorAll("svg path, svg line, svg polyline, svg circle, svg rect")) {
    if (shape.closest(".katex")) continue;
    const o = effOpacity(shape);
    if (o < 0.02) continue;
    const cs = getComputedStyle(shape);
    if (cs.stroke === "none" && cs.fill === "none") continue;
    const ctm = shape.getScreenCTM();
    if (!ctm || typeof shape.getTotalLength !== "function") continue;
    const len = shape.getTotalLength();
    const off = parseFloat(cs.strokeDashoffset) || 0;
    const visibleFrac = cs.strokeDasharray && cs.strokeDasharray !== "none" ? Math.max(0, 1 - off) : 1;
    const pl = shape.getAttribute("pathLength") ? Number(shape.getAttribute("pathLength")) : null;
    const drawn = pl ? visibleFrac * len : len;
    const pts = [];
    const N = Math.max(2, Math.ceil(drawn / 6));
    for (let i = 0; i <= N; i++) {
      const p = shape.getPointAtLength((drawn * i) / N);
      pts.push([r1(ctm.a * p.x + ctm.c * p.y + ctm.e), r1(ctm.b * p.x + ctm.d * p.y + ctm.f)]);
    }
    const sw = (parseFloat(cs.strokeWidth) || 1) * Math.hypot(ctm.a, ctm.b);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    graphics.push({
      who: describe(shape.closest("svg")),
      kind: "stroke",
      opacity: o,
      radius: sw / 2,
      points: pts,
      box: { left: Math.min(...xs) - sw / 2, right: Math.max(...xs) + sw / 2, top: Math.min(...ys) - sw / 2, bottom: Math.max(...ys) + sw / 2 },
      ...unitInfo(shape),
    });
  }

  // ---- KaTeX rules (fraction bars, over/underlines) a script must not touch ----
  const rules = [];
  for (const el of stage.querySelectorAll(".katex *")) {
    const cs = getComputedStyle(el);
    const bb = parseFloat(cs.borderBottomWidth) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0;
    if (!((bb > 0 && cs.borderBottomStyle !== "none") || (bt > 0 && cs.borderTopStyle !== "none"))) continue;
    if (effOpacity(el) < 0.1) continue;
    const b = el.getBoundingClientRect();
    if (b.width < 1) continue;
    const top = bt > 0 ? b.top : b.bottom - bb;
    const bottom = bt > 0 ? b.top + bt : b.bottom;
    rules.push({ who: describe(el), math: mathOf(el), box: { left: r1(b.left), right: r1(b.right), top: r1(top), bottom: r1(bottom) } });
  }

  // ---- card / shadow decoration ----
  const decorated = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.closest(".katex")) continue;
    const cs = getComputedStyle(el);
    const reasons = [];
    if (cs.boxShadow !== "none") reasons.push("box-shadow");
    if (cs.textShadow !== "none") reasons.push("text-shadow");
    if (/drop-shadow/.test(cs.filter)) reasons.push("drop-shadow");
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== "none" && cs[`border${side}Style`] !== "hidden") {
        reasons.push(`border-${side.toLowerCase()}`);
        break;
      }
    }
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.querySelector(".katex, .en-tex");
    const fill = parseColor(cs.backgroundColor);
    if (hasText && !el.classList.contains("hl") && ((fill && fill[3] > 0.05) || (cs.backgroundImage !== "none" && el.closest(".en-stage")))) reasons.push("filled box behind text");
    if (reasons.length && effOpacity(el) > 0.02) decorated.push({ who: describe(el), reasons });
  }

  // ---- text/text ink overlap: bounding boxes first, then real pixels ----
  // Glyph boxes of correct typesetting can interlock (the tail of a j under
  // a z), so candidate pairs are rasterised and only shared ink counts.
  const overlaps = [];
  if (opts.overlap) {
    const MIN = 1.5;
    const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > MIN && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > MIN;
    const cv = (window.__enAuditCanvas2 ??= document.createElement("canvas"));
    const c2 = cv.getContext("2d", { willReadFrequently: true });
    const mask = (t, box, w, h) => {
      c2.clearRect(0, 0, w, h);
      c2.font = t.draw.font;
      c2.letterSpacing = t.draw.ls;
      c2.fillStyle = "#000";
      c2.textBaseline = "alphabetic";
      c2.fillText(t.draw.text, t.draw.x - box.left, t.draw.y - box.top);
      return c2.getImageData(0, 0, w, h).data;
    };
    const vis = texts.filter((x) => x.opacity >= 0.1);
    for (let i = 0; i < vis.length; i++) {
      for (let j = i + 1; j < vis.length; j++) {
        const A = vis[i];
        const B = vis[j];
        if (!hit(A.box, B.box)) continue;
        let shared = -1;
        if (A.draw && B.draw) {
          const box = {
            left: Math.floor(Math.max(A.box.left, B.box.left)) - 1,
            top: Math.floor(Math.max(A.box.top, B.box.top)) - 1,
            right: Math.ceil(Math.min(A.box.right, B.box.right)) + 1,
            bottom: Math.ceil(Math.min(A.box.bottom, B.box.bottom)) + 1,
          };
          const w = box.right - box.left;
          const h = box.bottom - box.top;
          cv.width = w;
          cv.height = h;
          const a = mask(A, box, w, h);
          const b = mask(B, box, w, h);
          shared = 0;
          for (let k = 3; k < a.length; k += 4) if (a[k] > 96 && b[k] > 96) shared++;
        }
        if (shared === -1 || shared >= 3) overlaps.push({ a: A.id, b: B.id, px: shared });
      }
    }
  }

  // ---- zone boxes of the fixed slots ----
  const rect = (sel) => {
    const el = root.querySelector(sel);
    if (!el || effOpacity(el) < 0.02 || !el.textContent.trim()) return null;
    const b = el.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height, lh: parseFloat(getComputedStyle(el).lineHeight) };
  };
  return {
    texts,
    overlaps,
    graphics,
    decorated,
    binds,
    rules,
    maths: mathRoots.map((m) => {
      // A derivation reserves the rows of lines still to come: its layout box
      // is the composition it is filling in, not just the lines shown so far.
      const b = m.getBoundingClientRect();
      return { who: describe(m), opacity: effOpacity(m), unit: unitId(unitEl(m)), reserve: m.matches(".en-derivation") ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null };
    }),
    slots: { chapter: rect(".en-chapter"), title: rect(".en-title"), dots: rect(".en-dots"), footnote: rect(".en-footnote"), caption: rect(".en-caption") },
    hero: [...stage.querySelectorAll("[data-hero]")].filter((el) => effOpacity(el) > 0.5).map((el) => {
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
    }),
  };
}

// ------------------------------------------------------------- rules -----

const lum = ([r, g, b]) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export function contrastRatio(fg, bg) {
  const a = lum(fg);
  const b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const blend = (fg, bg, alpha) => [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha));

const inter = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > OVERLAP_MIN && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > OVERLAP_MIN;
function strokeHits(g, box) {
  const r = g.radius;
  return g.points.some(([x, y]) => x + r > box.left + OVERLAP_MIN && x - r < box.right - OVERLAP_MIN && y + r > box.top + OVERLAP_MIN && y - r < box.bottom - OVERLAP_MIN);
}
const fmtBox = (b) => `x ${Math.round(b.left)}-${Math.round(b.right)}, y ${Math.round(b.top)}-${Math.round(b.bottom)}`;

/** Apply every per-frame rule to one probe. */
export function frameFindings(p, t, { settled, stepEnd = settled, composed = stepEnd }) {
  const out = [];
  const add = (severity, code, message, subject) => out.push({ severity, code, t, message, subject: subject ?? message });

  // Zones: fixed slots and every visible stage atom.
  const s = p.slots;
  for (const k of ["chapter", "title", "dots"]) {
    const b = s[k];
    if (b && (b.top < ZONES.header[0] - TOL || b.bottom > ZONES.header[1] + TOL)) add("error", "zone_header", `${k} at y ${Math.round(b.top)}-${Math.round(b.bottom)} leaves the header band 56-180`, k);
  }
  if (s.footnote && (s.footnote.top < ZONES.footnote[0] - TOL || s.footnote.bottom > ZONES.footnote[1] + TOL)) {
    add("error", "zone_footnote", `footnote at y ${Math.round(s.footnote.top)}-${Math.round(s.footnote.bottom)} leaves the 860-890 gutter`, "footnote");
  }
  if (s.caption) {
    if (s.caption.top < ZONES.caption[0] - TOL || s.caption.bottom > ZONES.caption[1] + TOL) add("error", "zone_caption", `caption at y ${Math.round(s.caption.top)}-${Math.round(s.caption.bottom)} leaves 890-1030`, "caption");
    if (Math.round(s.caption.h / s.caption.lh) > 1) add("error", "caption_lines", "caption wraps to more than one line", "caption");
  }
  const stageAtoms = [
    ...p.texts.filter((x) => x.zone === "stage").map((x) => ({ who: `${x.who} "${x.text}"`, box: x.box, opacity: x.opacity })),
    ...p.graphics.map((g) => ({ who: g.who, box: g.box, opacity: g.opacity })),
  ];
  for (const a of stageAtoms) {
    const b = a.box;
    if (b.top < STAGE.y0 - TOL || b.bottom > STAGE.y1 + TOL || b.left < STAGE.x0 - TOL || b.right > STAGE.x1 + TOL) {
      add("error", "zone_stage", `${a.who} at ${fmtBox(b)} leaves the stage (x 120-1800, y 210-860)`, a.who);
    }
  }

  for (const d of p.decorated) add("error", "card", `${d.who}: ${d.reasons.join(", ")} (no cards, no shadows)`, d.who);

  if (!settled) return out;

  // Overlap: text ink vs text ink, text ink vs graphics.
  for (const o of p.overlaps) {
    const A = p.texts[o.a];
    const B = p.texts[o.b];
    add("error", "overlap_text", `"${A.text}" (${A.who}) and "${B.text}" (${B.who}) share ${o.px < 0 ? "their boxes" : `${o.px} ink px`} at ${fmtBox(A.box)} / ${fmtBox(B.box)}`, `${A.who}|${A.text}|${B.who}|${B.text}`);
  }
  const T = p.texts.filter((x) => x.opacity >= 0.1);
  for (let i = 0; i < T.length; i++) {
    for (const g of p.graphics) {
      if (g.opacity < 0.1) continue;
      const hit = g.kind === "stroke" ? inter(T[i].box, g.box) && strokeHits(g, T[i].box) : inter(T[i].box, g.box);
      if (hit) add("error", "overlap_graphic", `"${T[i].text}" (${T[i].who}) touches ${g.who} at ${fmtBox(T[i].box)}`, `${T[i].who}|${T[i].text}|${g.who}`);
    }
  }

  out.push(...mathFindings(p, t));

  // Type floor (rendered px, transforms included).
  for (const x of p.texts) {
    if (x.opacity < 0.1) continue;
    const floor = x.script || x.inMath ? 24 : 28;
    if (x.size < floor - 0.05) add("error", "type_floor", `"${x.text}" (${x.who}) renders at ${x.size}px < ${floor}px`, `${x.who}|${x.text}`);
  }

  // WCAG 2.1 contrast (opacity blended over the actual ground).
  for (const x of p.texts) {
    // Like the type floor: text under 10 % opacity is mid-fade, not read.
    if (x.opacity < 0.1) continue;
    const fg = blend(x.color, x.bg, x.color[3] * x.opacity);
    const ratio = contrastRatio(fg, x.bg);
    const large = x.size >= 24 || (x.bold && x.size >= 18.66);
    const need = large ? 3 : 4.5;
    if (ratio + 1e-9 < need) {
      const receded = x.opacity < 0.9;
      add(receded ? "warning" : "error", "contrast", `"${x.text}" (${x.who}) contrast ${ratio.toFixed(2)}:1 < ${need}:1${receded ? ` (receded, opacity ${x.opacity})` : ""}`, `${x.who}|${x.text}`);
    }
  }

  // Subject >= 50 % of the stage width or height, judged on each step's
  // composed (end - 0.2 s) frame: a derivation may legitimately start small.
  if (composed) out.push(...compositionFindings(p, t));
  if (!stepEnd) return out;
  const subj = p.hero.length
    ? p.hero
    : stageAtoms.filter((a) => a.opacity >= 0.6).map((a) => a.box);
  if (subj.length) {
    const u = { left: Math.min(...subj.map((b) => b.left)), right: Math.max(...subj.map((b) => b.right)), top: Math.min(...subj.map((b) => b.top)), bottom: Math.max(...subj.map((b) => b.bottom)) };
    const w = (u.right - u.left) / (STAGE.x1 - STAGE.x0);
    const h = (u.bottom - u.top) / (STAGE.y1 - STAGE.y0);
    if (w < 0.5 && h < 0.5) add("error", "subject_small", `subject spans ${Math.round(w * 100)}% of the stage width and ${Math.round(h * 100)}% of its height (needs >= 50% of one)`, "subject");
  }
  return out;
}

// ------------------------------------------------------ math rules -------

const union = (boxes) => ({ left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)) });

/**
 * Settled-frame math rules:
 *   math_markup   math typed as HTML sub/sup or Unicode scripts/radicals (error)
 *   script_cover  a glyph (sub/superscript included) touches a fraction bar or
 *                 over/underline of its own formula (error)
 *   formula_gap   a display formula sits < FORMULA_GAP px from a figure mark
 *                 (bar, stroke, image) or < FORMULA_TEXT_GAP px from other text (error)
 */
export function mathFindings(p, t) {
  const out = [];
  const add = (code, message, subject) => out.push({ severity: "error", code, t, message, subject });
  for (const x of p.texts) {
    if (x.plainMath && x.opacity >= 0.1) add("math_markup", `"${x.text}" (${x.who}) is math set with HTML sub/sup or Unicode symbols: use <en-tex> so KaTeX places scripts, radicals and fraction bars`, `${x.who}|${x.text}`);
  }
  for (const r of p.rules || []) {
    for (const x of p.texts) {
      if (x.math !== r.math || x.opacity < 0.1 || !x.inMath) continue;
      const dx = Math.min(x.box.right, r.box.right) - Math.max(x.box.left, r.box.left);
      const dy = Math.min(x.box.bottom, r.box.bottom) - Math.max(x.box.top, r.box.top);
      if (dx > 0.5 && dy > 0.25) add("script_cover", `${x.script ? "script" : "glyph"} "${x.text}" (${x.who}) touches the ${r.who} rule at ${fmtBox(r.box)}`, `${x.who}|${x.text}|${r.who}`);
    }
  }
  const binds = p.binds || {};
  (p.maths || []).forEach((m, mi) => {
    if (m.opacity < 0.6) return;
    const ink = p.texts.filter((x) => x.math === mi && x.opacity >= 0.1);
    if (!ink.length) return;
    const M = { box: union(ink.map((x) => x.box)), kind: "box" };
    for (const g of p.graphics) {
      if (g.math === mi || g.opacity < 0.1 || (g.unit && m.unit && g.unit !== m.unit && boundPair(binds, g.unit, m.unit))) continue;
      const gap = atomGap(M, g, FORMULA_GAP);
      if (gap < FORMULA_GAP) add("formula_gap", `formula ${m.who} is ${Math.round(gap)} px from ${g.who} (< ${FORMULA_GAP} px between a formula and a figure) at ${fmtBox(M.box)} / ${fmtBox(g.box)}`, `${m.who}|${g.who}`);
    }
    for (const x of p.texts) {
      if (x.math === mi || x.zone !== "stage" || x.opacity < 0.1) continue;
      const gap = rectGap(M.box, x.box);
      if (gap < FORMULA_TEXT_GAP) add("formula_gap", `formula ${m.who} is ${Math.round(gap)} px from "${x.text}" (${x.who}) (< ${FORMULA_TEXT_GAP} px) at ${fmtBox(M.box)} / ${fmtBox(x.box)}`, `${m.who}|${x.who}|${x.text}`);
    }
  });
  return out;
}

// ------------------------------------------------ composition rules ------

/** Largest empty axis-aligned rectangle (px²) of a boolean grid (cell px), histogram method. */
function largestEmpty(grid, cols, rows, cell) {
  const h = Array(cols).fill(0);
  let best = { area: 0 };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) h[c] = grid[r * cols + c] ? 0 : h[c] + 1;
    const stack = [];
    for (let c = 0; c <= cols; c++) {
      const hc = c === cols ? 0 : h[c];
      let start = c;
      while (stack.length && stack[stack.length - 1][1] >= hc) {
        const [s0, hh] = stack.pop();
        const area = hh * (c - s0);
        if (area > best.area) best = { area, c0: s0, c1: c, r0: r - hh + 1, r1: r + 1 };
        start = s0;
      }
      stack.push([start, hc]);
    }
  }
  return { ...best, area: best.area * cell * cell };
}

/**
 * Composition metrics of one composed (step-end) frame. The parts are
 * regions: the box of each actor group, split by its blocks. Balance takes
 * the worse of the region-area centroid and the content-box centre; the hole
 * is the largest empty rectangle between regions inside the content box.
 */
export function compositionMetrics(p) {
  const atoms = [...p.texts.filter((x) => x.zone === "stage" && x.opacity >= 0.6), ...p.graphics.filter((g) => g.opacity >= 0.6)];
  if (!atoms.length) return null;
  const groups = new Map();
  for (const a of atoms) {
    const k = `${a.unit ?? "_"}::${a.block ?? ""}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(a.box);
    // Reserved rows count only while the derivation sits wholly on stage;
    // parked partly off stage (e.g. before a rise) they are not composition.
    const r = a.math >= 0 ? p.maths?.[a.math]?.reserve : null;
    if (r && r.left >= STAGE.x0 - 1 && r.right <= STAGE.x1 + 1 && r.top >= STAGE.y0 - 1 && r.bottom <= STAGE.y1 + 1) groups.get(k).push(r);
  }
  const regions = [...groups.values()].map((bs) => union(bs)).map((box) => ({ box, w: Math.max(1, (box.right - box.left) * (box.bottom - box.top)) }));
  const W = STAGE.x1 - STAGE.x0;
  const H = STAGE.y1 - STAGE.y0;
  const sw = regions.reduce((a, x) => a + x.w, 0);
  const mx = regions.reduce((a, x) => a + x.w * (x.box.left + x.box.right) / 2, 0) / sw;
  const my = regions.reduce((a, x) => a + x.w * (x.box.top + x.box.bottom) / 2, 0) / sw;
  const u = union(regions.map((r) => r.box));
  const ox = (STAGE.x0 + STAGE.x1) / 2;
  const oy = (STAGE.y0 + STAGE.y1) / 2;
  const pick = (a, b) => (Math.abs(a) >= Math.abs(b) ? a : b);
  const dx = pick((mx - ox) / (W / 2), ((u.left + u.right) / 2 - ox) / (W / 2));
  const dy = pick((my - oy) / (H / 2), ((u.top + u.bottom) / 2 - oy) / (H / 2));
  const cell = 16;
  const cols = Math.max(1, Math.ceil((u.right - u.left) / cell));
  const rows = Math.max(1, Math.ceil((u.bottom - u.top) / cell));
  const grid = new Uint8Array(cols * rows);
  // Parts tied by data-bind (a flow's nodes and arrows) read as one figure:
  // their joint box counts as occupied, so a fork's open wedge is no hole.
  const keys = [...groups.keys()];
  const unitOfKey = keys.map((k) => k.split("::")[0]);
  const parent = keys.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const binds = p.binds || {};
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      if (boundPair(binds, unitOfKey[i], unitOfKey[j])) parent[find(i)] = find(j);
    }
  }
  const clusters = new Map();
  regions.forEach((r, i) => (clusters.get(find(i)) ?? clusters.set(find(i), []).get(find(i))).push(r.box));
  for (const box of [...clusters.values()].map((bs) => union(bs))) {
    const c0 = Math.max(0, Math.floor((box.left - u.left) / cell));
    const c1 = Math.min(cols, Math.ceil((box.right - u.left) / cell));
    const r0 = Math.max(0, Math.floor((box.top - u.top) / cell));
    const r1 = Math.min(rows, Math.ceil((box.bottom - u.top) / cell));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) grid[r * cols + c] = 1;
  }
  const hole = largestEmpty(grid, cols, rows, cell);
  const uArea = (u.right - u.left) * (u.bottom - u.top);
  return {
    dx,
    dy,
    regions: regions.length,
    content: u,
    fill: uArea / (W * H),
    hole: hole.area ? { area: hole.area, ofContent: hole.area / uArea, ofStage: hole.area / (W * H), box: { left: u.left + hole.c0 * cell, right: u.left + hole.c1 * cell, top: u.top + hole.r0 * cell, bottom: u.top + hole.r1 * cell } } : null,
  };
}

/**
 * Composed-frame rules (each step's end - 0.2 s):
 *   balance    the ink-weighted centre of the stage sits far off centre:
 *              > BALANCE.warn of the half-stage (warning), > BALANCE.error (error)
 *   occupancy  a hole inside the content box larger than HOLE.union of it and
 *              HOLE.stage of the stage: the parts do not form one composition (warning)
 *   crowding   two stacked labels from different elements with a vertical gap
 *              < CROWD.error x font size (error) / < CROWD.warn x (warning)
 */
export function compositionFindings(p, t) {
  const out = [];
  if (!p.texts.some((x) => x.zone === "stage") && !p.graphics.length) {
    return [{ severity: "error", code: "composition_empty", t, subject: "stage", message: "no visible stage content on a composed frame" }];
  }
  const m = compositionMetrics(p);
  if (m) {
    const off = Math.max(Math.abs(m.dx), Math.abs(m.dy));
    if (off > BALANCE.warn) {
      const dir = Math.abs(m.dx) >= Math.abs(m.dy) ? (m.dx < 0 ? "left" : "right") : m.dy < 0 ? "top" : "bottom";
      out.push({ severity: off > BALANCE.error ? "error" : "warning", code: "balance", t, subject: `balance-${dir}`, message: `the composition leans ${dir}: its centre of mass is ${Math.round(off * 100)}% of the half-stage off centre (content ${fmtBox(m.content)}); spread or centre it with <en-layout>` });
    }
    if (m.hole && m.hole.ofContent > HOLE.union && m.hole.ofStage > HOLE.stage) {
      out.push({ severity: "warning", code: "occupancy", t, subject: "occupancy", message: `an empty ${Math.round(m.hole.box.right - m.hole.box.left)}x${Math.round(m.hole.box.bottom - m.hole.box.top)} px hole at ${fmtBox(m.hole.box)} takes ${Math.round(m.hole.ofContent * 100)}% of the content box: the parts do not read as one composition` });
    }
  }
  // Crowding: labels stacked on top of each other with too little leading.
  const T = p.texts.filter((x) => x.zone === "stage" && x.opacity >= 0.6 && !x.inMath);
  for (let i = 0; i < T.length; i++) {
    for (let j = i + 1; j < T.length; j++) {
      const A = T[i];
      const B = T[j];
      if (A.owner === B.owner && A.owner) continue;
      const xo = Math.min(A.box.right, B.box.right) - Math.max(A.box.left, B.box.left);
      if (xo <= 0.3 * Math.min(A.box.right - A.box.left, B.box.right - B.box.left)) continue;
      const [U, D] = A.box.top <= B.box.top ? [A, B] : [B, A];
      const gap = D.box.top - U.box.bottom;
      if (gap < 0) continue; // overlap is overlap_text's job
      const size = Math.min(A.size, B.size);
      if (gap < CROWD.warn * size) {
        out.push({ severity: gap < CROWD.error * size ? "error" : "warning", code: "crowding", t, subject: `${U.who}|${U.text}|${D.who}|${D.text}`, message: `"${U.text}" and "${D.text}" are stacked ${Math.round(gap)} px apart (< ${Math.round(CROWD.warn * size)} px at ${Math.round(size)} px type): give the rows more leading` });
      }
    }
  }
  return out;
}

// ------------------------------------------------- actor-group rules -----

/** Signed gap between two boxes: >= 0 apart (Euclidean), < 0 penetration depth. */
export function rectGap(a, b) {
  const gx = Math.max(a.left - b.right, b.left - a.right);
  const gy = Math.max(a.top - b.bottom, b.top - a.bottom);
  if (gx < 0 && gy < 0) return Math.max(gx, gy);
  return Math.hypot(Math.max(gx, 0), Math.max(gy, 0));
}
const parts = (g) => (g.kind === "stroke" ? g.points.map(([x, y]) => ({ left: x - g.radius, right: x + g.radius, top: y - g.radius, bottom: y + g.radius })) : [g.box]);
/** Gap between two atoms (text ink box, filled box, or a sampled stroke). */
export function atomGap(A, B, cap = CLEAR_MIN) {
  const g0 = rectGap(A.box, B.box);
  if (g0 >= cap || (A.kind !== "stroke" && B.kind !== "stroke")) return g0; // box gap is a lower bound for strokes
  let best = Infinity;
  for (const a of parts(A)) for (const b of parts(B)) best = Math.min(best, rectGap(a, b));
  return best;
}
const unionBox = (xs) => ({ left: Math.min(...xs.map((x) => x.box.left)), right: Math.max(...xs.map((x) => x.box.right)), top: Math.min(...xs.map((x) => x.box.top)), bottom: Math.max(...xs.map((x) => x.box.bottom)) });
function closest(As, Bs) {
  let best = { gap: Infinity, a: null, b: null };
  for (const a of As) {
    for (const b of Bs) {
      const g = atomGap(a, b);
      if (g < best.gap) best = { gap: g, a, b };
    }
  }
  return best;
}
/** Declared ties: U binds V directly, or both bind one common group (two arrows on one node). */
const boundPair = (binds, U, V) => (binds[U] || []).includes(V) || (binds[U] || []).some((w) => (binds[V] || []).includes(w));
const label = (x) => (x.text != null ? `${x.who} "${x.text}"` : x.who);

/**
 * Clearance and pass-through between actor groups on one frame.
 * @param {object} p        probeFrame() result
 * @param {number} t        time (s)
 * @param {object} o
 * @param {boolean} o.settled  nothing moves at t (clearance is judged here only)
 * @param {Map} o.takeoff   per-emerge state carried across ascending samples
 */
export function unitFindings(p, t, { settled, takeoff = new Map() }) {
  const out = [];
  const atoms = [...p.texts.filter((x) => x.zone === "stage"), ...p.graphics].filter((a) => a.unit && a.opacity > VISIBLE_MIN);
  const units = new Map();
  for (const a of atoms) (units.get(a.unit) ?? units.set(a.unit, []).get(a.unit)).push(a);
  const ids = [...units.keys()].sort();
  const binds = p.binds || {};
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const U = ids[i];
      const V = ids[j];
      let As = units.get(U);
      let Bs = units.get(V);
      if (rectGap(unionBox(As), unionBox(Bs)) >= CLEAR_MIN) continue;
      // Emerge take-off: atoms growing out of the other group are exempt
      // against it until the first sample at which they have cleared it.
      const exempt = (mine, theirs, me, them) => {
        const flying = mine.filter((a) => a.emerge && a.emerge.src === them && t >= a.emerge.at - 1e-9 && t <= a.emerge.at + a.emerge.dur + 0.05);
        if (!flying.length) return mine;
        const key = `${me}<${them}@${flying[0].emerge.at}`;
        if (takeoff.get(key) !== "clear" && closest(flying, theirs).gap < -OVERLAP_MIN) {
          takeoff.set(key, "flying");
          return mine.filter((a) => !flying.includes(a));
        }
        takeoff.set(key, "clear");
        return mine;
      };
      As = exempt(As, Bs, U, V);
      Bs = exempt(Bs, units.get(U), V, U);
      if (!As.length || !Bs.length) continue;
      const c = closest(As, Bs);
      if (c.gap < -OVERLAP_MIN) {
        out.push({ severity: "error", code: "collision", t, subject: `${U}|${V}`, message: `${U} and ${V} intersect${settled ? "" : " mid-motion"} (${label(c.a)} at ${fmtBox(c.a.box)} vs ${label(c.b)} at ${fmtBox(c.b.box)}, ${Math.round(-c.gap)} px deep): nothing may pass through another visible group` });
      } else if (settled && c.gap < CLEAR_MIN && !boundPair(binds, U, V)) {
        out.push({ severity: "error", code: "clearance", t, subject: `${U}|${V}`, message: `${U} and ${V} are ${Math.round(c.gap)} px apart (< ${CLEAR_MIN} px): ${label(c.a)} at ${fmtBox(c.a.box)} vs ${label(c.b)} at ${fmtBox(c.b.box)}` });
      }
    }
  }
  // Blocks inside one actor group: never intersect, keep BLOCK_GAP apart when settled.
  for (const [U, list] of units) {
    const blocks = new Map();
    for (const a of list) if (a.block) (blocks.get(a.block) ?? blocks.set(a.block, []).get(a.block)).push(a);
    const bids = [...blocks.keys()].sort();
    for (let i = 0; i < bids.length; i++) {
      for (let j = i + 1; j < bids.length; j++) {
        const As = blocks.get(bids[i]);
        const Bs = blocks.get(bids[j]);
        if (rectGap(unionBox(As), unionBox(Bs)) >= BLOCK_GAP) continue;
        const c = closest(As, Bs);
        if (c.gap < -OVERLAP_MIN) {
          out.push({ severity: "error", code: "collision", t, subject: `${U}:${bids[i]}|${bids[j]}`, message: `blocks ${bids[i]} and ${bids[j]} of ${U} intersect${settled ? "" : " mid-motion"} (${label(c.a)} vs ${label(c.b)}, ${Math.round(-c.gap)} px deep)` });
        } else if (settled && c.gap < BLOCK_GAP) {
          out.push({ severity: "error", code: "block_gap", t, subject: `${U}:${bids[i]}|${bids[j]}`, message: `blocks ${bids[i]} and ${bids[j]} of ${U} are ${Math.round(c.gap)} px apart (< ${BLOCK_GAP} px): ${label(c.a)} at ${fmtBox(c.a.box)} vs ${label(c.b)} at ${fmtBox(c.b.box)}` });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------- driver -------

const r3 = (x) => Math.round(x * 1000) / 1000;

/** Times to audit: a 0.25 s grid + beat edges + every motion edge/middle. */
export function auditSamples(scene, motion) {
  const set = new Set([0, scene.duration]);
  for (let t = 0; t <= scene.duration + 1e-9; t += 0.25) set.add(r3(t));
  for (const b of beatWindows(scene)) {
    set.add(r3(b.start));
    set.add(r3(Math.max(b.start, b.end - 0.2)));
  }
  for (const m of motion) {
    set.add(r3((m.start + m.end) / 2));
    set.add(r3(m.end + 0.05));
  }
  for (const t of holdFrames(scene, motion)) set.add(t);
  return [...set].filter((t) => t >= 0 && t <= scene.duration).sort((a, b) => a - b);
}

/** Dense times inside every motion window (every MOTION_STEP s, both ends included). */
export function motionSamples(scene, motion, step = MOTION_STEP) {
  const set = new Set();
  for (const m of motion) {
    if (!(m.end > m.start)) continue;
    const n = Math.max(2, Math.ceil((m.end - m.start) / step));
    for (let k = 0; k <= n; k++) set.add(r3(m.start + ((m.end - m.start) * k) / n));
  }
  return [...set].filter((t) => t >= 0 && t <= scene.duration).sort((a, b) => a - b);
}

/**
 * Audit one built theme.
 * @param {object} o
 * @param {object} o.built   build() result
 * @param {object} o.browser puppeteer browser
 */
export async function auditFilm({ built, browser }) {
  const scene = built.scene;
  const player = await openFilm(browser, built.outFile);
  const comp = await openFilm(browser, path.join(built.compositionDir, "index.html"));
  const findings = [];
  const add = (severity, code, message, t = null, subject = message) => findings.push({ severity, code, t, message, subject });
  try {
    const motion = await player.page.evaluate(`(${collectMotion.toString()})()`);
    const samples = auditSamples(scene, motion);
    const probeSrc = probeFrame.toString();
    let settledCount = 0;
    const ends = new Set(beatWindows(scene).map((b) => r3(Math.max(b.start, b.end - 0.2))));
    const holds = new Set(holdFrames(scene, motion));
    const main = new Set(samples);
    const scan = [...new Set([...samples, ...motionSamples(scene, motion)])].sort((a, b) => a - b);
    const takeoff = new Map();
    let motionCount = 0;
    for (const t of scan) {
      const settled = isSettled(motion, t);
      const p = await player.page.evaluate((tt, src, o) => {
        window.seek(tt);
        return new Function("o", `return (${src})(o)`)(o);
      }, t, probeSrc, { overlap: settled && main.has(t) });
      findings.push(...unitFindings(p, t, { settled, takeoff }));
      if (!main.has(t)) {
        motionCount++;
        continue;
      }
      if (settled) settledCount++;
      findings.push(...frameFindings(p, t, { settled, stepEnd: ends.has(t), composed: ends.has(t) || (settled && holds.has(t)) }));
      if (t === 0) {
        if (!p.texts.length && !p.graphics.length) add("error", "first_frame_empty", "nothing is visible at t = 0", 0);
        else if (!p.texts.some((x) => x.zone === "stage") && !p.graphics.length) add("info", "first_frame_stage_empty", "the stage is empty at t = 0 (HUD, caption and footnote are shown)", 0);
      }
    }

    // Determinism: forward vs reverse order, player vs composition.
    const fwd = await statesAt(player.page, samples);
    const rev = await statesAt(player.page, samples.slice().reverse());
    const cmp = await statesAt(comp.page, samples);
    for (const t of samples) {
      if (fwd[t] !== rev[t]) add("error", "determinism", `seek(${t}) differs when frames are visited in reverse order`, t, "order");
      if (fwd[t] !== cmp[t]) add("error", "determinism", `seek(${t}) differs between the offline player and the HyperFrames composition`, t, "targets");
    }
    const viaEvent = await player.page.evaluate((tt, fn) => {
      window.seek(0);
      window.dispatchEvent(new CustomEvent("hf-seek", { detail: { time: tt } }));
      return new Function(`return (${fn})()`)();
    }, samples[Math.floor(samples.length / 2)], serializeState.toString());
    if (viaEvent !== fwd[samples[Math.floor(samples.length / 2)]]) add("error", "determinism", "hf-seek and window.seek land on different frames", null, "hf-seek");

    // Static stretches: identical frames for >= STATIC_MAX seconds.
    const grid = [];
    for (let t = 0; t <= scene.duration + 1e-9; t += 0.25) grid.push(r3(t));
    // HUD progress dots creep every frame; a viewer still sees a still image.
    const gs = {};
    for (const t of grid) {
      gs[t] = await player.page.evaluate((tt, fn) => {
        window.seek(tt);
        return new Function(`return (${fn})()`)()
          .split("\n")
          .filter((line) => !/^(?:svg\.en-dot|rect\.fill|path\.(?:shape|tick))\|/.test(line))
          .join("\n");
      }, t, serializeState.toString());
    }
    let runStart = 0;
    for (let i = 1; i <= grid.length; i++) {
      if (i === grid.length || gs[grid[i]] !== gs[grid[runStart]]) {
        const len = grid[i - 1] - grid[runStart];
        if (len >= STATIC_MAX - 1e-9) add("warning", "static_segment", `nothing changes from ${grid[runStart]} s to ${grid[i - 1]} s (${len.toFixed(2)} s)`, grid[runStart]);
        runStart = i;
      }
    }

    for (const e of [...player.errors, ...comp.errors]) add("error", "console_error", e);
    findings.push(...(await auditCaptions(built)));
    return summarize(built, findings, samples, settledCount, motionCount);
  } finally {
    await player.page.close();
    await comp.page.close();
  }
}

/** Collapse repeats (same code + subject) into one finding with its times. */
function summarize(built, raw, samples, settledCount, motionCount = 0) {
  const map = new Map();
  for (const f of raw) {
    const k = `${f.severity}|${f.code}|${f.subject}`;
    if (!map.has(k)) map.set(k, { ...f, times: [] });
    if (f.t != null) map.get(k).times.push(f.t);
  }
  const order = { error: 0, warning: 1, info: 2 };
  const findings = [...map.values()].sort((a, b) => order[a.severity] - order[b.severity] || a.code.localeCompare(b.code));
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return { theme: built.theme, title: built.scene.title, duration: built.scene.duration, outFile: built.outFile, findings, counts, samples, settledCount, motionCount };
}

const CHECKS = [
  ["zone_header / zone_stage / zone_footnote / zone_caption", "content stays in its band at every sample"],
  ["caption_lines", "captions are a single line"],
  ["overlap_text", "no two text runs (incl. KaTeX sub/superscripts) overlap in ink, settled frames"],
  ["overlap_graphic", "no text touches marks, bars, strokes or arrows, settled frames"],
  ["type_floor", "rendered text >= 28 px (math scripts >= 24 px), settled frames"],
  ["subject_small", "subject spans >= 50% of stage width or height on every step's end - 0.2 s frame"],
  ["card", "no borders, shadows or filled boxes behind text"],
  ["contrast", "WCAG 2.1 AA: 4.5:1, or 3:1 for large text (>= 24 px), opacity blended"],
  ["determinism", "same frame in any seek order, and player == HyperFrames composition"],
  ["first_frame_empty", "frame 0 shows something"],
  ["static_segment", `no stretch of >= ${STATIC_MAX} s without change`],
  ["console_error", "no page errors"],
  ["caption_mid_word / caption_mid_term / caption_particle", "a caption cut never falls inside a word or protected term (glossary, recurring compound, cue text, quantity, Latin run) or before a particle that binds backward (error)"],
  ["caption_list_split / caption_straddle / caption_weak_break / caption_long", "captions keep a short list together, do not glue a sentence end to the next sentence's head, avoid cuts after forward-binding words, stay near the unit target (warning)"],
  ["clearance", `visible actor groups on the stage keep >= ${CLEAR_MIN} px apart on settled frames (data-bind pairs, and arrows sharing a node, exempt)`],
  ["audio_clipping / audio_silent_line / audio_duration", "narrated films only: no full-scale samples (peak <= -1 dBFS), no silent line, soundtrack within 0.1 s of the film"],
  ["block_gap", `blocks inside one actor group ([data-block], layout areas, primitives, display formulas, images) keep >= ${BLOCK_GAP} px apart on settled frames and never intersect`],
  ["math_markup", "math is typeset with <en-tex> (KaTeX), not HTML sub/sup or Unicode scripts/radicals"],
  ["script_cover", "no glyph (sub/superscripts included) touches a fraction bar or over/underline of its formula"],
  ["formula_gap", `a display formula keeps >= ${FORMULA_GAP} px from figure marks (bars, strokes, images) and >= ${FORMULA_TEXT_GAP} px from other text`],
  ["balance", `step-end frames and every hold >= 1.5 s: ink-weighted centre within ${BALANCE.warn * 100}% of the half-stage of centre (warning), ${BALANCE.error * 100}% (error)`],
  ["occupancy", `step-end frames and holds: no empty hole > ${HOLE.union * 100}% of the content box and > ${HOLE.stage * 100}% of the stage (warning)`],
  ["composition_empty", "the stage has visible content on settled step-end frames and holds"],
  ["crowding", `stacked labels keep a vertical gap >= ${CROWD.warn} x type size (warning), >= ${CROWD.error} x (error)`],
  ["collision", `no visible actor group (opacity > ${VISIBLE_MIN}) passes through another, motion sampled every ${MOTION_STEP} s; emerge exempt only against its data-from source until it first clears it`],
];

/** Markdown report for one or more audited themes. */
export function auditMarkdown(results) {
  const lines = ["# enargeia audit report", ""];
  lines.push(`Generated ${new Date().toISOString()} by \`enargeia audit\`. Build artefacts are not committed.`, "");
  lines.push("| theme | result | errors | warnings | info | samples (settled) | motion probes | duration |", "| :-- | :-- | --: | --: | --: | --: | --: | --: |");
  for (const r of results) {
    lines.push(`| ${r.theme} | ${r.counts.error ? "**FAIL**" : "PASS"} | ${r.counts.error} | ${r.counts.warning} | ${r.counts.info} | ${r.samples.length} (${r.settledCount}) | ${r.motionCount ?? 0} | ${r.duration} s |`);
  }
  lines.push("", "## Checks", "", "| code | rule |", "| :-- | :-- |", ...CHECKS.map(([c, d]) => `| \`${c}\` | ${d} |`));
  for (const r of results) {
    lines.push("", `## ${r.theme}`, "", `Film: \`${r.outFile}\``, "");
    if (!r.findings.length) {
      lines.push("No findings.");
      continue;
    }
    lines.push("| severity | code | finding | at (s) |", "| :-- | :-- | :-- | :-- |");
    for (const f of r.findings) {
      const times = f.times.length ? (f.times.length > 6 ? `${f.times.slice(0, 6).join(", ")} … (${f.times.length})` : f.times.join(", ")) : "—";
      lines.push(`| ${f.severity} | \`${f.code}\` | ${f.message.replace(/\|/g, "\\|")} | ${times} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Write <projectDir>/checks/audit-report.md (+ audit.json); returns the .md path. */
export function writeAuditReport(projectDir, results) {
  const dir = path.resolve(projectDir, "checks");
  mkdirSync(dir, { recursive: true });
  const md = path.join(dir, "audit-report.md");
  writeFileSync(md, auditMarkdown(results), "utf8");
  writeFileSync(path.join(dir, "audit.json"), JSON.stringify(results, null, 2), "utf8");
  return md;
}
