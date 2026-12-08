// enargeia build: scene.json + scene.html + theme + runtime -> (1) one offline,
// self-contained player index.html (film.js + shell.js) and (2) a lean
// HyperFrames composition folder (film.js only; data-no-timeline + hf-seek).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fontFaces } from "./fonts.mjs";
import { expandTex, katexCss } from "./math.mjs";
import { expandPrimitives } from "./primitives.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const THEMES = ["paper", "obsidian"];
export const DOT_STYLES = ["circle", "droplet", "check"];
export const FOOTNOTE_KINDS = ["source", "illustrative"];

const read = (p) => readFileSync(p, "utf8");

export function packageVersion() {
  return JSON.parse(read(path.join(ROOT, "package.json"))).version;
}

/** Validate and normalise scene.json. Throws with every problem listed. */
export function normalizeScene(raw) {
  const errors = [];
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  if (!num(raw.duration) || raw.duration <= 0) errors.push("duration must be a positive number (seconds)");
  const duration = raw.duration;
  const style = raw.hud?.style ?? "circle";
  if (!DOT_STYLES.includes(style)) errors.push(`hud.style must be one of ${DOT_STYLES.join("|")}`);

  const timed = (list, name) => {
    if (list == null) return [];
    if (!Array.isArray(list)) {
      errors.push(`${name} must be an array`);
      return [];
    }
    list.forEach((item, i) => {
      if (!num(item?.start) || item.start < 0 || item.start > duration) {
        errors.push(`${name}[${i}].start must be within 0..duration`);
      }
      if (i > 0 && num(item?.start) && item.start < list[i - 1].start) {
        errors.push(`${name} must be sorted by start (${name}[${i}])`);
      }
    });
    return list;
  };
  const chapters = timed(raw.chapters, "chapters").map((c, i) => {
    if (typeof c.label !== "string" || !c.label.trim()) errors.push(`chapters[${i}].label is required`);
    return { label: c.label, start: c.start };
  });
  const beats = timed(raw.beats, "beats").map((b, i) => {
    if (b.footnote) {
      if (!FOOTNOTE_KINDS.includes(b.footnote.kind)) {
        errors.push(`beats[${i}].footnote.kind must be ${FOOTNOTE_KINDS.join("|")}`);
      }
      if (typeof b.footnote.text !== "string") errors.push(`beats[${i}].footnote.text is required`);
    }
    return { start: b.start, title: b.title ?? "", caption: b.caption ?? "", footnote: b.footnote ?? null };
  });
  // Explicit timed captions win (future timing.json); else one per beat.
  const captions = raw.captions
    ? timed(raw.captions, "captions").map((c) => ({ start: c.start, end: c.end ?? null, text: c.text ?? "" }))
    : beats.filter((b) => b.caption).map((b) => ({ start: b.start, end: null, text: b.caption }));
  if (chapters.length && chapters[0].start !== 0) errors.push("chapters[0].start must be 0 (HUD visible on frame 0)");
  if (errors.length) throw new Error(`invalid scene.json:\n  - ${errors.join("\n  - ")}`);
  return {
    title: raw.title ?? "enargeia",
    lang: raw.lang ?? "en",
    duration,
    fps: raw.fps ?? 30,
    hud: { style },
    chapters,
    beats,
    captions,
  };
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// JSON inside <script type="application/json">: never let "</" close it.
const safeJson = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

/** Characters the film can show (for font subsetting). */
export function filmText(scene, sceneHtml) {
  const visible = sceneHtml
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  const strings = [];
  const walk = (v) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(scene);
  return visible + strings.join("") + "ILLUSTRATIVE·–−Σ²³ⁱ₀₁₂←→";
}

/**
 * Build one theme.
 * @param {object} o
 * @param {string} o.projectDir  folder with scene.json + scene.html
 * @param {string} [o.theme]     paper | obsidian (default: scene.theme or paper)
 * @param {string} [o.outDir]    default <projectDir>/dist/<theme>
 * @param {string} [o.fonts]     auto | embed | local
 */
export function build({ projectDir, theme, outDir, fonts = "auto" }) {
  const dir = path.resolve(projectDir);
  const scenePath = path.join(dir, "scene.json");
  const htmlPath = path.join(dir, "scene.html");
  if (!existsSync(scenePath)) throw new Error(`missing ${scenePath}`);
  const raw = JSON.parse(read(scenePath).replace(/^﻿/, ""));
  const themeName = theme ?? raw.theme ?? "paper";
  if (!THEMES.includes(themeName)) throw new Error(`unknown theme "${themeName}" (use ${THEMES.join("|")})`);
  if (!["auto", "embed", "local"].includes(fonts)) throw new Error(`--fonts must be auto|embed|local`);
  const scene = normalizeScene(raw);
  const sceneHtml = existsSync(htmlPath) ? read(htmlPath).replace(/^﻿/, "") : "";
  // Primitives first (they emit KaTeX themselves), then free <en-tex>.
  const stageHtml = expandTex(expandPrimitives(sceneHtml));
  const math = katexCss(stageHtml, { subset: fonts === "local" ? "never" : "auto" });

  const rt = (f) => read(path.join(ROOT, "runtime", f));
  const themeCss = read(path.join(ROOT, "themes", `${themeName}.css`));
  const face = fontFaces(filmText(scene, sceneHtml), fonts);
  const version = packageVersion();
  const filmCss = `/* enargeia ${version} · theme ${themeName} */
${face.css}
${math.css}
${themeCss}
${rt("film.css")}`;

  const head = (styles) => `<!doctype html>
<html lang="${escapeHtml(scene.lang)}" data-theme="${themeName}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=1920, height=1080">
<meta name="generator" content="enargeia ${version}">
<title>${escapeHtml(scene.title)}</title>
${styles}
</head>
<body>
<div id="root" class="en-root" data-composition-id="main" data-start="0" data-duration="${scene.duration}" data-fps="${scene.fps}" data-width="1920" data-height="1080" data-no-timeline>
<header class="en-hud"><div class="en-chapter"></div><div class="en-title"></div><div class="en-dots"></div></header>
<main class="en-stage">
${stageHtml.trim()}
</main>
<div class="en-footnote"></div>
<div class="en-captions"><div class="en-caption"></div></div>
</div>
`;
  const dataTag = `<script type="application/json" id="en-data">${safeJson(scene)}</script>
`;

  // 1) Standalone player: one self-contained offline file (film + shell).
  const player =
    head(`<style id="en-film">
${filmCss}
</style>
<style id="en-shell">
${rt("shell.css")}
</style>`) +
    `<nav class="en-chrome" aria-label="player">
<button type="button" class="en-play">Play</button>
<div class="en-scrub"><div class="track"></div><div class="fill"></div><div class="knob"></div></div>
<span class="en-time"></span>
<span class="en-hint">Space play · ←/→ 1s · ,/. frame · [ ] chapter</span>
</nav>
` +
    dataTag +
    `<script id="en-film-js">
${rt("film.js")}
</script>
<script id="en-shell-js">
${rt("shell.js")}
</script>
</body>
</html>
`;

  // 2) HyperFrames composition: film only (no clock, no rAF, no chrome).
  const composition =
    head(`<link rel="stylesheet" href="enargeia.css">`) +
    dataTag +
    `<script src="film.js"></script>
</body>
</html>
`;

  const out = path.resolve(outDir ?? path.join(dir, "dist", themeName));
  const compositionDir = path.join(out, "hyperframes");
  mkdirSync(compositionDir, { recursive: true });
  const outFile = path.join(out, "index.html");
  writeFileSync(outFile, player, "utf8");
  writeFileSync(path.join(compositionDir, "index.html"), composition, "utf8");
  writeFileSync(path.join(compositionDir, "enargeia.css"), filmCss, "utf8");
  writeFileSync(path.join(compositionDir, "film.js"), rt("film.js"), "utf8");
  return {
    outFile,
    outDir: out,
    compositionDir,
    theme: themeName,
    bytes: Buffer.byteLength(player),
    fonts: { ...face, notes: [...face.notes, ...math.notes], katexBytes: math.bytes },
    scene,
  };
}
