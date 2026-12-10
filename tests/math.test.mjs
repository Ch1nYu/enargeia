// KaTeX build-time typesetting: static HTML, pruned CSS, embedded fonts, and
// the p_i^2 collision fixed for real (pixels, in HyperFrames' Chrome).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expandTex, katexCss, renderTex, texSpan } from "../src/math.mjs";
import { probeFrame } from "../src/audit.mjs";
import { at, buildSmoke, launchChrome, openFilm } from "./helpers.mjs";

test("renderTex stacks p_i^2: sub and sup share one vlist, no MathML twin", () => {
  const html = renderTex(String.raw`p_i^{2}`);
  assert.match(html, /^<span class="katex">/);
  assert.ok(!html.includes("katex-mathml"), "html output only");
  // One msupsub holding both scripts = stacked, not side by side.
  const supsub = html.slice(html.indexOf('class="msupsub"'));
  assert.ok(supsub.includes(">i<") && supsub.includes(">2<"), "i and 2 live in the same msupsub");
  assert.equal((html.match(/class="msupsub"/g) || []).length, 1);
});

test("semantic macros map to theme classes; anything else is refused", () => {
  const html = renderTex(String.raw`\sema{0.7}^2 + \semb{0.3}^2 = \hl{0.42} \soft{x}`);
  for (const cls of ["sem-a", "sem-b", "hl", "soft"]) assert.match(html, new RegExp(`class="enclosing ${cls}"`));
  assert.throws(() => renderTex(String.raw`\htmlClass{evil}{x}`), /KaTeX could not render/);
  assert.throws(() => renderTex(String.raw`\href{https://x.test}{x}`), /KaTeX could not render/);
  assert.throws(() => renderTex(String.raw`\frac{1}{`), /KaTeX could not render "\\frac\{1\}\{"/);
});

test("<en-tex> expands in place, keeps attributes, decodes entities", () => {
  const out = expandTex(`<p>x <en-tex inline id="a" class="formula" data-at="1">a &lt; b</en-tex> y</p>`);
  assert.match(out, /<span id="a" data-at="1" class="en-tex formula" data-math="inline" role="img" aria-label="a &lt; b">/);
  assert.ok(!out.includes("<en-tex"));
  assert.ok(out.includes("&lt;"), "the < glyph is escaped in the output");
  assert.equal(texSpan("x").includes("displaystyle"), false);
});

test("katexCss inlines only the faces and rules this film uses", () => {
  const html = renderTex(String.raw`\mathrm{Gini} = 1 - \sum_i p_i^2`);
  const r = katexCss(html);
  assert.match(r.css, /@font-face \{ font-family: "KaTeX_Main"; src: url\(data:font\/woff2;base64,/);
  assert.match(r.css, /"KaTeX_Math"/, "italic math letters");
  assert.match(r.css, /"KaTeX_Size\d"/, "big operator");
  for (const unused of ["KaTeX_Fraktur", "KaTeX_Script", "KaTeX_Caligraphic", "KaTeX_Typewriter", "KaTeX_SansSerif"]) {
    assert.ok(!r.css.includes(unused), `${unused} pruned`);
  }
  assert.doesNotMatch(r.css, /url\(fonts\//, "no relative font files");
  assert.doesNotMatch(r.css, /Times New Roman/, "no system fallbacks the HyperFrames lint would flag");
  assert.ok(r.bytes > 0 && r.bytes < 120 * 1024, `fonts stay small (${r.bytes} B)`);
  assert.equal(katexCss("<p>no math</p>").css, "");
});

// ------------------------------------------------------------ browser ---
let built;
let browser;
before(async () => {
  built = buildSmoke();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

/** In-page: ink boxes of the rendered glyphs of #hero line 1 and "=" x positions. */
function heroGlyphs() {
  const runs = [];
  const ctx = document.createElement("canvas").getContext("2d");
  const walker = document.createTreeWalker(document.getElementById("hero"), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.trim();
    if (!text || text.charCodeAt(0) === 0x200b) continue;
    const el = n.parentElement;
    const row = el.closest(".en-drow");
    const r = document.createRange();
    r.selectNodeContents(n);
    const b = r.getBoundingClientRect();
    const cs = getComputedStyle(el);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText(n.textContent);
    const k = b.height / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    runs.push({
      text,
      row: [...row.parentElement.children].indexOf(row),
      family: cs.fontFamily,
      left: b.left - m.actualBoundingBoxLeft * k,
      right: b.left + m.actualBoundingBoxRight * k,
      top: b.top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * k,
      bottom: b.top + (m.fontBoundingBoxAscent + m.actualBoundingBoxDescent) * k,
      size: parseFloat(cs.fontSize),
    });
  }
  return runs;
}

for (const theme of ["paper", "obsidian"]) {
  test(`${theme}: p_i^2 renders with KaTeX fonts, superscript above subscript, zero ink overlap`, async () => {
    const { page, errors } = await openFilm(browser, built[theme].outFile);
    const runs = await at(page, 5.4, heroGlyphs);
    const line1 = runs.filter((r) => r.row === 0);
    const p = line1.find((r) => r.text === "p");
    const i = line1.filter((r) => r.text === "i").pop(); // the subscript of p (the Σ limit i comes first)
    const two = line1.find((r) => r.text === "2");
    assert.ok(p && i && two, `found p, i, 2 in ${JSON.stringify(line1.map((r) => r.text))}`);
    assert.match(p.family, /KaTeX_Math/);
    assert.match(two.family, /KaTeX_Main/);
    assert.ok(two.size < p.size && i.size < p.size, "scripts are smaller than the base");
    assert.ok(two.bottom <= i.top - 2, `2 (bottom ${two.bottom.toFixed(1)}) sits above i (top ${i.top.toFixed(1)})`);
    assert.ok(Math.abs(two.left - i.left) < p.right - p.left, "scripts are stacked over the same column");
    assert.ok(two.left >= p.right - 6 && i.left >= p.right - 8, "both scripts follow the base");
    // The audit's own pixel test agrees: no text overlaps on this frame.
    const probe = await page.evaluate((src) => {
      window.seek(5.4);
      return new Function("o", `return (${src})(o)`)({ overlap: true });
    }, probeFrame.toString());
    assert.deepEqual(probe.overlaps, []);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test(`${theme}: every "=" of the derivation starts on the same x`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const runs = await at(page, 9.4, heroGlyphs);
    const firstEq = [0, 1, 2].map((row) => runs.find((r) => r.row === row && r.text === "="));
    assert.ok(firstEq.every(Boolean), "each line has an =");
    for (const eq of firstEq.slice(1)) assert.ok(Math.abs(eq.left - firstEq[0].left) < 0.5, `= at ${eq.left} vs ${firstEq[0].left}`);
    // Lines read top to bottom without touching.
    const rows = [0, 1, 2].map((row) => {
      const rs = runs.filter((r) => r.row === row);
      return { top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) };
    });
    assert.ok(rows[0].bottom < rows[1].top && rows[1].bottom < rows[2].top, JSON.stringify(rows));
    await page.close();
  });
}

test("smoke source uses TeX for the hero formula (no hand-made <sub>/<sup>)", () => {
  const src = readFileSync(new URL("../fixtures/smoke/scene.html", import.meta.url), "utf8");
  assert.ok(src.includes(String.raw`\sum_{i} p_i^{2}`));
  assert.doesNotMatch(src, /<su[bp]>/);
});
