import { test } from "node:test";
import assert from "node:assert/strict";
import { alignLine } from "../src/align.mjs";
import { captionLimit, captionUnits, linesById, protectedSpans, segmentCaptions, validateCaptions } from "../src/captions.mjs";
import { normalizeNarration, parseLineText } from "../src/narration.mjs";

// Pipes mark expected source offsets, after any whitespace at a break.
const lecture = [
  ["我們接下來會用最大概似估計|來求這個模型的參數。", "最大概似|估計"],
  ["我們可以從樣本估出|共變異數矩陣來比較特徵的關係。", "共變異數|矩陣"],
  ["我們接下來會用多頭注意力來比較|不同位置的資訊。", "多頭|注意力"],
  ["訓練時如果出現類別不平衡|就要多看少數類的召回率。", "類別|不平衡"],
  ["模型使用旋轉位置編碼來|保留詞元之間的相對位置。", "旋轉位置|編碼"],
  ["我們接下來會用 softmax 函數|把分數換成機率。", "softmax |函數"],
  ["訓練時我們會加上 |KL 散度來衡量兩組機率的差距。", "KL |散度"],
  ["這個例子會用 L2正則化|限制模型權重的大小。", "L2|正則化"],
  ["我們可以用 FlashAttention演算法|降低記憶體需求。", "FlashAttention|演算法"],
  ["如果推論時間超過 250 ms |就將結果標成逾時。", "250 |ms"],
  ["如果輸入序列長達 |1,024 個詞元就|必須限制批次大小。", "1,|024 個詞元"],
  ["這次召回率提高 12.5 個百分點|而準確率幾乎沒變。", "12.5 個|百分點"],
];

for (const [expected, broken] of lecture) {
  const spoken = expected.replaceAll("|", "");
  test(`zh-TW segmentation and validation: ${spoken}`, () => {
    const breaks = [...expected.matchAll(/\|/g)].map((m, i) => m.index - i);
    const captions = segmentCaptions(spoken).map((c) => ({ ...c, line: "lecture" }));
    const lines = new Map([["lecture", { spoken }]]);
    assert.deepEqual(captions.slice(1).map((c) => c.charStart), breaks);
    assert.ok(captions.every((c) => captionUnits(c.text, "zh-TW") <= captionLimit("zh-TW")));
    assert.deepEqual(validateCaptions(captions, { lines }), []);

    const term = broken.replace("|", "");
    const cut = spoken.indexOf(term) + broken.indexOf("|");
    const bad = [spoken.slice(0, cut), spoken.slice(cut)].map((text) => ({ line: "lecture", text: text.trim() }));
    assert.ok(validateCaptions(bad, { lines }).some((f) => f.code === "caption_mid_term" && f.message.endsWith(`"${term}"`)));
  });
}

test("alignment and validation share compounds found across narration lines", () => {
  const narration = normalizeNarration({ chapters: [{ lines: [
    "接下來我們會用梯度回聲圖解釋訊號。",
    "這張梯度回聲圖標出了每一層。",
    "研究助理昨天重畫梯度回聲圖方便課堂討論。",
    "從不同角度觀察梯度回聲圖就容易看出變化。",
    "接下來我們會用梯度回聲圖解釋訊號。",
  ] }] });
  const [line] = narration.lines;
  assert.deepEqual(line.inferredTerms, ["梯度回聲圖"]);
  const alignment = alignLine(line, { samples: new Float32Array(8000), sampleRate: 8000 }, [], "ratio");
  const captions = alignment.captions.map((caption) => ({ ...caption, line: line.id }));
  assert.deepEqual(captions.map((c) => c.text), ["接下來我們會用梯度回聲圖", "解釋訊號"]);
  assert.deepEqual(validateCaptions(captions, { lines: linesById(narration) }), []);

  const broken = ["接下來我們會用梯度", "回聲圖解釋訊號"].map((text) => ({ text, line: line.id }));
  assert.ok(validateCaptions(broken, { lines: linesById(narration) }).some((f) =>
    f.code === "caption_mid_term" && /梯度回聲圖/.test(f.message)));

  const repeats = normalizeNarration({ chapters: [{ lines: Array(4).fill(line.spoken) }] });
  assert.deepEqual(repeats.lines[0].inferredTerms, []);
});

