# Primitives & math: authoring reference (Phase 1)

`scene.html` is a stage fragment (x 0–1680, y 0–650 inside the 1920×1080 frame). Besides ordinary elements animated through `data-*` attributes, it accepts the custom elements below. `enargeia build` expands them into plain HTML/SVG with every coordinate precomputed, so `film.js` only interpolates numbers and `seek(t)` stays a pure function of `t`.

Working examples: `fixtures/smoke/scene.html` (Gini derivation) and `fixtures/primitives/scene.html` (one primitive per step).

## Math: `<en-tex>`

```html
<en-tex>\mathrm{Gini} = 1 - \sum_{i} p_i^{2}</en-tex>      <!-- \displaystyle (default) -->
<en-tex inline>z</en-tex>                                  <!-- text style -->
```

- KaTeX (MIT) runs at **build time**. The film ships static HTML: no KaTeX script, no CDN. Only the KaTeX CSS rules and font faces the film actually uses are inlined. Fonts are subset to the glyphs on screen (`uvx` + fontTools) and embedded as woff2 data URIs. Unused families are pruned, so HyperFrames' `font_family_without_font_face` lint stays quiet.
- The formula takes its size from the host element (`.hero` 88 px, `.formula` 52 px, or an explicit `font-size`), not KaTeX's 1.21 em.
- Semantic macros (the only `\htmlClass` uses allowed; anything else, including `\href`, fails the build):

| macro | effect |
| :-- | :-- |
| `\sema{…}` / `\semb{…}` | data class 1 / 2 colour (follows the theme, steps back with `--dim`) |
| `\soft{…}` | soft ink |
| `\err{…}` / `\chg{…}` | error red / change colour |
| `\hl{…}` | highlighter stroke, drawn left to right when the line's `data-hl-at` fires |

## `<en-derivation>`: `=`-aligned lines

```html
<en-derivation id="hero" class="hero center" style="top: 120px;" at="3" step="1.0" dur="0.8">
  <en-line in="none">\mathrm{Gini} &= 1 - \sum_{i} p_i^{2}</en-line>
  <en-line at="5.9">&= 1 - \left(\sema{0.7}^{2} + \semb{0.3}^{2}\right)</en-line>
  <en-line at="6.9" hl-at="7.75">&= 1 - 0.58 = \hl{0.42}</en-line>
</en-derivation>
```

- Each line is split at its first `&`: the left side is right-aligned and the right side left-aligned, in one CSS grid with subgrid rows, so every `=` starts on the same x. `{}` keeps the leading `=` a spaced relation, as amsmath's `aligned` does.
- Line timing: `at` (default: previous + `step`), `dur`, `in` (`wipe` by default, a left-to-right reveal; or `none`/`fade`/`rise`).
- When the next line arrives, the previous one steps back to soft ink (`dim="none"` turns this off, `dim-at` overrides it). Semantic colours inside step back as well.
- A line containing `\hl{}` gets `data-hl-at` = line end + 0.15 s (or `hl-at`).
- `class="center"` centres the block. Container `data-*` (for example `data-in="emerge" data-from="#marks"`, `data-track`, `data-out`) is passed through.

## `<en-unit-grid>`: dot matrix / waffle

```html
<en-unit-grid id="waffle" style="left: 345px; top: 150px;" cols="20" cell="40" gap="10" shape="square"
  in="emerge" at="3.9" stagger="0.015" cell-dur="0.45"
  groups='[{"n":58,"cls":"sem-a","label":"類別 A"},{"n":42,"cls":"sem-b","label":"其他三類"}]'
  unit="1 格 = 1%" legend-out="…"></en-unit-grid>
```

- Cells sit on an exact integer grid (`cell + gap` pitch, row-major, groups contiguous; `break="group"` starts each group on a new row). No jitter, no outlines.
- `in`: `rise` | `fade` | `emerge` (grows out of `from="#id"`, or out of the grid centre), staggered by `stagger`.
- The legend counts each group up while its cells arrive. With a single row, each count sits under its own group; otherwise the legend is a centred line. `unit` adds the waffle key ("1 格 = N"). Use `legend="none"` to drop the legend, or `legend-out` to fade it before the grid shrinks.

## `<en-distribution>`: morphing bar chart

