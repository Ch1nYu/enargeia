// enargeia audit: both fixtures pass on both themes, and deliberately broken
// scenes are caught with the right codes (and a non-zero CLI exit).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "../src/build.mjs";
import { auditFilm, auditMarkdown, auditSamples, compositionFindings, contrastRatio, probeFrame, unitFindings } from "../src/audit.mjs";
import { CLI, launchChrome, openFilm, PRIMITIVES, SMOKE, buildFixture } from "./helpers.mjs";

let browser;
before(async () => {
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

const codes = (r, sev = "error") => [...new Set(r.findings.filter((f) => f.severity === sev).map((f) => f.code))].sort();

/** Write a throwaway project and build it (paper). */
function project(name, sceneJson, sceneHtml) {
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "enargeia-audit-")), name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "scene.json"), JSON.stringify(sceneJson), "utf8");
  writeFileSync(path.join(dir, "scene.html"), sceneHtml, "utf8");
  return { dir, built: build({ projectDir: dir, theme: "paper" }) };
}
const BASE = { title: "t", duration: 4, chapters: [{ label: "01 T", start: 0 }], beats: [{ start: 0, title: "標題", caption: "一行字幕" }] };

test("anonymous layout areas and their direct children participate in collision and gap checks", async () => {
  const { built } = project("layout-actors", BASE, `<en-layout sizes="1 1" gap="96">
  <en-area align="stretch" gap="0"><div style="height:100px;background:#444"></div><div style="height:100px;background:#555"></div></en-area>
  <en-area align="stretch"><div style="left:-156px;height:200px;background:#666"></div></en-area>
</en-layout>`);
  const { page } = await openFilm(browser, built.outFile);
  try {
    const p = await page.evaluate(probeFrame);
    const findings = unitFindings(p, 0, { settled: true });
    assert.ok(findings.some((f) => f.code === "collision"), JSON.stringify(findings));
    assert.ok(findings.some((f) => f.code === "block_gap"), JSON.stringify(findings));
  } finally {
    await page.close();
  }
});

test("composition catches empty stages and holes between blocks of the same actor", () => {
  assert.ok(compositionFindings({ texts: [], graphics: [] }, 2).some((f) => f.code === "composition_empty"));
  const graphics = [[300, 500], [1420, 1620]].map(([left, right], i) => ({
    unit: "#diagram", block: `block-${i}`, opacity: 1, box: { left, right, top: 330, bottom: 740 },
  }));
  assert.ok(compositionFindings({ texts: [], graphics }, 2).some((f) => f.code === "occupancy"));
});

test("WCAG contrast maths matches known pairs", () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]).toFixed(1), "21.0");
  assert.equal(contrastRatio([119, 119, 119], [255, 255, 255]).toFixed(2), "4.48");
});

test("sampling covers t = 0, the end, every step end - 0.2 s and every motion middle", () => {
  const scene = { duration: 5, beats: [{ start: 0 }, { start: 2 }], title: "" };
  const s = auditSamples(scene, [{ start: 1, end: 1.6 }]);
  for (const t of [0, 5, 1.8, 4.8, 1.3, 1.65]) assert.ok(s.includes(t), `samples include ${t}`);
});

for (const [name, dir] of [["smoke", SMOKE], ["primitives", PRIMITIVES]]) {
  test(`${name}: audit passes on both themes (0 errors, 0 warnings)`, { timeout: 300_000 }, async () => {
    const built = buildFixture(dir);
    for (const theme of ["paper", "obsidian"]) {
      const r = await auditFilm({ built: built[theme], browser });
      const bad = r.findings.filter((f) => f.severity !== "info");
      assert.deepEqual(bad, [], `${name}/${theme}: ${JSON.stringify(bad, null, 1)}`);
      assert.ok(r.samples.length > 40 && r.settledCount > 10, "audit really sampled the film");
    }
  });
}