test("validation distinguishes a split percent unit from a cut after the complete quantity", () => {
  const lines = new Map([["lecture", { spoken: "召回率升到 98% 後就保持穩定。" }]]);
  const validate = (texts) => validateCaptions(texts.map((text) => ({ line: "lecture", text })), { lines });
  assert.ok(validate(["召回率升到 98", "% 後就保持穩定"]).some((f) => f.code === "caption_mid_term"));
  assert.ok(!validate(["召回率升到 98%", "後就保持穩定"]).some((f) => f.code === "caption_mid_term"));
});

test("authored terms win over overlapping guesses and explicit breaks win inside terms", () => {
  const line = { ...parseLineText("我們用最大概似[br]估計法擬合模型。"), terms: ["概似估計法"] };
  const spans = protectedSpans(line.spoken, line.terms).map(([a, b]) => line.spoken.slice(a, b));
  assert.ok(spans.includes("概似估計法"));
  assert.ok(!spans.includes("最大概似估計"));
  const caps = segmentCaptions(line.spoken, [], "zh-TW", line).map((c) => ({ ...c, line: "lecture" }));
  assert.deepEqual(caps.map((c) => c.text), ["我們用最大概似", "估計法擬合模型"]);
  assert.deepEqual(validateCaptions(caps, { lines: new Map([["lecture", line]]) }), []);
});

test("a caption cut inside a sentence-level engine boundary keeps its own time", () => {
  const line = { ...parseLineText("新的一天進來，由上往下比對，[br]第一條符合的規則說了算。陰天又強風，第一條就符合，判成打球。"), lang: "zh-TW", pauses: [] };
  // edge-tts reports whole sentences, not words
  const words = [
    { text: "新的一天進來，由上往下比對，第一條符合的規則說了算。", start: 0.1, end: 5.94 },
    { text: "陰天又強風，第一條就符合，判成打球。", start: 5.89, end: 10.5 },
  ];
  const alignment = alignLine(line, { samples: new Float32Array(8000 * 11), sampleRate: 8000 }, words, "auto");
  assert.equal(alignment.method, "boundary");
  const [first, second, third] = alignment.captions;
  assert.equal(second.text, "第一條符合的規則說了算");
  assert.ok(second.start > first.start + 1 && second.start < 5.0, `mid-sentence cut at ${second.start}`);
  assert.ok(second.end - second.start > 1, `caption lasts ${second.end - second.start} s`);
  assert.ok(Math.abs(third.start - 5.85) < 0.1, `sentence cut stays on the boundary: ${third.start}`);
});

test("a [br] tail before a sentence boundary does not borrow the boundary's silence", () => {
  const sr = 8000;
  const voiced = [[0.1, 3.2], [3.45, 6.0]];
  const samples = new Float32Array(sr * 6.3);
  for (let i = 0; i < samples.length; i++) {
    const t = i / sr;
    if (voiced.some(([a, b]) => t >= a && t < b)) samples[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t);
  }
  const line = { ...parseLineText("今天我們先從資料的整體分布形狀開始看起[br]對吧。接下來再看每一個群集的中心點。"), lang: "zh-TW", pauses: [] };
  const words = [
    { text: "今天我們先從資料的整體分布形狀開始看起對吧。", start: 0.1, end: 3.2 },
    { text: "接下來再看每一個群集的中心點。", start: 3.45, end: 6.0 },
  ];
  const alignment = alignLine(line, { samples, sampleRate: sr }, words, "auto");
  assert.equal(alignment.method, "boundary");
  const tail = alignment.captions.find((c) => c.text === "對吧");
  assert.ok(tail.end - tail.start > 0.1, `tail lasts ${tail.end - tail.start} s`);
  alignment.captions.forEach((c) => assert.ok(c.end > c.start, `${c.text} ${c.start}-${c.end}`));
});

test("a caption that opens with a quote is not reported as cutting inside it", () => {
  const spoken = "接下來我們會把整個訓練流程拆開來看「老師模型先產生軟標籤」這一步。";
  const lines = new Map([["lecture", { spoken }]]);
  const caps = segmentCaptions(spoken).map((c) => ({ ...c, line: "lecture" }));
  assert.ok(caps.some((c) => c.text.startsWith("「")));
  assert.deepEqual(validateCaptions(caps, { lines }), []);
  const bad = ["接下來我們會把整個訓練流程拆開來看「老師模型", "先產生軟標籤」這一步"].map((text) => ({ text, line: "lecture" }));
  assert.ok(validateCaptions(bad, { lines }).some((f) => f.code === "caption_mid_term"));
});
