// The four core primitives: build-time expansion (unit) and their animated
// behaviour in Chrome on the fixtures/primitives film (both themes).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { derivation, distribution, edgePath, estimateWidth, expandPrimitives, flow, parseAttrs, unitGrid } from "../src/primitives.mjs";
import { at, buildFixture, launchChrome, openFilm, PRIMITIVES, SMOKE, statesAt } from "./helpers.mjs";

const attrsOf = (html, re) => parseAttrs(re.exec(html)[1]);

// ---------------------------------------------------------------- unit ---

test("derivation: lines split at &, auto timing, step-back dims and highlight", () => {
  const html = derivation(
    { id: "d", at: "1", step: "0.5", dur: "0.4" },
    String.raw`<en-line>a &= b</en-line><en-line>&= c</en-line><en-line at="3">&= \hl{d}</en-line>`,
  );
  const rows = [...html.matchAll(/<div (id="d-l\d"[^>]*)>/g)].map((m) => parseAttrs(m[1]));
  assert.deepEqual(rows.map((r) => r["data-at"]), ["1", "1.5", "3"]);
  assert.deepEqual(rows.map((r) => r["data-dim-at"]), ["1.5", "3", undefined], "a line steps back when the next one arrives");
  assert.deepEqual(rows.map((r) => r["data-in"]), ["wipe", "wipe", "wipe"]);
  assert.equal(rows[2]["data-hl-at"], "3.55", "highlight runs after the line lands");
  assert.equal((html.match(/class="en-dl"/g) || []).length, 3);
  assert.match(html, /class="en-prim en-derivation"/);
  assert.match(html, /aria-label="a = b ; = c ; = \\hl\{d\}"/);
  assert.throws(() => derivation({}, ""), /needs at least one <en-line>/);
  assert.throws(() => derivation({}, `<en-line at="2">a</en-line><en-line at="1">b</en-line>`), /starts before/);
});

