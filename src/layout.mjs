// Layout primitives (MIT): compose a beat from the stage size instead of
// fixed-coordinate columns.
//
//   <en-layout id="main" dir="row" gap="96" sizes="5 7" align="center">
//     <en-area id="photo"> <img …> </en-area>
//     <en-area id="chart" gap="32"> <h2>…</h2> <en-distribution …/> </en-area>
//   </en-layout>
//
// <en-layout> fills a region of the stage (default: the whole stage,
// x 0-1680, y 0-650) and arranges its <en-area> children along `dir`
// (row | column) with `gap` px between them (default 96, at least the audit's
// 48 px clearance). With `sizes` ("5 7", fr units) every area gets a fixed
// share of the main axis, computed here in integer px; without it the areas
// take their content size and the group is centred (`justify`). Areas fill
// the cross axis; `align` places the group on it when areas are smaller.
//
// <en-area> is an audit actor group (data-actor) and lays its own children
// out as a column: `gap` (default 32, the audit's block gap), `align`
// (start | center | end: horizontal placement, default center), `valign`
// (start | center | end, default center). `stack` overlays the children in
// one spot (a swap: logits that turn into a chart). Every direct child is a
// block for the audit's block_gap / collision rules. A nested <en-layout>
// inside an area defaults to the area's size. Primitives inside a sized area
// (<en-distribution>, <en-flow>) get width/height from the area when the
// author leaves them out. data-* on <en-layout>/<en-area> pass through, so
// an area can still fade, track or emerge as one actor.
import { parseAttrs } from "./primitives.mjs";

export const STAGE_W = 1680;
export const STAGE_H = 650;
export const LAYOUT_GAP = 96;
export const AREA_GAP = 32;
const DIST_CHROME = 100; // value labels above + axis labels below an <en-distribution>
const DIAL_H = 122; // the optional parameter dial under it

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const escSq = (s) => String(s).replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;");

/** Top-level <tag …>…</tag> elements of html, matching nested tags of the same name. */
export function topElements(html, tag) {
  const re = new RegExp(`<(/?)${tag}(?=[\\s>/])([^>]*)>`, "g");
  const out = [];
  let depth = 0;
  let open = null;
  for (let m; (m = re.exec(html)); ) {
    const closing = m[1] === "/";
    const selfClosing = !closing && /\/\s*$/.test(m[2]);
    if (!closing) {
      if (depth === 0) open = { start: m.index, attrs: m[2].replace(/\/\s*$/, ""), bodyStart: re.lastIndex };
      if (selfClosing) {
        if (depth === 0) out.push({ ...open, body: "", end: re.lastIndex });
        continue;
      }
      depth++;
    } else {
      if (depth === 0) throw new Error(`stray </${tag}>`);
      depth--;
      if (depth === 0) out.push({ ...open, body: html.slice(open.bodyStart, m.index), end: re.lastIndex });
    }
  }
  if (depth !== 0) throw new Error(`<${tag}> is not closed`);
  return out;
}

function num(a, name, dflt, where) {
  if (a[name] == null || a[name] === "") return dflt;
  const v = Number(a[name]);
  if (!Number.isFinite(v)) throw new Error(`${where}: ${name}="${a[name]}" is not a number`);
  return v;
}
function oneOf(a, name, allowed, dflt, where) {
  const v = a[name] ?? dflt;
  if (!allowed.includes(v)) throw new Error(`${where}: ${name}="${v}" must be ${allowed.join(" | ")}`);
  return v;
}
const FLEX = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", around: "space-around", evenly: "space-evenly", stretch: "stretch" };

/** data-*, class and style pass-through from an authored tag. */
function passAttrs(a, cls, style) {
  const parts = [];
  if (a.id) parts.push(`id="${esc(a.id)}"`);
  parts.push(`class="${cls}${a.class ? ` ${esc(a.class)}` : ""}"`);
  const st = [style, a.style].filter(Boolean).join("; ");
  if (st) parts.push(`style="${esc(st)}"`);
  for (const [k, v] of Object.entries(a)) {
    if (k.startsWith("data-") || k.startsWith("aria-") || k === "role") parts.push(`${k}=${v.includes('"') ? `'${escSq(v)}'` : `"${esc(v)}"`}`);
  }
  return parts;
}

