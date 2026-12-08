// Time expressions resolved against timing.json at build time (MIT).
//
//   "@gini-formula"        cue anchor (absolute seconds)
//   "@gini-formula+0.3"    … with an offset (also "-0.2")
//   "line:s2.1"            when line s2.1's voice starts (":end" = voice ends,
//                          ":wav" = the line's audio starts)
//   "chapter:c2"           chapter start (":end" = chapter end)
//   "end"                  film duration
// Usable in scene.json (start / end / at, "duration": "auto",
// "chapters": "auto") and in scene.html time attributes (at, data-at,
// data-out, hl-at, dim-at, legend-out, …) and JSON "at" keys.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const EXPR_HEAD = /^\s*(?:@|line:|chapter:|end\b)/;
export const isTimeExpr = (v) => typeof v === "string" && EXPR_HEAD.test(v);

const readJson = (f) => JSON.parse(readFileSync(f, "utf8").replace(/^﻿/, ""));

/** { timing, captions } from a project folder (either may be null). */
export function loadTiming(projectDir) {
  const dir = path.resolve(projectDir);
  const t = path.join(dir, "timing.json");
  const c = path.join(dir, "captions.json");
  return { timing: existsSync(t) ? readJson(t) : null, captions: existsSync(c) ? readJson(c).captions : null };
}

function lookup(ref, timing) {
  const s = ref.trim();
  if (s === "end") return timing.duration;
  if (s.startsWith("@")) return timing.cues?.[s.slice(1)]?.t;
  let m = /^line:(.+?)(?::(end|wav|start))?$/.exec(s);
  if (m) {
    const l = timing.lines?.find((x) => x.id === m[1]);
    if (!l) return undefined;
    return m[2] === "end" ? l.speechEnd : m[2] === "wav" ? l.start : l.speechStart;
  }
  m = /^chapter:(.+?)(?::(end|start))?$/.exec(s);
  if (m) {
    const c = timing.chapters?.find((x) => x.id === m[1]);
    if (!c) return undefined;
    return m[2] === "end" ? c.end : c.start;
  }
  return undefined;
}

/** Resolve one expression to seconds (3 decimals). Throws on unknown names. */
export function resolveTimeExpr(expr, timing) {
  if (typeof expr === "number") return expr;
  if (!isTimeExpr(expr)) {
    const n = Number(expr);
    if (Number.isFinite(n)) return n;
    throw new Error(`not a time: "${expr}"`);
  }
  if (!timing) throw new Error(`"${expr}" needs timing.json: run \`enargeia tts\` and \`enargeia align\` first`);
  const whole = lookup(expr, timing);
  if (whole != null) return round(whole);
  // Trailing offset: "@cue+0.3", "line:s2.1-0.2" (names may contain - and .)
  const m = /^(.*?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*$/.exec(expr);
  if (m) {
    const base = lookup(m[1], timing);
    if (base != null) return round(base + (m[2] === "-" ? -1 : 1) * Number(m[3]));
  }
  const known = Object.keys(timing.cues || {}).map((k) => `@${k}`);
  throw new Error(`unknown time reference "${expr}" (cues: ${known.join(", ") || "none"}; lines: ${(timing.lines || []).map((l) => `line:${l.id}`).join(", ")})`);
}
const round = (x) => Math.max(0, Math.round(x * 1000) / 1000);

/** scene.json: resolve start / end / at fields, duration "auto", chapters "auto". */
export function resolveSceneTimes(raw, timing) {
  const out = structuredClone(raw);
  if (out.duration === "auto") {
    if (!timing) throw new Error(`scene.json "duration": "auto" needs timing.json: run \`enargeia align\` first`);
    out.duration = timing.duration;
  }
  if (out.chapters === "auto") {
    if (!timing) throw new Error(`scene.json "chapters": "auto" needs timing.json`);
    out.chapters = timing.chapters.map((c) => ({ label: c.label, start: c.start }));
  }
  const walk = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") {
      for (const k of Object.keys(v)) v[k] = walk(v[k], k);
      return v;
    }
    if (["start", "end", "at"].includes(key) && isTimeExpr(v)) return resolveTimeExpr(v, timing);
    return v;
  };
  for (const k of Object.keys(out)) if (k !== "duration") out[k] = walk(out[k], k);
  return out;
}

const TIME_ATTR = /(\s)([\w-]*(?:at|out|start|end))=("([^"]*)"|'([^']*)')/g;

/** scene.html: resolve time attributes and JSON "at" keys. */
export function resolveHtmlTimes(html, timing) {
  const jsonAt = (s) => s.replace(/("at"\s*:\s*)"([^"]+)"/g, (all, head, v) => (isTimeExpr(v) ? `${head}${resolveTimeExpr(v, timing)}` : all));
  return html.replace(TIME_ATTR, (all, sp, name, _q, dq, sq) => {
    const v = dq ?? sq;
    const quote = dq != null ? '"' : "'";
    let nv = v;
    if (isTimeExpr(v)) nv = String(resolveTimeExpr(v, timing));
    else if (/^\s*\[/.test(v)) nv = v.replace(/"([^"]+)"/g, (m, x) => (isTimeExpr(x) ? String(resolveTimeExpr(x, timing)) : m));
    else if (/"at"\s*:/.test(v)) nv = jsonAt(v);
    return nv === v ? all : `${sp}${name}=${quote}${nv}${quote}`;
  }).replace(/(\sdata-(?:track|num)=')([^']*)'/g, (all, head, v) => `${head}${jsonAt(v)}'`);
}
