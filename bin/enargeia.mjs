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
  --help, -h                       Show this help
  --version, -v                    Print the version

Player keys (open dist/<theme>/index.html in a browser):
  Space play/pause · ←/→ ±1 s (Shift ±5 s) · , / . ±1 frame · [ / ] chapter · 1-9 chapter · Home/End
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
  const r = build({ projectDir: target, theme, outDir: outOverride, fonts: values.fonts });
  console.log(`built ${r.theme}: ${r.outFile} (${(r.bytes / 1024).toFixed(1)} KiB, fonts: ${r.fonts.mode})`);
  console.log(`  · HyperFrames composition: ${r.compositionDir}`);
  for (const n of r.fonts.notes) console.log(`  · ${n}`);
  return r;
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
