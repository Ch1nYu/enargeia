// narration.json: chapters → lines, with deliberate pauses and cue anchors.
//
//   { "lang": "zh-TW",
//     "tts":    { "engine": "sapi", "voice": "auto", "rate": 0 },
//     "timing": { "leadIn": 0.5, "pauseAfter": 0.35, "chapterGap": 0.9, "tail": 1.0 },
//     "chapters": [ { "id": "c1", "label": "01 不純度", "lines": [
//         { "id": "s1.1", "text": "一個節點裡，@mix「類別混得越雜」[pause 0.4s]就越不純。", "pauseAfter": 0.6 },
//         "a plain string is a line too" ] } ],
//     "mix": { … optional; see src/mix.mjs (default: voice only, natural silence) } }
//
// Inline markup (stripped from the spoken text):
//   [pause 0.5s] | [pause 500ms] | [pause 0.5]   deliberate silence inside a line
//   @name「text」  cue anchor "name" at the first character of "text"
//   @「text」      cue anchor named by its own text
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { mixErrors } from "./sfx.mjs";

export const LANGS = ["zh-TW", "en"];
export const TIMING_DEFAULTS = { leadIn: 0.5, pauseAfter: 0.35, chapterGap: 0.9, tail: 1.0 };

const TOKEN = /\[pause\s+(\d+(?:\.\d+)?)\s*(ms|s)?\s*\]|@([\w.-]*)「([^」]*)」/g;

/** Split one line's markup into spoken text, synthesis segments, cues and pauses. */
export function parseLineText(raw) {
  const segments = [];
  const cues = [];
  const pauses = [];
  let spoken = "";
  let last = 0;
  const pushText = (s) => {
    if (!s) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.type === "text") prev.text += s;
    else segments.push({ type: "text", text: s });
    spoken += s;
  };
  for (const m of raw.matchAll(TOKEN)) {
    pushText(raw.slice(last, m.index));
    if (m[1] != null) {
      const sec = m[2] === "ms" ? Number(m[1]) / 1000 : Number(m[1]);
      segments.push({ type: "pause", sec });
      pauses.push({ char: spoken.length, sec });
    } else {
      const text = m[4];
      cues.push({ name: m[3] || text, text, charStart: spoken.length, charEnd: spoken.length + text.length });
      pushText(text);
    }
    last = m.index + m[0].length;
  }
  pushText(raw.slice(last));
  // Pauses at the very start/end are kept as segments (they shape the audio).
  return { spoken, segments, cues, pauses };
}

/** Canonical synthesis text: what the engine hears (pauses included, cues not). */
export function canonicalText(segments) {
  return segments.map((s) => (s.type === "pause" ? `[pause ${s.sec}s]` : s.text)).join("");
}

export function normalizeLang(l) {
  if (!l) return "zh-TW";
  const s = String(l).toLowerCase();
  if (s.startsWith("zh")) return "zh-TW";
  if (s.startsWith("en")) return "en";
  return l;
}

/** Validate + normalise a narration object. Throws with every problem listed. */
export function normalizeNarration(raw) {
  const errors = [];
  const lang = normalizeLang(raw.lang);
  const tts = { engine: raw.tts?.engine ?? "sapi", voice: raw.tts?.voice ?? "auto", rate: raw.tts?.rate ?? 0 };
  const timing = { ...TIMING_DEFAULTS, ...(raw.timing || {}) };
  for (const [k, v] of Object.entries(timing)) if (typeof v !== "number" || v < 0) errors.push(`timing.${k} must be a number >= 0`);
  if (!Array.isArray(raw.chapters) || !raw.chapters.length) errors.push("chapters must be a non-empty array");
  const lineIds = new Set();
  const cueNames = new Map();
  const chapters = (raw.chapters || []).map((ch, ci) => {
    const cid = ch.id ?? `c${ci + 1}`;
    const clang = normalizeLang(ch.lang ?? lang);
    if (!Array.isArray(ch.lines) || !ch.lines.length) errors.push(`chapters[${ci}].lines must be a non-empty array`);
    const lines = (ch.lines || []).map((ln, li) => {
      const o = typeof ln === "string" ? { text: ln } : ln || {};
      const id = o.id ?? `s${ci + 1}.${li + 1}`;
      if (typeof o.text !== "string" || !o.text.trim()) errors.push(`${id}: text is required`);
      if (lineIds.has(id)) errors.push(`duplicate line id "${id}"`);
      lineIds.add(id);
      const parsed = parseLineText(o.text || "");
      if (!parsed.spoken.trim()) errors.push(`${id}: no spoken text`);
      for (const c of parsed.cues) {
        if (cueNames.has(c.name)) errors.push(`duplicate cue "@${c.name}" (${cueNames.get(c.name)} and ${id})`);
        cueNames.set(c.name, id);
      }
      if (o.pauseAfter != null && (typeof o.pauseAfter !== "number" || o.pauseAfter < 0)) errors.push(`${id}: pauseAfter must be a number >= 0`);
      return {
        id,
        chapter: cid,
        lang: normalizeLang(o.lang ?? clang),
        raw: o.text || "",
        ...parsed,
        text: canonicalText(parsed.segments),
        pauseAfter: o.pauseAfter ?? timing.pauseAfter,
      };
    });
    return { id: cid, label: ch.label ?? cid, lang: clang, lines };
  });
  errors.push(...mixErrors(raw.mix || {}));
  if (errors.length) throw new Error(`invalid narration.json:\n  - ${errors.join("\n  - ")}`);
  return { lang, tts, timing, chapters, lines: chapters.flatMap((c) => c.lines), mix: raw.mix || {} };
}

