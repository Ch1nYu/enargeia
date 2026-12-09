// narration.json parsing, cue/pause markup and short-caption splitting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { captionUnits, normalizeNarration, parseLineText, splitCaptions } from "../src/narration.mjs";
import { isTimeExpr, resolveHtmlTimes, resolveSceneTimes, resolveTimeExpr } from "../src/timeref.mjs";

test("inline [pause] and @name「…」 cues are stripped from the spoken text", () => {
  const p = parseLineText("一個節點裡，@mix「類別混得越雜」[pause 0.4s]就越不純。[pause 250ms]@「Gini」");
  assert.equal(p.spoken, "一個節點裡，類別混得越雜就越不純。Gini");
  assert.deepEqual(p.pauses, [{ char: 12, sec: 0.4 }, { char: 17, sec: 0.25 }]);
  assert.deepEqual(p.cues.map((c) => [c.name, c.text, c.charStart]), [["mix", "類別混得越雜", 6], ["Gini", "Gini", 17]]);
  assert.deepEqual(p.segments.map((s) => s.type), ["text", "pause", "text", "pause", "text"]);
});

test("normalizeNarration fills ids, defaults and rejects duplicates", () => {
  const n = normalizeNarration({ chapters: [{ lines: ["第一句。", { text: "@a「第二」句。", pauseAfter: 0.8 }] }, { id: "x", lines: [{ id: "end", text: "最後。" }] }] });
  assert.deepEqual(n.lines.map((l) => [l.id, l.chapter, l.pauseAfter]), [["s1.1", "c1", 0.35], ["s1.2", "c1", 0.8], ["end", "x", 0.35]]);
  assert.equal(n.tts.engine, "sapi");
  assert.throws(() => normalizeNarration({ chapters: [{ lines: ["@a「一」", "@a「二」"] }] }), /duplicate cue "@a"/);
  assert.throws(() => normalizeNarration({ chapters: [{ lines: [{ id: "s", text: "一" }, { id: "s", text: "二" }] }] }), /duplicate line id/);
  // cue names do not change the synthesis text (no re-billing for a renamed cue)
  const a = normalizeNarration({ chapters: [{ lines: ["@one「三格」很多"] }] }).lines[0].text;
  const b = normalizeNarration({ chapters: [{ lines: ["@two「三格」很多"] }] }).lines[0].text;
  assert.equal(a, b);
});

test("captions: <= 15 CJK units, cut at punctuation, never across a pause", () => {
  const line = parseLineText("這是一個非常長的句子，中間有逗號，我們希望字幕切得剛剛好，而且每段都不超過十五個字，對吧？");
  const caps = splitCaptions(line.spoken, line.pauses, "zh-TW");
  assert.ok(caps.length >= 3);
  for (const c of caps) assert.ok(captionUnits(c.text, "zh-TW") <= 15, `${c.text} <= 15`);
  const bare = (s) => s.replace(/[，。？]/g, "");
  assert.equal(bare(caps.map((c) => c.text).join("")), bare(line.spoken), "captions cover the whole line in order");
  assert.ok(caps.every((c) => !/[，、]$/.test(c.text)), "trailing commas are dropped");
  const p = parseLineText("短句，[pause 0.5s]另一句");
  const c2 = splitCaptions(p.spoken, p.pauses, "zh-TW");
  assert.deepEqual(c2.map((c) => [c.text, c.cutBefore]), [["短句", "start"], ["另一句", "pause"]]);
});

test("captions: a long clause without punctuation splits evenly; English <= 8 words", () => {
  const zh = "沒有任何標點符號的超級長句子會被平均切成兩段以上";
  const c = splitCaptions(zh, [], "zh-TW");
  assert.ok(c.length >= 2);
  assert.ok(c.slice(1).every((x) => x.cutBefore === "hard"));
  for (const x of c) assert.ok(captionUnits(x.text, "zh-TW") <= 15);
  const en = "Softmax turns raw scores into probabilities that sum to one, and temperature controls how sharp that distribution becomes.";
  const e = splitCaptions(en, [], "en");
  for (const x of e) assert.ok(captionUnits(x.text, "en") <= 8, x.text);
  assert.ok(!e.some((x) => /\b\w+-$/.test(x.text)), "never splits inside a word");
  // mixed: a latin word counts 2 units in zh lines and is never cut
  const mixed = splitCaptions("softmax 把分數變成機率然後 temperature 控制分佈的尖銳程度", [], "zh-TW");
  for (const w of ["softmax", "temperature"]) assert.ok(mixed.some((x) => x.text.includes(w)), `${w} stays whole`);
  for (const x of mixed) assert.ok(captionUnits(x.text, "zh-TW") <= 15, x.text);
});

