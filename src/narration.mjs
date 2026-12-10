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
//   [br]          caption cut hint (display only: the synthesis text is unchanged)
//
// Top-level "terms": ["軟目標", …] lists phrases a caption may never cut
// (cue texts are protected too); see src/captions.mjs.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { mixErrors } from "./sfx.mjs";
import { captionLimit, captionUnits, inferCaptionTerms, segmentCaptions } from "./captions.mjs";

export const LANGS = ["zh-TW", "en"];
export const TIMING_DEFAULTS = { leadIn: 0.5, pauseAfter: 0.35, chapterGap: 0.9, tail: 1.0 };

const TOKEN = /\[pause\s+(\d+(?:\.\d+)?)\s*(ms|s)?\s*\]|@([\w.-]*)「([^」]*)」|\[br\]/g;

/** Split one line's markup into spoken text, synthesis segments, cues and pauses. */
export function parseLineText(raw) {
  const segments = [];
  const cues = [];
  const pauses = [];
  const breaks = [];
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
    if (m[0] === "[br]") {
      breaks.push(spoken.length);
    } else if (m[1] != null) {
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
  return { spoken, segments, cues, pauses, breaks };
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
  const terms = raw.terms ?? [];
  if (!Array.isArray(terms) || terms.some((t) => typeof t !== "string" || !t.trim())) errors.push("terms must be an array of non-empty strings");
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
        terms: [...(Array.isArray(terms) ? terms : []), ...parsed.cues.map((c) => c.text)],
      };
    });
    return { id: cid, label: ch.label ?? cid, lang: clang, lines };
  });
  errors.push(...mixErrors(raw.mix || {}));
  if (errors.length) throw new Error(`invalid narration.json:\n  - ${errors.join("\n  - ")}`);
  const lines = chapters.flatMap((c) => c.lines);
  const inferredTerms = inferCaptionTerms(lines);
  for (const line of lines) line.inferredTerms = inferredTerms;
  return { lang, tts, timing, terms, chapters, lines, mix: raw.mix || {} };
}

export function loadNarration(projectDir) {
  const file = path.join(path.resolve(projectDir), "narration.json");
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  return normalizeNarration(JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")));
}

// ---------------------------------------------------------------- captions

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/;
const isCjk = (ch) => CJK.test(ch);

export { captionLimit, captionUnits };

/** Speaking weight of one character, for proportional timing. */
export function charWeight(ch) {
  if (isCjk(ch)) return 1;
  if (/[A-Za-z0-9]/.test(ch)) return 0.3;
  if (/\s/.test(ch)) return 0.08;
  return 0;
}
export const weightOf = (s) => [...s].reduce((a, ch) => a + charWeight(ch), 0);

/**
 * Split a line into short captions (<= 15 CJK units / <= 8 English words) at
 * meaning boundaries: sentence ends, pauses and [br] hints always cut; clause
 * punctuation is preferred; a long clause is cut between words, never inside
 * a word or a protected term (see src/captions.mjs).
 * @param {{terms?: string[], inferredTerms?: string[], breaks?: number[]}} [opts]
 * @returns {{ text: string, charStart: number, charEnd: number, cutBefore: "start"|"punct"|"pause"|"hard", inner: number[] }[]}
 */
export function splitCaptions(spoken, pauses, lang, opts = {}) {
  return segmentCaptions(spoken, pauses, lang, opts);
}
