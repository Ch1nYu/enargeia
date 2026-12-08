// Font handling for builds.
//
// "embed": subset the installed Noto TC fonts (SIL OFL 1.1) to exactly the
//          characters the film uses and inline them as woff2 data URIs, so
//          every machine (and HyperFrames) draws identical glyphs offline.
//          Uses fontTools' pyftsubset through `uvx` (MIT), cached on disk.
// "local": @font-face with local() sources only (no files, machine-dependent).
// "auto":  embed when uvx and the font files are available, else local.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const FONTTOOLS_SPEC = "fonttools[woff]==4.69.1";

export const FAMILIES = [
  {
    family: "Enargeia Serif",
    local: ["Noto Serif TC", "Noto Serif TC Regular", "NotoSerifTC-Regular"],
    files: ["NotoSerifTC-VF.ttf", "NotoSerifTC[wght].ttf", "NotoSerifTC-Regular.otf", "NotoSerifTC-Regular.ttf"],
  },
  {
    family: "Enargeia Sans",
    local: ["Noto Sans TC", "Noto Sans TC Regular", "NotoSansTC-Regular"],
    files: ["NotoSansTC-VF.ttf", "NotoSansTC[wght].ttf", "NotoSansTC-Regular.otf", "NotoSansTC-Regular.ttf"],
  },
];

export function fontDirs() {
  const dirs = [];
  if (process.env.ENARGEIA_FONT_DIR) dirs.push(process.env.ENARGEIA_FONT_DIR);
  if (process.platform === "win32") {
    dirs.push(path.join(process.env.WINDIR || "C:\\Windows", "Fonts"));
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"));
  } else if (process.platform === "darwin") {
    dirs.push("/Library/Fonts", path.join(os.homedir(), "Library", "Fonts"));
  } else {
    dirs.push(
      "/usr/share/fonts/opentype/noto",
      "/usr/share/fonts/truetype/noto",
      "/usr/share/fonts/noto-cjk",
      path.join(os.homedir(), ".local", "share", "fonts"),
      path.join(os.homedir(), ".fonts"),
    );
  }
  return dirs;
}

export function findFontFile(names) {
  for (const dir of fontDirs()) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

let uvxCache;
export function hasUvx() {
  if (uvxCache === undefined) {
    const r = spawnSync("uvx", ["--version"], { encoding: "utf8", windowsHide: true, shell: false });
    uvxCache = r.status === 0;
  }
  return uvxCache;
}

function cacheDir() {
  const dir = process.env.ENARGEIA_CACHE_DIR || path.join(os.tmpdir(), "enargeia-cache", "fonts");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Subset one font file to `text`; returns woff2 bytes (cached). */
export function subsetFont(fontFile, text) {
  const st = statSync(fontFile);
  const key = createHash("sha256")
    .update([FONTTOOLS_SPEC, fontFile, st.size, st.mtimeMs, text].join("\n"))
    .digest("hex")
    .slice(0, 24);
  const dir = cacheDir();
  const out = path.join(dir, `${key}.woff2`);
  if (existsSync(out)) return readFileSync(out);
  const textFile = path.join(dir, `${key}.txt`);
  writeFileSync(textFile, text, "utf8");
  const r = spawnSync(
    "uvx",
    [
      "--from",
      FONTTOOLS_SPEC,
      "pyftsubset",
      fontFile,
      `--text-file=${textFile}`,
      "--flavor=woff2",
      "--layout-features=*",
      "--no-hinting",
      `--output-file=${out}`,
    ],
    { encoding: "utf8", windowsHide: true, env: { ...process.env, PYTHONUTF8: "1" } },
  );
  if (r.status !== 0 || !existsSync(out)) {
    throw new Error(`pyftsubset failed for ${path.basename(fontFile)}: ${(r.stderr || r.stdout || "").trim().slice(-400)}`);
  }
  return readFileSync(out);
}

function localFace(f) {
  const src = f.local.map((n) => `local("${n}")`).join(", ");
  return `@font-face { font-family: "${f.family}"; src: ${src}; font-weight: 100 900; font-display: block; }`;
}

/**
 * Build the @font-face CSS for a film.
 * @returns {{ css: string, mode: "embed"|"local", notes: string[], bytes: number }}
 */
export function fontFaces(text, mode = "auto") {
  const notes = [];
  // Always include printable ASCII so HUD/player strings never fall back.
  let ascii = "";
  for (let c = 0x20; c < 0x7f; c++) ascii += String.fromCharCode(c);
  const chars = [...new Set([...ascii, ...text])].filter((c) => c.codePointAt(0) >= 0x20).sort().join("");

  if (mode === "local") {
    return { css: FAMILIES.map(localFace).join("\n"), mode: "local", notes, bytes: 0 };
  }
  const canEmbed = hasUvx();
  if (!canEmbed) {
    if (mode === "embed") throw new Error("--fonts embed needs `uvx` (https://docs.astral.sh/uv/)");
    notes.push("uvx not found: fonts fall back to local() (machine-dependent glyphs)");
    return { css: FAMILIES.map(localFace).join("\n"), mode: "local", notes, bytes: 0 };
  }
  const faces = [];
  let bytes = 0;
  let usedLocal = false;
  for (const f of FAMILIES) {
    const file = findFontFile(f.files);
    if (!file) {
      if (mode === "embed") throw new Error(`font file for ${f.family} not found (looked for ${f.files.join(", ")})`);
      notes.push(`${f.family}: no Noto TC file found, using local()`);
      faces.push(localFace(f));
      usedLocal = true;
      continue;
    }
    const woff2 = subsetFont(file, chars);
    bytes += woff2.length;
    faces.push(
      `@font-face { font-family: "${f.family}"; src: url(data:font/woff2;base64,${woff2.toString("base64")}) format("woff2"); font-weight: 100 900; font-display: block; }`,
    );
    notes.push(`${f.family}: ${path.basename(file)} subset to ${chars.length} chars (${(woff2.length / 1024).toFixed(1)} KiB)`);
  }
  return { css: faces.join("\n"), mode: usedLocal ? "local" : "embed", notes, bytes };
}
