# Phase 1: KaTeX, core primitives, audit / shots, clean cache

Date: 2026-12-08 · Machine: Windows 11, Node 22.20.0, HyperFrames 0.10.23, Chrome headless shell 158, KaTeX 0.19.1.

## 1. The `p_i^2` fix

- **Cause (Phase 0)**: the formula was hand-built from HTML `<sub>`/`<sup>`, which places the scripts one after the other instead of stacking them, and the two derivation lines shared no alignment.
- **Fix**: TeX in `scene.html` (`<en-tex>`, `<en-derivation>`), rendered by KaTeX **at build time** into static HTML. `p_i^{2}` now sits in one `msupsub` vlist (superscript stacked above subscript). Every derivation line is split at `&` into a right-aligned left side and a left-aligned right side in one CSS subgrid, so all the `=` share one x.
- **Offline**: no KaTeX JS and no CDN in either output. Only the CSS rules and font faces the film uses are inlined, and the fonts are subset to the glyphs on screen. The smoke film uses 6 faces in 11.0 KiB (Main, Math-Italic, Size1–3). HyperFrames `check` reports **no** `font_family_without_font_face`: unused families are pruned and the `Times New Roman` fallback is removed.
- **Verified**: `tests/math.test.mjs` measures the real glyph ink in Chrome: the bottom of `2` sits ≥ 2 px above the top of `i`, the audit's pixel test finds 0 shared ink pixels, and every `=` is within 0.5 px of the same x (both themes). High-density HyperFrames zoom snapshots (`snapshot --zoom '#hero'`) were inspected by eye on both themes.

## 2. Primitives

See [PRIMITIVES.md](PRIMITIVES.md). All four are expanded at build time into absolutely positioned HTML/SVG with precomputed integers. `film.js` gained only numeric features (`grow`, per-axis scale tracks, `data-num` counters, opacity dimming, the `--dim` variable), so `seek(t)` stays pure. `fixtures/primitives/` is a 15 s, four-step softmax-temperature film (z = (2, 1, 0.5, 0)). Its numbers are recomputed in `tests/primitives.test.mjs`.

## 3. `enargeia audit` and `enargeia shots`

- `audit` builds each theme, then seeks the offline player through a 0.25 s grid plus every step end − 0.2 s, every motion middle and every motion end. The rules are listed in `src/audit.mjs`; the report goes to `<project>/checks/audit-report.md` (+ `audit.json`) and the exit code is 1 on any error.
  - **Overlap** compares the ink boxes of text runs (canvas glyph metrics, scaled by transforms), then rasterises candidate pairs and counts shared ink pixels. Correct typesetting where boxes interlock (the tail of `j` under `z` in `e^{z_j}`) therefore passes, while the Phase 0 `<sub>/<sup>` collision and overlapping labels fail. Text against marks, bars and arrows is checked against sampled stroke points.
  - **Settled frames only** for overlap, type floor, contrast and subject size (no motion window open). Zones, cards and determinism are checked on every sample. The subject ≥ 50 % rule is judged on each step's end − 0.2 s frame, because a derivation legitimately starts with one line.
  - **Static stretches** ignore the HUD progress dots, which creep every frame.
- `shots` captures frames with `hyperframes snapshot --at …` (the render pipeline itself). HyperFrames' own contact sheet is a fixed **3×3** grid, so the **3×4** sheets (`shots/<theme>/sheet-NN.jpg`, with the PNG frames under `frames/`) are composed in headless Chrome from those PNGs. No image library is added.
- Negative tests (`tests/audit.test.mjs`) cover a deliberately broken scene: overlap including sub/sup, card/shadow, type floor, contrast, zones, determinism (a `Math.random` perturbation), subject size, static stretch, empty first frame and console errors.

## 4. Clean HyperFrames cache (Windows)

- `%USERPROFILE%\.cache` and `%LOCALAPPDATA%` carry inheritable AppContainer / sandbox ACEs on this machine. `%USERPROFILE%` itself does not propagate them.
- Unless `HYPERFRAMES_CACHE_DIR` is set, enargeia now passes `HYPERFRAMES_CACHE_DIR=%USERPROFILE%\.enargeia\hyperframes` to every HyperFrames call. When that folder is empty and `~/.cache/hyperframes/chrome` exists, Chrome is **copied** from there (newest build only, no download); otherwise HyperFrames downloads it once. Both paths were tested from an empty folder, and `doctor` then shows `(sandbox ok)` with no environment variables.
- No ACL is read-modified-written anywhere. `tests/cache.test.mjs` asserts that the source contains no `icacls`/`Set-Acl`.

## 5. Gate results (this machine)

| command | smoke paper | smoke obsidian | primitives paper | primitives obsidian |
| :-- | :-- | :-- | :-- | :-- |
| `hyperframes check` (via `enargeia check`) | 0 err / 0 warn | 0 / 0 | 0 / 0 | 0 / 0 |
| `enargeia audit` | PASS 0 / 0 | PASS 0 / 0 | PASS 0 / 0 | PASS 0 / 0 |

Remaining `check` findings are `info` only: `audio_none` (audio is Phase 2). The primitives film also shows `content_overlap` (a node is meant to overlap its source mid-emerge) and `connector_orphan` (a HyperFrames heuristic misfire that pairs the edge with `#waffle`).

## 6. Notes for Phase 2+

- `film_silent` fires for films over 15 s without audio, which is why the primitives film is exactly 15.0 s. Phase 2 audio removes this limit.
- Node box widths in `<en-flow>` are estimated at build time (CJK 1 em, Latin 0.62 em). Unusual glyphs may need `w="…"`; HyperFrames' `container_overflow` catches mistakes.
- The audit's overlap check is per text run. Two glyphs inside one run (for example letters of one word) are not compared, which is the font's own business.
- Determinism across machines (Docker `--docker` render, frame hashes) is still untested (Phase 0 §6.6).
