import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { normalizeScene } from "../src/build.mjs";
import { buildSmoke, SMOKE } from "./helpers.mjs";

let built;
before(() => {
  built = buildSmoke();
});
const read = (p) => readFileSync(p, "utf8");

const TOKENS = {
  paper: ["--bg: #F4EEE1", "--ink: #2B2620", "--sem-a: #B5452F", "--sem-b: #2F5D8A"],
  obsidian: ["--bg: #0B0E11", "--sem-a: #F08A3C", "--sem-b: #5ED3AE", "--error: #F0524F"],
};

for (const theme of ["paper", "obsidian"]) {
  test(`${theme}: player is one self-contained offline file`, () => {
    const html = read(built[theme].outFile);
    assert.match(html, /^<!doctype html>/);
    assert.match(html, /<meta charset="UTF-8">/);
    assert.ok(html.includes(`data-theme="${theme}"`));
    for (const t of TOKENS[theme]) assert.ok(html.includes(t), `token ${t}`);
    // No network: no external scripts, styles, fonts or images.
    assert.doesNotMatch(html, /\s(?:src|href)=["']?(?:https?:)?\/\//i);
    assert.doesNotMatch(html, /url\(\s*["']?https?:/i);
    assert.doesNotMatch(html, /@import/);
    // Composition root contract for HyperFrames.
    assert.match(html, /data-composition-id="main"/);
    assert.match(html, /data-duration="8.4"/);
    assert.match(html, /data-no-timeline/);
    // Film + shell runtime and the standalone chrome are inlined.
    assert.ok(html.includes("window.seek = seek"));
    assert.ok(html.includes("requestAnimationFrame(frameLoop)"));
    assert.ok(html.includes('class="en-chrome"'));
    // UTF-8 Chinese survives the round trip.
    assert.ok(html.includes("一袋糖果有多「混」？"));
  });

  test(`${theme}: HyperFrames composition ships the film runtime only`, () => {
    const dir = built[theme].compositionDir;
    assert.deepEqual(readdirSync(dir).filter((f) => !f.startsWith(".")).sort(), ["enargeia.css", "film.js", "index.html"]);
    const html = read(path.join(dir, "index.html"));
    const js = read(path.join(dir, "film.js"));
    const css = read(path.join(dir, "enargeia.css"));
    assert.match(html, /<script src="film.js"><\/script>/);
    assert.ok(!html.includes("en-chrome"), "no player chrome in renders");
    for (const banned of ["requestAnimationFrame", "performance.now", "Date.now", "Math.random", "setTimeout", "setInterval"]) {
      assert.ok(!js.includes(banned), `film.js must not use ${banned}`);
    }
    assert.ok(!/transition\s*:/.test(css), "no CSS transitions in the composition");
    assert.ok(!/z-index\s*:\s*-/.test(css), "no negative z-index");
    assert.ok(!/box-shadow/.test(css), "no shadows");
  });

  test(`${theme}: fonts are declared for every family the theme uses`, () => {
    const html = read(built[theme].outFile);
    for (const fam of ["Enargeia Serif", "Enargeia Sans"]) {
      assert.match(html, new RegExp(`@font-face \\{ font-family: "${fam}"`));
    }
    if (built[theme].fonts.mode === "embed") assert.match(html, /url\(data:font\/woff2;base64,/);
  });
}

test("themes keep the shared 1920x1080 grid", () => {
  for (const theme of ["paper", "obsidian"]) {
    const css = read(built[theme].outFile);
    for (const t of ["--header-y0: 56px", "--header-y1: 180px", "--stage-y0: 210px", "--stage-y1: 860px", "--caption-y0: 890px", "--caption-y1: 1030px", "--margin: 120px"]) {
      assert.ok(css.includes(t), `${theme}: ${t}`);
    }
    const hero = /--fs-hero:\s*(\d+)px/.exec(css);
    assert.ok(hero && Number(hero[1]) >= 64, `${theme}: hero formula >= 64px`);
  }
});

test("embedded scene data matches the normalised scene.json", () => {
  const html = read(built.paper.outFile);
  const json = /<script type="application\/json" id="en-data">([\s\S]*?)<\/script>/.exec(html)[1];
  const data = JSON.parse(json);
  const expected = normalizeScene(JSON.parse(readFileSync(path.join(SMOKE, "scene.json"), "utf8")));
  assert.deepEqual(data, expected);
  assert.equal(data.captions.length, 3);
  assert.equal(data.hud.style, "droplet");
});

test("smoke numbers are recomputed, not trusted", () => {
  // Fixture claims 7 red / 3 blue -> Gini = 1 - (0.7^2 + 0.3^2) = 0.42.
  const p = [7 / 10, 3 / 10];
  const gini = 1 - p.reduce((s, x) => s + x * x, 0);
  assert.equal(gini.toFixed(2), "0.42");
  const sceneHtml = readFileSync(path.join(SMOKE, "scene.html"), "utf8");
  assert.equal((sceneHtml.match(/class="mark sem-a"/g) || []).length, 7);
  assert.equal((sceneHtml.match(/class="mark sem-b"/g) || []).length, 3);
  assert.ok(sceneHtml.includes(">0.42<"));
});

test("scene validation lists every problem", () => {
  assert.throws(
    () =>
      normalizeScene({
        duration: 5,
        hud: { style: "stars" },
        chapters: [{ label: "02 LATE", start: 1 }],
        beats: [
          { start: 2, footnote: { kind: "rumour", text: "x" } },
          { start: 1 },
        ],
      }),
    (err) =>
      /hud\.style/.test(err.message) &&
      /beats must be sorted/.test(err.message) &&
      /footnote\.kind/.test(err.message) &&
      /chapters\[0\]\.start must be 0/.test(err.message),
  );
  assert.throws(() => normalizeScene({ duration: 0 }), /duration/);
});
