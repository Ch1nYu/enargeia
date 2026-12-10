// Core visual primitives, expanded at build time from custom elements in
// scene.html into plain HTML/SVG that film.js animates via data-* attributes.
// Every coordinate is computed here (integer pixels on a strict grid), so the
// runtime only interpolates numbers: seek(t) stays a pure function of t.
//
//   <en-derivation>  =-aligned KaTeX lines: wipe in, step back, highlight
//   <en-unit-grid>   dot matrix / waffle bar with group colours and counters
//   <en-distribution> bar chart that morphs between states (+ parameter dial)
//   <en-flow>        nodes and arrows: causal left-to-right reveal, dim
//
// Authoring reference: docs/PRIMITIVES.md
import { decodeEntities, renderTex } from "./math.mjs";

export const PRIMITIVES = ["en-derivation", "en-unit-grid", "en-distribution", "en-flow"];

// ------------------------------------------------------------ helpers ---

/** Parse an attribute string: name="v" | name='v' | bare name. */
export function parseAttrs(str = "") {
  const out = {};
  const re = /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(str))) out[m[1]] = m[2] ?? m[3] ?? m[4] ?? "";
  return out;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const escSq = (s) => String(s).replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;");
const r3 = (x) => Math.round(x * 1000) / 1000;
const json = (v) => `'${escSq(JSON.stringify(v))}'`;

