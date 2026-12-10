// Build-time math typesetting with KaTeX (MIT).
//
// TeX is rendered to static HTML when the film is built, so neither the
// offline player nor the HyperFrames composition runs KaTeX in the browser
// or touches a CDN. Only the KaTeX CSS rules and font faces that the
// rendered formulas actually use are inlined; each face is subset to the
// glyphs on screen (pyftsubset via uvx, see fonts.mjs) or, without uvx,
// embedded whole. Unused font families are pruned from the CSS so that
// HyperFrames' `font_family_without_font_face` lint stays quiet.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { hasUvx, subsetFont } from "./fonts.mjs";

const require = createRequire(import.meta.url);
const katex = require("katex");
const KATEX_DIR = path.dirname(require.resolve("katex/package.json"));
export const KATEX_VERSION = JSON.parse(readFileSync(path.join(KATEX_DIR, "package.json"), "utf8")).version;

/** Semantic macros: colour roles and the highlighter, as plain classes. */
export const MACROS = {
  "\\sema": "\\htmlClass{sem-a}{#1}",
  "\\semb": "\\htmlClass{sem-b}{#1}",
  "\\soft": "\\htmlClass{soft}{#1}",
  "\\err": "\\htmlClass{is-error}{#1}",
  "\\chg": "\\htmlClass{change}{#1}",
  "\\hl": "\\htmlClass{hl}{#1}",
};
const UNTRUSTED = "#cc0001"; // sentinel errorColor
const ALLOWED_CLASSES =/^(?:sem-a|sem-b|soft|is-error|change|hl)$/;

export const decodeEntities = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

/**
 * Render one TeX string to static KaTeX HTML (no MathML twin: the film is
 * visual, and the source TeX travels in aria-label instead).
 * @param {string} tex       TeX source (HTML entities are decoded first)
 * @param {object} [o]
 * @param {boolean} [o.display=true]  \displaystyle (big operators, limits)
 */
export function renderTex(tex, { display = true } = {}) {
  const src = decodeEntities(String(tex)).trim();
  try {
    const html = katex.renderToString(display ? `\\displaystyle ${src}` : src, {
      output: "html",
      throwOnError: true,
      errorColor: UNTRUSTED,
      strict: (code) => (code === "htmlExtension" ? "ignore" : "error"),
      macros: { ...MACROS },
      trust: (ctx) => ctx.command === "\\htmlClass" && ALLOWED_CLASSES.test(ctx.class || ""),
    });
    // KaTeX draws an untrusted command (\href, \htmlClass{other}) as
    // coloured source text instead of throwing: refuse it at build time.
    const bad = new RegExp(`color:${UNTRUSTED};">(?:<span[^>]*>)*([^<]*)<`).exec(html);
    if (bad) throw new Error(`${bad[1]} is not allowed (use ${Object.keys(MACROS).join(" ")} or plain TeX)`);
    return html;
  } catch (err) {
    throw new Error(`KaTeX could not render "${src}": ${err.message}`);
  }
}

const escapeAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** <span class="en-tex"> wrapper with the TeX source as its accessible name. */
export function texSpan(tex, { display = true, cls = "" } = {}) {
  const src = decodeEntities(String(tex)).trim();
  return `<span class="en-tex${cls ? ` ${cls}` : ""}" data-math="${display ? "display" : "inline"}" role="img" aria-label="${escapeAttr(src)}">${renderTex(src, { display })}</span>`;
}

/**
 * Replace every <en-tex>…</en-tex> (attribute `inline` = text style) in an
 * HTML fragment with pre-rendered KaTeX. Other attributes are kept on the
 * wrapper span (class, id, data-*).
 */
export function expandTex(html) {
  return html.replace(/<en-tex(\s[^>]*)?>([\s\S]*?)<\/en-tex>/g, (_, attrs = "", body) => {
    const inline = /\sinline(?:[\s=>]|$)/.test(attrs);
    const rest = attrs.replace(/\sinline(?:="[^"]*")?/, "");
    const cls = /\sclass="([^"]*)"/.exec(rest)?.[1] ?? "";
    const other = rest.replace(/\sclass="[^"]*"/, "");
    return texSpan(body, { display: !inline, cls }).replace('<span class="en-tex', `<span${other} class="en-tex`);
  });
}

// ------------------------------------------------------------------ CSS ---

/** Split a stylesheet into top-level blocks: { prelude, body }. */
function cssBlocks(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        out.push({ prelude: src.slice(start, open).trim(), body: src.slice(open + 1, i).trim() });
        start = i + 1;
      }
    }
  }
  return out;
}

