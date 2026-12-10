// Semantic zh-TW caption segmentation and caption-break validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enumRegions, protectedSpans, segmentCaptions, validateCaptions, wordTokens } from "../src/captions.mjs";
import { captionUnits, normalizeNarration, parseLineText, splitCaptions } from "../src/narration.mjs";

const seg = (raw, opts = {}) => {
  const p = parseLineText(raw);
  return splitCaptions(p.spoken, p.pauses, "zh-TW", { breaks: p.breaks, terms: [...(opts.terms || []), ...p.cues.map((c) => c.text)] }).map((c) => c.text);
};
const bare = (s) => s.replace(/[\s\p{P}]/gu, "");

test("[br] is honored before whitespace and inside a segmenter token", () => {
  assert.deepEqual(seg("前半句[br] 後半句"), ["前半句", "後半句"]);
  const line = parseLineText("請再做 soft[br]max 計算");
  const caps = segmentCaptions(line.spoken, [], "zh-TW", { breaks: line.breaks });
  assert.deepEqual(caps.map((c) => c.text), ["請再做 soft", "max 計算"]);
  assert.deepEqual(validateCaptions(caps.map((c) => ({ ...c, line: "a" })), { lines: new Map([["a", line]]) }), []);
});

test("authored English captions have an implied word boundary and aligned ones retain source terms", () => {
  const caps = [{ text: "The next caption" }, { text: "starts here." }];
  assert.deepEqual(validateCaptions(caps, { lang: "en" }), []);
  const lines = new Map([["a", { spoken: "Apply softmax now." }]]);
  const aligned = [{ line: "a", text: "Apply soft" }, { line: "a", text: "max now." }];
  assert.ok(validateCaptions(aligned, { lang: "en", lines }).some((f) => f.code === "caption_mid_term"));
});

test("a productive Han suffix stays attached to an unlisted compound", () => {
  const spoken = "今天在這裡先嘗試理解溯源性的運作原理和相關概念並應用在實際問題之中";
  assert.ok(segmentCaptions(spoken).some((c) => c.text.includes("溯源性")));
  const caps = [{ text: "理解溯源" }, { text: "性的運作原理" }];
  assert.ok(validateCaptions(caps).some((f) => f.code === "caption_mid_word"));
});

test("a long clause is cut between words at a phrase boundary, never inside 怎麼", () => {
  // The pilot's generic splitter produced "…老師怎" | "麼分配…".
  assert.deepEqual(seg("硬標籤告訴學生答案是貓。軟目標還告訴它老師怎麼分配狗和車的機率。"), ["硬標籤告訴學生答案是貓", "軟目標還告訴它", "老師怎麼分配狗和車的機率"]);
});

test("sentence ends always cut; a short list stays in one caption", () => {
  // The old splitter packed "…來看。模型要從貓、狗" | "車三類裡選一個".
  assert.deepEqual(seg("就拿這張照片來看。模型要從貓、狗、車三類裡選一個。"), ["就拿這張照片來看", "模型要從貓、狗、車三類裡選一個"]);
});

test("a list too long for one caption is cut between items, not inside one", () => {
  const caps = seg("這裡老師給貓百分之八十、狗百分之十九、車百分之一。");
  assert.deepEqual(caps, ["這裡老師給貓百分之八十", "狗百分之十九、車百分之一"]);
});

test("an over-long clause prefers a cut before a conjunction/adverb opener", () => {
  assert.deepEqual(seg("老師給的整組機率則可以拿來教學生，我們叫它軟目標。"), ["老師給的整組機率", "則可以拿來教學生，我們叫它軟目標"]);
});

test("terms, cue texts, numbers and Latin runs are never cut; [br] forces a cut without changing the synthesis text", () => {
  const term = "分佈式隨機梯度下降法";
  for (const c of seg(`我們今天要比較的方法叫做${term}和它的各種變形`, { terms: [term] })) {
    assert.ok(!c.endsWith(term.slice(0, 3)) || c.includes(term), c);
  }
  const caps = seg(`我們今天要比較的方法叫做${term}和它的各種變形`, { terms: [term] });
  assert.ok(caps.some((c) => c.includes(term)), `term whole in ${caps}`);
  assert.ok(protectedSpans("大約百分之六十三的機率").some(([s, e]) => e - s === 6), "百分之六十三 is one span");
  assert.ok(wordTokens("再做 softmax 計算", "zh-TW").some((t) => t.text === "softmax"));
  const a = normalizeNarration({ chapters: [{ lines: ["前半句很長很長[br]後半句也很長很長"] }] }).lines[0];
  const b = normalizeNarration({ chapters: [{ lines: ["前半句很長很長後半句也很長很長"] }] }).lines[0];
  assert.equal(a.text, b.text, "[br] does not change the TTS text (no re-billing)");
  assert.deepEqual(seg("前半句很長很長[br]後半句也很長很長"), ["前半句很長很長", "後半句也很長很長"]);
});