export function loadNarration(projectDir) {
  const file = path.join(path.resolve(projectDir), "narration.json");
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  return normalizeNarration(JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")));
}

// ---------------------------------------------------------------- captions

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/;
const SOFT = /[，、：；,;:]/;
const HARD = /[。！？!?.…]/;
const isCjk = (ch) => CJK.test(ch);

/** Caption units: a CJK character = 1; a latin word = 2 (zh) or 1 (en). */
export function captionUnits(text, lang) {
  const cjk = [...text].filter(isCjk).length;
  const words = (text.match(/[A-Za-z0-9][A-Za-z0-9'’_+-]*/g) || []).length;
  return lang === "en" ? words + cjk : cjk + words * 2;
}
export const captionLimit = (lang) => (lang === "en" ? 8 : 15);

/** Speaking weight of one character, for proportional timing. */
export function charWeight(ch) {
  if (isCjk(ch)) return 1;
  if (/[A-Za-z0-9]/.test(ch)) return 0.3;
  if (/\s/.test(ch)) return 0.08;
  return 0;
}
export const weightOf = (s) => [...s].reduce((a, ch) => a + charWeight(ch), 0);

/** Trailing punctuation that subtitles drop (questions/exclamations stay). */
const tidy = (s) => s.trim().replace(/[，、：；,;:。.…]+$/u, "").trim();

/**
 * Split a line into short captions (<= 15 CJK units / <= 8 English words).
 * Clauses end at punctuation and at inline pauses; consecutive clauses pack
 * greedily up to the limit (never across a deliberate pause); a clause still
 * too long splits evenly at word boundaries ("hard" cut, timed by ratio).
 * @returns {{ text: string, charStart: number, charEnd: number, cutBefore: "start"|"punct"|"pause"|"hard" }[]}
 */
export function splitCaptions(spoken, pauses, lang) {
  const limit = captionLimit(lang);
  const pauseAt = new Set(pauses.map((p) => p.char));
  // 1) clauses
  const clauses = [];
  let start = 0;
  const chars = [...spoken];
  let pos = 0;
  const offsets = [];
  for (const ch of chars) {
    offsets.push(pos);
    pos += ch.length;
  }
  offsets.push(pos);
  let kindNext = "start";
  for (let i = 0; i < chars.length; i++) {
    const end = offsets[i + 1];
    const ch = chars[i];
    const atPause = pauseAt.has(end);
    // "." inside a number or a word (3.14, e.g) is not a clause end.
    const dotInWord = ch === "." && /[A-Za-z0-9]/.test(chars[i + 1] || "");
    const punct = (SOFT.test(ch) || HARD.test(ch)) && !dotInWord;
    if ((punct || atPause) && end > start) {
      // swallow closing quotes / brackets right after punctuation
      let e = end;
      while (i + 1 < chars.length && /[」』）)"'”’]/.test(chars[i + 1])) e = offsets[++i + 1];
      clauses.push({ charStart: start, charEnd: e, cutBefore: kindNext });
      kindNext = pauseAt.has(e) ? "pause" : "punct";
      start = e;
    }
  }
  if (start < spoken.length && spoken.slice(start).trim()) clauses.push({ charStart: start, charEnd: spoken.length, cutBefore: kindNext });
  else if (clauses.length && start < spoken.length) clauses[clauses.length - 1].charEnd = spoken.length;

  // 2) split over-long clauses at word boundaries
  const pieces = [];
  for (const c of clauses) {
    const text = spoken.slice(c.charStart, c.charEnd);
    const units = captionUnits(text, lang);
    if (units <= limit) {
      pieces.push(c);
      continue;
    }
    const n = Math.ceil(units / limit);
    // candidate break offsets: before every CJK char or after a space
    const breaks = [];
    for (let k = c.charStart + 1; k < c.charEnd; k++) {
      const prev = spoken[k - 1];
      const cur = spoken[k];
      // never inside a latin word: after a space, or next to a CJK char
      if ((/\s/.test(prev) && !/\s/.test(cur)) || isCjk(cur) || isCjk(prev)) breaks.push(k);
    }
    let from = c.charStart;
    let kind = c.cutBefore;
    for (let j = 1; j < n; j++) {
      const target = j / n;
      let best = null;
      for (const b of breaks) {
        if (b <= from) continue;
        const u = captionUnits(spoken.slice(c.charStart, b), lang) / units;
        const left = captionUnits(spoken.slice(from, b), lang);
        if (left > limit) break;
        if (!best || Math.abs(u - target) < Math.abs(best.u - target)) best = { b, u };
      }
      if (!best) break;
      pieces.push({ charStart: from, charEnd: best.b, cutBefore: kind });
      from = best.b;
      kind = "hard";
    }
    pieces.push({ charStart: from, charEnd: c.charEnd, cutBefore: kind });
  }

  // 3) greedy packing (never across a deliberate pause)
  const out = [];
  for (const p of pieces) {
    const cur = out[out.length - 1];
    if (cur && p.cutBefore !== "pause" && p.cutBefore !== "hard" && captionUnits(spoken.slice(cur.charStart, p.charEnd), lang) <= limit) {
      cur.charEnd = p.charEnd;
      cur.inner.push(p.charStart);
    } else out.push({ ...p, inner: [] });
  }
  return out
    .map((c) => ({ ...c, text: tidy(spoken.slice(c.charStart, c.charEnd)) }))
    .filter((c) => c.text);
}
