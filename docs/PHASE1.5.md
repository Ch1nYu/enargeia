# Phase 1.5: clearance and pass-through

Owner review of Phase 1 found two things `audit` let through: in `fixtures/smoke` step 2 the dot row sat ~20 px above `Gini = 1 - \sum_i p_i^2` with the lower stage empty, and some motions crossed other visible elements.

## New audit gates (`src/audit.mjs`)

| code | rule |
| :-- | :-- |
| `clearance` | On every settled frame, any two visible (opacity > 0.15) actor groups on the stage keep ≥ **48 px** (`CLEAR_MIN`) between their ink / mark / stroke boxes. 48 px is two 24 px grid gutters of the 1920×1080 layout; the derivation row gap and HUD bands are smaller by design, so they live inside one group or outside the stage. Exempt only when declared with `data-bind` (arrows and their nodes, and arrows sharing a node). |
| `collision` | At every audit sample **plus** every 0.1 s inside every motion window (entries, tracks, exits, dims, highlights, counters), no two visible groups intersect. An `emerge` is exempt against its declared `data-from` source only until the first sample at which it has cleared it; any other group is never exempt. Primitive-internal motion (bar morphs, arrow draws, derivation wipes) is covered because each group's ink is re-measured on every probe. |

Actor groups: the nearest `[data-actor]` ancestor, else the top-level stage child. The report table gains a "motion probes" column.

## What it found

- smoke: `#hero` / `#marks` 20 px apart in step 2 (clearance).
- primitives: the outgoing waffle crossed the incoming distribution axis at 7.24–7.26 s; flow nodes `÷T`, `softmax`, `機率 p`, `取樣`, `argmax` each flew along their own already-drawn incoming arrow; the two fork arrows from `機率 p` shared one start point (all collision).

## Fixes

- Engine (`runtime/film.js`): `emerge` leaves from the source's facing edge instead of its centre, and lands on the actor's tracked rest pose (a `dur: 0` track key at `t = 0` is a starting pose; `timeline.collectMotion` ignores it).
- Engine (`src/primitives.mjs`): flow edges default to drawing after both nodes land, fan-out ports per node side, `data-actor` / `data-bind` on nodes and edges.
- smoke: step 1 dots + legend centred (y 455–616), step 2 dots → formula gap 80 px with the pair centred (y 362–708), step 3 the dots leave first, then the derivation rises and is centred (y 288–782); last line holds ≥ 2 s.
- primitives: the distribution enters after the waffle has left (`at` 7.6 / 9.0); flow edges use the engine default; the unused branch dims at 13.6 s.

## Tests

`tests/audit.test.mjs` adds two negative scenes: boxes 20 px apart fail `clearance` while a `data-bind` pair at the same distance passes; a box sliding through another fails `collision` only mid-motion, and an `emerge` that clears its source and then flies through an unrelated box fails while its take-off from the source does not. `tests/primitives.test.mjs` covers edge default timing, ports and actor attributes. `tests/seek.test.mjs` measures a top-level container by its visible children (lines not yet wiped in may sit below the stage while the container rests on a starting pose).
