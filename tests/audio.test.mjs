// align (boundary / RMS / ratio fallback) and mix (voice-only default, real CC0 chime/foley, ducked BGM file, quality gate).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { copyProject, editNarration, ROOT } from "./helpers.mjs";
import { alignProject } from "../src/align.mjs";
import { audioQuality, mixProject, SR } from "../src/mix.mjs";
import { captionUnits } from "../src/narration.mjs";
import { listSfx, SFX_DIR } from "../src/sfx.mjs";
import { runTts } from "../src/tts.mjs";
import { dbfs, readWav, writeWav } from "../src/wav.mjs";

let dir;
before(async () => {
  dir = copyProject();
  await runTts(dir, { engine: "fake" });
});

const manifest = (d) => JSON.parse(readFileSync(path.join(d, "audio", "manifest.json"), "utf8"));
const rmsDb = (s, a, b) => {
  let q = 0;
  for (let i = Math.max(0, a); i < Math.min(s.length, b); i++) q += s[i] * s[i];
  return dbfs(Math.sqrt(q / Math.max(1, b - a)));
};

test("align: engine boundaries and zero-dependency RMS pauses agree; captions <= 15 units", () => {
  const b = alignProject(dir, { aligner: "auto" });
  assert.deepEqual(b.report.methods, { boundary: 5 });
  const r = alignProject(dir, { aligner: "rms" });
  assert.deepEqual(r.report.methods, { rms: 5 });
  assert.equal(r.report.fallbackCount, 0);
  assert.equal(r.captions.length, b.captions.length);
  r.captions.forEach((c, i) => {
    assert.equal(c.text, b.captions[i].text);
    assert.ok(Math.abs(c.start - b.captions[i].start) < 0.15, `${c.text}: rms ${c.start} vs boundary ${b.captions[i].start}`);
    assert.ok(captionUnits(c.text, "zh-TW") <= 15, c.text);
    assert.ok(c.end > c.start);
  });
  for (const [name, cue] of Object.entries(r.timing.cues)) {
    assert.ok(Math.abs(cue.t - b.timing.cues[name].t) < 0.25, `@${name}: rms ${cue.t} vs boundary ${b.timing.cues[name].t}`);
  }
});

test("align: timeline layout follows leadIn / pauseAfter / chapterGap / tail", () => {
  const { timing } = alignProject(dir, { aligner: "rms" });
  const T = timing.timing;
  const L = Object.fromEntries(timing.lines.map((l) => [l.id, l]));
  assert.equal(L["s1.1"].start, T.leadIn);
  assert.ok(Math.abs(L["s1.2"].start - (L["s1.1"].end + 0.45)) < 0.002);
  const c2 = timing.chapters.find((c) => c.id === "c2");
  assert.ok(Math.abs(c2.start - (L["s1.2"].end + 0.6)) < 0.002, "chapter starts after the last line's pause");
  assert.ok(Math.abs(L["s2.1"].start - (c2.start + T.chapterGap)) < 0.002, "chime room before the first line");
  assert.ok(Math.abs(timing.duration - (L["s3.2"].end + T.tail)) < 0.002);
  // the cue sits inside its line's voice, after the line starts
  const cue = timing.cues["gini-value"];
  assert.ok(cue.t > L["s3.2"].speechStart + 0.5 && cue.t < L["s3.2"].speechEnd);
});

test("align: a line with no usable pauses falls back to the character ratio and is flagged", async () => {
  const d = copyProject();
  await runTts(d, { engine: "fake" });
  const m = manifest(d);
  const line = m.lines.find((l) => l.id === "s1.1");
  const wav = path.join(d, "audio", line.wav);
  const w = readWav(wav);
  const s = new Float32Array(w.samples.length);
  for (let i = 0; i < s.length; i++) s[i] = 0.3 * Math.sin((2 * Math.PI * 180 * i) / w.sampleRate); // one long tone
  writeWav(wav, s, w.sampleRate);
  const r = alignProject(d, { aligner: "rms" });
  const rep = r.report.lines.find((l) => l.id === "s1.1");
  assert.equal(rep.method, "ratio");
  assert.equal(rep.fallback, true);
  assert.equal(r.report.fallbackCount, 1);
  assert.ok(rep.notes.length);
});

test("align refuses stale audio after narration edits (rerun tts)", async () => {
  const d = copyProject();
  await runTts(d, { engine: "fake" });
  editNarration(d, (n) => (n.chapters[2].lines[1].text = "@minus「一減零點五八」，得到@gini-value「零點四二」。"));
  assert.throws(() => alignProject(d), /narration changed since the last tts run \(s3\.2\)/);
});

const peakDb = (s) => {
  let p = 0;
  for (const x of s) p = Math.max(p, Math.abs(x));
  return dbfs(p);
};