test("unit grid: exact integer grid, group colours, opt-in counters, waffle unit key", () => {
  const html = unitGrid({ id: "g", cols: "4", cell: "30", gap: "10", at: "1", stagger: "0.1", groups: '[{"n":5,"cls":"sem-a","label":"A"},{"n":2,"cls":"sem-b"}]', unit: "1 格 = 10", shape: "square", count: "up" });
  const cells = [...html.matchAll(/<span (id="g-c\d+"[^>]*)><\/span>/g)].map((m) => parseAttrs(m[1]));
  assert.equal(cells.length, 7);
  const pos = cells.map((c) => /left:(\d+)px;top:(\d+)px/.exec(c.style).slice(1).map(Number));
  assert.deepEqual(pos, [[0, 0], [40, 0], [80, 0], [120, 0], [0, 40], [40, 40], [80, 40]], "row-major on a 40 px pitch");
  assert.deepEqual(cells.map((c) => c.class.split(" ").pop()), ["sem-a", "sem-a", "sem-a", "sem-a", "sem-a", "sem-b", "sem-b"]);
  assert.deepEqual(cells.map((c) => c["data-at"]), ["1", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6"]);
  const counters = [...html.matchAll(/data-num='([^']+)'/g)].map((m) => JSON.parse(m[1].replace(/&#39;/g, "'")));
  assert.deepEqual(counters.map((c) => c.keys[0]), [{ at: 1, dur: 0.85, to: 5 }, { at: 1.5, dur: 0.55, to: 2 }]);
  assert.match(html, /1 格 = 10/);
  assert.match(html, /width:150px/, "grid width = 4 cells + 3 gaps");
  const broken = unitGrid({ cols: "10", break: "group", groups: '[{"n":3},{"n":2}]' });
  assert.equal([...broken.matchAll(/top:(\d+)px/g)].filter((m) => m[1] !== "0").length, 2, "break=group starts the next group on a new row");
  assert.throws(() => unitGrid({ groups: '[{"n":1.5}]' }), /non-negative integer/);
  assert.throws(() => unitGrid({}), /needs groups/);
  assert.throws(() => unitGrid({ count: "roll", groups: '[{"n":1}]' }), /count must be/);
});

test("unit grid: counts are static by default (a few dots never count 1 to 7)", () => {
  const html = unitGrid({ id: "g", cols: "10", groups: '[{"n":7,"cls":"sem-a","label":"紅"},{"n":3,"cls":"sem-b","label":"藍"}]' });
  assert.doesNotMatch(html, /data-num/, "no running counter");
  const counts = [...html.matchAll(/<span class="en-num">(\d+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(counts, ["7", "3"], "the legend shows the final counts");
  // The smoke fixture's Gini dots use the default: no counter anywhere.
  const smoke = expandPrimitives(readFileSync(path.join(SMOKE, "scene.html"), "utf8"));
  const marks = smoke.slice(smoke.indexOf('id="marks"'), smoke.indexOf('id="hero"'));
  assert.ok(marks.includes("en-legend") && !marks.includes("data-num"), "Gini dots show 7 / 3 statically");
});

test("distribution: bars grow to state 0 then morph; labels ride the bar tops", () => {
  const html = distribution({ id: "x", width: "400", height: "200", max: "1", states: "[[0.5,0.25],[1,0]]", at: "[1,3]", dur: "0.5", labels: '["a","b"]', param: '{"name":"T","values":[1,0.5],"min":0.25,"max":2,"scale":"log"}' });
  const bars = [...html.matchAll(/<span (id="x-bar\d"[^>]*)><\/span>/g)].map((m) => parseAttrs(m[1]));
  assert.deepEqual(bars.map((b) => b["data-sy"]), ["0.5", "0.25"]);
  assert.deepEqual(bars.map((b) => JSON.parse(b["data-track"])[0].to.sy), [1, 0]);
  assert.ok(bars.every((b) => b["data-in"] === "grow" && b["data-at"] === "1"));
  const vals = [...html.matchAll(/<span (id="x-val\d"[^>]*)>/g)].map((m) => parseAttrs(m[1]));
  assert.deepEqual(vals.map((v) => JSON.parse(v["data-track"])[0].to.y), [-100, 50], "value labels move by the bar height change");
  assert.match(html, /id="x-knob"/);
  const root = attrsOf(html, /<div ([^>]*class="en-prim en-distribution"[^>]*)>/);
  assert.equal(root["data-in"], "fade", "axis and labels fade in before the bars grow");
  assert.equal(root["data-at"], "0.7");
  assert.throws(() => distribution({ states: "[[1,2],[1]]" }), /every state needs 2/);
  assert.throws(() => distribution({ states: "[[1],[1]]", at: "[0]" }), /one time per state/);
  assert.throws(() => distribution({ states: "[[1],[1]]", param: '{"values":[1]}' }), /one value per state/);
});

test("distribution: count=swap changes value labels in one step when a morph lands; suffix adds a unit", () => {
  const html = distribution({ id: "x", width: "400", height: "200", max: "100", decimals: "0", count: "swap", suffix: "%", states: "[[80,20],[60,40]]", at: "[1,3]", dur: "0.5", param: '{"name":"T","values":[1,2],"min":0.5,"max":4,"scale":"log"}' });
  const nums = [...html.matchAll(/data-num='([^']*)'/g)].map((m) => JSON.parse(m[1]));
  const bars = nums.slice(0, 2);
  assert.deepEqual(bars.map((n) => n.from), [80, 20], "labels start at the first state, no count-up from 0");
  for (const n of nums) assert.ok(n.keys.every((k) => k.dur === 0), "every key is a jump");
  assert.deepEqual(bars[0].keys.map((k) => k.at), [1, 3.5], "the second value appears when the morph ends");
  assert.equal(nums[2].keys[1].at, 3.5, "the dial value swaps when the knob lands");
  assert.match(html, /<\/span>%<\/span>/);
  assert.throws(() => distribution({ states: "[[1]]", count: "up" }), /smooth \| swap/);
});

test("flow: nodes are text, edges attach side to side with a gap, in=emerge is opt-in", () => {
  const html = flow(
    { id: "f", width: "800", height: "300" },
    `<en-node id="a" x="0" y="100" w="100" h="60" at="1">A</en-node>
     <en-node id="b" x="400" y="0" w="100" h="60" at="2" in="emerge" from="a" dim-at="5">B</en-node>
     <en-edge from="a" to="b" at="1.5" dim-at="5"/>`,
  );
  const b = attrsOf(html, /<div (id="b"[^>]*)>/);
  assert.equal(b["data-in"], "emerge");
  assert.equal(b["data-from"], "#a");
  assert.equal(b["data-dim-at"], "5");
  assert.equal(attrsOf(html, /<div (id="a"[^>]*)>/)["data-in"], "rise", "nodes fade up in place by default");
  const e = attrsOf(html, /<svg ([^>]*)>/);
  assert.equal(e.id, "f-e-a-b");
  assert.equal(e["data-in"], "draw");
  assert.equal(e["data-dim-mode"], "opacity");
  const g = edgePath({ x: 0, y: 100, w: 100, h: 60 }, { x: 400, y: 0, w: 100, h: 60 }, 14);
  assert.deepEqual(g.start, { x: 114, y: 130 });
  assert.deepEqual(g.end, { x: 386, y: 30 });
  const v = edgePath({ x: 0, y: 0, w: 100, h: 60 }, { x: 0, y: 300, w: 100, h: 60 }, 10);
  assert.deepEqual([v.start, v.end], [{ x: 50, y: 70 }, { x: 50, y: 290 }], "vertical neighbours connect bottom to top");
  assert.ok(!/border|box-shadow/.test(html), "no boxes");
  assert.throws(() => flow({}, `<en-node x="0">x</en-node>`), /needs an id/);
  assert.throws(() => flow({}, `<en-node id="a">x</en-node><en-edge from="a" to="z"/>`), /unknown node/);
  assert.ok(estimateWidth("取樣") < estimateWidth("argmax"));
});

test("flow: default timing is causal, strictly left to right (node, arrow, node), whatever the source order", () => {
  // Chain a -> b -> c -> {up, dn}, declared out of order.
  const html = flow(
    { id: "f", width: "1600", height: "400", at: "1", "node-dur": "0.4", "edge-dur": "0.3" },
    `<en-node id="c" x="800" y="160">C</en-node>
     <en-node id="dn" x="1200" y="300">D</en-node>
     <en-node id="a" x="0" y="160">A</en-node>
     <en-node id="up" x="1200" y="20">U</en-node>
     <en-node id="b" x="400" y="160">B</en-node>
     <en-edge from="c" to="dn" dur="0.5"/><en-edge from="b" to="c"/><en-edge from="c" to="up" dur="0.5"/><en-edge from="a" to="b"/>`,
  );
  const node = (id) => attrsOf(html, new RegExp(`<div (id="${id}"[^>]*)>`));
  const edge = (f, t) => attrsOf(html, new RegExp(`<svg (id="f-e-${f}-${t}"[^>]*)>`));
  const span = (x) => [Number(x["data-at"]), Number(x["data-at"]) + Number(x["data-dur"])];
  const order = [node("a"), edge("a", "b"), node("b"), edge("b", "c"), node("c")];
  assert.deepEqual(order.map((x) => x["data-at"]), ["1", "1.4", "1.7", "2.1", "2.4"]);
  for (let i = 1; i < order.length; i++) {
    assert.ok(Math.abs(span(order[i])[0] - span(order[i - 1])[1]) < 1e-9, `step ${i} starts when step ${i - 1} ends`);
  }
  // Fork: both branches draw together once C lands, then both nodes appear together.
  assert.equal(edge("c", "up")["data-at"], "2.8");
  assert.equal(edge("c", "dn")["data-at"], "2.8");
  assert.equal(node("up")["data-at"], "3.3");
  assert.equal(node("dn")["data-at"], "3.3");
  // Nodes are left to right in time as well as in space.
  const xs = ["a", "b", "c", "up"].map((id) => [Number(/left:(\d+)px/.exec(node(id).style)[1]), Number(node(id)["data-at"])]);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i][0] > xs[i - 1][0] && xs[i][1] > xs[i - 1][1], `left-to-right ${JSON.stringify(xs)}`);
  assert.ok(!/data-in="emerge"/.test(html), "no node flies across its arrow");
  // Every arrow is drawn from its source to its target (path starts at the source side).
  const d = /id="f-e-a-b"[^>]*><path d="M([\d.]+) [\d.]+ C[^"]* ([\d.]+) [\d.]+"/.exec(html);
  assert.ok(Number(d[1]) < Number(d[2]), "a -> b draws left to right");
  assert.throws(() => flow({}, `<en-node id="p">p</en-node><en-node id="q">q</en-node><en-edge from="p" to="q"/><en-edge from="q" to="p"/>`), /cycle/);
});

test("flow: explicit at= wins, forks fan out, nodes/edges are audit actors", () => {
  const html = flow(
    { id: "f", width: "1200", height: "400" },
    `<en-node id="a" x="0" y="160" at="1" dur="0.5">A</en-node>
     <en-node id="up" x="800" y="20" at="2" dur="0.5">U</en-node>
     <en-node id="dn" x="800" y="300" at="2" dur="0.6">D</en-node>
     <en-edge from="a" to="up"/><en-edge from="a" to="dn"/><en-edge from="a" to="dn" at="9"/>`,
  );
  const svgs = [...html.matchAll(/<svg ([^>]*)>/g)].map((m) => parseAttrs(m[1]));
  assert.equal(svgs[0]["data-at"], "1.5", "an arrow draws once its source has landed");
  assert.equal(svgs[1]["data-at"], "1.5");
  assert.equal(svgs[2]["data-at"], "9", "an explicit at= wins");
  assert.equal(svgs[0]["data-bind"], "#a #up");
  assert.ok("data-actor" in svgs[0] && /<div id="a" class="en-node" data-actor/.test(html));
  const starts = [...html.matchAll(/<path d="M([\d.]+) ([\d.]+)/g)].map((m) => Number(m[2]));
  assert.equal(new Set(starts).size, 3, `three distinct ports on #a's right side: ${starts}`);
  assert.ok(starts[0] < starts[1], "the upper branch leaves from the upper port");
  const one = edgePath({ x: 0, y: 100, w: 100, h: 60 }, { x: 400, y: 100, w: 100, h: 60 }, 14, { s: -12, e: 0 });
  assert.deepEqual([one.start, one.end], [{ x: 114, y: 118 }, { x: 386, y: 130 }]);
});

test("expandPrimitives leaves ordinary HTML alone", () => {
  const src = `<div class="label" data-in="rise">hi</div>`;
  assert.equal(expandPrimitives(src), src);
});

test("primitives fixture numbers are recomputed (softmax with temperature)", () => {
  const z = [2, 1, 0.5, 0];
  const softmax = (T) => {
    const e = z.map((v) => Math.exp(v / T));
    const s = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / s);
  };
  const r2 = (xs) => xs.map((x) => Number(x.toFixed(2)));
  const p1 = r2(softmax(1));
  const p05 = r2(softmax(0.5));
  assert.deepEqual(p1, [0.58, 0.21, 0.13, 0.08]);
  assert.deepEqual(p05, [0.83, 0.11, 0.04, 0.02]);
  const src = readFileSync(path.join(PRIMITIVES, "scene.html"), "utf8");
  assert.deepEqual(JSON.parse(/states='([^']+)'/.exec(src)[1]), [p1, p05]);
  // Derivation line 3 and the waffle: e^2 / sum = 7.39 / 12.76 = 0.58 -> 58 of 100 cells.
  const e = z.map((v) => Math.exp(v));
  assert.equal(e[0].toFixed(2), "7.39");
  assert.equal(e.reduce((a, b) => a + b, 0).toFixed(2), "12.76");
  assert.ok(src.includes(String.raw`\frac{7.39}{12.76} = \hl{\sema{0.58}}`));
  const groups = JSON.parse(/groups='([^']+)'/.exec(src)[1]);
  assert.deepEqual(groups.map((g) => g.n), [Math.round(p1[0] * 100), 100 - Math.round(p1[0] * 100)]);
});

// ------------------------------------------------------------- browser ---
let built;
let browser;
before(async () => {
  built = buildFixture(PRIMITIVES);
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

/** "rgb(1, 2, 3)" or "color(srgb 0.1 0.2 0.3)" -> "1,2,3". */
const rgb = (c) => {
  let m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c);
  if (m) return m.slice(1, 4).map((v) => Math.round(Number(v))).join(",");
  m = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(c);
  if (m) return m.slice(1, 4).map((v) => Math.round(Number(v) * 255)).join(",");
  return c;
};

const tokens = () => {
  const cs = getComputedStyle(document.documentElement);
  const probe = document.createElement("span");
  document.body.appendChild(probe);
  const res = {};
  for (const k of ["--ink", "--ink-soft", "--sem-a"]) {
    probe.style.color = `var(${k})`;
    res[k] = getComputedStyle(probe).color;
  }
  probe.remove();
  return res;
};

for (const theme of ["paper", "obsidian"]) {
  test(`${theme}: derivation wipes in, earlier lines step back to soft ink`, async () => {
    const { page, errors } = await openFilm(browser, built[theme].outFile);
    const tk = await page.evaluate(tokens);
    const look = (t) =>
      at(page, t, () =>
        [...document.querySelectorAll("#softmax .en-drow")].map((r) => ({
          vis: getComputedStyle(r).visibility,
          clip: r.style.clipPath,
          color: getComputedStyle(r).color,
          hl: r.style.getPropertyValue("--p"),
        })),
      );
    const early = await look(0.1);
    assert.deepEqual(early.map((r) => r.vis), ["hidden", "hidden", "hidden"]);
    const mid = await look(0.55);
    assert.equal(mid[0].vis, "visible");
    assert.match(mid[0].clip, /^inset\(-10% [1-9]\d?(\.\d+)?% -10% 0/, "line 1 is mid-wipe (clipped from the right)");
    const end = await look(3.3);
    assert.equal(rgb(end[0].color), rgb(tk["--ink-soft"]), "line 1 stepped back");
    assert.equal(rgb(end[1].color), rgb(tk["--ink-soft"]), "line 2 stepped back");
    assert.equal(rgb(end[2].color), rgb(tk["--ink"]), "the result line stays in full ink");
    assert.equal(end[2].hl, "1", "highlighter fully drawn");
    assert.deepEqual(errors, []);
    await page.close();
  });

  test(`${theme}: unit grid cells sit on one integer grid and the counters count up`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const grid = await at(page, 6.8, () => {
      const cells = [...document.querySelectorAll("#waffle .en-cell")].map((c) => {
        const b = c.getBoundingClientRect();
        return [b.left, b.top, b.width, b.height, c.classList.contains("sem-a") ? "a" : "b"];
      });
      return { cells, counts: [...document.querySelectorAll("#waffle .en-legend .en-num")].map((n) => n.textContent) };
    });
    assert.equal(grid.cells.length, 100);
    const xs = [...new Set(grid.cells.map((c) => c[0]))].sort((a, b) => a - b);
    const ys = [...new Set(grid.cells.map((c) => c[1]))].sort((a, b) => a - b);
    assert.equal(xs.length, 20, "20 exact columns");
    assert.equal(ys.length, 5, "5 exact rows");
    for (let i = 1; i < xs.length; i++) assert.equal(xs[i] - xs[i - 1], 50, "constant 50 px pitch");
    assert.ok(grid.cells.every((c) => c[2] === 40 && c[3] === 40));
    assert.equal(grid.cells.filter((c) => c[4] === "a").length, 58);
    assert.deepEqual(grid.counts, ["58", "42"]);
    const early = await at(page, 4.3, () => [...document.querySelectorAll("#waffle .en-legend .en-num")].map((n) => Number(n.textContent)));
    assert.ok(early[0] > 0 && early[0] < 58 && early[1] === 0, `mid-count ${early}`);
    // Emerge: mid-transition cells are scaled down near the grid centre.
    const moving = await at(page, 4.0, () => document.getElementById("waffle-c1").style.transform);
    assert.match(moving, /scale\(0\.[2-9]/);
    await page.close();
  });

  test(`${theme}: distribution bars and labels morph from T = 1 to T = 0.5`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const read = (t) =>
      at(page, t, () => ({
        h: [1, 2, 3, 4].map((i) => Math.round(document.getElementById(`dist-bar${i}`).getBoundingClientRect().height * 10) / 10),
        v: [...document.querySelectorAll("#dist .en-bar-value .en-num")].map((n) => n.textContent),
        T: document.querySelector("#dist .en-dial-value .en-num").textContent,
        knob: document.getElementById("dist-knob").getBoundingClientRect().left,
      }));
    const px = (v) => Math.round((v / 0.9) * 300 * 10) / 10;
    const a = await read(8.6);
    const b = await read(9.9);
    const near = (x, y) => Math.abs(x - y) <= 1;
    assert.ok(a.h.every((h, i) => near(h, px([0.58, 0.21, 0.13, 0.08][i]))), `T=1 heights ${a.h}`);
    assert.ok(b.h.every((h, i) => near(h, px([0.83, 0.11, 0.04, 0.02][i]))), `T=0.5 heights ${b.h}`);
    assert.deepEqual(a.v, ["0.58", "0.21", "0.13", "0.08"]);
    assert.deepEqual(b.v, ["0.83", "0.11", "0.04", "0.02"]);
    assert.deepEqual([a.T, b.T], ["1.0", "0.5"]);
    assert.ok(b.knob < a.knob, "the dial knob turns toward lower T");
    const mid = await read(9.1);
    assert.ok(mid.h[0] > a.h[0] && mid.h[0] < b.h[0], "smooth morph in between");
    await page.close();
  });

  test(`${theme}: flow reveals left to right (node, arrow, node), the unused branch dims`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const tk = await page.evaluate(tokens);
    const look = (t) =>
      at(page, t, () => {
        const edge = (id) => {
          const el = document.getElementById(id);
          return { off: Number(el.querySelector("path").style.strokeDashoffset), op: Number(el.style.opacity), vis: el.style.visibility };
        };
        const node = (id) => ({ op: Number(document.getElementById(id).style.opacity), tf: document.getElementById(id).style.transform });
        return {
          z: node("n-z"),
          tNode: node("n-t"),
          sample: node("n-sample"),
          first: edge("pipeline-e-n-z-n-t"),
          second: edge("pipeline-e-n-t-n-s"),
          fork: edge("pipeline-e-n-p-n-sample"),
          argmax: edge("pipeline-e-n-p-n-argmax"),
          argmaxColor: getComputedStyle(document.getElementById("n-argmax")).color,
          sampleColor: getComputedStyle(document.getElementById("n-sample")).color,
        };
      });
    // n-z 10.3-10.6, z->t 10.6-10.9, n-t 10.9-11.2, t->s 11.2-11.5, ... p->{sample,argmax} 12.4-12.75
    const drawing = await look(10.75);
    assert.equal(drawing.z.op, 1, "the source node has landed");
    assert.ok(drawing.first.off > 0 && drawing.first.off < 1, `first arrow mid-draw (dashoffset ${drawing.first.off})`);
    assert.equal(drawing.tNode.op, 0, "the next node waits for its arrow");
    assert.equal(drawing.second.vis, "hidden", "later arrows wait too");
    const landing = await look(11.05);
    assert.equal(landing.first.off, 0, "arrow arrived");
    assert.ok(landing.tNode.op > 0 && landing.tNode.op < 1, `÷T fades in after its arrow (${landing.tNode.op})`);
    assert.match(landing.tNode.tf, /translate\(0px, \d+(\.\d+)?px\)/, "in place, with a small lift (no sideways flight)");
    assert.equal(landing.second.vis, "hidden");
    const forking = await look(12.6);
    assert.ok(forking.fork.off > 0 && forking.fork.off < 1, "fork branch draws");
    assert.equal(forking.sample.op, 0, "branch node waits for its arrow");
    const done = await look(14.8);
    assert.equal(done.first.off, 0);
    assert.equal(done.argmax.op, 0.25, "dimmed edge fades to 25 %");
    assert.equal(rgb(done.argmaxColor), rgb(tk["--ink-soft"]));
    assert.equal(rgb(done.sampleColor), rgb(tk["--ink"]));
    await page.close();
  });

  test(`${theme}: primitives film is deterministic across seek order and build targets`, async () => {
    const times = [0, 0.55, 1.6, 3.3, 4.2, 6.8, 8.0, 9.3, 10.4, 11.3, 12.6, 13.5, 14.8, 15];
    const player = await openFilm(browser, built[theme].outFile);
    const comp = await openFilm(browser, path.join(built[theme].compositionDir, "index.html"));
    const f = await statesAt(player.page, times);
    const r = await statesAt(player.page, times.slice().reverse());
    const c = await statesAt(comp.page, times);
    for (const t of times) {
      assert.equal(r[t], f[t], `t=${t} reverse`);
      assert.equal(c[t], f[t], `t=${t} composition`);
    }
    assert.deepEqual([...player.errors, ...comp.errors], []);
    await player.page.close();
    await comp.page.close();
  });
}