test("narration mix block: voice-only default, real sounds only", () => {
  const base = { chapters: [{ lines: ["一句。"] }] };
  assert.deepEqual(normalizeNarration(base).mix, {});
  const ok = normalizeNarration({ ...base, mix: { chime: "chapter-glass", bgm: "music/bed.mp3", foley: [{ at: "@x", sound: "tick-light" }, { at: 1, kind: "sfx/my.wav" }] } });
  assert.equal(ok.mix.chime, "chapter-glass");
  assert.throws(() => normalizeNarration({ ...base, mix: { bgm: "ambient" } }), /does not synthesise background music/);
  assert.throws(() => normalizeNarration({ ...base, mix: { chime: "triad" } }), /mix\.chime: unknown SFX preset "triad"/);
  assert.throws(() => normalizeNarration({ ...base, mix: { foley: [{ at: "@x", kind: "drop" }] } }), /mix\.foley\[0\]\.sound: unknown SFX preset "drop"/);
  assert.throws(() => normalizeNarration({ ...base, mix: { foley: [{ sound: "tick-light" }] } }), /mix\.foley\[0\]\.at is required/);
  assert.throws(() => normalizeNarration({ ...base, mix: { bgm: 3 } }), /mix\.bgm must be "none" or a path/);
});

const TIMING = {
  duration: 30,
  chapters: [{ id: "c1", label: "01", start: 0, end: 12 }, { id: "c2", label: "02", start: 12, end: 30 }],
  lines: [{ id: "s2.1", start: 12.5, end: 16, speechStart: 12.6, speechEnd: 15.8 }],
  cues: { "gini-formula": { t: 13.25 }, "a.b-c": { t: 5 } },
};

test("time expressions: cues, lines, chapters, offsets", () => {
  assert.equal(resolveTimeExpr("@gini-formula", TIMING), 13.25);
  assert.equal(resolveTimeExpr("@gini-formula+0.3", TIMING), 13.55);
  assert.equal(resolveTimeExpr("@gini-formula-0.25", TIMING), 13);
  assert.equal(resolveTimeExpr("@a.b-c", TIMING), 5);
  assert.equal(resolveTimeExpr("line:s2.1+0.2", TIMING), 12.8);
  assert.equal(resolveTimeExpr("line:s2.1:end", TIMING), 15.8);
  assert.equal(resolveTimeExpr("chapter:c2", TIMING), 12);
  assert.equal(resolveTimeExpr("chapter:c1:end", TIMING), 12);
  assert.equal(resolveTimeExpr("end", TIMING), 30);
  assert.equal(resolveTimeExpr(4.5, TIMING), 4.5);
  assert.throws(() => resolveTimeExpr("@nope", TIMING), /unknown time reference "@nope"/);
  assert.throws(() => resolveTimeExpr("@x", null), /needs timing\.json/);
  assert.ok(isTimeExpr("line:s1") && !isTimeExpr("3.2"));
});

test("scene.json and scene.html resolve references against timing.json", () => {
  const s = resolveSceneTimes({ duration: "auto", chapters: "auto", beats: [{ start: "chapter:c2", title: "t" }] }, TIMING);
  assert.equal(s.duration, 30);
  assert.deepEqual(s.chapters, [{ label: "01", start: 0 }, { label: "02", start: 12 }]);
  assert.equal(s.beats[0].start, 12);
  const html = resolveHtmlTimes(
    `<en-line at="@gini-formula" hl-at='line:s2.1+0.5' label="@ not a time"></en-line><x data-track='[{"at": "chapter:c2", "dur": 0.6}, {"at": 1}]' at='[1, "@a.b-c"]' data-out="end"></x>`,
    TIMING,
  );
  assert.match(html, /at="13.25"/);
  assert.match(html, /hl-at='13.1'/);
  assert.match(html, /label="@ not a time"/);
  assert.match(html, /"at": 12, "dur": 0.6/);
  assert.match(html, /at='\[1, 5\]'/);
  assert.match(html, /data-out="30"/);
  // plain numeric scenes pass through untouched without timing.json
  assert.equal(resolveHtmlTimes(`<a data-at="1.5"></a>`, null), `<a data-at="1.5"></a>`);
});
