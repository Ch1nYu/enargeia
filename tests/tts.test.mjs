// TTS: hash cache, dry-run, paid gate (never reaches the network), fake + SAPI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { CLI, copyProject, editNarration } from "./helpers.mjs";
import { engines, lineHash, PaidGateError, planTts, runTts, sapiVoices } from "../src/tts.mjs";
import { analyzeSpeech, readWav } from "../src/wav.mjs";

const cacheWavs = (dir) => (existsSync(path.join(dir, "audio", "cache")) ? readdirSync(path.join(dir, "audio", "cache")).filter((f) => /^[0-9a-f]{64}\.wav$/.test(f)) : []);

test("hash = sha256(engine, voice, rate, text): any of the four changes it", () => {
  const base = { engine: "fake", voice: "v", rate: 0, text: "你好" };
  const h = lineHash(base);
  assert.match(h, /^[0-9a-f]{64}$/);
  for (const k of Object.keys(base)) assert.notEqual(lineHash({ ...base, [k]: k === "rate" ? 1 : `${base[k]}x` }), h, k);
});

test("dry-run plans without writing audio; fake synthesis then 100% cache hits; one edit re-synthesises one line", async () => {
  const dir = copyProject();
  const dry = await runTts(dir, { engine: "fake", dryRun: true });
  assert.equal(dry.plan.misses, 5);
  assert.equal(dry.plan.costUsd, 0);
  assert.equal(cacheWavs(dir).length, 0, "dry-run writes no audio");

  const first = await runTts(dir, { engine: "fake" });
  assert.equal(first.synthesized, 5);
  assert.equal(cacheWavs(dir).length, 5);
  const manifest = JSON.parse(readFileSync(path.join(dir, "audio", "manifest.json"), "utf8"));
  assert.equal(manifest.lines.length, 5);
  assert.ok(manifest.lines.every((l) => l.duration > 1 && l.words > 0));

  const again = await runTts(dir, { engine: "fake" });
  assert.equal(again.synthesized, 0, "unchanged narration: every line is a cache hit");
  assert.equal(again.plan.hits, 5);

  editNarration(dir, (n) => (n.chapters[1].lines[0].text = "@gini-formula「Gini 不純度」，是一減去平方和。"));
  // renaming a cue only (no audio change) must not re-synthesise either
  editNarration(dir, (n) => (n.chapters[0].lines[0].text = n.chapters[0].lines[0].text.replace("@dots", "@candy")));
  const plan = planTts(dir, { engine: "fake" });
  assert.deepEqual(plan.rows.filter((r) => !r.cached).map((r) => r.line.id), ["s2.1"]);
  const edited = await runTts(dir, { engine: "fake" });
  assert.equal(edited.synthesized, 1);
  assert.equal(cacheWavs(dir).length, 6, "old audio stays cached (undo is free)");
});

test("fake engine: deterministic audio with the pause structure of real TTS", () => {
  const dir = copyProject();
  const a = path.join(dir, "a.wav");
  const b = path.join(dir, "b.wav");
  const segs = [{ type: "text", text: "七顆紅，三顆藍。" }, { type: "pause", sec: 0.5 }, { type: "text", text: "Gini" }];
  engines.fake.synth([{ segments: segs, rate: 0, out: a }, { segments: segs, rate: 0, out: b }]);
  assert.deepEqual(readFileSync(a), readFileSync(b));
  const w = readWav(a);
  const sp = analyzeSpeech(w.samples, w.sampleRate);
  const long = sp.silences.filter((s) => s.end - s.start >= 0.12);
  assert.equal(long.length, 2, `comma pause + (full stop + [pause 0.5s]): ${JSON.stringify(sp.silences)}`);
  assert.ok(long[1].end - long[1].start > 0.8, "inline pause adds its exact length");
});

test("paid engine is refused without --yes and never calls the network", async () => {
  const dir = copyProject();
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("network must not be touched");
  };
  const saved = { g: process.env.GEMINI_API_KEY, o: process.env.GOOGLE_API_KEY };
  try {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const dry = await runTts(dir, { engine: "gemini", dryRun: true });
    assert.ok(dry.plan.paid);
    assert.ok(dry.plan.costUsd > 0 && dry.plan.costUsd < 0.05, `estimate $${dry.plan.costUsd}`);
    await assert.rejects(runTts(dir, { engine: "gemini" }), (e) => e instanceof PaidGateError && /--yes/.test(e.message));
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    // --yes without credentials: still refused before any request
    await assert.rejects(runTts(dir, { engine: "gemini", yes: true }), /unavailable|GEMINI_API_KEY/);
    assert.equal(calls, 0);
    assert.equal(cacheWavs(dir).length, 0);
  } finally {
    globalThis.fetch = realFetch;
    if (saved.g == null) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.g;
    if (saved.o != null) process.env.GOOGLE_API_KEY = saved.o;
  }
});

test("CLI: tts --dry-run prints the plan; a paid engine without --yes exits 3", () => {
  const dir = copyProject();
  const env = { ...process.env, GEMINI_API_KEY: "", GOOGLE_API_KEY: "" };
  const dry = spawnSync(process.execPath, [CLI, "tts", dir, "--engine", "fake", "--dry-run"], { encoding: "utf8", env });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /5 to synthesise · 0 cache hits/);
  assert.match(dry.stdout, /estimated cost: \$0\.0000/);
  const paid = spawnSync(process.execPath, [CLI, "tts", dir, "--engine", "gemini"], { encoding: "utf8", env });
  assert.equal(paid.status, 3, paid.stderr);
  assert.match(paid.stderr, /refusing paid TTS/);
});

const sapiSkip = process.platform !== "win32" ? "Windows only" : !sapiVoices().some((v) => /^zh/i.test(v.culture)) ? "no Chinese SAPI voice installed" : false;
test("SAPI (offline Windows voice): zh-TW voice auto-selected, 16 kHz WAV + word boundaries", { skip: sapiSkip, timeout: 120_000 }, async () => {
  const dir = copyProject(undefined, (d) => editNarration(d, (n) => (n.chapters = [n.chapters[0]])));
  const r = await runTts(dir, { engine: "sapi" });
  assert.equal(r.synthesized, 2);
  const m = JSON.parse(readFileSync(path.join(dir, "audio", "manifest.json"), "utf8"));
  for (const l of m.lines) {
    assert.match(l.voice, /^Microsoft /);
    assert.equal(l.sampleRate, 16000);
    assert.ok(l.duration > 1.5, `${l.id} ${l.duration}s`);
    assert.ok(l.words >= 3, `${l.id} has word boundaries`);
    const w = readWav(path.join(dir, "audio", l.wav));
    assert.ok(analyzeSpeech(w.samples, w.sampleRate).voiced, "audible speech");
  }
  const again = await runTts(dir, { engine: "sapi" });
  assert.equal(again.synthesized, 0);
});
