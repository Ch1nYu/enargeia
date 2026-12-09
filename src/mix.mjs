// enargeia mix: timing.json + cached line WAVs -> audio/master.wav + .m4a (MIT).
//
// Stems are laid out in Node (sample exact, from timing.json), every line is
// resampled by ffmpeg, and ffmpeg sums the stems and encodes AAC:
//   voice  every line at its timing.json start, levelled to ~-20 dBFS RMS
//   bed    optional real local BGM file (looped, faded), ducked ~20 dB under
//          the voice (envelope from timing, or ffmpeg sidechain)
//   fx     optional chapter chime and micro-foley at cues
// Default: voice only, with natural silence between lines and chapters.
// Enargeia never synthesises music or sound effects: chime/foley/bgm are real
// audio files, either bundled CC0 presets (assets/sfx/, see src/sfx.mjs) or
// local paths. Their level is only scaled (peak / RMS) and ducked.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadNarration } from "./narration.mjs";
import { DEFAULT_CHIME, mixErrors, resolveSound } from "./sfx.mjs";
import { resolveTimeExpr } from "./timeref.mjs";
import { dbfs, decodeWav, fromDb, readWav, rmsWindows, writeWav } from "./wav.mjs";

export const SR = 48000;
export const MIX_DEFAULTS = {
  voiceRmsDb: -17, // speech RMS target (~-18..-16 LUFS integrated for a narrated film)
  chime: false, // false | "<CC0 preset>" | "<path to a local audio file>" (true = "chapter-soft")
  chimeFirst: false,
  chimeGainDb: -20, // chime peak, dBFS
  bgm: "none", // "none" | false | "<path to a local audio file>"
  bgmGainDb: -27, // bed level while nobody speaks
  duckDb: 20, // how far the bed drops under the voice
  duckMode: "envelope", // "envelope" | "sidechain"
  foley: [], // [{ at: "@cue" | seconds, sound: "<CC0 preset>" | "<file>", gainDb? }] ("kind" = alias of "sound")
  foleyGainDb: -22, // default foley peak, dBFS
  peakCeilingDb: -1,
};

const r3 = (x) => Math.round(x * 1000) / 1000;
const ff = (args) => spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], { encoding: "utf8", windowsHide: true, timeout: 600_000 });

// ------------------------------------------------------------- sounds ----

/** Decode a real audio file (preset or local path) to mono 48 kHz samples via ffmpeg. */
function decodeSound(file, tmpDir, tag) {
  const tmp = path.join(tmpDir, `sfx-${tag}.wav`);
  const r = ff(["-i", file, "-ac", "1", "-ar", String(SR), "-c:a", "pcm_s16le", tmp]);
  if (r.status !== 0) throw new Error(`ffmpeg could not read ${file}: ${r.stderr}`);
  return readWav(tmp).samples;
}

function normalizePeak(a, gainDb) {
  let p = 0;
  for (const x of a) p = Math.max(p, Math.abs(x));
  const k = p > 0 ? fromDb(gainDb) / p : 0;
  for (let i = 0; i < a.length; i++) a[i] *= k;
  return a;
}
function rmsOf(a, from = 0, to = a.length) {
  let s = 0;
  const lo = Math.max(0, from);
  const hi = Math.min(a.length, to);
  for (let i = lo; i < hi; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, hi - lo));
}
const add = (dst, src, at, gain = 1) => {
  const o = Math.round(at * SR);
  for (let i = 0; i < src.length && o + i < dst.length; i++) if (o + i >= 0) dst[o + i] += src[i] * gain;
};

/** Duck gain (linear) per sample: drops duckDb under speech, ramps 0.15 s in / 0.45 s out. */
export function duckEnvelope(n, spans, duckDb, { attack = 0.15, release = 0.45, lead = 0.1 } = {}) {
  const g = new Float32Array(n).fill(1);
  const low = fromDb(-duckDb);
  for (const [s, e] of spans) {
    const a0 = Math.round((s - lead - attack) * SR);
    const a1 = Math.round((s - lead) * SR);
    const r0 = Math.round(e * SR);
    const r1 = Math.round((e + release) * SR);
    for (let i = Math.max(0, a0); i < Math.min(n, r1); i++) {
      let v;
      if (i < a1) v = 1 + (low - 1) * ((i - a0) / Math.max(1, a1 - a0));
      else if (i <= r0) v = low;
      else v = low + (1 - low) * ((i - r0) / Math.max(1, r1 - r0));
      g[i] = Math.min(g[i], v);
    }
  }
  return g;
}