test("broken scene: every rule fires (overlap incl. sub/sup, card, floor, contrast, zone, subject, determinism)", { timeout: 300_000 }, async () => {
  const { built } = project(
    "broken",
    BASE,
    `<div class="hero" style="left: 200px; top: 100px;" data-in="none">Σ <span class="var">p</span><sub class="var" style="margin-right:-0.5em">i</sub><sup>2</sup></div>
<div class="label" style="left: 900px; top: 120px;" data-in="none">重疊</div>
<div class="label" style="left: 912px; top: 128px;" data-in="none">標籤</div>
<div class="label" style="left: 900px; top: 300px; border: 2px solid; box-shadow: 0 4px 8px #0003;" data-in="none">卡片</div>
<div style="left: 900px; top: 400px; font-size: 16px; color: #ddd" data-in="none">小又淡</div>
<div class="label" style="left: 600px; top: 640px;" data-in="none">掉出舞台</div>
<div class="label" style="left: 300px; top: 500px;" data-in="none">碰到圓點<span class="mark sem-a" style="position:absolute; left: 20px; top: 0"></span></div>
<script>addEventListener("load", () => window.__enargeia.onSeek(() => { document.querySelector(".hero").style.letterSpacing = Math.random() + "px"; }));</script>`,
  );
  const r = await auditFilm({ built, browser });
  const errs = codes(r);
  for (const c of ["card", "contrast", "determinism", "overlap_graphic", "overlap_text", "type_floor", "zone_stage"]) assert.ok(errs.includes(c), `${c} in ${errs}`);
  const ov = r.findings.filter((f) => f.code === "overlap_text").map((f) => f.message);
  assert.ok(ov.some((m) => /"i" \(sub\.var\) and "2" \(sup\)/.test(m)), `sub/sup collision caught: ${ov.join(" | ")}`);
  assert.ok(ov.some((m) => /重疊.*標籤/.test(m)), "label collision caught");
  const md = auditMarkdown([r]);
  assert.match(md, /\| paper \| \*\*FAIL\*\* \|/);
  assert.match(md, /`overlap_text`/);
});

test("small subject, static stretch, empty first frame and console errors are reported", { timeout: 300_000 }, async () => {
  const small = project("small", { ...BASE, duration: 5 }, `<div class="label" style="left: 700px; top: 300px;" data-in="fade" data-at="0.5">一點點</div>`);
  const r1 = await auditFilm({ built: small.built, browser });
  assert.ok(codes(r1).includes("subject_small"), codes(r1).join());
  assert.ok(codes(r1, "warning").includes("static_segment"));
  assert.ok(codes(r1, "info").includes("first_frame_stage_empty"));

  const empty = project("empty", { title: "e", duration: 2 }, `<div class="label" style="left: 700px; top: 300px;" data-in="fade" data-at="1">晚到</div><script>console.error("boom")</script>`);
  const r2 = await auditFilm({ built: empty.built, browser });
  assert.ok(codes(r2).includes("first_frame_empty"), codes(r2).join());
  assert.ok(codes(r2).includes("console_error"));
});

const box = (id, x, y, extra = "") => `<div id="${id}" style="left: ${x}px; top: ${y}px; width: 100px; height: 100px; background: var(--sem-a);" ${extra || 'data-in="none"'}></div>`;