const familiesIn = (body) => {
  const fams = new Set();
  for (const m of body.matchAll(/(?:font-family|font)\s*:\s*([^;]+)/g)) {
    for (const f of m[1].matchAll(/KaTeX_[A-Za-z0-9]+/g)) fams.add(f[0]);
  }
  return fams;
};

let parsed;
function katexStyles() {
  if (parsed) return parsed;
  const css = readFileSync(path.join(KATEX_DIR, "dist", "katex.css"), "utf8");
  const faces = [];
  const rules = [];
  for (const b of cssBlocks(css)) {
    if (b.prelude === "@font-face") {
      const family = /font-family:\s*"?([^";]+)"?/.exec(b.body)[1];
      const woff2 = /url\(([^)]+\.woff2)\)/.exec(b.body)[1];
      const weight = /font-weight:\s*([^;]+)/.exec(b.body)?.[1].trim() ?? "normal";
      const style = /font-style:\s*([^;]+)/.exec(b.body)?.[1].trim() ?? "normal";
      faces.push({ family, weight, style, file: path.join(KATEX_DIR, "dist", woff2) });
    } else {
      rules.push({ ...b, families: familiesIn(b.body) });
    }
  }
  parsed = { faces, rules };
  return parsed;
}

/** Every class name used in a chunk of rendered HTML. */
function classesIn(html) {
  const set = new Set();
  for (const m of html.matchAll(/class="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) set.add(c);
  return set;
}

/** Visible characters inside rendered KaTeX HTML (for subsetting). */
export function texGlyphs(html) {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/gi, (e) => decodeEntities(e))
    .replace(/[\s\u200b]/g, "");
}

/**
 * CSS (KaTeX rules + @font-face) for the formulas in `html`.
 * @returns {{ css: string, notes: string[], bytes: number, faces: string[] }}
 */
export function katexCss(html, { subset = "auto" } = {}) {
  if (!html.includes('class="katex"')) return { css: "", notes: [], bytes: 0, faces: [] };
  const { faces, rules } = katexStyles();
  const used = classesIn(html);
  const usedFamilies = new Set(["KaTeX_Main"]);
  for (const r of rules) {
    if (!r.families.size) continue;
    const selectors = r.prelude.split(",");
    const hit = selectors.some((sel) => {
      const cls = [...sel.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
      return cls.length > 0 && cls.every((c) => used.has(c));
    });
    if (hit) r.families.forEach((f) => usedFamilies.add(f));
  }
  const bold = [...used].some((c) => /bf|bold/i.test(c));
  const keepFaces = faces.filter((f) => usedFamilies.has(f.family) && (bold || f.weight === "normal"));
  const keptFamilies = new Set(keepFaces.map((f) => f.family));

  // Rules: drop those that name a family we do not embed; make the base
  // rule 1em with no system fallbacks (no unresolvable family names).
  const kept = rules
    .filter((r) => [...r.families].every((f) => keptFamilies.has(f)))
    .map((r) => {
      const body = r.body.replace(/font:\s*normal 1\.21em KaTeX_Main[^;]*;/, "font: normal 1em KaTeX_Main, serif;");
      return `${r.prelude} {\n${body}\n}`;
    });

  const glyphs = [...new Set(texGlyphs(html) + "0123456789")].join("");
  const doSubset = subset !== "never" && hasUvx();
  const notes = [];
  let bytes = 0;
  const faceCss = keepFaces.map((f) => {
    let data = readFileSync(f.file);
    if (doSubset) {
      try {
        data = subsetFont(f.file, glyphs);
      } catch (err) {
        notes.push(`${path.basename(f.file)}: subset failed, embedded whole (${err.message.split("\n")[0]})`);
      }
    }
    bytes += data.length;
    return `@font-face { font-family: "${f.family}"; src: url(data:font/woff2;base64,${data.toString("base64")}) format("woff2"); font-weight: ${f.weight}; font-style: ${f.style}; font-display: block; }`;
  });
  notes.push(
    `KaTeX ${KATEX_VERSION}: ${keepFaces.length} face(s) ${doSubset ? "subset" : "embedded whole"} (${(bytes / 1024).toFixed(1)} KiB): ${keepFaces
      .map((f) => path.basename(f.file, ".woff2").replace("KaTeX_", ""))
      .join(", ")}`,
  );
  return {
    css: `/* KaTeX ${KATEX_VERSION} (MIT) - pruned to the classes this film uses */\n${faceCss.join("\n")}\n${kept.join("\n")}`,
    notes,
    bytes,
    faces: keepFaces.map((f) => `${f.family}:${f.weight}:${f.style}`),
  };
}