```html
<en-distribution id="dist" style="left: 340px; top: 30px;" width="1000" height="300" max="0.9" decimals="2" dur="0.8"
  labels='["A","B","C","D"]' classes='["sem-a","sem-b","sem-b","sem-b"]'
  states='[[0.58,0.21,0.13,0.08],[0.83,0.11,0.04,0.02]]' at='[7.4, 8.9]'
  param='{"name":"T","values":[1,0.5],"min":0.25,"max":2,"ticks":[0.25,0.5,1,2],"scale":"log","decimals":1}'></en-distribution>
```

- Axis and labels fade in, bars grow to `states[0]` at `at[0]`, then morph to each later state at `at[k]`. Bars scale from the baseline, value labels ride the bar tops, and numbers count smoothly.
- `param` adds a dial: a track with ticks (`scale: "log"` or linear), a knob that moves, and a `name = value` counter.

## `<en-flow>`: nodes and arrows

```html
<en-flow id="pipeline" style="left: 190px; top: 110px;" width="1300" height="420">
  <en-node id="n-z" x="0" y="178" at="10.9">分數 <en-tex inline>z</en-tex></en-node>
  <en-node id="n-t" x="271" y="178" at="11.3" from="n-z">÷ <en-tex inline>T</en-tex></en-node>
  <en-node id="n-argmax" x="1120" y="296" at="12.4" from="n-p" dim-at="13.3">argmax</en-node>
  <en-edge from="n-z" to="n-t" at="11.1" dur="0.35"/>
  <en-edge from="n-p" to="n-argmax" at="12.2" dim-at="13.3" cls="accent"/>
</en-flow>
```

- Nodes are words, never boxes. Box size is estimated from the label (`w`/`h` override it) and only anchors the arrows.
- `from="other"` makes a node **emerge** from that node. Edges **draw** (stroke-dashoffset) side to side between the boxes, with a 14 px gap and an arrowhead.
- `dim-at` steps a node back to soft ink, and fades an edge to `dim-to` (default 0.25) to make room for the next idea.
- An edge without `at` draws once **both** of its nodes have landed (`at + dur`), so an emerging node never flies along its own drawn arrow. Several arrows on one side of a node fan out from distinct ports (≤ 24 px apart, ordered by destination) instead of sharing one start point.
- Every node and edge is its own audit actor (`data-actor`); each edge declares `data-bind="#from #to"`, which exempts it (and arrows sharing a node) from the clearance rule, never from the collision rule.

## Runtime attributes added in Phase 1 (`film.js`)

| attribute | meaning |
| :-- | :-- |
| `data-in="grow"` + `data-sy` / `data-sx` | scale from 0 to the base scale along one axis (bars) |
| `data-track` `to.sx` / `to.sy` | per-axis scale keyframes |
| `data-num='{"from":0,"decimals":2,"keys":[{"at":1,"dur":0.6,"to":0.7}]}'` | deterministic counter (text = value at t) |
| `data-dim-mode="opacity"` + `data-dim-to` | dim by opacity instead of colour |
| `--dim` (set on every dimmed actor) | lets nested semantic colours step back with it |
| `data-hero` | marks the subject for `audit`'s ≥ 50 % rule (otherwise: everything visible on the stage) |

## Phase 1.5: actor groups, emerge, starting poses

| attribute / behaviour | meaning |
| :-- | :-- |
| actor group | `audit` groups stage ink by the nearest `[data-actor]` ancestor, else the top-level stage child. Groups must keep ≥ 48 px apart on settled frames (`clearance`) and never intersect at any frame (`collision`, motion sampled every 0.1 s). |
| `data-actor` | split a container into separately audited groups (flow nodes and edges set it) |
| `data-bind="#a #b"` | declare a semantic tie (an arrow and its nodes, a label and its mark): exempt from `clearance` only |
| `data-in="emerge"` | the seed (scale 0.2) now leaves from the source's **edge** facing its destination, not from its middle, so it never draws on top of what it grows out of (a zero-size anchor keeps the centre start). `audit` still exempts the declared `data-from` source only until the seed first clears it. |
| `data-track` key `{"at": 0, "dur": 0, "to": {...}}` | a starting pose. `emerge` lands on the tracked rest pose, so an element can be laid out where a later step needs it and start elsewhere (smoke: the derivation is laid out centred for step 3 and starts 231 px lower under the dots). |