// ------------------------------------------------------------- mixing ----

function resampledLine(dir, wavRel) {
  const src = path.join(dir, "audio", wavRel);
  const dst = src.replace(/\.wav$/, `.${SR / 1000}k.wav`);
  if (!existsSync(dst) || statSync(dst).mtimeMs < statSync(src).mtimeMs) {
    const r = ff(["-i", src, "-ac", "1", "-ar", String(SR), "-c:a", "pcm_s16le", dst]);
    if (r.status !== 0) throw new Error(`ffmpeg resample failed for ${wavRel}: ${r.stderr}`);
  }
  return readWav(dst).samples;
}

/**
 * Mix a project. Returns { master, m4a, report } and writes audio/mix-report.json.
 * @param {object} [o.overrides] mix settings over narration.json "mix"
 */
export function mixProject(projectDir, { overrides = {} } = {}) {
  const dir = path.resolve(projectDir);
  const nar = loadNarration(dir);
  const tfile = path.join(dir, "timing.json");
  if (!existsSync(tfile)) throw new Error(`missing ${tfile}: run \`enargeia align ${projectDir}\` first`);
  const timing = JSON.parse(readFileSync(tfile, "utf8"));
  const cfg = { ...MIX_DEFAULTS, ...nar.mix, ...overrides };
  const errs = mixErrors(cfg);
  if (errs.length) throw new Error(`invalid mix settings:\n  - ${errs.join("\n  - ")}`);
  const bgmOn = cfg.bgm && cfg.bgm !== "none";
  const D = timing.duration;
  const n = Math.round(D * SR);
  const out = path.join(dir, "audio", "mix");
  mkdirSync(out, { recursive: true });

  // voice stem
  const voice = new Float32Array(n);
  for (const l of timing.lines) add(voice, resampledLine(dir, l.wav), l.start);
  const spans = timing.lines.map((l) => [l.speechStart, l.speechEnd]);
  let sq = 0;
  let cnt = 0;
  for (const [s, e] of spans) {
    const lo = Math.round(s * SR);
    const hi = Math.round(e * SR);
    for (let i = lo; i < hi; i++) sq += voice[i] * voice[i];
    cnt += Math.max(0, hi - lo);
  }
  const voiceRms = Math.sqrt(sq / Math.max(1, cnt));
  let vGain = voiceRms > 1e-5 ? fromDb(cfg.voiceRmsDb) / voiceRms : 1;
  let vPeak = 0;
  for (const x of voice) vPeak = Math.max(vPeak, Math.abs(x));
  vGain = Math.min(vGain, fromDb(cfg.peakCeilingDb - 0.5) / Math.max(1e-9, vPeak));
  for (let i = 0; i < n; i++) voice[i] *= vGain;

  // bed stem
  let bed = null;
  let bedSource = null;
  if (bgmOn) {
    const { file, source } = resolveSound(cfg.bgm, dir, "mix.bgm");
    const tmp = path.join(out, "bgm-src.wav");
    const r = ff(["-stream_loop", "-1", "-i", file, "-t", String(D), "-ac", "1", "-ar", String(SR), "-af", `afade=t=in:d=2,afade=t=out:st=${Math.max(0, D - 2.5)}:d=2.5`, tmp]);
    if (r.status !== 0) throw new Error(`ffmpeg could not read bgm ${file}: ${r.stderr}`);
    bed = new Float32Array(n);
    bed.set(readWav(tmp).samples.subarray(0, n));
    bedSource = source;
    // level: RMS of the bed = bgmGainDb
    const k = fromDb(cfg.bgmGainDb) / Math.max(1e-9, rmsOf(bed));
    for (let i = 0; i < n; i++) bed[i] *= k;
    if (cfg.duckMode === "envelope") {
      const g = duckEnvelope(n, spans, cfg.duckDb);
      for (let i = 0; i < n; i++) bed[i] *= g[i];
    }
  }

  // fx stem: chimes + foley
  const fx = new Float32Array(n);
  const chimes = [];
  let chimeSource = null;
  if (cfg.chime) {
    const { file, source } = resolveSound(cfg.chime === true ? DEFAULT_CHIME : cfg.chime, dir, "mix.chime");
    chimeSource = source;
    const c = normalizePeak(decodeSound(file, out, "chime"), cfg.chimeGainDb);
    timing.chapters.forEach((ch, i) => {
      if (i === 0 && !cfg.chimeFirst) return;
      const at = i === 0 ? Math.max(0, timing.lines[0].start - 0.5) : ch.start + 0.05;
      add(fx, c, at);
      chimes.push(r3(at));
    });
  }
  const foley = [];
  (cfg.foley || []).forEach((f, i) => {
    const at = resolveTimeExpr(f.at, timing);
    const { file, source } = resolveSound(f.sound ?? f.kind, dir, `mix.foley[${i}].sound`);
    const gainDb = f.gainDb ?? cfg.foleyGainDb;
    add(fx, normalizePeak(decodeSound(file, out, `foley-${i}`), gainDb), at);
    foley.push({ at: r3(at), sound: source, gainDb });
  });

  writeWav(path.join(out, "voice.wav"), voice, SR);
  writeWav(path.join(out, "fx.wav"), fx, SR);
  if (bed) writeWav(path.join(out, "bed.wav"), bed, SR);

  // pre-flight the sum so ffmpeg's master gain keeps the peak under the ceiling
  let peak = 0;
  if (!bed || cfg.duckMode === "envelope") {
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(voice[i] + fx[i] + (bed ? bed[i] : 0)));
  } else {
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(voice[i] + fx[i]) + (bed ? Math.abs(bed[i]) : 0));
  }
  const masterGainDb = peak > fromDb(cfg.peakCeilingDb) ? cfg.peakCeilingDb - dbfs(peak) : 0;

  // ffmpeg: sum the stems (+ optional sidechain duck), stereo 48 kHz
  const master = path.join(dir, "audio", "master.wav");
  const m4a = path.join(dir, "audio", "master.m4a");
  const inputs = ["-i", path.join(out, "voice.wav"), "-i", path.join(out, "fx.wav")];
  let graph;
  if (bed && cfg.duckMode === "sidechain") {
    inputs.push("-i", path.join(out, "bed.wav"));
    graph = `[0:a]asplit=2[v][sc];[2:a][sc]sidechaincompress=threshold=0.01:ratio=20:attack=20:release=450:makeup=1[bd];[v][1:a][bd]amix=inputs=3:normalize=0:duration=first,volume=${masterGainDb.toFixed(2)}dB[m]`;
  } else if (bed) {
    inputs.push("-i", path.join(out, "bed.wav"));
    graph = `[0:a][1:a][2:a]amix=inputs=3:normalize=0:duration=first,volume=${masterGainDb.toFixed(2)}dB[m]`;
  } else graph = `[0:a][1:a]amix=inputs=2:normalize=0:duration=first,volume=${masterGainDb.toFixed(2)}dB[m]`;
  let r = ff([...inputs, "-filter_complex", graph, "-map", "[m]", "-ac", "2", "-ar", String(SR), "-c:a", "pcm_s16le", master]);
  if (r.status !== 0) throw new Error(`ffmpeg mix failed: ${r.stderr}`);
  r = ff(["-i", master, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", m4a]);
  if (r.status !== 0) throw new Error(`ffmpeg AAC encode failed: ${r.stderr}`);

  const quality = audioQuality(dir, { timing });
  const duck = bed ? measureDuck(path.join(out, "bed.wav"), spans, D, cfg.duckMode === "sidechain" ? master : null) : null;
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    duration: D,
    settings: { ...cfg, foley: foley },
    voice: { lines: timing.lines.length, gainDb: r3(dbfs(vGain)) },
    bed: bed ? { source: bedSource, levelDb: cfg.bgmGainDb, duckDb: cfg.duckDb, mode: cfg.duckMode, measured: duck } : null,
    chimes,
    chimeSound: chimeSource,
    masterGainDb: r3(masterGainDb),
    files: { master: path.relative(dir, master), m4a: path.relative(dir, m4a) },
    quality,
  };
  writeFileSync(path.join(dir, "audio", "mix-report.json"), JSON.stringify(report, null, 2), "utf8");
  return { master, m4a, report };
}

