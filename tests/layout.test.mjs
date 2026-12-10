// <en-layout> / <en-area>: build-time composition instead of fixed columns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { expandLayouts, topElements } from "../src/layout.mjs";

const styleOf = (html, id) => new RegExp(`id="${id}"[^>]*style="([^"]*)"`).exec(html)?.[1] ?? "";
const px = (style, prop) => Number(new RegExp(`(?:^|;)${prop}:(\\d+)px`).exec(style)?.[1]);

test("topElements matches nested tags of the same name", () => {
  const html = `a<en-layout id="o"><en-area><en-layout id="i"><en-area>x</en-area></en-layout></en-area></en-layout>b<en-layout id="p"><en-area/></en-layout>`;
  const tops = topElements(html, "en-layout");
  assert.equal(tops.length, 2);
  assert.match(tops[0].body, /id="i"/);
});

test("sizes split the stage exactly; areas become actor groups; primitives get the area size", () => {
  const html = expandLayouts(`<en-layout id="L" sizes="5 7" gap="96">
    <en-area id="left"><p>x</p></en-area>
    <en-area id="right"><en-distribution states='[[0.5,0.5]]'></en-distribution></en-area>
  </en-layout>`);
  const l = px(styleOf(html, "left"), "width");
  const r = px(styleOf(html, "right"), "width");
  assert.equal(l + r + 96, 1680, "areas + gap fill the stage width");
  assert.equal(l, Math.floor((1584 * 5) / 12));
  assert.match(html, /id="left" class="en-area"[^>]*data-actor/);
  assert.match(html, /<en-distribution states='\[\[0.5,0.5\]\]' width="\d+" height="550">/, "distribution sized to the area (650 - 100 chrome)");
  assert.match(html, /id="L" class="en-layout" style="left:0px;top:0px;width:1680px;height:650px;[^"]*gap:96px/);
  assert.match(html, /data-in="none"/);
});

test("recenter slides the group so the visible areas stay centred as they arrive", () => {
  const html = expandLayouts(`<en-layout id="L" sizes="1 1 1" gap="0" recenter>
    <en-area id="a">a</en-area><en-area id="b" at="4">b</en-area><en-area id="c" at="8">c</en-area></en-layout>`);
  const track = JSON.parse(/data-track='([^']*)'/.exec(html)[1]);
  // area width 560: a alone -> centre at 280, so shift 560; a+b -> 280; all -> 0
  assert.deepEqual(track, [
    { at: 0, dur: 0, to: { x: 560 } },
    { at: 3.4, dur: 0.6, to: { x: 280 } },
    { at: 7.4, dur: 0.6, to: { x: 0 } },
  ]);
  assert.match(html, /id="b"[^>]*data-in="fade" data-at="4"/);
  // Reveals closer than one slide share a slide aimed at their union.
  const close = expandLayouts(`<en-layout sizes="1 1 1" gap="0" recenter><en-area>a</en-area><en-area at="4">b</en-area><en-area at="4.3">c</en-area></en-layout>`);
  assert.deepEqual(JSON.parse(/data-track='([^']*)'/.exec(close)[1]), [{ at: 0, dur: 0, to: { x: 560 } }, { at: 3.4, dur: 0.6, to: { x: 0 } }]);
});

test("nested layouts take their area's size; stack overlays children", () => {
  const html = expandLayouts(`<en-layout sizes="1 1" gap="80"><en-area>p</en-area><en-area stack>
    <en-layout id="n" dir="column" sizes="1 1" gap="50"><en-area id="top">t</en-area><en-area id="bottom">b</en-area></en-layout>
  </en-area></en-layout>`);
  assert.match(styleOf(html, "n"), /position:relative;width:800px;height:650px/);
  assert.equal(px(styleOf(html, "top"), "height") + px(styleOf(html, "bottom"), "height") + 50, 650);
  assert.match(html, /class="en-area en-stack"[^>]*display:grid/);
});

test("authoring mistakes are build errors", () => {
  assert.throws(() => expandLayouts(`<en-layout sizes="1 2 3"><en-area/><en-area/></en-layout>`), /needs one positive number per <en-area> \(2\)/);
  assert.throws(() => expandLayouts(`<en-layout><en-area/>stray text</en-layout>`), /put content inside <en-area>/);
  assert.throws(() => expandLayouts(`<en-layout x="100"><en-area/></en-layout>`), /leaves the stage/);
  assert.throws(() => expandLayouts(`<en-layout><en-area><en-layout><en-area/></en-layout></en-area></en-layout>`), /nested in an area without sizes needs w and h/);
  assert.throws(() => expandLayouts(`<en-layout recenter><en-area/></en-layout>`), /recenter needs sizes/);
  assert.throws(() => expandLayouts(`<en-layout dir="diagonal"><en-area/></en-layout>`), /dir="diagonal" must be row \| column/);
});
