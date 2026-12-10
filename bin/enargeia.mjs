#!/usr/bin/env node
// enargeia CLI (MIT). Node 22+ ESM.
import { parseArgs } from "node:util";
import path from "node:path";
import { build, THEMES, packageVersion } from "../src/build.mjs";
import { doctor } from "../src/doctor.mjs";
import { runHyperframes, parseCheckJson, checkFindings, ensureChrome } from "../src/hyperframes.mjs";

const HELP = `enargeia ${packageVersion()} - cue-synced animated explainer engine

Usage:
  enargeia <command> [options]

Commands:
  doctor [--json] [--no-probe]     Check Node, Python, ffmpeg, HyperFrames, Chrome, fonts
  build <projectDir>               Build an offline HTML film from scene.json + scene.html
      --theme paper|obsidian|all   Theme (default: scene.json "theme" or paper)
      --out <dir>                  Output folder (default: <projectDir>/dist/<theme>)
      --fonts auto|embed|local     Font strategy (default: auto = embed subset when possible)
  check <projectDir> [--theme ...] Build, then run \`hyperframes check\` on the output
      --strict                     Fail on HyperFrames warnings too
  audit <projectDir> [--theme ...] Build, then seek-audit both outputs: zones, ink overlap
                                   (incl. sub/superscripts), type floor, subject >= 50%,
                                   no cards/shadows, WCAG contrast, seek determinism,
                                   first frame, static stretches
                                   -> <projectDir>/checks/audit-report.md (exit 1 on error)
  shots <projectDir> [--theme ...] Build, then 3x4 contact sheets at every step end - 0.2 s
                                   and transition middles -> <projectDir>/shots/<theme>/
  render <projectDir> [--theme ...] Build, then render MP4 with HyperFrames
      -o, --output <file.mp4>      Output file (default: <projectDir>/renders/<theme>.mp4)
      --quality draft|looks|delivery

Narration (narration.json -> audio/, timing.json, captions.json):
  tts <projectDir>                 Synthesise lines into audio/cache/<sha256>.wav (cached per
                                   engine+voice+rate+text) and write audio/manifest.json
      --engine fake|sapi|edge|kokoro|gemini   (default: narration.json tts.engine)
      --voice <name|auto>  --rate <-10..10>
      --dry-run                    Print new vs cached lines, characters and estimated cost
      --yes                        Approve a PAID engine (gemini); refused without it
  align <projectDir>               timing.json (line/chapter/cue seconds), captions.json
                                   (<= 15 CJK chars / 8 words), audio/align-report.json
      --aligner auto|boundary|rms|ratio|whisper  (default auto: engine word boundaries,
                                   else 20 ms RMS pause mapping, else ratio = fallback)
      --pronunciation              With --aligner whisper: audio/pronunciation-report.json
  mix <projectDir>                 audio/master.wav + master.m4a; default = voice only with
                                   natural silence. Optional real sounds only (never
                                   synthesised): chapter chime, micro-foley at cues, ducked
                                   BGM file; peak / silence / length gate
      --bgm <file>|none  --chime <preset|file>  --no-chime
      --duck-db <dB>  --duck-mode envelope|sidechain
  sfx [--json]                     List the bundled CC0 1.0 SFX presets (assets/sfx/,
                                   audition page: assets/sfx/audition.html)
  build/check/audit/render use timing.json, captions.json and audio/master.m4a when present
      --audio auto|embed|external|none   Player soundtrack (default auto = embed)

  --help, -h                       Show this help
  --version, -v                    Print the version

Player keys (open dist/<theme>/index.html in a browser):
  Space play/pause · ←/→ ±1 s (Shift ±5 s) · , / . ±1 frame · [ / ] chapter · 1-9 chapter · Home/End · M mute
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  strict: true,
  options: {
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
    json: { type: "boolean" },
    "no-probe": { type: "boolean" },
    theme: { type: "string" },
    out: { type: "string" },
    fonts: { type: "string", default: "auto" },
    strict: { type: "boolean" },
    output: { type: "string", short: "o" },
    quality: { type: "string", default: "looks" },
    engine: { type: "string" },
    voice: { type: "string" },
    rate: { type: "string" },
    "dry-run": { type: "boolean" },
    yes: { type: "boolean" },
    aligner: { type: "string", default: "auto" },
    pronunciation: { type: "boolean" },
    "whisper-model": { type: "string", default: "small" },
    bgm: { type: "string" },
    chime: { type: "string" },
    "no-chime": { type: "boolean" },
    "duck-db": { type: "string" },
    "duck-mode": { type: "string" },
    audio: { type: "string" },
  },
});

const [command, target] = positionals;

function fail(msg, code = 1) {
  console.error(`enargeia: ${msg}`);
  process.exit(code);
}

function themesFor(opt) {
  if (opt === "all") return THEMES;
  if (opt && !THEMES.includes(opt)) fail(`unknown theme "${opt}" (use ${THEMES.join("|")}|all)`, 2);
  return [opt];
}

function doBuild(theme, outOverride) {
  const r = build({ projectDir: target, theme, outDir: outOverride, fonts: values.fonts, audio: values.audio });
  console.log(`built ${r.theme}: ${r.outFile} (${(r.bytes / 1024).toFixed(1)} KiB, fonts: ${r.fonts.mode})`);
  console.log(`  · HyperFrames composition: ${r.compositionDir}`);
  if (r.audio) console.log(`  · soundtrack: ${r.audio.mode} (${(r.audio.bytes / 1024).toFixed(1)} KiB AAC, ${r.audio.duration} s; film ${r.scene.duration} s)`);
  for (const n of r.fonts.notes) console.log(`  · ${n}`);
  for (const w of r.warnings) console.log(`  ! ${w}`);
  return r;
}

function printQuality(q) {
  for (const f of q.findings) console.log(`  ${f.severity.padEnd(7)} ${f.code.padEnd(20)} ${f.message}`);
}

async function main() {
  if (values.version) return console.log(packageVersion());
  if (values.help || !command || command === "help") return console.log(HELP);

  switch (command) {
    case "doctor": {
      const r = await doctor({ probe: !values["no-probe"] });
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        for (const c of r.checks) {
          const mark = c.status === "ok" ? "✓" : c.status === "warn" ? "!" : "✗";
          console.log(`  ${mark} ${c.name.padEnd(22)} ${c.detail}`);
          if (c.hint) console.log(`    ${" ".repeat(22)} → ${c.hint}`);
        }
        console.log(r.ok ? "\nRequired checks passed." : "\nSome required checks failed.");
      }
      process.exitCode = r.ok ? 0 : 1;
      return;
    }
    case "tts": {
      if (!target) fail("tts needs <projectDir>", 2);
      const { runTts, formatPlan, PaidGateError } = await import("../src/tts.mjs");
      const rate = values.rate != null ? Number(values.rate) : undefined;
      try {
        const r = await runTts(target, { engine: values.engine, voice: values.voice, rate, dryRun: values["dry-run"], yes: values.yes, log: (m) => console.log(m) });
        console.log(formatPlan(r.plan));
        if (r.dryRun) console.log("dry run: nothing synthesised");
        else console.log(`synthesised ${r.synthesized} line(s), ${r.plan.rows.length - r.synthesized} from cache -> ${path.join(target, "audio", "manifest.json")}`);
      } catch (err) {
        if (err instanceof PaidGateError) fail(err.message, 3);
        throw err;
      }
      return;
    }
    case "align": {
      if (!target) fail("align needs <projectDir>", 2);
      const { alignProject } = await import("../src/align.mjs");
      const r = alignProject(target, { aligner: values.aligner, pronunciation: values.pronunciation, whisperModel: values["whisper-model"] });
      const m = Object.entries(r.report.methods).map(([k, v]) => `${k} ${v}`).join(", ");
      console.log(`aligned ${r.timing.lines.length} lines (${m}; fallback ${r.report.fallbackCount}) · ${r.captions.length} captions · ${Object.keys(r.timing.cues).length} cues · ${r.timing.duration} s`);
      for (const f of r.report.captionBreaks || []) console.log(`  ${f.severity.padEnd(7)} ${f.code.padEnd(20)} ${f.message}`);
      for (const [name, c] of Object.entries(r.timing.cues)) console.log(`  @${name.padEnd(18)} ${c.t.toFixed(3)} s  ${c.text}`);
      for (const l of r.report.lines) for (const n of l.notes) console.log(`  ! ${l.id}: ${n}`);
      if (r.pronunciation.length) console.log(`  pronunciation: ${r.pronunciation.filter((p) => p.suspect).length} suspect line(s) -> audio/pronunciation-report.json`);
      return;
    }
    case "mix": {
      if (!target) fail("mix needs <projectDir>", 2);
      const { mixProject } = await import("../src/mix.mjs");
      const overrides = {};
      if (values.bgm != null) overrides.bgm = values.bgm === "none" ? false : values.bgm;
      if (values.chime != null) overrides.chime = values.chime;
      if (values["no-chime"]) overrides.chime = false;
      if (values["duck-db"] != null) overrides.duckDb = Number(values["duck-db"]);
      if (values["duck-mode"] != null) {
        if (!["envelope", "sidechain"].includes(values["duck-mode"])) fail("--duck-mode must be envelope|sidechain", 2);
        overrides.duckMode = values["duck-mode"];
      }
      let r;
      try {
        r = mixProject(target, { overrides });
      } catch (e) {
        fail(e.message, /invalid mix settings|invalid narration|unknown SFX preset|not found/.test(e.message) ? 2 : 1);
      }
      const b = r.report.bed;
      console.log(`mixed ${r.report.duration} s -> ${r.master} + ${path.basename(r.m4a)}`);
      console.log(`  chime ${r.report.chimeSound ?? "off"}${r.report.chimes.length ? ` at ${r.report.chimes.join(", ")} s` : ""} · foley ${r.report.settings.foley.length} · bed ${b ? `${b.source}, duck ${b.mode} ${b.measured?.depthDb ?? "?"} dB` : "off"}`);
      printQuality(r.report.quality);
      process.exitCode = r.report.quality.ok ? 0 : 1;
      return;
    }
    case "sfx": {
      const { listSfx, SFX_DIR } = await import("../src/sfx.mjs");
      const rows = listSfx();
      if (values.json) return console.log(JSON.stringify({ dir: SFX_DIR, license: "CC0-1.0", presets: rows }, null, 2));
      console.log(`bundled SFX presets (CC0 1.0, Kenney) in ${SFX_DIR}`);
      for (const p of rows) console.log(`  ${p.name.padEnd(14)} ${p.category.padEnd(9)} ${p.duration.toFixed(3)} s   ${p.file}`);
      console.log("use as mix.chime, mix.foley[].sound; audition: assets/sfx/audition.html");
      return;
    }
    case "build": {
      if (!target) fail("build needs <projectDir>", 2);
      const themes = themesFor(values.theme);
      if (values.out && themes.length > 1) fail("--out cannot be combined with --theme all", 2);
      for (const t of themes) doBuild(t, values.out);
      return;
    }
    case "check": {
      if (!target) fail("check needs <projectDir>", 2);
      let failed = false;
      await ensureChrome();
      for (const t of themesFor(values.theme)) {
        const r = doBuild(t, values.out);
        const args = ["check", r.compositionDir, "--json", "--no-cache"];
        if (values.strict) args.push("--strict");
        const res = await runHyperframes(args);
        let report;
        try {
          report = parseCheckJson(res.stdout);
        } catch {
          console.error(res.stdout + res.stderr);
          fail(`hyperframes check produced no report for ${r.theme}`);
        }
        const findings = checkFindings(report);
        const ok = report.ok === true && !report.browserSkipped && res.code === 0;
        console.log(`hyperframes check ${r.theme}: ${ok ? "PASS" : "FAIL"}`);
        for (const f of findings) console.log(`  ${f.severity.padEnd(7)} ${f.code}`);
        if (!ok) failed = true;
      }
      process.exitCode = failed ? 1 : 0;
      return;
    }
    case "audit": {
      if (!target) fail("audit needs <projectDir>", 2);
      const { auditFilm, writeAuditReport } = await import("../src/audit.mjs");
      const { launchChrome } = await import("../src/browser.mjs");
      const results = [];
      const browser = await launchChrome();
      try {
        for (const t of themesFor(values.theme)) {
          const r = doBuild(t, values.out);
          const res = await auditFilm({ built: r, browser });
          if (r.audio) {
            const { audioQuality } = await import("../src/mix.mjs");
            const q = audioQuality(target, { sceneDuration: r.scene.duration });
            for (const f of q.findings) {
              res.findings.push({ ...f, t: null, subject: f.message, times: [] });
              res.counts[f.severity]++;
            }
          }
          results.push(res);
          const c = res.counts;
          console.log(`audit ${r.theme}: ${c.error ? "FAIL" : "PASS"} (${c.error} error, ${c.warning} warning, ${res.samples.length} samples)`);
          for (const f of res.findings.filter((x) => x.severity !== "info").slice(0, 12)) {
            console.log(`  ${f.severity.padEnd(7)} ${f.code.padEnd(22)} ${f.message}`);
          }
        }
      } finally {
        await browser.close();
      }
      const report = writeAuditReport(target, results);
      console.log(`report: ${report}`);
      process.exitCode = results.some((r) => r.counts.error) ? 1 : 0;
      return;
    }
    case "shots": {
      if (!target) fail("shots needs <projectDir>", 2);
      const { shots } = await import("../src/shots.mjs");
      const { launchChrome } = await import("../src/browser.mjs");
      await ensureChrome();
      const browser = await launchChrome();
      try {
        for (const t of themesFor(values.theme)) {
          const r = doBuild(t, values.out);
          const outDir = path.resolve(target, "shots", r.theme);
          const res = await shots({ built: r, outDir, browser });
          console.log(`shots ${r.theme}: ${res.frames.length} frames, ${res.sheets.length} sheet(s)`);
          for (const s of res.sheets) console.log(`  · ${s}`);
        }
      } finally {
        await browser.close();
      }
      return;
    }
    case "render": {
      if (!target) fail("render needs <projectDir>", 2);
      const themes = themesFor(values.theme);
      if (values.output && themes.length > 1) fail("--output cannot be combined with --theme all", 2);
      await ensureChrome();
      for (const t of themes) {
        const r = doBuild(t, values.out);
        const out = path.resolve(values.output ?? path.join(target, "renders", `${r.theme}.mp4`));
        const res = await runHyperframes(["render", r.compositionDir, "-o", out, "-q", values.quality, "--quiet"], { inherit: true });
        if (res.code !== 0) fail(`render failed for ${r.theme} (exit ${res.code})`);
        console.log(`rendered ${r.theme}: ${out}`);
      }
      return;
    }
    default:
      fail(`unknown command "${command}" (see --help)`, 2);
  }
}

main().catch((err) => fail(err?.message || String(err)));
