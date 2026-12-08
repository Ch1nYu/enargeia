// enargeia tts: hash-cached, pluggable TTS (MIT).
//
// Every line is cached by sha256(engine, voice, rate, text) in
// <project>/audio/cache/<hash>.wav (+ .json with word boundaries); an edited
// line re-synthesises alone, every other line is a cache hit. Paid engines
// are refused unless the run passes --yes (and --dry-run never synthesises).
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadNarration } from "./narration.mjs";
import { decodeWav, encodeWav, writeWav } from "./wav.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ENGINES = ["fake", "sapi", "edge", "kokoro", "gemini"];

/** Refusal of a paid call without explicit approval (exit code 3). */
export class PaidGateError extends Error {
  constructor(msg) {
    super(msg);
    this.code = "PAID_GATE";
  }
}

export function lineHash({ engine, voice, rate, text }) {
  return createHash("sha256").update(JSON.stringify([engine, voice, rate, text])).digest("hex");
}

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 600_000, ...opts });
const has = (cmd, args = ["--version"]) => {
  const r = run(cmd, args, { timeout: 30_000 });
  return !r.error && r.status === 0;
};
const python = () => (process.platform === "win32" ? "python" : "python3");
export function pyModule(mod) {
  const r = run(python(), ["-c", `import importlib.util,sys;sys.exit(0 if importlib.util.find_spec(${JSON.stringify(mod)}) else 1)`], { timeout: 30_000 });
  return !r.error && r.status === 0;
}
const rateFactor = (rate) => Math.max(0.5, 1 + Number(rate || 0) * 0.05);