function num(a, name, dflt, where) {
  if (a[name] == null || a[name] === "") return dflt;
  const v = Number(a[name]);
  if (!Number.isFinite(v)) throw new Error(`${where}: ${name}="${a[name]}" is not a number`);
  return v;
}
function jsonAttr(a, name, dflt, where) {
  if (a[name] == null) return dflt;
  try {
    return JSON.parse(a[name].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"));
  } catch (err) {
    throw new Error(`${where}: ${name} is not valid JSON (${err.message})`);
  }
}

/** Attributes copied from the custom element onto the generated root. */
function passThrough(a, extraClass, extraStyle = "", entry = 'data-in="none"') {
  const parts = [];
  if (a.id) parts.push(`id="${esc(a.id)}"`);
  parts.push(`class="en-prim ${extraClass}${a.class ? ` ${esc(a.class)}` : ""}"`);
  const style = [a.style, extraStyle].filter(Boolean).join("; ");
  if (style) parts.push(`style="${esc(style)}"`);
  for (const [k, v] of Object.entries(a)) {
    if (k.startsWith("data-")) parts.push(`${k}=${v.includes('"') ? `'${escSq(v)}'` : `"${esc(v)}"`}`);
  }
  if (!("data-in" in a)) parts.push(entry);
  return parts.join(" ");
}

/** Find <tag attrs>body</tag> (no nesting of the same tag). */
function eachElement(html, tag, fn) {
  const re = new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`, "g");
  return html.replace(re, (_, attrs = "", body = "") => fn(parseAttrs(attrs), body));
}
function children(body, tag) {
  const out = [];
  eachElement(body, tag, (a, inner) => {
    out.push({ a, inner: inner.trim() });
    return "";
  });
  return out;
}

// --------------------------------------------------------- derivation ---

/**
 * <en-derivation at="3" step="1.2" dur="0.8" dim="auto">
 *   <en-line>\mathrm{Gini} &= 1 - \sum_i p_i^2</en-line>
 *   <en-line at="5.9">&= 1 - (\sema{0.7}^2 + \semb{0.3}^2)</en-line>
 *   <en-line>&= \hl{0.42}</en-line>
 * </en-derivation>
 * Each line is split at its first & into a right-aligned left side and a
 * left-aligned right side, rendered as two KaTeX spans in a CSS subgrid, so
 * every "=" sits on the same x. Lines wipe in left to right; a line steps
 * back to soft ink when the next one arrives; \hl{} runs its highlighter
 * after the line lands.
 */
export function derivation(a, body) {
  a = withId(a, "deriv", body);
  const where = `<en-derivation${a.id ? ` id="${a.id}"` : ""}>`;
  const lines = children(body, "en-line");
  if (!lines.length) throw new Error(`${where} needs at least one <en-line>`);
  const at0 = num(a, "at", 0, where);
  const step = num(a, "step", 1.2, where);
  const dur = num(a, "dur", 0.8, where);
  const dimAuto = (a.dim ?? "auto") !== "none";
  const times = [];
  lines.forEach((l, i) => {
    times.push(num(l.a, "at", i === 0 ? at0 : times[i - 1] + step, `${where} line ${i + 1}`));
    if (i > 0 && times[i] < times[i - 1]) throw new Error(`${where}: line ${i + 1} starts before line ${i}`);
  });
  const rows = lines.map((l, i) => {
    const w = `${where} line ${i + 1}`;
    const tex = decodeEntities(l.inner);
    const amp = tex.indexOf("&");
    const lhs = amp >= 0 ? tex.slice(0, amp) : "";
    const rhs = amp >= 0 ? tex.slice(amp + 1) : tex;
    const ldur = num(l.a, "dur", dur, w);
    const attrs = [`id="${esc(a.id)}-l${i + 1}"`, `class="en-drow${l.a.class ? ` ${esc(l.a.class)}` : ""}"`, `data-in="${esc(l.a.in ?? "wipe")}"`, `data-at="${times[i]}"`, `data-dur="${ldur}"`];
    const dimAt = l.a["dim-at"] != null ? num(l.a, "dim-at", null, w) : dimAuto && i + 1 < lines.length ? times[i + 1] : null;
    if (dimAt != null) attrs.push(`data-dim-at="${dimAt}"`);
    if (/\\hl\b/.test(tex) || l.a["hl-at"] != null) {
      attrs.push(`data-hl-at="${num(l.a, "hl-at", r3(times[i] + ldur + 0.15), w)}"`, `data-hl-dur="${num(l.a, "hl-dur", 0.5, w)}"`);
    }
    // amsmath's trick: {} keeps "=" a binary relation with its spacing.
    const left = lhs.trim() ? renderTex(`${lhs}{}`) : "";
    const right = renderTex(amp >= 0 ? `{}${rhs}` : rhs);
    return `<div ${attrs.join(" ")}><span class="en-dl">${left}</span><span class="en-dr">${right}</span></div>`;
  });
  const label = lines.map((l) => decodeEntities(l.inner).replace(/&/g, "")).join(" ; ");
  return `<div ${passThrough(a, "en-derivation")} role="img" aria-label="${esc(label)}">\n${rows.join("\n")}\n</div>`;
}

// ---------------------------------------------------------- unit grid ---

/**
 * <en-unit-grid cols="10" cell="56" gap="16" shape="dot|square"
 *   groups='[{"n":7,"cls":"sem-a","label":"紅"},{"n":3,"cls":"sem-b","label":"藍"}]'
 *   at="0.2" stagger="0.06" cell-dur="0.45" in="rise|fade|emerge" from="#src"
 *   unit="1 格 = 1 顆" legend="below|none" break="none|group" count="static|up">
 * Cells sit on an exact integer grid (no jitter), coloured by group. Group
 * counts show their final value (count="static", the default: a handful of
 * dots never "counts 1 to 7"); count="up" opts in to a counter that runs
 * while the cells arrive (useful for big waffles). "emerge" grows every cell
 * out of `from` (default: the grid's own centre).
 */
export function unitGrid(a) {
  a = withId(a, "grid", JSON.stringify(a));
  const where = `<en-unit-grid${a.id ? ` id="${a.id}"` : ""}>`;
  const groups = jsonAttr(a, "groups", null, where);
  if (!Array.isArray(groups) || !groups.length) throw new Error(`${where} needs groups='[{"n":…,"cls":…}]'`);
  const cols = num(a, "cols", 10, where);
  const cell = num(a, "cell", 56, where);
  const gap = num(a, "gap", 16, where);
  const at = num(a, "at", 0, where);
  const stagger = num(a, "stagger", 0.05, where);
  const cellDur = num(a, "cell-dur", 0.45, where);
  const kind = a.in ?? "rise";
  const shape = a.shape === "square" ? "square" : "dot";
  const breakGroups = a.break === "group";
  const countMode = a.count ?? "static";
  if (countMode !== "static" && countMode !== "up") throw new Error(`${where}: count must be "static" or "up"`);
  if (!Number.isInteger(cols) || cols < 1) throw new Error(`${where}: cols must be a positive integer`);
  const pitch = cell + gap;
  const cells = [];
  let idx = 0;
  let row = 0;
  let col = 0;
  groups.forEach((g, gi) => {
    if (!Number.isInteger(g.n) || g.n < 0) throw new Error(`${where}: groups[${gi}].n must be a non-negative integer`);
    if (breakGroups && gi > 0 && col !== 0) {
      row++;
      col = 0;
    }
    for (let k = 0; k < g.n; k++) {
      cells.push({ gi, x: col * pitch, y: row * pitch, t: r3(at + idx * stagger) });
      idx++;
      col++;
      if (col === cols) {
        col = 0;
        row++;
      }
    }
  });
  const rows = Math.max(1, Math.ceil(cells.length ? (cells[cells.length - 1].y / pitch) + 1 : 1));
  const usedCols = Math.min(cols, Math.max(...cells.map((c) => c.x / pitch + 1), 1));
  const w = usedCols * pitch - gap;
  const h = rows * pitch - gap;
  const id = a.id;
  const from = kind === "emerge" ? a.from || `#${id}-origin` : null;
  const cellHtml = cells
    .map((c, k) => {
      const g = groups[c.gi];
      const attrs = [
        `id="${esc(id)}-c${k + 1}"`,
        `class="en-cell en-cell--${shape} ${esc(g.cls ?? "sem-a")}"`,
        `style="left:${c.x}px;top:${c.y}px;width:${cell}px;height:${cell}px"`,
        `data-in="${esc(kind)}"`,
        `data-at="${c.t}"`,
        `data-dur="${cellDur}"`,
      ];
      if (from) attrs.push(`data-from="${esc(from)}"`);
      return `<span ${attrs.join(" ")}></span>`;
    })
    .join("");
  const origin = kind === "emerge" && !a.from ? `<span class="en-anchor" id="${esc(id)}-origin" style="left:${Math.round(w / 2)}px;top:${Math.round(h / 2)}px"></span>` : "";

  let legend = "";
  if ((a.legend ?? "below") !== "none") {
    // One row: each count sits centred under its own group. Otherwise a
    // centred legend line. Counts are static unless count="up".
    const oneRow = rows === 1;
    let first = 0;
    const items = groups.map((g, gi) => {
      const t0 = r3(at + first * stagger);
      const t1 = r3(stagger * Math.max(0, g.n - 1) + cellDur);
      const span = cells.filter((c) => c.gi === gi);
      first += g.n;
      const counter =
        countMode === "up"
          ? `<span class="en-num" data-num=${json({ from: 0, decimals: 0, keys: [{ at: t0, dur: t1, to: g.n }] })}>${g.n}</span>`
          : `<span class="en-num">${g.n}</span>`;
      const pos = oneRow && span.length ? ` style="left:${Math.round((span[0].x + span[span.length - 1].x + cell) / 2) - 150}px;width:300px"` : "";
      return `<span class="label en-legend-item ${esc(g.cls ?? "")}"${pos}>${counter}${g.label ? ` ${esc(g.label)}` : ""}</span>`;
    });
    if (a.unit) items.push(`<span class="label en-legend-unit"><span class="en-key en-cell--${shape} ${esc(groups[0].cls ?? "")}"></span>${esc(a.unit)}</span>`);
    const out = a["legend-out"] != null ? ` data-out="${num(a, "legend-out", 0, where)}"` : "";
    legend = `<div id="${esc(id)}-legend" class="en-legend${oneRow ? " en-legend--under" : ""}" data-in="fade" data-at="${r3(at)}" data-dur="0.4"${out}>${items.join("")}</div>`;
  }
  return `<div ${passThrough({ ...a, id }, "en-unit-grid", `width:${w}px`)}>
<div class="en-cells" style="width:${w}px;height:${h}px">${origin}${cellHtml}</div>
${legend}
</div>`;
}

/** Give a primitive a stable id (from its source) when the author did not. */
function withId(a, prefix, src) {
  return a.id ? a : { ...a, id: `${prefix}-${(hash(src) >>> 0).toString(36)}` };
}

function hash(s) {
  let h = 0;
  for (const c of s) h = (Math.imul(h, 31) + c.codePointAt(0)) | 0;
  return h;
}

// ------------------------------------------------------- distribution ---

/**
 * <en-distribution width="1100" height="360" max="1" decimals="2"
 *   labels='["A","B","C","D"]' classes='["sem-a","sem-b","sem-b","sem-b"]'
 *   states='[[0.58,0.21,0.13,0.08],[0.83,0.11,0.04,0.02]]' at='[0.4, 3.2]' dur="0.9"
 *   param='{"name":"T","values":[1,0.5],"min":0.25,"max":2,"ticks":[0.25,0.5,1,2],"decimals":1}'>
 * Bars grow in at at[0], then morph (height + value label + counter) to each
 * later state at at[k]. The optional dial shows the parameter driving it.
 */
export function distribution(a) {
  a = withId(a, "dist", JSON.stringify(a));
  const where = `<en-distribution${a.id ? ` id="${a.id}"` : ""}>`;
  const states = jsonAttr(a, "states", null, where);
  const labels = jsonAttr(a, "labels", [], where);
  if (!Array.isArray(states) || !states.length || !Array.isArray(states[0])) throw new Error(`${where} needs states='[[…],[…]]'`);
  const n = states[0].length;
  if (states.some((s) => s.length !== n || s.some((v) => typeof v !== "number" || !(v >= 0)))) {
    throw new Error(`${where}: every state needs ${n} non-negative numbers`);
  }
  const times = jsonAttr(a, "at", states.map((_, i) => i * 2), where);
  if (!Array.isArray(times) || times.length !== states.length) throw new Error(`${where}: at must list one time per state`);
  const classes = jsonAttr(a, "classes", Array(n).fill("accent"), where);
  const W = num(a, "width", 1100, where);
  const H = num(a, "height", 360, where);
  const dur = num(a, "dur", 0.9, where);
  const decimals = num(a, "decimals", 2, where);
  const max = num(a, "max", Math.max(...states.flat()), where);
  // count="swap": value labels change in one step when a morph lands (no
  // running counter); suffix: unit after each value ("%").
  const count = a.count ?? "smooth";
  if (!["smooth", "swap"].includes(count)) throw new Error(`${where}: count="${count}" must be smooth | swap`);
  const swap = count === "swap";
  const suffix = a.suffix ?? "";
  const slot = W / n;
  const barW = Math.round(Math.min(slot * 0.56, 160));
  const valueH = 44;
  const top = valueH; // room for the value label above the tallest bar
  const baseY = top + H;
  const px = (v) => Math.round((v / max) * H);
  const bars = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(slot * i + (slot - barW) / 2);
    const h0 = px(states[0][i]);
    const track = states.slice(1).map((s, k) => ({ at: times[k + 1], dur, to: { sy: r3(px(s[i]) / H) } }));
    bars.push(
      `<span id="${esc(a.id)}-bar${i + 1}" class="en-bar ${esc(classes[i] ?? "accent")}" style="left:${x}px;top:${top}px;width:${barW}px;height:${H}px" data-in="grow" data-sy="${r3(h0 / H)}" data-at="${times[0]}" data-dur="${dur}"${track.length ? ` data-track=${json(track)}` : ""}></span>`,
    );
    const ytrack = states.slice(1).map((s, k) => ({ at: times[k + 1], dur, to: { y: h0 - px(s[i]) } }));
    const keys = swap
      ? [{ at: times[0], dur: 0, to: states[0][i] }, ...states.slice(1).map((s, k) => ({ at: r3(times[k + 1] + dur), dur: 0, to: s[i] }))]
      : [{ at: times[0], dur, to: states[0][i] }, ...states.slice(1).map((s, k) => ({ at: times[k + 1], dur, to: s[i] }))];
    bars.push(
      `<span id="${esc(a.id)}-val${i + 1}" class="label en-bar-value" style="left:${Math.round(slot * i)}px;top:${top + H - h0 - valueH}px;width:${Math.round(slot)}px;height:${valueH}px" data-in="fade" data-at="${times[0]}" data-dur="${dur}"${ytrack.length ? ` data-track=${json(ytrack)}` : ""}><span class="en-num" data-num=${json({ from: swap ? states[0][i] : 0, decimals, keys })}>${states[states.length - 1][i].toFixed(decimals)}</span>${esc(suffix)}</span>`,
    );
    if (labels[i] != null) {
      bars.push(`<span class="label en-bar-label" style="left:${Math.round(slot * i)}px;top:${baseY + 12}px;width:${Math.round(slot)}px">${esc(labels[i])}</span>`);
    }
  }
  const axis = `<span class="en-axis" style="left:0;top:${baseY}px;width:${W}px"></span>`;
  let height = baseY + 12 + 44;

  let dial = "";
  const param = jsonAttr(a, "param", null, where);
  if (param) {
    const vals = param.values ?? [];
    if (vals.length !== states.length) throw new Error(`${where}: param.values must list one value per state`);
    const lo = param.min ?? Math.min(...vals);
    const hi = param.max ?? Math.max(...vals);
    const log = param.scale === "log";
    const DW = Math.min(W, num(a, "dial-width", 640, where));
    const map = (v) => Math.round(log ? (Math.log(v / lo) / Math.log(hi / lo)) * DW : ((v - lo) / (hi - lo)) * DW);
    const dx = Math.round((W - DW) / 2);
    const dy = height + 36;
    const knob = 28;
    const pd = param.decimals ?? 1;
    const ticks = (param.ticks ?? [lo, hi])
      .map((v) => `<span class="en-tick" style="left:${dx + map(v)}px;top:${dy - 8}px"></span><span class="en-tick-label" style="left:${dx + map(v) - 50}px;top:${dy + 18}px">${esc(String(v))}</span>`)
      .join("");
    const ktrack = vals.slice(1).map((v, k) => ({ at: times[k + 1], dur, to: { x: map(v) - map(vals[0]) } }));
    const nkeys = vals.map((v, k) => ({ at: k && swap ? r3(times[k] + dur) : times[k], dur: k === 0 || swap ? 0 : dur, to: v }));
    const name = renderTex(param.name ?? "T", { display: false });
    dial = `<span class="en-dial-track" style="left:${dx}px;top:${dy}px;width:${DW}px"></span>${ticks}<span id="${esc(a.id)}-knob" class="en-knob" style="left:${dx + map(vals[0]) - knob / 2}px;top:${dy - knob / 2 + 1}px;width:${knob}px;height:${knob}px" data-in="fade" data-at="${times[0]}" data-dur="${dur}"${ktrack.length ? ` data-track=${json(ktrack)}` : ""}></span><span class="label en-dial-value" style="left:${dx + DW + 40}px;top:${dy - 24}px"><span class="en-tex">${name}</span> = <span class="en-num" data-num=${json({ from: vals[0], decimals: pd, keys: nkeys })}>${Number(vals[vals.length - 1]).toFixed(pd)}</span></span>`;
    height = dy + 18 + 40;
  }
  // Axis, ticks and labels fade in just before the bars grow.
  const entry = `data-in="fade" data-at="${r3(Math.max(0, times[0] - 0.3))}" data-dur="0.4"`;
  return `<div ${passThrough(a, "en-distribution", `width:${W}px;height:${height}px`, entry)}>
${axis}${bars.join("")}${dial}
</div>`;
}

