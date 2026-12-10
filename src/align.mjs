// enargeia align: narration.json + cached line WAVs -> timing.json,
// captions.json, audio/align-report.json (MIT).
//
// Tiered per line:
//   1. engine word boundaries (sapi SpeakProgress, edge VTT, fake) or local
//      faster-whisper word timestamps (--aligner whisper)
//   2. RMS pause alignment (zero dependencies, always available): 20 ms RMS
//      windows, interior silences >= 120 ms, the longest ones mapped in time
//      order onto the clause boundaries (punctuation / inline pauses); a
//      caption switches at the middle of its silence
//   3. character-ratio fallback, flagged "fallback" in the report
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadNarration, splitCaptions, weightOf } from "./narration.mjs";
import { linesById, validateCaptions } from "./captions.mjs";
import { lineHash, pyModule } from "./tts.mjs";
import { analyzeSpeech, readWav } from "./wav.mjs";

export const ALIGNERS = ["auto", "boundary", "rms", "ratio", "whisper"];
const r3 = (x) => Math.round(x * 1000) / 1000;

const norm = (s) => s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

/**
 * Map engine/ASR words onto character offsets of the spoken text, in order.
 * @returns {{ charStart: number, charEnd: number, start: number, end?: number }[] | null} null when < 60 % match
 */
export function mapWords(spoken, words) {
  if (!words?.length) return null;
  const lower = spoken.toLowerCase();
  const out = [];
  let cursor = 0;
  let matched = 0;
  for (const w of words) {
    const key = norm(w.text || "");
    if (!key) continue;
    // find key in spoken (ignoring punctuation/spaces) starting at cursor
    let found = -1;
    for (let i = cursor; i < lower.length && found < 0; i++) {
      if (norm(lower[i]) === "" ) continue;
      let j = i;
      let k = 0;
      while (j < lower.length && k < key.length) {
        const c = norm(lower[j]);
        if (c === "") {
          j++;
          continue;
        }
        if (c !== key[k]) break;
        j++;
        k++;
      }
      if (k === key.length) {
        found = i;
        out.push({ charStart: i, charEnd: j, start: w.start, end: w.end });
        cursor = j;
      }
      if (i - cursor > 40) break; // do not search the whole line for one word
    }
    if (found >= 0) matched++;
  }
  const total = words.filter((w) => norm(w.text || "")).length;
  if (!total || matched / total < 0.6) return null;
  // monotonic times only
  for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].start) return null;
  return out;
}

/** Character -> time by weight between anchors [{c, t}] (sorted, inclusive). */
function interp(spoken, anchors, c) {
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (c >= a.c && c <= b.c) {
      const wAll = weightOf(spoken.slice(a.c, b.c));
      const wPart = weightOf(spoken.slice(a.c, c));
      return wAll > 0 ? a.t + (wPart / wAll) * (b.t - a.t) : a.t;
    }
  }
  return anchors[anchors.length - 1].t;
}

/**
 * Align one line (times local to the line's WAV).
 * @param {object} line   normalised narration line
 * @param {{samples: Float32Array, sampleRate: number}} audio
 * @param {object[]} words engine/ASR words (may be empty)
 * @param {string} aligner auto | boundary | rms | ratio | whisper
 */
