// End to end: narration.json -> tts (fake) -> align -> mix -> build ->
// player with sound -> audit -> hyperframes check -> render (H.264 + AAC).
// Set ENARGEIA_SKIP_HF=1 to skip the HyperFrames check/render steps.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildFixture, copyProject, editNarration, launchChrome, openFilm, SMOKE } from "./helpers.mjs";
import { alignProject } from "../src/align.mjs";
import { auditFilm } from "../src/audit.mjs";
import { build } from "../src/build.mjs";
import { checkFindings, hyperframesBin, parseCheckJson, runHyperframes } from "../src/hyperframes.mjs";
import { audioQuality, mixProject } from "../src/mix.mjs";
import { runTts } from "../src/tts.mjs";

const skipHf = process.env.ENARGEIA_SKIP_HF === "1" ? "ENARGEIA_SKIP_HF=1" : !hyperframesBin() ? "hyperframes not installed" : false;

let dir;
let timing;
const built = {};
let browser;
before(async () => {
  dir = copyProject();
  await runTts(dir, { engine: "fake" });
  timing = alignProject(dir).timing;
  mixProject(dir);
  for (const theme of ["paper", "obsidian"]) built[theme] = build({ projectDir: dir, theme });
  browser = await launchChrome();
});
after(async () => browser?.close());

test("build resolves cue references and timed captions from timing.json / captions.json", () => {
  const b = built.paper;
  assert.equal(b.scene.duration, timing.duration, '"duration": "auto"');
  assert.deepEqual(b.scene.chapters.map((c) => c.start), timing.chapters.map((c) => c.start), '"chapters": "auto"');
  assert.deepEqual(b.scene.beats.map((x) => x.start), timing.chapters.map((c) => c.start));
  const caps = JSON.parse(readFileSync(path.join(dir, "captions.json"), "utf8")).captions;
  assert.deepEqual(b.scene.captions.map((c) => [c.start, c.text]), caps.map((c) => [c.start, c.text]));
  const comp = readFileSync(path.join(b.compositionDir, "index.html"), "utf8");
  assert.match(comp, new RegExp(`id="hero"[^>]*data-at="${timing.cues["gini-formula"].t}"`));
  assert.ok(!/="@|"@|line:s\d|chapter:c\d/.test(comp.replace(/<!--[\s\S]*?-->/g, "")), "no unresolved reference left");
});