/** Measured bed level under speech vs in pauses (envelope stem, or sidechain master minus voice is not separable: stem only). */
function measureDuck(bedWav, spans, D) {
  const bed = readWav(bedWav).samples;
  const inSpeech = [];
  const inPause = [];
  const { rms, win } = rmsWindows(bed, SR, 0.05);
  rms.forEach((v, i) => {
    const t = i * win + win / 2;
    if (t < 2.5 || t > D - 3) return; // skip fades
    const speaking = spans.some(([s, e]) => t >= s && t <= e);
    const quiet = spans.every(([s, e]) => t < s - 0.6 || t > e + 0.8);
    if (speaking) inSpeech.push(v);
    else if (quiet) inPause.push(v);
  });
  const mean = (a) => (a.length ? Math.sqrt(a.reduce((x, y) => x + y * y, 0) / a.length) : null);
  const sp = mean(inSpeech);
  const pa = mean(inPause);
  return { speechDb: sp ? r3(dbfs(sp)) : null, pauseDb: pa ? r3(dbfs(pa)) : null, depthDb: sp && pa ? r3(dbfs(pa) - dbfs(sp)) : null };
}

/** Integrated loudness (LUFS) and true-ish peak via ffmpeg ebur128. */
export function loudness(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"], { encoding: "utf8", windowsHide: true, timeout: 600_000 });
  const s = r.stderr || "";
  const tail = s.slice(s.lastIndexOf("Summary"));
  const I = /I:\s*(-?[\d.]+) LUFS/.exec(tail);
  const P = /Peak:\s*(-?[\d.]+|-inf) dBFS/.exec(tail);
  return { lufs: I ? Number(I[1]) : null, truePeakDb: P ? Number(P[1]) : null };
}