export function alignLine(line, audio, words, aligner = "auto") {
  const sp = analyzeSpeech(audio.samples, audio.sampleRate);
  const duration = audio.samples.length / audio.sampleRate;
  const spoken = line.spoken;
  const chunks = splitCaptions(spoken, line.pauses, line.lang, {
    terms: line.terms, inferredTerms: line.inferredTerms, breaks: line.breaks,
  });
  const notes = [];
  const speechStart = sp.voiced ? sp.speechStart : 0;
  const speechEnd = sp.voiced ? sp.speechEnd : duration;
  if (!sp.voiced) notes.push("no speech detected (silent line)");

  // Clause boundaries the voice should pause at (punctuation / inline pauses).
  const cuts = chunks.slice(1).map((c) => ({ c: c.charStart, kind: c.cutBefore }));
  const expected = [...new Set([...chunks.flatMap((c) => c.inner), ...cuts.filter((x) => x.kind !== "hard").map((x) => x.c)])].sort((a, b) => a - b);

  // ratio model: inline pauses are known durations, the rest shares by weight
  const ratioAnchors = () => {
    const anchors = [{ c: 0, t: speechStart }];
    const pauseTotal = line.pauses.reduce((a, p) => a + p.sec, 0);
    const talk = Math.max(0.05, speechEnd - speechStart - pauseTotal);
    const wAll = weightOf(spoken) || 1;
    let shift = 0;
    for (const p of line.pauses) {
      if (p.char <= 0 || p.char >= spoken.length) continue;
      const t = speechStart + (weightOf(spoken.slice(0, p.char)) / wAll) * talk + shift;
      anchors.push({ c: p.char, t }, { c: p.char, t: t + p.sec, start: true });
      shift += p.sec;
    }
    anchors.push({ c: spoken.length, t: speechEnd });
    return anchors;
  };

  let method = null;
  let anchors = null; // [{c, t}] with silences as (c, s.start), (c, s.end)
  let cutTimes = null; // caption switch times for cuts
  const mapped = aligner === "rms" || aligner === "ratio" ? null : mapWords(spoken, words);

  if (mapped && aligner !== "rms" && aligner !== "ratio") {
    method = aligner === "whisper" ? "whisper" : "boundary";
    anchors = [{ c: 0, t: Math.min(speechStart, mapped[0].start) }];
    for (const m of mapped) {
      const prev = anchors[anchors.length - 1];
      if (m.charStart > prev.c && m.start >= prev.t) anchors.push({ c: m.charStart, t: m.start });
    }
    anchors.push({ c: spoken.length, t: Math.max(speechEnd, anchors[anchors.length - 1].t) });
    let prevCut = -Infinity;
    cutTimes = cuts.map((cut) => {
      // Snap to the next boundary only when nothing but punctuation lies between; a
      // cut inside a sentence-level boundary (edge-tts) is placed by weight instead,
      // else every caption before the next sentence collapses to zero length.
      const w = mapped.find((m) => m.charStart >= cut.c);
      let t;
      if (w && weightOf(spoken.slice(cut.c, w.charStart)) === 0) {
        const s = sp.silences.find((x) => x.end >= w.start - 0.3 && x.end <= w.start + 0.12);
        t = s ? (s.start + s.end) / 2 : Math.max(0, w.start - 0.04);
      } else {
        const tw = interp(spoken, anchors, cut.c);
        // Only pauses inside this engine segment: the silence before the next
        // boundary belongs to that boundary, and an earlier cut may own one.
        const lo = Math.max(prevCut, [...anchors].reverse().find((a) => a.c <= cut.c)?.t ?? 0);
        const hi = w ? w.start - 0.3 : Infinity;
        const mid = (x) => (x.start + x.end) / 2;
        const near = sp.silences
          .filter((x) => mid(x) > lo && x.end < hi && Math.abs(mid(x) - tw) <= 0.6)
          .sort((a, b) => Math.abs(mid(a) - tw) - Math.abs(mid(b) - tw))[0];
        t = near ? mid(near) : tw;
      }
      prevCut = Math.max(prevCut, t);
      return t;
    });
  } else if (aligner === "boundary" || aligner === "whisper") {
    notes.push(`no usable word boundaries for ${aligner}; using RMS`);
  }

  if (!method && aligner !== "ratio" && sp.voiced) {
    const S = sp.silences;
    const soft = cuts.filter((x) => x.kind !== "hard");
    let chosen = null; // [{c, s}]
    if (expected.length && S.length >= expected.length) {
      const longest = [...S].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, expected.length).sort((a, b) => a.start - b.start);
      chosen = expected.map((c, i) => ({ c, s: longest[i] }));
    } else if (soft.length && S.length >= soft.length) {
      const longest = [...S].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, soft.length).sort((a, b) => a.start - b.start);
      chosen = soft.map((x, i) => ({ c: x.c, s: longest[i] }));
      notes.push(`only ${S.length} pauses for ${expected.length} clause boundaries; mapped the caption cuts only`);
    } else if (!soft.length) chosen = [];
    if (chosen) {
      anchors = [{ c: 0, t: speechStart }];
      for (const { c, s } of chosen) anchors.push({ c, t: s.start }, { c, t: s.end, start: true });
      anchors.push({ c: spoken.length, t: speechEnd });
      // sanity: each clause's share of time vs its share of weight within 2x
      const talk = anchors.reduce((a, x, i) => (i && !x.start ? a + (x.t - anchors[i - 1].t) : a), 0);
      const wAll = weightOf(spoken) || 1;
      let bad = null;
      for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i];
        const b = anchors[i + 1];
        if (b.c === a.c) continue;
        const w = weightOf(spoken.slice(a.c, b.c));
        if (w < 2) continue;
        const ratio = (b.t - a.t) / ((w / wAll) * talk);
        if (ratio > 2 || ratio < 0.5) bad = `clause "${spoken.slice(a.c, b.c).trim()}" takes ${(b.t - a.t).toFixed(2)} s (x${ratio.toFixed(2)} of its weight share)`;
      }
      if (bad) {
        notes.push(`pause map rejected: ${bad}`);
        anchors = null;
      } else {
        method = "rms";
        const byC = new Map(chosen.map((x) => [x.c, x.s]));
        cutTimes = cuts.map((cut) => {
          const s = byC.get(cut.c);
          return s ? (s.start + s.end) / 2 : interp(spoken, anchors, cut.c);
        });
      }
    } else notes.push(`found ${S.length} pauses for ${soft.length} caption cuts`);
  }

  let fallback = false;
  if (!method) {
    method = "ratio";
    fallback = aligner !== "ratio";
    anchors = ratioAnchors();
    cutTimes = cuts.map((cut) => {
      const p = line.pauses.find((x) => x.char === cut.c);
      const t = interp(spoken, anchors, cut.c);
      return p ? t + p.sec / 2 : t;
    });
  }

  // A character that begins a clause starts when its silence ends.
  const timeAt = (c) => anchors.find((a) => a.start && a.c === c)?.t ?? interp(spoken, anchors, c);

  const captions = chunks.map((ch, i) => ({
    text: ch.text,
    start: r3(i === 0 ? Math.max(0, speechStart - 0.05) : cutTimes[i - 1]),
    end: r3(i < chunks.length - 1 ? cutTimes[i] : speechEnd),
    charStart: ch.charStart,
  }));
  const cues = line.cues.map((c) => ({ name: c.name, text: c.text, t: r3(timeAt(c.charStart)) }));
  return {
    duration: r3(duration),
    speechStart: r3(speechStart),
    speechEnd: r3(speechEnd),
    peak: sp.peak,
    silences: sp.silences.length,
    method,
    fallback,
    notes,
    captions,
    cues,
  };
}