// --------------------------------------------------------------- flow ---

/**
 * <en-flow width="1500" height="460" at="0.4" node-dur="0.4" edge-dur="0.4">
 *   <en-node id="n1" x="0" y="180" w="220" h="70">Input</en-node>
 *   <en-node id="n2" x="420" y="60" w="220" h="70" cls="sem-a">Left</en-node>
 *   <en-edge from="n1" to="n2" dim-at="4"/>
 * </en-flow>
 * Nodes are text, never boxes. Edges are SVG strokes computed from the node
 * boxes (side to side, with a gap) and drawn with stroke-dashoffset from the
 * source end to the target end.
 *
 * Default timing is causal (topological): a node with no incoming edge
 * appears at the flow's `at`; an edge starts drawing when its source node
 * has landed; a node appears when its last incoming arrow has arrived. So a
 * chain reads strictly left to right (node, arrow, node, ...), and a fork
 * draws all its branches together, then shows the branch nodes together.
 * Nodes fade in place with a small lift (in="rise"); they never fly across
 * their own arrow. Explicit at= on a node or edge still wins. dim-at steps a
 * node back to soft ink and fades an edge to make room for the next idea.
 */
export function flow(a, body) {
  a = withId(a, "flow", body);
  const where = `<en-flow${a.id ? ` id="${a.id}"` : ""}>`;
  const W = num(a, "width", 1500, where);
  const H = num(a, "height", 460, where);
  const GAP = num(a, "gap", 14, where);
  const at0 = num(a, "at", 0, where);
  const nodeDur = num(a, "node-dur", 0.4, where);
  const edgeDur = num(a, "edge-dur", 0.4, where);
  const nodes = new Map();
  for (const { a: na, inner } of children(body, "en-node")) {
    if (!na.id) throw new Error(`${where}: every <en-node> needs an id`);
    if (nodes.has(na.id)) throw new Error(`${where}: duplicate node id "${na.id}"`);
    const w = `${where} node ${na.id}`;
    nodes.set(na.id, {
      a: na,
      inner,
      x: num(na, "x", 0, w),
      y: num(na, "y", 0, w),
      w: num(na, "w", estimateWidth(inner, num(a, "font", 40, where)), w),
      h: num(na, "h", 64, w),
    });
  }
  const edges = children(body, "en-edge");
  for (const { a: ea } of edges) {
    if (!nodes.has(ea.from) || !nodes.has(ea.to)) throw new Error(`${where} edge ${ea.from}->${ea.to}: unknown node`);
  }
  // Causal timing (see above): resolved by depth-first search over the
  // incoming edges, so it follows the graph, not the source order.
  const incoming = new Map([...nodes.keys()].map((id) => [id, []]));
  edges.forEach((e, k) => incoming.get(e.a.to).push(k));
  const nodeTime = new Map();
  const edgeTime = new Map();
  const visiting = new Set();
  const nodeAt = (id) => {
    if (nodeTime.has(id)) return nodeTime.get(id);
    const na = nodes.get(id).a;
    const w = `${where} node ${id}`;
    let t;
    if (na.at != null && na.at !== "") t = num(na, "at", 0, w);
    else {
      if (visiting.has(id)) throw new Error(`${where}: edges form a cycle through node "${id}"; give one node an explicit at=`);
      visiting.add(id);
      const arrivals = incoming.get(id).map((k) => edgeAt(k) + edgeDurOf(k));
      visiting.delete(id);
      t = arrivals.length ? r3(Math.max(...arrivals)) : at0;
    }
    nodeTime.set(id, t);
    return t;
  };
  const nodeDurOf = (id) => num(nodes.get(id).a, "dur", nodeDur, `${where} node ${id}`);
  const edgeDurOf = (k) => num(edges[k].a, "dur", edgeDur, `${where} edge ${edges[k].a.from}->${edges[k].a.to}`);
  const edgeAt = (k) => {
    if (edgeTime.has(k)) return edgeTime.get(k);
    const ea = edges[k].a;
    const t = ea.at != null && ea.at !== "" ? num(ea, "at", 0, `${where} edge ${ea.from}->${ea.to}`) : r3(nodeAt(ea.from) + nodeDurOf(ea.from));
    edgeTime.set(k, t);
    return t;
  };
  const html = [];
  for (const [id, nd] of nodes) {
    const na = nd.a;
    const kind = na.in ?? "rise";
    if (na.from && !nodes.has(na.from)) throw new Error(`${where}: node ${id} emerges from unknown node "${na.from}"`);
    const attrs = [
      `id="${esc(id)}"`,
      `class="en-node${na.cls ? ` ${esc(na.cls)}` : ""}"`,
      "data-actor",
      `style="left:${nd.x}px;top:${nd.y}px;width:${nd.w}px;height:${nd.h}px"`,
      `data-in="${esc(kind)}"`,
      `data-at="${nodeAt(id)}"`,
      `data-dur="${nodeDurOf(id)}"`,
    ];
    if (na.from) attrs.push(`data-from="#${esc(na.from)}"`);
    if (na["dim-at"] != null) attrs.push(`data-dim-at="${num(na, "dim-at", 0, id)}"`);
    if (na.out != null) attrs.push(`data-out="${num(na, "out", 0, id)}"`);
    html.push(`<div ${attrs.join(" ")}><span class="en-node-label">${nd.inner}</span></div>`);
  }
  // Ports: several arrows on one side of a node fan out from distinct
  // points (ordered by where they go) instead of sharing one start, so a
  // fork never draws two strokes on top of each other.
  const ports = new Map();
  const sides = new Map();
  edges.forEach(({ a: ea }, k) => {
    const A = nodes.get(ea.from);
    const B = nodes.get(ea.to);
    const side = edgeSide(A, B);
    for (const [node, other, end, sd] of [[ea.from, B, "s", side], [ea.to, A, "e", -side]]) {
      const key = `${node}|${sd}`;
      if (!sides.has(key)) sides.set(key, []);
      const perp = Math.abs(side) === 1 ? other.y + other.h / 2 : other.x + other.w / 2;
      sides.get(key).push({ k, end, perp });
    }
  });
  for (const [key, list] of sides) {
    const nd = nodes.get(key.split("|")[0]);
    const span = Math.abs(Number(key.split("|")[1])) === 1 ? nd.h : nd.w;
    const pitch = list.length > 1 ? Math.min(24, (span - 16) / (list.length - 1)) : 0;
    list.sort((p, q) => p.perp - q.perp).forEach((it, i) => {
      const off = r3((i - (list.length - 1) / 2) * pitch);
      ports.set(`${it.k}|${it.end}`, off);
    });
  }
  for (const [k, { a: ea }] of edges.entries()) {
    const w = `${where} edge ${ea.from}->${ea.to}`;
    const A = nodes.get(ea.from);
    const B = nodes.get(ea.to);
    const { d, head } = edgePath(A, B, GAP, { s: ports.get(`${k}|s`) ?? 0, e: ports.get(`${k}|e`) ?? 0 });
    const attrs = [
      `id="${esc(a.id)}-e-${esc(ea.from)}-${esc(ea.to)}"`,
      `class="en-edge${ea.cls ? ` ${esc(ea.cls)}` : ""}"`,
      `width="${W}"`,
      `height="${H}"`,
      `viewBox="0 0 ${W} ${H}"`,
      "data-actor",
      // An arrow is bound to the two nodes it joins: audit exempts that
      // pair from the clearance rule (never from the collision rule).
      `data-bind="#${esc(ea.from)} #${esc(ea.to)}"`,
      `data-in="draw"`,
      `data-at="${edgeAt(k)}"`,
      `data-dur="${edgeDurOf(k)}"`,
    ];
    if (ea["dim-at"] != null) attrs.push(`data-dim-at="${num(ea, "dim-at", 0, w)}"`, `data-dim-mode="opacity"`, `data-dim-to="${num(ea, "dim-to", 0.25, w)}"`);
    if (ea.out != null) attrs.push(`data-out="${num(ea, "out", 0, w)}"`);
    html.push(`<svg ${attrs.join(" ")}><path d="${d}"/><path class="head" d="${head}"/></svg>`);
  }
  return `<div ${passThrough(a, "en-flow", `width:${W}px;height:${H}px`)}>
${html.join("\n")}
</div>`;
}

