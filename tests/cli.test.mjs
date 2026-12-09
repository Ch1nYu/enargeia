import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI, copyProject, editNarration, SMOKE } from "./helpers.mjs";

const run = (...args) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", windowsHide: true, timeout: 120_000 });

test("--help lists every command", () => {
  const r = run("--help");
  assert.equal(r.status, 0, r.stderr);
  for (const word of ["doctor", "build <projectDir>", "--theme paper|obsidian", "check", "audit <projectDir>", "shots <projectDir>", "3x4", "render", "tts <projectDir>", "--dry-run", "--yes", "align <projectDir>", "--aligner", "mix <projectDir>", "--chime <preset|file>", "sfx [--json]", "--audio"]) {
    assert.ok(r.stdout.includes(word), `help mentions ${word}`);
  }
});

test("--version prints the package version", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const r = run("--version");
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

test("unknown command and unknown theme exit with code 2", () => {
  assert.equal(run("nope").status, 2);
  const r = run("build", SMOKE, "--theme", "neon");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown theme/);
});

test("doctor --json reports node, ffmpeg, hyperframes and chrome", () => {
  const r = run("doctor", "--json", "--no-probe");
  const report = JSON.parse(r.stdout);
  const byName = Object.fromEntries(report.checks.map((c) => [c.name, c]));
  for (const name of ["node", "python", "ffmpeg", "ffprobe", "hyperframes", "hf-cache", "chrome", "tts:sapi", "tts:edge", "tts:kokoro", "tts:gemini", "tts:fake", "align:faster-whisper", "align:rms"]) {
    assert.ok(byName[name], `doctor checks ${name}`);
  }
  if (process.platform === "win32") assert.equal(byName["tts:sapi"].status, "ok", byName["tts:sapi"].detail);
  assert.ok(!/AIza|sk-/.test(r.stdout), "doctor never prints credentials");
  assert.equal(byName.node.status, "ok");
  assert.equal(byName.hyperframes.status, "ok");
  assert.match(byName.hyperframes.detail, /v0\.10\./);
  if (process.platform === "win32" && !process.env.HYPERFRAMES_CACHE_DIR) {
    assert.match(byName["hf-cache"].detail, /\.enargeia\\hyperframes \(enargeia default/);
  }
  assert.equal(r.status, report.ok ? 0 : 1);
});

test("build writes player + HyperFrames composition for both themes", () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "enargeia-cli-"));
  for (const theme of ["paper", "obsidian"]) {
    const out = path.join(base, theme);
    const r = run("build", SMOKE, "--theme", theme, "--out", out);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`built ${theme}`));
    for (const f of ["index.html", "hyperframes/index.html", "hyperframes/enargeia.css", "hyperframes/film.js"]) {
      assert.ok(existsSync(path.join(out, f)), `${theme}: ${f} exists`);
    }
  }
});

test("build rejects a project without scene.json", () => {
  const empty = mkdtempSync(path.join(os.tmpdir(), "enargeia-empty-"));
  const r = run("build", empty);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing .*scene\.json/);
});

test(
  "doctor starts Chrome with its sandbox from the default cache (no env vars needed)",
  { skip: process.platform !== "win32" || process.env.HYPERFRAMES_CACHE_DIR || process.env.HYPERFRAMES_CHROME_SANDBOX ? "Windows default-cache check only" : false, timeout: 300_000 },
  () => {
    const r = spawnSync(process.execPath, [CLI, "doctor", "--json"], { encoding: "utf8", windowsHide: true, timeout: 280_000 });
    const byName = Object.fromEntries(JSON.parse(r.stdout).checks.map((c) => [c.name, c]));
    assert.equal(byName.chrome.status, "ok");
    assert.match(byName.chrome.detail, /[\\/]\.enargeia[\\/]hyperframes[\\/].*\(sandbox ok\)$/);
  },
);

test("sfx lists the bundled CC0 presets; mix rejects synthesised BGM with exit 2", () => {
  const r = run("sfx", "--json");
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.license, "CC0-1.0");
  assert.ok(j.presets.some((p) => p.name === "chapter-soft" && p.category === "chapter"));
  for (const p of j.presets) assert.ok(existsSync(p.path), p.path);
  const text = run("sfx");
  assert.match(text.stdout, /tick-light\s+emphasis/);
  const d = copyProject();
  editNarration(d, (n) => (n.mix = { bgm: "ambient" }));
  const m = run("mix", d);
  assert.equal(m.status, 2);
  assert.match(m.stderr, /does not synthesise background music/);
});