// --------------------------------------------------------------- fake ----
// Deterministic synthetic "speech": tone bursts per syllable/word with the
// pause structure real TTS has (comma ~0.22 s, full stop ~0.35 s, inline
// pauses exact). Zero dependencies; also returns exact word boundaries.
const FAKE_SR = 24000;
const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/;
function fakeSynth(segments, rate) {
  const k = 1 / rateFactor(rate);
  const parts = [];
  const words = [];
  let t = 0;
  const silence = (sec) => {
    const n = Math.round(sec * k * FAKE_SR);
    parts.push(new Float32Array(n));
    t += n / FAKE_SR;
  };
  const tone = (sec, seed, text) => {
    const n = Math.round(sec * k * FAKE_SR);
    const a = new Float32Array(n);
    const f0 = 110 + (seed % 90);
    const att = Math.round(0.012 * FAKE_SR);
    const rel = Math.round(0.025 * FAKE_SR);
    for (let i = 0; i < n; i++) {
      const x = i / FAKE_SR;
      const env = Math.min(1, i / att, (n - i) / rel);
      a[i] = env * (0.3 * Math.sin(2 * Math.PI * f0 * x) + 0.14 * Math.sin(4 * Math.PI * f0 * x) + 0.07 * Math.sin(6 * Math.PI * f0 * x));
    }
    words.push({ text, start: r3(t), end: r3(t + n / FAKE_SR) });
    parts.push(a);
    t += n / FAKE_SR;
  };
  silence(0.08);
  for (const seg of segments) {
    if (seg.type === "pause") {
      parts.push(new Float32Array(Math.round(seg.sec * FAKE_SR)));
      t += Math.round(seg.sec * FAKE_SR) / FAKE_SR;
      continue;
    }
    const s = seg.text;
    for (let i = 0; i < s.length; ) {
      const ch = s[i];
      if (CJK.test(ch)) {
        tone(0.2, ch.codePointAt(0), ch);
        i++;
      } else if (/[A-Za-z0-9]/.test(ch)) {
        let j = i;
        while (j < s.length && /[A-Za-z0-9'’_+-]/.test(s[j])) j++;
        const w = s.slice(i, j);
        tone(0.06 + 0.055 * w.length, [...w].reduce((a, c) => a + c.charCodeAt(0), 0), w);
        i = j;
      } else if (/[，、：；,;:]/.test(ch)) {
        silence(0.22);
        i++;
      } else if (/[。！？!?…]/.test(ch) || (ch === "." && !/[A-Za-z0-9]/.test(s[i + 1] || ""))) {
        silence(0.35);
        i++;
      } else if (/\s/.test(ch)) {
        silence(0.05);
        i++;
      } else i++;
    }
  }
  silence(0.12);
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { samples: out, sampleRate: FAKE_SR, words };
}

// ------------------------------------------------------------- engines ----
let sapiVoicesMemo = null;
function sapiHost() {
  // pwsh (.NET) also sees the OneCore voices (e.g. Microsoft Yating);
  // Windows PowerShell 5.1 only sees the Desktop ones.
  if (has("pwsh", ["-NoProfile", "-Command", "exit 0"])) return "pwsh";
  return "powershell.exe";
}
function runSapi(spec, workDir) {
  mkdirSync(workDir, { recursive: true });
  const job = path.join(workDir, `sapi-job-${process.pid}-${Date.now()}.json`);
  writeFileSync(job, JSON.stringify(spec), "utf8");
  const r = run(sapiHost(), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(HERE, "sapi.ps1"), "-Job", job]);
  rmSync(job, { force: true });
  if (r.error || r.status !== 0) throw new Error(`SAPI failed: ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(0, 600)}`);
}

export function sapiVoices(workDir = path.join(os.tmpdir(), "enargeia-sapi")) {
  if (sapiVoicesMemo) return sapiVoicesMemo;
  if (process.platform !== "win32") return (sapiVoicesMemo = []);
  const out = path.join(workDir, `sapi-voices-${process.pid}.json`);
  try {
    runSapi({ mode: "voices", out }, workDir);
    const list = JSON.parse(readFileSync(out, "utf8").replace(/^﻿/, ""));
    sapiVoicesMemo = Array.isArray(list) ? list : [list];
  } catch {
    sapiVoicesMemo = [];
  } finally {
    rmSync(out, { force: true });
  }
  return sapiVoicesMemo;
}

const SAPI_PREF = {
  "zh-TW": ["Microsoft Yating", "Microsoft Hanhan Desktop", "Microsoft Hanhan", "Microsoft Zhiwei"],
  en: ["Microsoft Zira Desktop", "Microsoft David Desktop", "Microsoft Zira", "Microsoft Aria", "Microsoft David", "Microsoft Mark"],
};

export const engines = {
  fake: {
    name: "fake",
    paid: false,
    available: () => ({ ok: true, detail: "built in (deterministic synthetic tones)" }),
    resolveVoice: (lang, want) => (want && want !== "auto" ? want : `fake-${lang}`),
    synth(items) {
      return items.map((it) => {
        const r = fakeSynth(it.segments, it.rate);
        writeWav(it.out, r.samples, r.sampleRate);
        return { words: r.words };
      });
    },
  },
  sapi: {
    name: "sapi",
    paid: false,
    available(workDir) {
      if (process.platform !== "win32") return { ok: false, detail: "Windows only", hint: "use --engine fake/edge/kokoro" };
      const v = sapiVoices(workDir);
      if (!v.length) return { ok: false, detail: "System.Speech found no voices", hint: "install a Windows speech voice (Settings > Time & language > Speech)" };
      const zh = v.filter((x) => /^zh/i.test(x.culture)).map((x) => x.name);
      const en = v.filter((x) => /^en/i.test(x.culture)).map((x) => x.name);
      return { ok: true, detail: `${v.length} voices (zh: ${zh.join(", ") || "none"}; en: ${en.join(", ") || "none"})`, voices: v };
    },
    resolveVoice(lang, want, workDir) {
      const voices = sapiVoices(workDir);
      if (want && want !== "auto") {
        if (!voices.some((v) => v.name === want)) throw new Error(`SAPI voice "${want}" is not installed (have: ${voices.map((v) => v.name).join(", ")})`);
        return want;
      }
      for (const name of SAPI_PREF[lang] || []) if (voices.some((v) => v.name === name)) return name;
      const prefix = lang === "zh-TW" ? /^zh-TW/i : /^en/i;
      const any = voices.find((v) => prefix.test(v.culture)) || (lang === "zh-TW" ? voices.find((v) => /^zh/i.test(v.culture)) : null);
      if (!any) throw new Error(`no SAPI voice for ${lang} (have: ${voices.map((v) => `${v.name} [${v.culture}]`).join(", ") || "none"})`);
      return any.name;
    },
    synth(items, workDir) {
      const voices = sapiVoices(workDir);
      const result = path.join(workDir, `sapi-result-${process.pid}-${Date.now()}.json`);
      runSapi(
        {
          mode: "synth",
          result,
          items: items.map((it) => ({
            voice: it.voice,
            culture: voices.find((v) => v.name === it.voice)?.culture || (it.lang === "en" ? "en-US" : "zh-TW"),
            rate: Math.max(-10, Math.min(10, Math.round(Number(it.rate) || 0))),
            segments: it.segments,
            out: it.out,
          })),
        },
        workDir,
      );
      const res = JSON.parse(readFileSync(result, "utf8").replace(/^﻿/, ""));
      rmSync(result, { force: true });
      const list = Array.isArray(res) ? res : [res];
      return items.map((it, i) => {
        const ev = list[i]?.events ? (Array.isArray(list[i].events) ? list[i].events : [list[i].events]) : [];
        return { words: ev.map((e) => ({ text: String(e.text), start: r3(Number(e.t)) })) };
      });
    },
  },
  edge: {
    name: "edge",
    paid: false,
    network: true,
    available() {
      if (has("edge-tts", ["--help"])) return { ok: true, detail: "edge-tts CLI found (free online service, no key)" };
      return { ok: false, detail: "edge-tts not installed", hint: "optional: `uv tool install edge-tts` (free Microsoft online voices, needs network)" };
    },
    resolveVoice: (lang, want) => (want && want !== "auto" ? want : lang === "en" ? "en-US-AriaNeural" : "zh-TW-HsiaoChenNeural"),
    synth(items, workDir) {
      return items.map((it) => segmentwise(it, workDir, (text, base) => {
        const pct = Math.round((Number(it.rate) || 0) * 5);
        const r = run("edge-tts", ["--voice", it.voice, `--rate=${pct >= 0 ? "+" : ""}${pct}%`, "--text", text, "--write-media", `${base}.mp3`, "--write-subtitles", `${base}.vtt`]);
        if (r.status !== 0) throw new Error(`edge-tts failed: ${(r.stderr || "").slice(0, 400)}`);
        const words = existsSync(`${base}.vtt`) ? parseVtt(readFileSync(`${base}.vtt`, "utf8")) : [];
        return { audio: `${base}.mp3`, words };
      }));
    },
  },
  kokoro: {
    name: "kokoro",
    paid: false,
    available() {
      if (pyModule("kokoro")) return { ok: true, detail: "python package kokoro found (offline neural TTS)" };
      return { ok: false, detail: "kokoro not installed", hint: "optional: `uv pip install kokoro soundfile` (+ `misaki[zh]` for Chinese); ~300 MB model download on first use" };
    },
    resolveVoice: (lang, want) => (want && want !== "auto" ? want : lang === "en" ? "af_heart" : "zf_xiaobei"),
    synth(items, workDir) {
      return items.map((it) => segmentwise(it, workDir, (text, base) => {
        const code = `
import sys, wave, numpy as np
from kokoro import KPipeline
text, voice, speed, out, lang = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4], sys.argv[5]
pipe = KPipeline(lang_code=lang)
chunks = [np.asarray(a, dtype=np.float32) for _, _, a in pipe(text, voice=voice, speed=speed)]
audio = np.concatenate(chunks) if chunks else np.zeros(2400, dtype=np.float32)
with wave.open(out, "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000)
    w.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
`;
        const r = run(python(), ["-c", code, text, it.voice, String(rateFactor(it.rate)), `${base}.wav`, it.lang === "en" ? "a" : "z"]);
        if (r.status !== 0) throw new Error(`kokoro failed: ${(r.stderr || "").slice(-600)}`);
        return { audio: `${base}.wav`, words: [] };
      }));
    },
  },
  gemini: {
    name: "gemini",
    paid: true,
    network: true,
    available(_, env = process.env) {
      const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
      return key
        ? { ok: true, detail: "API key present in environment (PAID: --dry-run, then --yes)" }
        : { ok: false, detail: "no GEMINI_API_KEY / GOOGLE_API_KEY in environment (paid engine, optional)", hint: "only after a --dry-run estimate is approved" };
    },
    resolveVoice: (lang, want) => (want && want !== "auto" ? want : "Kore"),
    async synthAsync(items, workDir) {
      const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
      if (!key) throw new PaidGateError("gemini: no GEMINI_API_KEY / GOOGLE_API_KEY in the environment");
      const out = [];
      for (const it of items) {
        out.push(
          await segmentwiseAsync(it, workDir, async (text, base) => {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI.model}:generateContent`, {
              method: "POST",
              headers: { "content-type": "application/json", "x-goog-api-key": key },
              body: JSON.stringify({
                contents: [{ parts: [{ text }] }],
                generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: it.voice } } } },
              }),
            });
            if (!res.ok) throw new Error(`gemini HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
            const json = await res.json();
            const b64 = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
            if (!b64) throw new Error("gemini returned no audio");
            const pcm = Buffer.from(b64, "base64");
            const s = new Float32Array(pcm.length >> 1);
            for (let i = 0; i < s.length; i++) s[i] = pcm.readInt16LE(i * 2) / 32768;
            writeWav(`${base}.wav`, s, 24000);
            return { audio: `${base}.wav`, words: [] };
          }),
        );
      }
      return out;
    },
  },
};