test("every caption stays within the unit limit and covers the line in order", () => {
  const raw = "訓練結束後，手機上只放學生。新照片送進來時，學生一般用溫度一做預測。部署時的速度和準確率，還是得用實際裝置和測試資料來量。";
  const p = parseLineText(raw);
  const caps = segmentCaptions(p.spoken, p.pauses, "zh-TW");
  for (const c of caps) assert.ok(captionUnits(c.text, "zh-TW") <= 15, c.text);
  assert.equal(bare(caps.map((c) => c.text).join("")), bare(p.spoken));
  assert.equal(caps[0].cutBefore, "start");
  assert.ok(caps.slice(1).every((c) => ["punct", "pause", "hard"].includes(c.cutBefore)));
});

test("enumeration regions span the outer items", () => {
  const text = "老師給貓百分之八十、狗百分之十九、車百分之一。";
  const [r] = enumRegions(wordTokens(text));
  assert.equal(text.slice(r[0], r[1]), "貓百分之八十、狗百分之十九、車百分之一");
});

const LINES = new Map([
  ["a", { spoken: "硬標籤告訴學生答案是貓。軟目標還告訴它老師怎麼分配狗和車的機率。", pauses: [] }],
  ["b", { spoken: "就拿這張照片來看。模型要從貓、狗、車三類裡選一個。", pauses: [] }],
  ["c", { spoken: "它只指定正解，狗和車都算答錯。老師給的整組機率則可以拿來教學生。", pauses: [] }],
]);

test("validateCaptions flags the pilot's bad breaks", () => {
  const old = [
    { text: "硬標籤告訴學生答案是貓", line: "a" },
    { text: "軟目標還告訴它老師怎", line: "a" },
    { text: "麼分配狗和車的機率", line: "a" },
    { text: "就拿這張照片來看。模型要從貓、狗", line: "b" },
    { text: "車三類裡選一個", line: "b" },
    { text: "它只指定正解", line: "c" },
    { text: "狗和車都算答錯。老師給的整組機率", line: "c" },
    { text: "則可以拿來教學生", line: "c" },
  ];
  const f = validateCaptions(old, { lines: LINES });
  const by = (code) => f.filter((x) => x.code === code);
  assert.equal(by("caption_mid_word").length, 1);
  assert.match(by("caption_mid_word")[0].message, /怎麼/);
  assert.equal(by("caption_list_split").length, 1);
  assert.equal(by("caption_straddle").length, 2);
  assert.equal(f.find((x) => x.code === "caption_mid_word").severity, "error");
});

test("validateCaptions passes the segmenter's own output and catches particles and terms in authored captions", () => {
  const fresh = [];
  for (const [id, l] of LINES) for (const c of segmentCaptions(l.spoken, [], "zh-TW")) fresh.push({ text: c.text, line: id });
  assert.deepEqual(validateCaptions(fresh, { lines: LINES }), []);
  // Authored captions without a narration line: judged on their own text.
  const f = validateCaptions([{ text: "分數間的差距縮小" }, { text: "了機率就沒那麼集中" }, { text: "這是知識" }, { text: "蒸餾的例子。" }]);
  assert.ok(f.some((x) => x.code === "caption_particle" && x.severity === "error"), JSON.stringify(f));
  assert.ok(f.some((x) => x.code === "caption_mid_term" && /知識蒸餾/.test(x.message)), JSON.stringify(f));
  // Authored punctuation marks a clause cut: fine.
  assert.deepEqual(validateCaptions([{ text: "分數最高的是貓，" }, { text: "但光看這些分數，還讀不出各類的機率。" }]), []);
});

test("a year keeps its 年 across a space, and a verb keeps its counted object", () => {
  const year = seg("這個方法出自 Hinton 等人 2015 年的論文，完整的算式在第二節。");
  assert.ok(!year.some((c) => /2015$/.test(c)), year.join(" | "));
  const verb = seg("老師看完圖，先替每一類打一個原始分數，叫做 logits。");
  assert.ok(!verb.some((c) => /打$/.test(c)), verb.join(" | "));
  const p = parseLineText("老師看完圖，先替每一類打一個原始分數，叫做 logits。");
  const lines = new Map([["v", { spoken: p.spoken }]]);
  const bad = validateCaptions([{ text: "老師看完圖，先替每一類打", line: "v" }, { text: "一個原始分數，叫做 logits。", line: "v" }], { lines });
  assert.ok(bad.some((f) => f.code === "caption_weak_break" && /counted object/.test(f.message)), JSON.stringify(bad));
  const p2 = parseLineText("出自 Hinton 等人 2015 年的論文。");
  const bad2 = validateCaptions([{ text: "出自 Hinton 等人 2015", line: "y" }, { text: "年的論文。", line: "y" }], { lines: new Map([["y", { spoken: p2.spoken }]]) });
  assert.ok(bad2.some((f) => f.code === "caption_mid_term"), JSON.stringify(bad2));
});
