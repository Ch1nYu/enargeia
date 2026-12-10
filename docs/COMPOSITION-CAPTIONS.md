# Composition and caption gates

The knowledge-distillation pilot (3:58) exposed two engine gaps:

1. Scenes placed parts in fixed-coordinate columns, and nothing checked the
   composed frame: lopsided frames, empty holes, cramped blocks, formulas set
   with HTML `<sub>`/`<sup>` all passed the audit.
2. Captions came from a generic 15-unit splitter, so they broke mid-word
   (`怎|麼`) and mid-list (`貓、狗 | 車`). Validation only checked coverage
   and timing.

## Layout: `<en-layout>` / `<en-area>` (`src/layout.mjs`)

Expanded at build time, before primitives and KaTeX.

```html
<en-layout id="main" dir="row" gap="96" sizes="5 7" align="center">
  <en-area id="photo"> <img …> </en-area>
  <en-area id="chart" gap="32"> <h2>…</h2> <en-distribution …/> </en-area>
</en-layout>
```

| Attribute | On | Meaning |
|---|---|---|
| `dir` | layout | `row` (default) or `column` |
| `gap` | layout / area | px between areas (default 96) / between an area's children (default 32) |
| `sizes` | layout | fr shares of the main axis (`"5 7"`); left out, areas take content size and the group is centred (`justify`) |
| `align` | layout / area | layout: cross-axis placement, `stretch` (default: areas fill the cross axis and centre their content), `center`, `start`, `end`, `top` (needs `sizes`). Area: horizontal placement of its children (`center` default) |
| `valign` | area | vertical placement of its children (`center` default) |
| `justify` | layout | main-axis placement without `sizes` (`center` default, `start`, `end`, `between`, `around`, `evenly`) |
| `x y w h` | layout | region of the stage (default the whole stage, 1680 × 650) |
| `at`, `dur` | area | fade-in time and duration (cue references work) |
| `recenter` | layout | needs `sizes`; slide the visible areas back to centre as later areas arrive; the build fails if a slide has no room before the next reveal |
| `stack` | area | overlay the children in one spot (a swap) |

Each `<en-area>` is an audit actor group, and each direct child is a block.
A sized area passes its width and height to `<en-distribution>` and `<en-flow>`
when the author leaves them out. `data-*` attributes pass through, so an area
can still fade, track or emerge as one actor.

## Composition audit (`src/audit.mjs`)

Sampled on step-end frames and on every still hold of at least 1.5 s
(`timeline.holdFrames`):

| Code | Severity | Rule |
|---|---|---|
| `balance` | warning > 20 %, error > 40 % | centre of mass of the region boxes (and the content-box centre, whichever is worse) off the stage centre, as a share of the half-stage. A visible `<en-derivation>` that sits wholly on stage counts its reserved rows, so a derivation that fills downward is not flagged as top-heavy. |
| `occupancy` | warning | largest empty rectangle inside the content box > 30 % of it and > 14 % of the stage. Parts joined by `data-bind` (flow nodes and arrows) count as one figure. |
| `composition_empty` | error | no visible stage content on a settled step-end frame or hold |
| `block_gap` | error | blocks inside one actor group (`[data-block]`, layout areas, primitives, display formulas, images) are at least 32 px apart and never intersect |
| `math_markup` | error | math set with HTML sub/sup or Unicode scripts and radicals instead of `<en-tex>` |
| `script_cover` | error | a glyph touches a fraction bar or over/underline of its own formula |
| `formula_gap` | error | a display formula keeps its distance from figure marks and other text |
| `zone_stage` | error | layout area content stays on the stage |

The existing `clearance` (48 px) and `collision` (nothing passes through
another group mid-transition) rules still apply.

## Captions (`src/captions.mjs`)

`segmentCaptions` replaces the greedy 15-unit splitter:

1. Sentence ends (`。！？…`), `[pause]` and `[br]` hints are hard cuts.
2. Clause punctuation (`，；：`) is the preferred optional cut; clauses pack up
   to the unit limit (15 zh units, 8 en words).
3. A clause still too long is cut between words. Words come from
   `Intl.Segmenter` (zh-TW) merged with protected spans: a built-in ML and
   statistics glossary, `narration.json` `"terms"`, cue texts, mixed terms such
   as `KL 散度`, quantities such as `250 ms`, Latin and number runs, Chinese
   numerals with their measure word, and quoted `「…」` spans. The engine also
   learns short Han compounds that recur across three distinct surrounding
   contexts, with at least two distinct neighbors on each side.
   `性` and `率` suffix tokens stay with a directly preceding Han base, including when ICU attaches `的` to the suffix.
4. Dynamic programming picks the cut. It prefers cuts before conjunctions and
   adverbs that open a phrase. It penalises ending a caption on a
   forward-binding word (`的 把 在 和 怎麼 …`), cutting before a backward
   particle (`了 嗎 們 …`), splitting a short list (`、`), cutting between a
   verb and a pronoun or a lone character, and leaving short orphans.

`validateCaptions` applies the same rules to any caption list, generated or
hand-written. `enargeia align` prints its findings (also stored in
`audio/align-report.json` as `captionBreaks`), and `enargeia audit` reports
them:

| Code | Severity |
|---|---|
| `caption_mid_word`, `caption_mid_term`, `caption_particle` | error |
| `caption_list_split`, `caption_straddle`, `caption_weak_break`, `caption_long` | warning |

To force a break, put `[br]` in the narration line. To protect film-specific
compounds regardless of frequency, add them to `"terms"` in `narration.json`.
For English captions without source narration, validation assumes a word boundary
between consecutive captions.