test("soundtrack: embedded in the player, linked in the HyperFrames composition", () => {
  const b = built.paper;
  assert.equal(b.audio.mode, "embed");
  assert.ok(Math.abs(b.audio.duration - b.scene.duration) <= 0.1);
  const player = readFileSync(b.outFile, "utf8");
  assert.match(player, /<audio id="en-audio" preload="auto" src="data:audio\/mp4;base64,[A-Za-z0-9+/]{1000}/);
  assert.match(player, /class="en-mute"/);
  const comp = readFileSync(path.join(b.compositionDir, "index.html"), "utf8");
  assert.match(comp, new RegExp(`<audio id="en-soundtrack" class="clip" src="soundtrack.m4a" data-start="0" data-duration="${b.scene.duration}"`));
  assert.ok(existsSync(path.join(b.compositionDir, "soundtrack.m4a")));
  const ext = build({ projectDir: dir, theme: "paper", outDir: path.join(dir, "dist", "external"), audio: "external" });
  assert.match(readFileSync(ext.outFile, "utf8"), /<audio id="en-audio" preload="auto" src="soundtrack.m4a">/);
  assert.ok(existsSync(path.join(ext.outDir, "soundtrack.m4a")));
  const none = build({ projectDir: dir, theme: "paper", outDir: path.join(dir, "dist", "silent"), audio: "none" });
  assert.equal(none.audio, null);
  assert.ok(!existsSync(path.join(none.compositionDir, "soundtrack.m4a")));
});

test("player: Space / scrub / keys drive <audio> and seek(t) together; M mutes", { timeout: 120_000 }, async () => {
  const { page, errors } = await openFilm(browser, built.paper.outFile);
  try {
    const info = await page.evaluate(async () => {
      const a = window.__enargeia.audio;
      if (a.readyState < 1) await new Promise((r) => a.addEventListener("loadedmetadata", r, { once: true }));
      return { has: !!a, duration: a.duration };
    });
    assert.ok(info.has);
    assert.ok(Math.abs(info.duration - timing.duration) < 0.1, `audio ${info.duration} vs ${timing.duration}`);
    await page.keyboard.press("Space");
    await new Promise((r) => setTimeout(r, 1200));
    const playing = await page.evaluate(() => ({ t: window.__enargeia.getTime(), a: window.__enargeia.audio.currentTime, paused: window.__enargeia.audio.paused, p: window.__enargeia.isPlaying() }));
    assert.ok(playing.p && !playing.paused, "film and audio both play");
    assert.ok(playing.t > 0.5, `film clock advanced (${playing.t})`);
    assert.ok(Math.abs(playing.t - playing.a) < 0.15, `film ${playing.t} vs audio ${playing.a}`);
    await page.keyboard.press("Space");
    const paused = await page.evaluate(() => ({ paused: window.__enargeia.audio.paused, p: window.__enargeia.isPlaying() }));
    assert.ok(paused.paused && !paused.p);
    // keyboard nudge and chapter jump while paused keep audio on the film time
    await page.keyboard.press("2");
    const jumped = await page.evaluate(() => ({ t: window.__enargeia.getTime(), a: window.__enargeia.audio.currentTime }));
    assert.equal(jumped.t, timing.chapters[1].start);
    assert.ok(Math.abs(jumped.a - jumped.t) < 0.03, `audio follows the chapter jump (${jumped.a})`);
    // scrub bar drag
    await page.evaluate(() => document.documentElement.classList.add("en-interactive"));
    const box = await page.$eval(".en-scrub", (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await page.mouse.click(box.x + box.w * 0.75, box.y + box.h / 2);
    const scrub = await page.evaluate(() => ({ t: window.__enargeia.getTime(), a: window.__enargeia.audio.currentTime }));
    assert.ok(Math.abs(scrub.t - timing.duration * 0.75) < timing.duration * 0.02, `scrub to 75% (${scrub.t})`);
    assert.ok(Math.abs(scrub.a - scrub.t) < 0.03);
    await page.keyboard.press("m");
    assert.equal(await page.evaluate(() => window.__enargeia.audio.muted), true);
    assert.equal(await page.$eval(".en-mute", (b) => b.getAttribute("aria-pressed")), "true");
    await page.keyboard.press("m");
    assert.equal(await page.evaluate(() => window.__enargeia.audio.muted), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test("silent films keep the pure rAF player (no <audio>, no mute button)", { timeout: 60_000 }, async () => {
  const b = buildFixture(SMOKE).paper;
  const html = readFileSync(b.outFile, "utf8");
  assert.ok(!html.includes('<audio id="en-audio" preload') && !html.includes('class="en-mute"'));
  assert.equal(b.audio, null);
  const { page } = await openFilm(browser, b.outFile);
  try {
    await page.keyboard.press("Space");
    await new Promise((r) => setTimeout(r, 500));
    const s = await page.evaluate(() => ({ t: window.__enargeia.getTime(), audio: window.__enargeia.audio }));
    assert.equal(s.audio, null);
    assert.ok(s.t > 0.2, `rAF clock advanced (${s.t})`);
  } finally {
    await page.close();
  }
});

test("audit (paper): narrated film passes seek audit and the audio gate", { timeout: 300_000 }, async () => {
  const res = await auditFilm({ built: built.paper, browser });
  const q = audioQuality(dir, { sceneDuration: built.paper.scene.duration });
  const errors = [...res.findings, ...q.findings].filter((f) => f.severity === "error");
  assert.deepEqual(errors, []);
  assert.ok(q.ok);
});

test("editing one line re-synthesises only that line and the picture follows the new cue time", async () => {
  const d = copyProject();
  await runTts(d, { engine: "fake" });
  const before = alignProject(d).timing;
  editNarration(d, (n) => (n.chapters[1].lines[0].text = "我們把它寫成公式：@gini-formula「Gini 不純度」，等於一，減去每一類比例的平方和。"));
  const r = await runTts(d, { engine: "fake" });
  assert.equal(r.synthesized, 1);
  const after = alignProject(d).timing;
  assert.ok(after.cues["gini-formula"].t > before.cues["gini-formula"].t + 0.5, "cue moved later");
  const b = build({ projectDir: d, theme: "paper", audio: "none" });
  const comp = readFileSync(path.join(b.compositionDir, "index.html"), "utf8");
  assert.match(comp, new RegExp(`id="hero"[^>]*data-at="${after.cues["gini-formula"].t}"`));
});

for (const theme of ["paper", "obsidian"]) {
  test(`hyperframes check: narrated ${theme} has 0 errors / 0 warnings (no film_silent)`, { skip: skipHf, timeout: 300_000 }, async () => {
    const res = await runHyperframes(["check", built[theme].compositionDir, "--json", "--no-cache"]);
    const report = parseCheckJson(res.stdout);
    const findings = checkFindings(report);
    assert.equal(report.browserSkipped, false);
    assert.deepEqual(findings.filter((f) => f.severity === "error"), []);
    assert.deepEqual(findings.filter((f) => f.severity === "warning"), []);
    assert.ok(!findings.some((f) => /film_silent|audio_none/.test(f.code)), JSON.stringify(findings));
    assert.equal(res.code, 0);
  });
}

test("hyperframes render: MP4 has 1080p H.264 video + AAC audio of the film's length", { skip: skipHf, timeout: 600_000 }, async () => {
  const out = path.join(dir, "renders", "paper.mp4");
  const res = await runHyperframes(["render", built.paper.compositionDir, "-o", out, "-q", "draft", "--quiet"]);
  assert.equal(res.code, 0, res.stderr.slice(-800));
  const p = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,sample_rate,duration:format=duration", "-of", "json", out], { encoding: "utf8" });
  const info = JSON.parse(p.stdout);
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  assert.equal(v.codec_name, "h264");
  assert.equal(v.width, 1920);
  assert.equal(v.height, 1080);
  assert.equal(a.codec_name, "aac");
  const D = built.paper.scene.duration;
  assert.ok(Math.abs(Number(info.format.duration) - D) < 0.1, `mp4 ${info.format.duration} vs film ${D}`);
  assert.ok(Math.abs(Number(a.duration) - Number(v.duration)) < 0.1, `audio ${a.duration} vs video ${v.duration}`);
  // the rendered sound is the mix (same level) and starts on time
  const vol = (f) => /max_volume: (-?[\d.]+) dB/.exec(spawnSync("ffmpeg", ["-hide_banner", "-i", f, "-vn", "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr)[1];
  assert.ok(Math.abs(Number(vol(out)) - Number(vol(path.join(dir, "audio", "master.wav")))) < 1.5, "same peak as the master mix");
  const onset = (f) => Number(/silence_end: ([\d.]+)/.exec(spawnSync("ffmpeg", ["-hide_banner", "-i", f, "-vn", "-af", "silencedetect=n=-45dB:d=0.3", "-f", "null", "-"], { encoding: "utf8" }).stderr)?.[1]);
  assert.ok(Math.abs(onset(out) - onset(path.join(dir, "audio", "master.wav"))) < 0.05, "first sound lands on the same time");
});