/**
 * Rough label width for a node box (no layout engine at build time): CJK
 * 1 em, Latin 0.62 em, spaces 0.3 em, + 24 px. Pass w="…" to override.
 */
export function estimateWidth(label, font = 40) {
  const text = decodeEntities(label.replace(/<[^>]*>/g, ""));
  let em = 0;
  for (const ch of text.trim()) em += /\s/.test(ch) ? 0.3 : ch.codePointAt(0) >= 0x2e80 ? 1 : 0.62;
  return Math.round(em * font + 24);
}

/** Which side of A an arrow to B leaves from: +1 right, -1 left, +2 bottom, -2 top. */
export function edgeSide(A, B) {
  const dx = B.x + B.w / 2 - (A.x + A.w / 2);
  const dy = B.y + B.h / 2 - (A.y + A.h / 2);
  return Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) || 1 : 2 * (Math.sign(dy) || 1);
}

/**
 * Side-to-side cubic from box A to box B with an arrowhead at B. `port.s` /
 * `port.e` shift the start / end along the node side (perpendicular px).
 */
export function edgePath(A, B, gap = 14, port = { s: 0, e: 0 }) {
  const ca = { x: A.x + A.w / 2, y: A.y + A.h / 2 };
  const cb = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  let s;
  let e;
  let c1;
  let c2;
  let dir;
  if (horizontal) {
    const sg = Math.sign(dx) || 1;
    s = { x: sg > 0 ? A.x + A.w + gap : A.x - gap, y: ca.y + (port.s || 0) };
    e = { x: sg > 0 ? B.x - gap : B.x + B.w + gap, y: cb.y + (port.e || 0) };
    const m = (e.x - s.x) / 2;
    c1 = { x: s.x + m, y: s.y };
    c2 = { x: e.x - m, y: e.y };
    dir = { x: sg, y: 0 };
  } else {
    const sg = Math.sign(dy) || 1;
    s = { x: ca.x + (port.s || 0), y: sg > 0 ? A.y + A.h + gap : A.y - gap };
    e = { x: cb.x + (port.e || 0), y: sg > 0 ? B.y - gap : B.y + B.h + gap };
    const m = (e.y - s.y) / 2;
    c1 = { x: s.x, y: s.y + m };
    c2 = { x: e.x, y: e.y - m };
    dir = { x: 0, y: sg };
  }
  const L = 16;
  const Wd = 9;
  const bx = e.x - dir.x * L;
  const by = e.y - dir.y * L;
  const nx = -dir.y * Wd;
  const ny = dir.x * Wd;
  const f = (p) => `${r3(p.x)} ${r3(p.y)}`;
  return {
    d: `M${f(s)} C${f(c1)} ${f(c2)} ${f(e)}`,
    head: `M${f({ x: bx + nx, y: by + ny })} L${f(e)} L${f({ x: bx - nx, y: by - ny })}`,
    start: s,
    end: e,
  };
}

// -------------------------------------------------------------- expand ---

/** Expand every primitive custom element in a scene fragment. */
export function expandPrimitives(html) {
  let out = html;
  out = eachElement(out, "en-derivation", derivation);
  out = eachElement(out, "en-unit-grid", (a) => unitGrid(a));
  out = eachElement(out, "en-distribution", (a) => distribution(a));
  out = eachElement(out, "en-flow", flow);
  return out;
}