test("mix default: pure voice with natural silence (no bed, no chime, no foley)", () => {
  const { timing } = alignProject(dir, { aligner: "auto" });
  const { report, m4a } = mixProject(dir);
  assert.ok(report.quality.ok, JSON.stringify(report.quality.findings));
  assert.equal(report.bed, null);
  assert.deepEqual(report.chimes, []);
  assert.equal(report.chimeSound, null);
  assert.deepEqual(report.settings.foley, []);
  assert.equal(report.settings.bgm, "none");
  assert.equal(report.settings.chime, false);
  assert.ok(!existsSync(path.join(dir, "audio", "mix", "bed.wav")) || report.bed === null);
  const fx = readWav(path.join(dir, "audio", "mix", "fx.wav")).samples;
  assert.equal(peakDb(fx), -Infinity, "fx stem is digital silence");
  // the gap between chapters is natural silence in the master
  const master = readWav(path.join(dir, "audio", "master.wav")).samples;
  const c2 = timing.chapters.find((c) => c.id === "c2").start;
  const at = (t) => Math.round(t * SR);
  assert.ok(rmsDb(master, at(c2 + 0.05), at(c2 + 0.6)) < -80, "chapter gap is silent");
  assert.ok(report.quality.peakDb <= -1, `peak ${report.quality.peakDb}`);
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,sample_rate,channels:format=duration", "-of", "json", m4a], { encoding: "utf8" });
  const info = JSON.parse(probe.stdout);
  assert.equal(info.streams[0].codec_name, "aac");
  assert.equal(info.streams[0].sample_rate, "48000");
  assert.ok(Math.abs(Number(info.format.duration) - timing.duration) < 0.05, `m4a ${info.format.duration} vs ${timing.duration}`);
});

test("mix: bundled CC0 chime + foley presets land on time at restrained levels, no clipping", () => {
  const { timing } = alignProject(dir, { aligner: "auto" });
  const { report } = mixProject(dir, {
    overrides: { chime: "chapter-soft", foley: [{ at: "@gini-value", sound: "pop-subtle" }, { at: "@dots", kind: "tick-light", gainDb: -26 }] },
  });
  assert.ok(report.quality.ok, JSON.stringify(report.quality.findings));
  assert.equal(report.chimeSound, "chapter-soft");
  const c2 = timing.chapters.find((c) => c.id === "c2").start;
  const c3 = timing.chapters.find((c) => c.id === "c3").start;
  assert.deepEqual(report.chimes, [Math.round((c2 + 0.05) * 1000) / 1000, Math.round((c3 + 0.05) * 1000) / 1000]);
  assert.deepEqual(report.settings.foley.map((f) => [f.sound, f.gainDb]), [["pop-subtle", -22], ["tick-light", -26]]);
  const fx = readWav(path.join(dir, "audio", "mix", "fx.wav")).samples;
  const at = (t) => Math.round(t * SR);
  assert.ok(rmsDb(fx, at(c2 + 0.05), at(c2 + 0.35)) > -45, "chime sounds at the chapter change");
  assert.ok(rmsDb(fx, at(c2 - 1.0), at(c2)) < -90, "nothing before it");
  const chimePeak = peakDb(fx.subarray(at(c2), at(c2 + 0.5)));
  assert.ok(Math.abs(chimePeak - -20) < 0.5, `chime peak ${chimePeak} dBFS`);
  const drop = timing.cues["gini-value"].t;
  assert.ok(rmsDb(fx, at(drop), at(drop + 0.1)) > -50, "foley at @gini-value");
  assert.ok(peakDb(fx.subarray(at(drop), at(drop + 0.3))) <= -21.5, "foley stays under -22 dBFS-ish");
  const dots = timing.cues.dots.t;
  assert.ok(rmsDb(fx, at(dots), at(dots + 0.05)) > -60, "tick at @dots");
  assert.ok(report.quality.peakDb <= -1, `peak ${report.quality.peakDb}`);
  // chime: true is shorthand for the default real CC0 preset
  assert.equal(mixProject(dir, { overrides: { chime: true } }).report.chimeSound, "chapter-soft");
});