/**
 * Audio quality gate on audio/master.wav (used by mix and audit):
 *   audio_silent_line   a line's voice window is silent (< -45 dBFS RMS)
 *   audio_clipping      samples at full scale / peak >= -0.1 dBFS (error); > -1 dBFS (warning)
 *   audio_duration      |master - timing.json| or |master - scene.json| > 0.1 s
 * @returns {{ ok: boolean, findings: {severity, code, message}[], peakDb: number, duration: number, lufs: number|null }}
 */
export function audioQuality(projectDir, { timing, sceneDuration } = {}) {
  const dir = path.resolve(projectDir);
  const master = path.join(dir, "audio", "master.wav");
  const findings = [];
  const addF = (severity, code, message) => findings.push({ severity, code, message });
  if (!existsSync(master)) return { ok: false, findings: [{ severity: "error", code: "audio_missing", message: "audio/master.wav not found (run enargeia mix)" }] };
  timing ??= existsSync(path.join(dir, "timing.json")) ? JSON.parse(readFileSync(path.join(dir, "timing.json"), "utf8")) : null;
  const wav = decodeWav(readFileSync(master));
  const s = wav.samples;
  let peak = 0;
  let clipped = 0;
  // decodeWav averages channels; check raw interleaved samples for clipping too
  const raw = readFileSync(master);
  const dataAt = raw.indexOf("data", 12, "ascii") + 8;
  for (let i = dataAt; i + 1 < raw.length; i += 2) {
    const v = Math.abs(raw.readInt16LE(i));
    if (v >= 32767) clipped++;
  }
  for (const x of s) peak = Math.max(peak, Math.abs(x));
  const peakDb = r3(dbfs(peak));
  if (clipped > 0 || peakDb >= -0.1) addF("error", "audio_clipping", `${clipped} full-scale samples, peak ${peakDb} dBFS`);
  else if (peakDb > -1) addF("warning", "audio_clipping", `peak ${peakDb} dBFS is above the -1 dBFS ceiling`);
  if (timing) {
    const voicePath = path.join(dir, "audio", "mix", "voice.wav");
    const v = existsSync(voicePath) ? readWav(voicePath) : wav;
    for (const l of timing.lines) {
      const a = Math.round(l.start * v.sampleRate);
      const b = Math.round(l.end * v.sampleRate);
      const lv = dbfs(rmsOf(v.samples, a, b));
      if (!(lv > -45)) addF("error", "audio_silent_line", `line ${l.id} is silent (${Number.isFinite(lv) ? lv.toFixed(1) : "-inf"} dBFS RMS)`);
    }
    if (Math.abs(wav.duration - timing.duration) > 0.1) addF("error", "audio_duration", `master is ${wav.duration.toFixed(3)} s, timing.json says ${timing.duration} s`);
  }
  if (sceneDuration != null && Math.abs(wav.duration - sceneDuration) > 0.1) addF("error", "audio_duration", `master is ${wav.duration.toFixed(3)} s, scene.json duration is ${sceneDuration} s (> 0.1 s apart)`);
  const loud = loudness(master);
  addF("info", "audio_levels", `peak ${peakDb} dBFS, integrated ${loud.lufs ?? "?"} LUFS, ${wav.duration.toFixed(3)} s`);
  return { ok: !findings.some((f) => f.severity === "error"), findings, peakDb, duration: r3(wav.duration), lufs: loud.lufs };
}