test("clearance: groups closer than 48 px fail, a declared data-bind pair is exempt", { timeout: 300_000 }, async () => {
  const { built } = project(
    "close",
    BASE,
    [
      box("dots", 300, 200),
      box("formula", 300, 320), // 20 px under #dots
      box("arrow", 900, 200, 'data-in="none" data-bind="#target"'),
      box("target", 900, 320), // 20 px, but bound to #arrow
      box("far", 1400, 200), // >= 48 px from everything
    ].join("\n"),
  );
  const r = await auditFilm({ built, browser });
  const cl = r.findings.filter((f) => f.code === "clearance");
  assert.ok(cl.some((f) => f.severity === "error" && /#dots and #formula are 20 px apart \(< 48 px\)/.test(f.message)), JSON.stringify(cl));
  assert.ok(!cl.some((f) => /#arrow|#target|#far/.test(f.message)), `bound / distant pairs pass: ${JSON.stringify(cl)}`);
  assert.ok(!codes(r).includes("collision"), "nothing intersects");
});

test("collision: an object moving through another mid-transition fails; emerge is exempt only against its source", { timeout: 300_000 }, async () => {
  const { built } = project(
    "pass-through",
    { ...BASE, duration: 5 },
    [
      // #runner slides right through #rock; settled before and after, far apart.
      box("rock", 400, 60),
      box("runner", 100, 60, `data-in="none" data-track='[{"at": 1, "dur": 1, "to": {"x": 600}}]'`),
      // #kid grows out of #src (allowed) and then flies through #wall (not allowed).
      box("src", 100, 400),
      box("wall", 700, 400),
      box("kid", 1300, 400, 'data-in="emerge" data-from="#src" data-at="2.5" data-dur="1"'),
    ].join("\n"),
  );
  const r = await auditFilm({ built, browser });
  const col = r.findings.filter((f) => f.code === "collision");
  const hit = (a, b) => col.find((f) => f.severity === "error" && new RegExp(`${a} and ${b} intersect mid-motion`).test(f.message));
  const rock = hit("#rock", "#runner");
  assert.ok(rock, `pass-through caught: ${JSON.stringify(col)}`);
  assert.ok(rock.times.every((t) => t > 1 && t < 2), `only mid-motion: ${rock.times}`);
  assert.ok(hit("#kid", "#wall"), `emerge through an unrelated group caught: ${JSON.stringify(col)}`);
  assert.ok(!col.some((f) => /#kid and #src|#src and #kid/.test(f.message)), "take-off from the declared source is exempt");
  assert.ok(!r.findings.some((f) => f.code === "clearance" && /#rock|#runner/.test(f.message)), "settled frames keep their distance");
});

test("composition: a lopsided scene, cramped blocks and HTML math fail; the same parts in <en-layout> pass", { timeout: 300_000 }, async () => {
  const bad = project(
    "lopsided",
    BASE,
    `<div id="g" style="left: 140px; top: 230px;" data-in="none">
  <div class="label" data-block="a">左上角</div>
  <div class="label" data-block="b" style="margin-top: 8px;">擠在一起</div>
</div>
<div class="label" style="left: 140px; top: 420px;" data-in="none">x² + y²</div>`,
  );
  const r = await auditFilm({ built: bad.built, browser });
  const errs = codes(r);
  for (const c of ["balance", "block_gap", "math_markup"]) assert.ok(errs.includes(c), `${c} fires: ${errs}`);
  const good = project(
    "composed",
    BASE,
    `<en-layout id="L" dir="row" gap="160">
  <en-area id="A"><div class="label">左邊的圖</div></en-area>
  <en-area id="B"><en-tex id="f">x^{2} + y^{2}</en-tex></en-area>
</en-layout>`,
  );
  const r2 = await auditFilm({ built: good.built, browser });
  const comp = r2.findings.filter((f) => ["balance", "occupancy", "block_gap", "math_markup"].includes(f.code));
  assert.deepEqual(comp, [], JSON.stringify(comp, null, 1));
});

test("CLI: audit writes checks/audit-report.md and exits 1 on errors, 0 when clean", { timeout: 300_000 }, () => {
  const bad = project("cli-bad", BASE, `<div class="label" style="left: 900px; top: 120px; box-shadow: 0 2px 4px #000" data-in="none">陰影卡片</div>`);
  const r = spawnSync(process.execPath, [CLI, "audit", bad.dir, "--theme", "paper"], { encoding: "utf8", windowsHide: true, timeout: 240_000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /audit paper: FAIL/);
  const report = path.join(bad.dir, "checks", "audit-report.md");
  assert.ok(existsSync(report));
  assert.match(readFileSync(report, "utf8"), /box-shadow/);

  const ok = spawnSync(process.execPath, [CLI, "audit", SMOKE, "--theme", "paper", "--out", path.join(mkdtempSync(path.join(os.tmpdir(), "enargeia-cli-audit-")), "p")], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 240_000,
  });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /audit paper: PASS \(0 error, 0 warning/);
});

test("contrast skips text under 10 % opacity (mid-fade), like the type floor", { timeout: 300_000 }, async () => {
  const { built } = project(
    "fading",
    BASE,
    // film.js owns the actor's own opacity, so the fade sits on an inner span.
    `<div class="label" style="left: 700px; top: 200px;" data-in="none"><span style="opacity: 0.05">幾乎看不見</span></div>
<div class="label" style="left: 700px; top: 400px;" data-in="none"><span style="opacity: 0.3">半透明</span></div>`,
  );
  const r = await auditFilm({ built, browser });
  const contrast = r.findings.filter((f) => f.code === "contrast").map((f) => f.message);
  assert.ok(!contrast.some((m) => m.includes("幾乎看不見")), contrast.join("\n"));
  assert.ok(contrast.some((m) => m.includes("半透明") && m.includes("receded")), contrast.join("\n"));
});
