// Semantic caption segmentation and caption-break validation (MIT).
//
// zh-TW narration is cut into short captions at meaning boundaries:
//
//   1. sentence ends (。！？…), inline [pause] and [br] hints are hard cuts;
//   2. clause punctuation (，；：) is the preferred optional cut, and
//      consecutive clauses pack up to the unit limit;
//   3. a clause that is still too long is cut between words. Words come
//      from ICU (Intl.Segmenter) merged with protected spans: glossary terms
//      (built-in + narration.json "terms"), cue texts, Latin/number runs,
//      Chinese numerals with their measure word, quoted 「…」 spans;
//   4. the cut is chosen by dynamic programming over a cost model that
//      prefers cuts before conjunctions/adverbs that open a new phrase and
//      punishes cuts after forward-binding words (的 把 在 和 …), before
//      backward-binding particles (了 嗎 時 們 …), inside lists (、), next
//      to single-character fragments, and short orphans.
//
// A cut is never placed inside a word or a protected span. validateCaptions()
// applies the same knowledge to any caption list (generated or authored) and
// reports bad breaks; `enargeia audit` and `enargeia align` surface them.

/** Caption units: a CJK character = 1; a latin word = 2 (zh) or 1 (en). */
export function captionUnits(text, lang) {
  const cjk = [...text].filter((ch) => CJK.test(ch)).length;
  const words = (text.match(/[A-Za-z0-9][A-Za-z0-9'’_+-]*/g) || []).length;
  return lang === "en" ? words + cjk : cjk + words * 2;
}
export const captionLimit = (lang) => (lang === "en" ? 8 : 15);

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/;
const isCjk = (ch) => CJK.test(ch || "");
const HARD = /[。！？!?…]/;
const CLAUSE = /[，；：,;:]/;
const ENUM = /[、]/;
const CLOSERS = /[」』）)"'”’》〉】]/;
const PUNCT_TRIM = /[，、：；,;:。.…]+$/u;

/** Built-in zh-TW glossary: compounds ICU tends to split. Extend per film with narration.json "terms". */
export const ZH_TERMS = [
  "知識蒸餾", "軟目標", "硬標籤", "軟標籤", "準確率", "正確率", "召回率", "損失函數", "交叉熵", "梯度下降", "反向傳播",
  "神經網路", "類神經網路", "深度學習", "機器學習", "大模型", "小模型", "語言模型", "注意力", "自注意力", "詞向量",
  "學習率", "驗證資料", "測試資料", "訓練資料", "原始分數", "機率分布", "機率分佈", "溫度", "參數", "權重", "偏差",
  "教學生", "不純度", "資訊增益", "決策樹", "隨機森林", "向量", "矩陣", "內積", "外積", "特徵值", "特徵向量",
];

// Words that bind to what FOLLOWS: a caption should not end on them.
const FORWARD = new Set([
  "的", "之", "把", "被", "將", "在", "從", "對", "給", "和", "與", "跟", "及", "或", "向", "往", "以", "當", "每", "這", "那",
  "該", "其", "幾", "各", "某", "比", "為", "由", "讓", "使", "叫", "用", "於", "並", "而", "且", "若", "如", "連", "替", "朝",
  "怎麼", "如何", "為什麼", "多麼", "因為", "雖然", "如果", "而且", "但是", "可是", "所以", "以及", "或是", "或者", "並且", "透過", "根據", "關於", "對於", "這個",
  "那個", "這些", "那些", "每個", "一個", "這種", "那種", "這張", "那張", "這裡", "一些", "各個", "即使", "除了", "為了", "等到",
  "the", "a", "an", "of", "to", "in", "on", "for", "with", "and", "or", "by", "from", "at", "as", "into", "than", "that", "its", "their",
]);
// Words that bind to what PRECEDES: a caption should not start with them.
const BACKWARD = new Set([
  "了", "著", "過", "的", "地", "得", "嗎", "呢", "吧", "啊", "呀", "啦", "們", "裡", "時", "後", "中", "上", "下", "內", "外",
  "間", "些", "個", "次", "種", "類", "張", "率", "性", "者", "度", "化", "之後", "之前", "之間", "以後", "以前", "時候", "左右",
  "'s", "s",
]);
// Words that open a new phrase: a good place to start a caption.
const OPENERS = new Set([
  "但", "但是", "而", "而且", "可是", "所以", "因此", "因為", "如果", "若", "就", "還", "再", "也", "並", "並且", "才", "則",
  "然後", "或", "或是", "或者", "以及", "不過", "只是", "雖然", "即使", "讓", "都", "又", "卻", "甚至", "例如", "比如", "像",
  "接著", "最後", "首先", "同時", "於是", "否則", "那麼", "還是", "只要", "只有", "除非", "直到", "等", "當", "每",
  "but", "and", "so", "because", "if", "then", "which", "while", "when", "although", "or",
]);
// Mild: a question word rarely starts a caption well (it belongs to its subject).
const WEAK_OPENERS = new Set(["怎麼", "如何", "為什麼", "什麼", "哪", "哪個", "多少", "是", "有"]);

/**
 * Enumeration regions: from the item before the first 、 to the item after
 * the last 、 of one clause, as [start, end) character offsets.
 */
export function enumRegions(tokens) {
  const regions = [];
  let seps = [];
  let clauseStart = 0;
  const words = (a, b) => tokens.slice(a, b).filter((t) => t.word).length;
  const close = (clauseEnd) => {
    if (!seps.length) return;
    // Outer items are assumed as long (in words) as the longest inner item.
    let span = 1;
    for (let k = 1; k < seps.length; k++) span = Math.max(span, words(seps[k - 1] + 1, seps[k]));
    let a = seps[0];
    for (let n = 0; a > clauseStart && n < span; ) if (tokens[--a].word) n++;
    let b = seps[seps.length - 1];
    for (let n = 0; b < clauseEnd - 1 && n < span; ) if (tokens[++b].word) n++;
    regions.push([tokens[a].start, tokens[b].end]);
    seps = [];
  };
  tokens.forEach((t, i) => {
    if (t.word) return;
    if (ENUM.test(t.text)) seps.push(i);
    else if (HARD.test(t.text) || CLAUSE.test(t.text)) {
      close(i);
      clauseStart = i + 1;
    }
  });
  close(tokens.length);
  return regions;
}

const NUMERAL = "零〇一二兩三四五六七八九十百千萬億";
const NUM_SPAN = new RegExp(
  `百分之[${NUMERAL}點]+|[${NUMERAL}\\d.]+(?:點[${NUMERAL}]+)?\\s?(?:個|類|種|次|張|倍|分|秒|年|月|日|天|位|層|組|步|項|名|條|筆|塊|成|%|％)|[${NUMERAL}]{2,}`,
  "gu",
);
// A numeral with its measure word ("一個", "三類"): the object of the verb before it.
const COUNTED = new RegExp(`^[${NUMERAL}]+(?:個|類|種|次|張|項|組|步|位|條|筆|塊)$`, "u");
const LATIN_SPAN = /[A-Za-z0-9][A-Za-z0-9.'’_+\-/%^]*/g;
const QUOTE_SPAN = /「[^」]*」|『[^』]*』|“[^”]*”|《[^》]*》/g;
const HAN_BASE = /^\p{Script=Han}{2,}$/u;
const HAN_SUFFIX = /^[性率]的?$/u;

/**
 * Protected [start, end) spans of a text: no caption cut may fall strictly inside.
 * @param {string} text
 * @param {string[]} terms
 */
export function protectedSpans(text, terms = []) {
  const spans = [];
  const add = (s, e) => e - s > 1 && spans.push([s, e]);
  for (const re of [NUM_SPAN, LATIN_SPAN, QUOTE_SPAN]) for (const m of text.matchAll(re)) add(m.index, m.index + m[0].length);
  for (const term of new Set(terms.filter((t) => t && t.length > 1))) {
    for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) add(i, i + term.length);
  }
  return spans;
}

const segmenterCache = new Map();
function segmenter(lang) {
  const key = lang === "en" ? "en" : "zh-TW";
  if (!segmenterCache.has(key)) segmenterCache.set(key, new Intl.Segmenter(key, { granularity: "word" }));
  return segmenterCache.get(key);
}

/**
 * Word tokens of a text with protected spans merged into single tokens.
 * @returns {{ start: number, end: number, text: string, word: boolean }[]}
 */
export function wordTokens(text, lang = "zh-TW", terms = []) {
  const raw = [...segmenter(lang).segment(text)].map((s) => ({ start: s.index, end: s.index + s.segment.length, word: !!s.isWordLike }));
  const spans = protectedSpans(text, terms).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const inside = (pos) => spans.some(([s, e]) => pos > s && pos < e);
  const out = [];
  for (const tok of raw) {
    const prev = out[out.length - 1];
    // ICU can detach a productive suffix, even before 的 (e.g. 溯源|性的).
    const suffix = lang !== "en" && prev?.word && prev.end === tok.start
      && HAN_SUFFIX.test(text.slice(tok.start, tok.end)) && HAN_BASE.test(text.slice(prev.start, prev.end));
    if (prev && (inside(tok.start) || suffix)) {
      prev.end = tok.end;
      prev.word = prev.word || tok.word;
    } else out.push({ ...tok });
  }
  // A cut inside a protected span that ICU did not see (e.g. one ICU token
  // straddling a span edge) is impossible by construction: tokens only end
  // at ICU boundaries outside spans.
  return out.map((t) => ({ ...t, text: text.slice(t.start, t.end) }));
}

const lastWordLike = (tokens, i) => {
  for (let k = i; k >= 0; k--) if (tokens[k].word) return tokens[k];
  return null;
};
const firstWordLike = (tokens, i) => {
  for (let k = i; k < tokens.length; k++) if (tokens[k].word) return tokens[k];
  return null;
};
const norm = (s) => (s || "").toLowerCase();
const PRONOUNS = new Set(["它", "他", "她", "牠", "我", "你", "您", "誰"]);
const singleHan = (tok) => tok && [...tok.text].length === 1 && isCjk(tok.text) && !FORWARD.has(tok.text) && !BACKWARD.has(tok.text) && !OPENERS.has(tok.text) && !PRONOUNS.has(tok.text);

/**
 * Cost of cutting between token i-1 and token i, as a word-level (non-punctuation) cut.
 * Lower is better; >= 9 is a cut a reader notices.
 */
export function wordCutCost(tokens, i, lang = "zh-TW") {
  const before = lastWordLike(tokens, i - 1);
  const after = firstWordLike(tokens, i);
  if (!before || !after) return 0;
  let cost = 4;
  const reasons = [];
  if (FORWARD.has(norm(before.text))) {
    cost += 10;
    reasons.push(`ends on "${before.text}", which binds to the next word`);
  }
  if (BACKWARD.has(norm(after.text))) {
    cost += 12;
    reasons.push(`starts with "${after.text}", which binds to the previous word`);
  }
  if (singleHan(before) && COUNTED.test(after.text)) {
    cost += 8;
    reasons.push(`"${before.text}|${after.text}" separates a verb from its counted object`);
  } else if (singleHan(before) && singleHan(after)) {
    cost += 6;
    reasons.push(`"${before.text}|${after.text}" may be one word the segmenter split`);
  } else if (singleHan(before) || singleHan(after)) cost += 3;
  if (lang !== "en" && /^[A-Za-z]/.test(before.text) && /^[A-Za-z]/.test(after.text)) {
    cost += 6;
    reasons.push("splits a Latin phrase");
  }
  if (OPENERS.has(norm(after.text))) cost -= 2.5;
  else if (WEAK_OPENERS.has(after.text)) cost += 1;
  return { cost, reasons };
}

/**
 * Split one line's spoken text into captions at meaning boundaries.
 * @param {string} spoken
 * @param {{char: number}[]} pauses   inline pauses (hard cuts)
 * @param {string} lang               zh-TW | en
 * @param {{terms?: string[], breaks?: number[], limit?: number}} [opts]
 * @returns {{ text: string, charStart: number, charEnd: number, cutBefore: "start"|"punct"|"pause"|"hard", inner: number[] }[]}
 */
export function segmentCaptions(spoken, pauses = [], lang = "zh-TW", opts = {}) {
  const limit = opts.limit ?? captionLimit(lang);
  const terms = [...(lang === "en" ? [] : ZH_TERMS), ...(opts.terms || [])];
  const tokens = wordTokens(spoken, lang, terms);
  const pauseAt = new Set(pauses.map((p) => p.char));
  const hintAt = new Set(opts.breaks || []);

  // Candidate cut positions (token starts), each with a kind and a cost.
  // Punctuation and closing quotes stay with the text before the cut.
  const cands = new Map(); // pos -> {kind, cost, hard}
  const covered = new Set();
  const coveredHints = new Set();
  const lists = enumRegions(tokens);
  for (let i = 1; i < tokens.length; i++) {
    const pos = tokens[i].start;
    const tok = tokens[i];
    if (!tok.word && !/^\s+$/.test(tok.text)) continue; // never start a caption with punctuation
    // Look back across spaces / punctuation to classify the boundary.
    let k = i - 1;
    let punct = "";
    while (k >= 0 && !tokens[k].word) {
      punct = tokens[k].text + punct;
      k--;
    }
    if (/^\s+$/.test(tok.text)) continue; // the cut goes after the space, at the next word
    const lastEnd = k >= 0 ? tokens[k].end : 0;
    const hit = [...pauseAt].filter((p) => p >= lastEnd && p <= pos);
    hit.forEach((p) => covered.add(p));
    const hints = [...hintAt].filter((p) => p > 0 && p >= lastEnd && p <= pos);
    hints.forEach((p) => coveredHints.add(p));
    if (hit.length) cands.set(pos, { kind: "pause", cost: 0, hard: true });
    else if (hints.length) cands.set(pos, { kind: "hint", cost: 0, hard: true });
    else if (HARD.test(punct)) cands.set(pos, { kind: "sentence", cost: 0, hard: true });
    else if (CLAUSE.test(punct)) cands.set(pos, { kind: "clause", cost: OPENERS.has(norm(tok.text)) ? -1 : 0 });
    else if (ENUM.test(punct)) cands.set(pos, { kind: "enum", cost: 9 });
    else if (k >= 0) {
      const inList = lists.some(([a, b]) => pos > a && pos < b);
      cands.set(pos, { kind: inList ? "list" : "word", cost: wordCutCost(tokens, i, lang).cost + (inList ? 10 : 0) });
    }
  }
  // Explicit cuts inside a token still take precedence over automatic cuts.
  for (const [positions, seen, kind] of [[pauseAt, covered, "pause"], [hintAt, coveredHints, "hint"]]) {
    for (const p of positions) {
      if (p > 0 && p < spoken.length && !seen.has(p) && !cands.has(p) && spoken.slice(p).trim()) {
        cands.set(p, { kind, cost: 0, hard: true });
      }
    }
  }

  const positions = [0, ...[...cands.keys()].sort((a, b) => a - b), spoken.length];
  const unitsOf = (a, b) => captionUnits(spoken.slice(a, b), lang);
  const pieceCost = (a, b) => {
    const u = unitsOf(a, b);
    if (u === 0) return 0;
    let c = 3 + 0.04 * Math.max(0, limit - u) ** 2;
    if (u > limit) c += 20 + 8 * (u - limit);
    const startKind = a === 0 ? "start" : cands.get(a)?.kind;
    const endKind = b === spoken.length ? "end" : cands.get(b)?.kind;
    const whole = ["start", "sentence", "pause", "hint"].includes(startKind) && ["end", "sentence", "pause", "hint"].includes(endKind);
    if (u <= 3 && !whole) c += 6;
    return c;
  };

  // DP: best[j] = min over i < j (no hard cut strictly between) of best[i] + piece(i, j) + cut(j).
  const n = positions.length;
  const best = Array(n).fill(Infinity);
  const from = Array(n).fill(-1);
  best[0] = 0;
  for (let j = 1; j < n; j++) {
    const cutCost = j === n - 1 ? 0 : cands.get(positions[j]).cost;
    for (let i = j - 1; i >= 0; i--) {
      if (best[i] < Infinity) {
        const c = best[i] + pieceCost(positions[i], positions[j]) + cutCost;
        if (c < best[j]) {
          best[j] = c;
          from[j] = i;
        }
      }
      if (i > 0 && cands.get(positions[i])?.hard) break; // cannot pack across a hard cut
    }
  }
  const cuts = [];
  for (let j = n - 1; j > 0; j = from[j]) cuts.unshift([positions[from[j]], positions[j]]);

  const kindToCut = { start: "start", sentence: "punct", clause: "punct", enum: "punct", pause: "pause", hint: "hard", word: "hard", list: "hard" };
  return cuts
    .map(([a, b]) => {
      const inner = positions.filter((p) => p > a && p < b && ["clause", "enum", "sentence"].includes(cands.get(p)?.kind));
      return {
        charStart: a,
        charEnd: b,
        cutBefore: a === 0 ? "start" : kindToCut[cands.get(a).kind],
        inner,
        text: spoken.slice(a, b).trim().replace(PUNCT_TRIM, "").trim(),
      };
    })
    .filter((c) => c.text);
}

// ------------------------------------------------------------ validation --

const strip = (s) => s.replace(/[\s\p{P}\p{S}]/gu, "");

/**
 * Recover each caption's span in the line's spoken text.
 * @returns {{start: number, end: number}[] | null}  null when the captions are not a verbatim cover.
 */
function locate(spoken, texts) {
  // Compare letters only (punctuation and spacing may be edited in captions).
  const map = [];
  for (let i = 0; i < spoken.length; i++) if (strip(spoken[i])) map.push(i);
  const letters = map.map((i) => spoken[i]).join("");
  let cursor = 0;
  const out = [];
  for (const t of texts) {
    const s = strip(t);
    if (!s) return null;
    if (letters.slice(cursor, cursor + s.length) !== s) return null;
    out.push({ start: map[cursor], end: map[cursor + s.length - 1] + 1 });
    cursor += s.length;
  }
  return cursor === letters.length ? out : null;
}

/**
 * Validate caption breaks.
 * @param {{text: string, line?: string}[]} captions   in film order
 * @param {object} [o]
 * @param {string} [o.lang]
 * @param {Map<string, {spoken: string, terms?: string[], pauses?: {char:number}[], breaks?: number[]}>|null} [o.lines]  narration lines by id
 * @param {string[]} [o.terms]
 * @returns {{severity: "error"|"warning", code: string, message: string, caption: number}[]}
 */
export function validateCaptions(captions, { lang = "zh-TW", lines = null, terms = [] } = {}) {
  const findings = [];
  const add = (severity, code, caption, message) => findings.push({ severity, code, caption, message });
  const limit = captionLimit(lang);
  const glossary = [...(lang === "en" ? [] : ZH_TERMS), ...terms];

  // Group consecutive captions of one narration line; authored captions
  // without a line id form one run until a caption ends a sentence.
  const groups = [];
  captions.forEach((c, i) => {
    const prev = groups[groups.length - 1];
    const sameLine = prev && c.line != null && prev.line === c.line;
    const openRun = prev && c.line == null && prev.line == null && !HARD.test((captions[i - 1].text || "").trim().slice(-1));
    if (sameLine || openRun) prev.items.push(i);
    else groups.push({ line: c.line ?? null, items: [i] });
  });

  for (const g of groups) {
    const texts = g.items.map((i) => captions[i].text || "");
    for (const [k, i] of g.items.entries()) {
      const u = captionUnits(texts[k], lang);
      if (u > limit + 3) add("warning", "caption_long", i, `"${texts[k]}" is ${u} units (target <= ${limit})`);
    }
    if (g.items.length < 2) continue;
    const nl = g.line != null && lines ? lines.get(g.line) : null;
    const spans = nl ? locate(nl.spoken, texts) : null;
    // Working text and cut positions: the narration line when the captions
    // cover it verbatim, else the captions joined (authored punctuation kept).
    let text;
    const cuts = [];
    if (spans) {
      text = nl.spoken;
      for (let k = 1; k < spans.length; k++) cuts.push({ k, prevEnd: spans[k - 1].end, pos: spans[k].start });
    } else {
      text = "";
      texts.forEach((t, k) => {
        if (k) {
          const prevEnd = text.length;
          if (lang === "en") text += " ";
          cuts.push({ k, prevEnd, pos: text.length });
        }
        text += t.trim();
      });
    }
    const forced = spans ? [...(nl.pauses || []).map((p) => p.char), ...(nl.breaks || [])] : [];
    const tokens = wordTokens(text, lang, [...glossary, ...(nl?.terms || [])]);
    const starts = new Set(tokens.map((t) => t.start));
    const spansP = protectedSpans(text, [...glossary, ...(nl?.terms || [])]);
    const lists = enumRegions(tokens);
    for (const { k, prevEnd, pos } of cuts) {
      const i = g.items[k];
      const between = text.slice(prevEnd, pos);
      const tail = text.slice(0, prevEnd).trimEnd();
      const lastCh = tail.slice(-1);
      const where = `"${texts[k - 1]}" | "${texts[k]}"`;
      if (forced.some((p) => p >= prevEnd && p <= pos)) continue;
      const sentenceCut = HARD.test(between) || HARD.test(lastCh);
      const punctCut = sentenceCut || CLAUSE.test(between) || CLAUSE.test(lastCh);
      const list = lists.find(([a, b]) => pos > a && pos < b);
      if (ENUM.test(between) || ENUM.test(lastCh)) {
        // Cutting between items is acceptable only when the list cannot fit one caption.
        if (list && captionUnits(text.slice(list[0], list[1]), lang) <= limit) add("warning", "caption_list_split", i, `${where} splits the list "${text.slice(list[0], list[1])}", which fits one caption`);
        continue;
      }
      if (punctCut) continue;
      if (list) add("warning", "caption_list_split", i, `${where} cuts inside an item of the list "${text.slice(list[0], list[1])}"`);
      const term = spansP.find(([s, e]) => pos > s && pos < e);
      if (term) {
        add("error", "caption_mid_term", i, `${where} cuts inside "${text.slice(term[0], term[1])}"`);
        continue;
      }
      if (!starts.has(pos)) {
        const tok = tokens.find((t) => t.start < pos && t.end > pos);
        add("error", "caption_mid_word", i, `${where} cuts inside the word "${tok ? tok.text : text.slice(pos - 1, pos + 1)}"`);
        continue;
      }
      const ti = tokens.findIndex((t) => t.start === pos);
      const { cost, reasons } = wordCutCost(tokens, ti, lang);
      if (reasons.some((r) => r.includes("binds to the previous"))) add("error", "caption_particle", i, `${where} ${reasons.join("; ")}`);
      else if (cost >= 9) add("warning", "caption_weak_break", i, `${where} ${reasons.join("; ")}`);
    }
    // A caption that glues a sentence end to the head of the next sentence,
    // whose rest then continues in the following caption.
    texts.forEach((t, k) => {
      if (k === texts.length - 1) return;
      const m = /[。！？!?][」』）)”’]*(?=\S)/u.exec(t.trim());
      if (!m) return;
      const cut = cuts.find((c) => c.k === k + 1);
      const between = cut ? text.slice(cut.prevEnd, cut.pos) : "";
      const endCh = t.trim().slice(-1);
      const continues = !(HARD.test(between) || HARD.test(endCh) || CLAUSE.test(between) || CLAUSE.test(endCh));
      if (continues) add("warning", "caption_straddle", g.items[k], `"${t}" joins the end of one sentence to the start of the next, which continues in "${texts[k + 1]}"`);
    });
  }
  return findings;
}

/** Narration lines (normalised) -> Map for validateCaptions. */
export function linesById(narration) {
  return new Map((narration?.lines || []).map((l) => [l.id, { spoken: l.spoken, pauses: l.pauses, breaks: l.breaks, terms: l.terms }]));
}

/**
 * Caption-break findings for a built film: captions.json (with its narration
 * lines) when the film uses it, else the scene's authored captions.
 * @param {{projectDir: string, scene: {lang?: string, captions?: object[]}}} built
 */
export async function auditCaptions(built) {
  const { existsSync, readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { loadNarration, normalizeLang } = await import("./narration.mjs");
  const dir = built.projectDir;
  const scene = built.scene;
  if (!scene.captions?.length) return [];
  let captions = scene.captions;
  let lines = null;
  let terms = [];
  let lang = normalizeLang(scene.lang);
  const cfile = path.join(dir, "captions.json");
  const authored = JSON.parse(readFileSync(path.join(dir, "scene.json"), "utf8").replace(/^﻿/, "")).captions;
  if (authored == null && existsSync(cfile)) {
    captions = JSON.parse(readFileSync(cfile, "utf8")).captions || captions;
    if (existsSync(path.join(dir, "narration.json"))) {
      const nar = loadNarration(dir);
      lines = linesById(nar);
      terms = nar.terms || [];
      lang = nar.lang;
    }
  }
  return validateCaptions(captions, { lang, lines, terms }).map((f) => ({
    severity: f.severity,
    code: f.code,
    t: captions[f.caption]?.start ?? null,
    message: f.message,
    subject: `${f.code}|${f.caption}`,
  }));
}