/** Gemini TTS list prices (USD per 1M tokens) used only for the dry-run estimate. */
export const GEMINI = { model: "gemini-2.5-flash-preview-tts", inPerM: 0.5, outPerM: 10, audioTokensPerSec: 25, pricedAt: "2026-12 list price; re-check before approving" };

/** Rough spoken seconds of a text (zh ~4.2 chars/s, en ~2.6 words/s). */
export function estimateSeconds(text, lang) {
  const cjk = [...text].filter((c) => CJK.test(c)).length;
  const words = (text.match(/[A-Za-z0-9][A-Za-z0-9'’_+-]*/g) || []).length;
  return cjk / 4.2 + words / (lang === "en" ? 2.6 : 2.2);
}
export function estimateCost(engine, lines) {
  if (!engines[engine]?.paid) return 0;
  let usd = 0;
  for (const l of lines) {
    const sec = estimateSeconds(l.spoken, l.lang) + l.segments.filter((s) => s.type === "pause").reduce((a, s) => a + s.sec, 0);
    const inTok = Math.ceil(l.spoken.length * 1.2) + 8;
    usd += (inTok * GEMINI.inPerM + sec * GEMINI.audioTokensPerSec * GEMINI.outPerM) / 1e6;
  }
  return usd;
}

// Engines without native inline pauses: synthesise each text segment, decode
// to mono PCM, and join with exact silences (word times shifted to match).
function joinSegments(it, parts, workDir) {
  const SR = 24000;
  const chunks = [];
  const words = [];
  let t = 0;
  for (const p of parts) {
    if (p.pause != null) {
      chunks.push(new Float32Array(Math.round(p.pause * SR)));
      t += Math.round(p.pause * SR) / SR;
      continue;
    }
    const wav = p.audio.endsWith(".wav") ? p.audio : `${p.audio}.wav`;
    if (!p.audio.endsWith(".wav")) {
      const r = run("ffmpeg", ["-v", "error", "-y", "-i", p.audio, "-ac", "1", "-ar", String(SR), wav]);
      if (r.status !== 0) throw new Error(`ffmpeg decode failed: ${r.stderr}`);
    }
    const d = decodeWav(readFileSync(wav));
    const s = d.sampleRate === SR ? d.samples : resampleTo(d.samples, d.sampleRate, SR);
    for (const w of p.words) words.push({ ...w, start: r3(w.start + t), end: w.end != null ? r3(w.end + t) : undefined });
    chunks.push(s);
    t += s.length / SR;
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  writeWav(it.out, out, SR);
  return { words };
}
function resampleTo(samples, from, to) {
  const n = Math.round((samples.length * to) / from);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = samples[Math.min(samples.length - 1, Math.floor((i * from) / to))];
  return out;
}
function segmentwise(it, workDir, synthText) {
  const parts = [];
  it.segments.forEach((seg, i) => {
    if (seg.type === "pause") parts.push({ pause: seg.sec });
    else if (seg.text.trim()) parts.push(synthText(seg.text, path.join(workDir, `${path.basename(it.out, ".wav")}-${i}`)));
  });
  return joinSegments(it, parts, workDir);
}
async function segmentwiseAsync(it, workDir, synthText) {
  const parts = [];
  for (const [i, seg] of it.segments.entries()) {
    if (seg.type === "pause") parts.push({ pause: seg.sec });
    else if (seg.text.trim()) parts.push(await synthText(seg.text, path.join(workDir, `${path.basename(it.out, ".wav")}-${i}`)));
  }
  return joinSegments(it, parts, workDir);
}

/** WebVTT cues -> [{text, start, end}] (edge-tts word/sentence boundaries). */
export function parseVtt(src) {
  const out = [];
  const ts = (s) => {
    const p = s.trim().replace(",", ".").split(":").map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  };
  for (const block of src.replace(/\r/g, "").split(/\n\n+/)) {
    const m = /([\d:.,]+)\s*-->\s*([\d:.,]+)[^\n]*\n([\s\S]+)/.exec(block);
    if (m) out.push({ text: m[3].replace(/<[^>]+>/g, "").trim(), start: r3(ts(m[1])), end: r3(ts(m[2])) });
  }
  return out;
}

const r3 = (x) => Math.round(x * 1000) / 1000;

// ----------------------------------------------------------------- plan ----

/**
 * Resolve engine/voice per line and look every line up in the cache.
 * @returns {{ engine: string, rows: object[], hits: number, misses: number, chars: number, costUsd: number, paid: boolean }}
 */
export function planTts(projectDir, { engine: engineOverride, voice: voiceOverride, rate: rateOverride } = {}) {
  const dir = path.resolve(projectDir);
  const nar = loadNarration(dir);
  const engineName = engineOverride ?? nar.tts.engine;
  const engine = engines[engineName];
  if (!engine) throw new Error(`unknown TTS engine "${engineName}" (use ${ENGINES.join("|")})`);
  const workDir = path.join(dir, "audio", "cache");
  const rate = rateOverride ?? nar.tts.rate;
  const voiceCfg = voiceOverride ?? nar.tts.voice;
  const rows = nar.lines.map((line) => {
    const want = typeof voiceCfg === "object" && voiceCfg ? voiceCfg[line.lang] ?? "auto" : voiceCfg;
    const voice = engine.resolveVoice(line.lang, want, workDir);
    const hash = lineHash({ engine: engineName, voice, rate, text: line.text });
    const wav = path.join(workDir, `${hash}.wav`);
    return { line, voice, rate, hash, wav, cached: existsSync(wav) && existsSync(path.join(workDir, `${hash}.json`)) };
  });
  const miss = rows.filter((r) => !r.cached);
  return {
    dir,
    narration: nar,
    engine: engineName,
    paid: !!engine.paid,
    rows,
    hits: rows.length - miss.length,
    misses: miss.length,
    chars: rows.reduce((a, r) => a + [...r.line.spoken].length, 0),
    newChars: miss.reduce((a, r) => a + [...r.line.spoken].length, 0),
    costUsd: estimateCost(engineName, miss.map((r) => r.line)),
  };
}

export function formatPlan(plan) {
  const lines = [
    `tts plan (${plan.engine}${plan.paid ? ", PAID" : ", local/free"}): ${plan.rows.length} lines · ${plan.misses} to synthesise · ${plan.hits} cache hits`,
    `  characters: ${plan.chars} total, ${plan.newChars} new`,
    `  estimated cost: $${plan.costUsd.toFixed(4)}${plan.paid ? ` (${GEMINI.model}, ${GEMINI.pricedAt})` : " (local engine)"}`,
  ];
  for (const r of plan.rows) lines.push(`  ${r.cached ? "hit " : "NEW "} ${r.line.id.padEnd(8)} ${r.voice.padEnd(26)} ${r.hash.slice(0, 12)}  ${r.line.spoken.slice(0, 40)}`);
  return lines.join("\n");
}

/**
 * Synthesise missing lines (unless dryRun) and write audio/manifest.json.
 * Paid engines with lines to synthesise need yes === true.
 */
export async function runTts(projectDir, { engine, voice, rate, dryRun = false, yes = false, log = () => {} } = {}) {
  const plan = planTts(projectDir, { engine, voice, rate });
  if (dryRun) return { plan, synthesized: 0, dryRun: true };
  const eng = engines[plan.engine];
  const miss = plan.rows.filter((r) => !r.cached);
  if (eng.paid && miss.length && !yes) {
    throw new PaidGateError(
      `refusing paid TTS (${plan.engine}): ${miss.length} new lines, estimated $${plan.costUsd.toFixed(4)}. Review \`enargeia tts <dir> --engine ${plan.engine} --dry-run\`, then rerun with --yes to approve.`,
    );
  }
  const cacheDir = path.join(plan.dir, "audio", "cache");
  mkdirSync(cacheDir, { recursive: true });
  if (miss.length) {
    const av = eng.available(cacheDir);
    if (!av.ok) throw new Error(`TTS engine ${plan.engine} unavailable: ${av.detail}${av.hint ? ` (${av.hint})` : ""}`);
    const items = miss.map((r) => ({ segments: r.line.segments, voice: r.voice, rate: r.rate, lang: r.line.lang, out: `${r.wav}.part.wav` }));
    log(`synthesising ${items.length} line(s) with ${plan.engine}…`);
    const results = eng.synthAsync ? await eng.synthAsync(items, cacheDir) : eng.synth(items, cacheDir);
    miss.forEach((r, i) => {
      const part = items[i].out;
      const d = decodeWav(readFileSync(part));
      renameSync(part, r.wav);
      const meta = {
        engine: plan.engine,
        voice: r.voice,
        rate: r.rate,
        text: r.line.text,
        lang: r.line.lang,
        sampleRate: d.sampleRate,
        duration: r3(d.duration),
        words: (results[i]?.words || []).filter((w) => Number.isFinite(w.start) && w.start <= d.duration + 0.05),
        createdAt: new Date().toISOString(),
      };
      writeFileSync(path.join(cacheDir, `${r.hash}.json`), JSON.stringify(meta, null, 2), "utf8");
      r.cached = true;
    });
  }
  const manifest = {
    version: 1,
    engine: plan.engine,
    generatedAt: new Date().toISOString(),
    lines: plan.rows.map((r) => {
      const meta = JSON.parse(readFileSync(path.join(cacheDir, `${r.hash}.json`), "utf8"));
      return {
        id: r.line.id,
        chapter: r.line.chapter,
        hash: r.hash,
        wav: `cache/${r.hash}.wav`,
        voice: r.voice,
        rate: r.rate,
        lang: r.line.lang,
        duration: meta.duration,
        sampleRate: meta.sampleRate,
        words: meta.words.length,
      };
    }),
  };
  writeFileSync(path.join(plan.dir, "audio", "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return { plan, synthesized: miss.length, manifest };
}

export { encodeWav };