/** Give primitives inside a sized area the area's size when the author left it out. */
function sizePrimitives(body, w, h) {
  if (w == null || h == null) return body;
  const fill = (tag, attrs) => {
    const a = parseAttrs(attrs);
    let add = "";
    if (a.width == null) add += ` width="${Math.max(120, Math.floor(w))}"`;
    if (a.height == null) {
      const chrome = tag === "en-distribution" ? DIST_CHROME + (a.param != null ? DIAL_H : 0) : 0;
      add += ` height="${Math.max(80, Math.floor(h - chrome))}"`;
    }
    return add;
  };
  // Only primitives that are not inside a nested layout (those get their own area's size).
  let out = "";
  let last = 0;
  for (const nested of topElements(body, "en-layout")) {
    out += body.slice(last, nested.start).replace(/<(en-distribution|en-flow)(\s[^>]*?)?(\/?)>/g, (m, tag, attrs = "", sc) => `<${tag}${attrs}${fill(tag, attrs)}${sc}>`);
    out += body.slice(nested.start, nested.end);
    last = nested.end;
  }
  out += body.slice(last).replace(/<(en-distribution|en-flow)(\s[^>]*?)?(\/?)>/g, (m, tag, attrs = "", sc) => `<${tag}${attrs}${fill(tag, attrs)}${sc}>`);
  return out;
}

/**
 * Expand one <en-layout>.
 * @param {object} a       attributes
 * @param {string} body    inner HTML
 * @param {{w?: number, h?: number, nested?: boolean}} box  parent size when nested
 */