// ------------------------------------------------------------ whisper ----

function whisperWords(files, lang, model = "small") {
  if (!pyModule("faster_whisper")) {
    throw new Error("--aligner whisper needs faster-whisper (local, no cloud): `uv pip install faster-whisper` (check with `enargeia doctor`)");
  }
  const code = `
import sys, json
from faster_whisper import WhisperModel
files, lang, model = json.loads(sys.argv[1]), sys.argv[2], sys.argv[3]
m = WhisperModel(model, device="cpu", compute_type="int8")
out = {}
for f in files:
    segs, _ = m.transcribe(f, language=lang, word_timestamps=True, vad_filter=False)
    words, text = [], ""
    for s in segs:
        text += s.text
        for w in (s.words or []):
            words.append({"text": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)})
    out[f] = {"text": text.strip(), "words": words}
print(json.dumps(out, ensure_ascii=False))
`;
  const r = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", code, JSON.stringify(files), lang === "en" ? "en" : "zh", model], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 3_600_000,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  if (r.status !== 0) throw new Error(`faster-whisper failed: ${(r.stderr || "").slice(-600)}`);
  return JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
}

// Common zh homophone/variant pairs ASR swaps that are not mispronunciations.
const HOMOPHONES = [["的", "得", "地"], ["在", "再"], ["他", "她", "它"], ["做", "作"], ["那", "哪"], ["裡", "里", "裏"], ["像", "向", "象"], ["嗎", "嘛", "麼"], ["週", "周"], ["佈", "布"], ["台", "臺"], ["為", "爲"], ["於", "于"], ["個", "各"], ["機", "幾"]];
const canon = (ch) => {
  for (const g of HOMOPHONES) if (g.includes(ch)) return g[0];
  return ch;
};

/**
 * Pronunciation diff: technical (latin) terms the ASR did not hear, and CJK
 * runs that differ after folding common homophones.
 */
export function pronunciationDiff(expected, heard) {
  const latin = (s) => (s.match(/[A-Za-z][A-Za-z0-9+-]*/g) || []).map((w) => w.toLowerCase());
  const heardLatin = new Set(latin(heard));
  const missingTerms = latin(expected).filter((w) => !heardLatin.has(w));
  const a = [...expected].filter((c) => /[㐀-鿿]/.test(c)).map(canon);
  const b = [...heard].filter((c) => /[㐀-鿿]/.test(c)).map(canon);
  // LCS for similarity + unmatched runs
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const runs = [];
  let i = 0;
  let j = 0;
  let run = "";
  while (i < a.length) {
    if (j < b.length && a[i] === b[j]) {
      if (run.length >= 2) runs.push(run);
      run = "";
      i++;
      j++;
    } else if (j < b.length && dp[i][j + 1] >= dp[i + 1][j]) j++;
    else {
      run += a[i];
      i++;
    }
  }
  if (run.length >= 2) runs.push(run);
  const similarity = a.length ? dp[0][0] / a.length : 1;
  return { similarity: r3(similarity), missingTerms: [...new Set(missingTerms)], missingRuns: runs, suspect: missingTerms.length > 0 || similarity < 0.85 };
}

// ---------------------------------------------------------------- project ----

/**
 * Align a whole project; writes timing.json, captions.json and
 * audio/align-report.json (+ audio/pronunciation-report.json with whisper).
 */