test("mix: a real BGM file is looped, faded and ducked (envelope and sidechain)", () => {
  const bgm = path.join(dir, "my-bgm.wav");
  // test-only fixture file: the mixer itself never generates audio
  const s = new Float32Array(SR * 3);
  for (let i = 0; i < s.length; i++) s[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / SR);
  writeWav(bgm, s, SR);
  const env = mixProject(dir, { overrides: { bgm: "my-bgm.wav" } });
  assert.ok(env.report.quality.ok, JSON.stringify(env.report.quality.findings));
  assert.equal(env.report.bed.source, "my-bgm.wav");
  const d = env.report.bed.measured;
  assert.ok(d.depthDb >= 17 && d.depthDb <= 23, `duck depth ${d.depthDb} dB`);
  assert.ok(Math.abs(d.pauseDb - -27) < 1.5, `bed level in pauses ${d.pauseDb}`);
  const r = mixProject(dir, { overrides: { bgm: "my-bgm.wav", duckMode: "sidechain" } });
  assert.ok(r.report.quality.ok, JSON.stringify(r.report.quality.findings));
  assert.equal(r.report.bed.mode, "sidechain");
  const off = mixProject(dir, { overrides: { bgm: false, chime: false } });
  assert.equal(off.report.bed, null);
  assert.deepEqual(off.report.chimes, []);
});

test("mix refuses synthesised BGM, unknown presets and missing files with clear errors", () => {
  assert.throws(() => mixProject(dir, { overrides: { bgm: "ambient" } }), /does not synthesise background music/);
  assert.throws(() => mixProject(dir, { overrides: { chime: "triad" } }), /mix\.chime: unknown SFX preset "triad" — bundled CC0 presets: chapter-soft/);
  assert.throws(() => mixProject(dir, { overrides: { foley: [{ at: "@gini-value", kind: "drop" }] } }), /mix\.foley\[0\]\.sound: unknown SFX preset "drop"/);
  assert.throws(() => mixProject(dir, { overrides: { bgm: "missing.mp3" } }), /audio file not found: .*missing\.mp3/);
  assert.throws(() => mixProject(dir, { overrides: { foley: [{ at: "@nope", sound: "tick-light" }] } }), /unknown time reference "@nope"/);
});

test("the mixer and SFX catalog contain no waveform synthesis; every preset is a real bundled file", () => {
  for (const f of ["mix.mjs", "sfx.mjs"]) {
    const src = readFileSync(path.join(ROOT, "src", f), "utf8");
    assert.ok(!/Math\.(sin|cos|random)\b|synth(Chime|Foley|Ambient)/.test(src), `${f} has no oscillator/noise synthesis`);
  }
  const rows = listSfx();
  assert.ok(rows.length >= 8 && rows.length <= 10);
  assert.deepEqual([...new Set(rows.map((r) => r.category))].sort(), ["chapter", "emphasis", "step"]);
  const credits = readFileSync(path.join(SFX_DIR, "CREDITS.md"), "utf8");
  assert.match(credits, /CC0 1\.0 Universal/);
  for (const r of rows) {
    assert.ok(existsSync(r.path), r.path);
    assert.ok(credits.includes(r.file), `${r.file} is credited`);
    const p = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json", r.path], { encoding: "utf8" });
    const info = JSON.parse(p.stdout);
    assert.equal(info.streams[0].sample_rate, "48000");
    assert.equal(info.streams[0].channels, 1);
    assert.ok(Math.abs(Number(info.format.duration) - r.duration) < 0.01, `${r.name} duration`);
    assert.ok(r.duration < (r.category === "chapter" ? 0.7 : r.category === "emphasis" ? 0.35 : 0.25), `${r.name} is short`);
  }
});

test("quality gate catches clipping, a silent line and a length mismatch", () => {
  // reuse the mixed project's audio + timing in a scratch copy
  const d = copyProject();
  cpSync(path.join(dir, "audio"), path.join(d, "audio"), { recursive: true });
  copyFileSync(path.join(dir, "timing.json"), path.join(d, "timing.json"));
  mixProject(d);
  assert.ok(audioQuality(d).ok);
  assert.ok(audioQuality(d, { sceneDuration: JSON.parse(readFileSync(path.join(d, "timing.json"), "utf8")).duration + 0.08 }).ok, "0.08 s is within tolerance");
  const long = audioQuality(d, { sceneDuration: 99 });
  assert.ok(long.findings.some((f) => f.code === "audio_duration" && f.severity === "error"));

  const master = path.join(d, "audio", "master.wav");
  const w = readWav(master);
  const loud = w.samples.map((x, i) => (i % 4800 < 10 ? 1 : x));
  writeWav(master, loud, w.sampleRate);
  const clip = audioQuality(d);
  assert.ok(clip.findings.some((f) => f.code === "audio_clipping" && f.severity === "error"), JSON.stringify(clip.findings));

  const timing = JSON.parse(readFileSync(path.join(d, "timing.json"), "utf8"));
  const voice = path.join(d, "audio", "mix", "voice.wav");
  const v = readWav(voice);
  const l = timing.lines[1];
  for (let i = Math.round(l.start * SR); i < Math.round(l.end * SR); i++) v.samples[i] = 0;
  writeWav(voice, v.samples, v.sampleRate);
  const silent = audioQuality(d);
  assert.ok(silent.findings.some((f) => f.code === "audio_silent_line" && f.message.includes(l.id)));
});