export function layout(a, body, box = {}) {
  const where = `<en-layout${a.id ? ` id="${a.id}"` : ""}>`;
  const dir = oneOf(a, "dir", ["row", "column"], "row", where);
  const gap = num(a, "gap", LAYOUT_GAP, where);
  const W = num(a, "w", box.nested ? box.w : STAGE_W, where);
  const H = num(a, "h", box.nested ? box.h : STAGE_H, where);
  if (W == null || H == null) throw new Error(`${where}: a layout nested in an area without sizes needs w and h`);
  const x = num(a, "x", 0, where);
  const y = num(a, "y", 0, where);
  if (!box.nested && (x < 0 || y < 0 || x + W > STAGE_W + 0.5 || y + H > STAGE_H + 0.5)) {
    throw new Error(`${where}: x ${x} y ${y} w ${W} h ${H} leaves the stage (${STAGE_W}x${STAGE_H})`);
  }
  const justify = oneOf(a, "justify", ["center", "start", "end", "between", "around", "evenly"], "center", where);
  // stretch: areas fill the cross axis and centre their own content;
  // top: area tops line up (shared headings) and the group is centred.
  const align = oneOf(a, "align", ["center", "start", "end", "stretch", "top"], "stretch", where);
  const topLine = align === "top";
  const areas = topElements(body, "en-area");
  if (!areas.length) throw new Error(`${where} needs at least one <en-area>`);
  const stray = areas.reduce((s, ar, i) => s + body.slice(i ? areas[i - 1].end : 0, ar.start), "") + body.slice(areas.at(-1).end);
  if (stray.replace(/<!--[\s\S]*?-->/g, "").trim()) throw new Error(`${where}: put content inside <en-area> children, not directly in the layout`);

  const main = dir === "row" ? W : H;
  let sizes = null;
  if (a.sizes != null) {
    sizes = a.sizes.trim().split(/[\s,]+/).map(Number);
    if (sizes.length !== areas.length || sizes.some((v) => !(v > 0))) throw new Error(`${where}: sizes="${a.sizes}" needs one positive number per <en-area> (${areas.length})`);
  }
  const free = main - gap * (areas.length - 1);
  if (free <= 0) throw new Error(`${where}: gap ${gap} leaves no room for ${areas.length} areas`);
  const total = sizes ? sizes.reduce((s, v) => s + v, 0) : 0;
  // Integer px shares; the remainder goes to the last area so the sum is exact.
  const px = sizes ? sizes.map((v) => Math.floor((free * v) / total)) : null;
  if (px) px[px.length - 1] += free - px.reduce((s, v) => s + v, 0);

  const children = areas.map((ar, i) => {
    const aa = parseAttrs(ar.attrs);
    const w2 = `${where} area ${aa.id ? `#${aa.id}` : i + 1}`;
    const agap = num(aa, "gap", AREA_GAP, w2);
    const halign = oneOf(aa, "align", ["start", "center", "end", "stretch"], "center", w2);
    const valign = oneOf(aa, "valign", ["start", "center", "end"], "center", w2);
    const stack = "stack" in aa;
    const aw = px ? (dir === "row" ? px[i] : W) : null;
    const ah = px ? (dir === "row" ? H : px[i]) : null;
    if (topLine && !px) throw new Error(`${where}: align="top" needs sizes`);
    const style = [
      px ? (dir === "row" ? `flex:0 0 ${px[i]}px;width:${px[i]}px;${topLine ? `max-height:${H}px` : `height:${H}px`}` : `flex:0 0 ${px[i]}px;height:${px[i]}px;${topLine ? `max-width:${W}px` : `width:${W}px`}`) : dir === "row" ? `flex:0 1 auto;max-height:${H}px` : `flex:0 1 auto;max-width:${W}px`,
      stack ? "display:grid;place-items:" + `${valign === "center" ? "center" : valign} ${halign === "center" ? "center" : halign}` : `display:flex;flex-direction:column;gap:${agap}px;align-items:${FLEX[halign]};justify-content:${FLEX[valign]}`,
    ].join(";");
    const inner = expandLayouts(sizePrimitives(ar.body, aw, ah), { w: aw ?? undefined, h: ah ?? undefined, nested: true });
    const attrs = passAttrs(aa, `en-area${stack ? " en-stack" : ""}`, style);
    if (!("data-actor" in aa)) attrs.push("data-actor");
    if (aa.at != null && !("data-in" in aa)) attrs.push(`data-in="fade" data-at="${num(aa, "at", 0, w2)}" data-dur="${num(aa, "dur", 0.4, w2)}"`);
    return `<div ${attrs.join(" ")}>${inner}</div>`;
  });
  const style = [
    box.nested ? `position:relative;width:${W}px;height:${H}px;flex:0 0 auto` : `left:${x}px;top:${y}px;width:${W}px;height:${H}px`,
    topLine
      ? `display:flex;flex-direction:${dir};flex-wrap:wrap;column-gap:${gap}px;row-gap:${gap}px;justify-content:${FLEX[justify]};align-items:flex-start;align-content:center`
      : `display:flex;flex-direction:${dir};gap:${gap}px;justify-content:${FLEX[justify]};align-items:${FLEX[align]}`,
  ].join(";");
  const attrs = passAttrs(a, "en-layout", style);
  if (!box.nested && !("data-in" in a)) attrs.push('data-in="none"');
  if ("recenter" in a) {
    // Keep the visible group centred while areas arrive: before each reveal
    // (area at=…), slide the whole layout so the areas shown so far sit on
    // the layout's centre line, then let the new area fade in.
    if (!px) throw new Error(`${where}: recenter needs sizes so the build knows where each area sits`);
    if ("data-track" in a) throw new Error(`${where}: recenter writes data-track itself`);
    const shift = num(a, "shift-dur", 0.6, where);
    const reveal = areas.map((ar, i) => {
      const aa = parseAttrs(ar.attrs);
      const at = aa.at != null ? num(aa, "at", 0, `${where} area ${i + 1}`) : aa["data-at"] != null && aa["data-in"] ? Number(aa["data-at"]) : 0;
      return { i, at };
    });
    const starts = px.map((_, i) => px.slice(0, i).reduce((s, v) => s + v, 0) + gap * i);
    const axis = dir === "row" ? "x" : "y";
    const times = [...new Set(reveal.map((r) => r.at))].sort((p, q) => p - q);
    const offsetAt = (t) => {
      const vis = reveal.filter((r) => r.at <= t + 1e-9).map((r) => r.i);
      if (!vis.length) return 0;
      const lo = Math.min(...vis.map((i) => starts[i]));
      const hi = Math.max(...vis.map((i) => starts[i] + px[i]));
      return Math.round(main / 2 - (lo + hi) / 2);
    };
    // Reveals closer than one slide apart share a slide, aimed at their union.
    const clusters = [];
    for (const t of times) {
      const c = clusters[clusters.length - 1];
      if (c && t - c.first < shift + 1e-9) c.last = t;
      else clusters.push({ first: t, last: t });
    }
    const keys = [{ at: 0, dur: 0, to: { [axis]: offsetAt(clusters[0].last) } }];
    for (const c of clusters.slice(1)) {
      const prev = keys[keys.length - 1];
      const from = Math.max(prev.at + prev.dur, c.first - shift);
      keys.push({ at: Math.round(from * 1000) / 1000, dur: Math.round((c.first - from) * 1000) / 1000, to: { [axis]: offsetAt(c.last) } });
    }
    attrs.push(`data-track='${escSq(JSON.stringify(keys))}'`);
  }
  return `<div ${attrs.join(" ")}>${children.join("\n")}</div>`;
}

/** Expand every (outermost) <en-layout> in a scene fragment; nested ones expand inside their area. */
export function expandLayouts(html, box = {}) {
  const tops = topElements(html, "en-layout");
  if (!tops.length) return html;
  let out = "";
  let last = 0;
  for (const el of tops) {
    out += html.slice(last, el.start) + layout(parseAttrs(el.attrs), el.body, box);
    last = el.end;
  }
  return out + html.slice(last);
}