export function alignProject(projectDir, { aligner = "auto", pronunciation = false, whisperModel = "small" } = {}) {
  if (!ALIGNERS.includes(aligner)) throw new Error(`unknown aligner "${aligner}" (use ${ALIGNERS.join("|")})`);
  const dir = path.resolve(projectDir);
  const nar = loadNarration(dir);
  const mfile = path.join(dir, "audio", "manifest.json");
  if (!existsSync(mfile)) throw new Error(`missing ${mfile}: run \`enargeia tts ${projectDir}\` first`);
  const manifest = JSON.parse(readFileSync(mfile, "utf8"));
  const byId = new Map(manifest.lines.map((l) => [l.id, l]));
  const stale = [];
  for (const line of nar.lines) {
    const m = byId.get(line.id);
    if (!m || m.hash !== lineHash({ engine: manifest.engine, voice: m.voice, rate: m.rate, text: line.text })) stale.push(line.id);
  }
  if (stale.length) throw new Error(`narration changed since the last tts run (${stale.join(", ")}): run \`enargeia tts ${projectDir}\` again`);

  const wavOf = (line) => path.join(dir, "audio", byId.get(line.id).wav);
  let asr = null;
  if (aligner === "whisper") asr = whisperWords(nar.lines.map(wavOf), nar.lang, whisperModel);

  const { timing: T } = nar;
  const report = { version: 1, aligner, engine: manifest.engine, lines: [], fallbackCount: 0 };
  const lines = [];
  const chapters = [];
  const captions = [];
  const cues = {};
  const pron = [];
  let cursor = T.leadIn;
  nar.chapters.forEach((ch, ci) => {
    let chStart = 0;
    if (ci > 0) {
      chStart = cursor;
      cursor += T.chapterGap;
    }
    chapters.push({ id: ch.id, label: ch.label, start: r3(chStart) });
    for (const line of ch.lines) {
      const file = wavOf(line);
      const audio = readWav(file);
      const meta = JSON.parse(readFileSync(file.replace(/\.wav$/, ".json"), "utf8"));
      const words = asr ? asr[file]?.words || [] : meta.words || [];
      const a = alignLine(line, audio, words, aligner);
      const start = cursor;
      lines.push({
        id: line.id,
        chapter: ch.id,
        text: line.spoken,
        start: r3(start),
        end: r3(start + a.duration),
        speechStart: r3(start + a.speechStart),
        speechEnd: r3(start + a.speechEnd),
        pauseAfter: line.pauseAfter,
        wav: byId.get(line.id).wav,
        method: a.method,
      });
      for (const c of a.captions) captions.push({ start: r3(start + c.start), end: r3(start + c.end), text: c.text, line: line.id });
      for (const c of a.cues) cues[c.name] = { t: r3(start + c.t), line: line.id, text: c.text };
      report.lines.push({ id: line.id, method: a.method, fallback: a.fallback, silences: a.silences, captions: a.captions.length, notes: a.notes, peakDbfs: r3(20 * Math.log10(Math.max(1e-9, a.peak))) });
      if (a.fallback) report.fallbackCount++;
      if (asr && pronunciation) pron.push({ id: line.id, expected: line.spoken, heard: asr[file]?.text || "", ...pronunciationDiff(line.spoken, asr[file]?.text || "") });
      cursor = start + a.duration + line.pauseAfter;
    }
  });
  const lastEnd = lines[lines.length - 1].end;
  const duration = r3(lastEnd + T.tail);
  chapters.forEach((c, i) => (c.end = i + 1 < chapters.length ? chapters[i + 1].start : duration));
  // A caption holds through short gaps (<= 0.4 s) so it never flickers off mid-thought.
  captions.forEach((c, i) => {
    const next = captions[i + 1];
    const limit = next ? next.start : duration;
    c.end = r3(Math.min(limit, c.end + 0.4));
  });

  report.captionBreaks = validateCaptions(captions, { lang: nar.lang, lines: linesById(nar), terms: nar.terms });
  const timing = { version: 1, engine: manifest.engine, aligner, duration, timing: T, chapters, lines, cues };
  writeFileSync(path.join(dir, "timing.json"), JSON.stringify(timing, null, 2), "utf8");
  writeFileSync(path.join(dir, "captions.json"), JSON.stringify({ version: 1, captions }, null, 2), "utf8");
  mkdirSync(path.join(dir, "audio"), { recursive: true });
  report.methods = report.lines.reduce((acc, l) => ((acc[l.method] = (acc[l.method] || 0) + 1), acc), {});
  writeFileSync(path.join(dir, "audio", "align-report.json"), JSON.stringify(report, null, 2), "utf8");
  if (pron.length) writeFileSync(path.join(dir, "audio", "pronunciation-report.json"), JSON.stringify({ version: 1, lines: pron, suspect: pron.filter((p) => p.suspect).map((p) => p.id) }, null, 2), "utf8");
  return { timing, captions, report, pronunciation: pron };
}
