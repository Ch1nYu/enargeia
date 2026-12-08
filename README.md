# Enargeia (ἐνάργεια)

**Cue-synced animated explainer skill for AI coding agents — turning complex concepts into clear, verified visual explanations.**

Part of the learning-framework trio alongside:
- **[philomatheia](https://github.com/Ch1nYu/philomatheia)** — persistent knowledge map, adaptive learning loops, and mastery tracking.
- **[lykeion](https://github.com/Ch1nYu/lykeion)** — turning lecture slides into single-file interactive study sites with Labs and quizzes.
- **enargeia** *(this project)* — visual storytelling and cue-synced narrated explainer engine (successor to `explainer-lab`).

## Why Enargeia

Most AI-generated explainer videos fail in predictable ways: rigid slide-deck templates, hallucinated or unverified numbers, cluttered cards, drifting voiceover sync, and zero visual self-verification.

Enargeia builds on lessons learned in `C:\active\proj\explainer-lab` (`EXPLAINER-STANDARD.md`, `midterm-anim/pilot.html`, `attention-compare/`) and modernizes the full pipeline into a clean, cross-agent skill:

1. **Evidence first (`FACTS.md`)**: Every claim and benchmark is sourced; every math step is recomputed by script; synthetic examples are explicitly tagged as illustrative.
2. **HTML / SVG / GSAP + HyperFrames**: Plain web tech that coding agents write reliably, plays offline in any browser, and renders deterministically to MP4 when needed.
3. **Dual editorial themes**: Warm `paper` (light notebook aesthetic) and `obsidian` (dark technical editorial), with strict semantic color encoding and no card walls.
4. **Word-level cue sync + audio polish**: Forced timestamp alignment, cached TTS with cost gates, subtle BGM, chapter chimes, and intentional pauses.
5. **Two-stage verification**: Automated `window.seek(t)` geometry/overlap/WCAG-contrast checks plus 3×4 contact-sheet visual review and a pilot approval gate before full rollout.

## Status

`v0.2.0-alpha` — Phase 1 (2026-12-08): offline KaTeX math, four core primitives (`derivation`, `unit-grid`, `distribution`, `flow`), `enargeia audit` / `enargeia shots`, and a clean default HyperFrames cache on Windows. Phase 0 (skeleton + HyperFrames `0.10.23` Windows smoke test) is done.
See [`docs/ARCHITECTURE-PLAN.md`](docs/ARCHITECTURE-PLAN.md) for the roadmap, [`docs/PHASE1.md`](docs/PHASE1.md) for Phase 1 results, and [`docs/PRIMITIVES.md`](docs/PRIMITIVES.md) for authoring.

## Quickstart

```powershell
npm install
node bin/enargeia.mjs doctor                                # chrome line should read (sandbox ok)
node bin/enargeia.mjs build fixtures/primitives --theme all # dist/<theme>/index.html = offline player
node bin/enargeia.mjs audit fixtures/primitives --theme all # checks/audit-report.md, exit 1 on error
node bin/enargeia.mjs shots fixtures/primitives --theme all # shots/<theme>/sheet-01.jpg (3x4)
node bin/enargeia.mjs check fixtures/primitives --theme all # HyperFrames gate
node bin/enargeia.mjs render fixtures/smoke --theme paper --quality draft
npm test
```

Open `fixtures/primitives/dist/paper/index.html` (or `obsidian`) in a browser. Keys: Space play/pause, ←/→ ±1 s, `,`/`.` ±1 frame, `[`/`]` or 1–9 chapter jump, drag the bar to scrub. Automation calls `window.seek(t)`.

On Windows, HyperFrames' Chrome lives in `%USERPROFILE%\.enargeia\hyperframes` unless you set `HYPERFRAMES_CACHE_DIR`: `%USERPROFILE%\.cache` can carry ACEs that crash Chrome's sandbox (docs/PHASE0-SMOKE.md §3.1). enargeia never changes ACLs.

| Path | Purpose |
| :--- | :--- |
| `bin/enargeia.mjs` | CLI: `doctor`, `build`, `check`, `audit`, `shots`, `render` |
| `src/build.mjs`, `src/math.mjs`, `src/primitives.mjs` | build pipeline, build-time KaTeX, primitive expansion |
| `src/audit.mjs`, `src/shots.mjs`, `src/timeline.mjs` | seek-time audit, 3×4 contact sheets, sampling plans |
| `src/hyperframes.mjs`, `src/doctor.mjs`, `src/browser.mjs`, `src/fonts.mjs` | HyperFrames wrapper + clean cache, toolchain doctor, Chrome driver, font subsetting |
| `runtime/film.{js,css}` | deterministic `window.seek(t)` engine, HUD, captions, footnotes, motion + primitive styles |
| `runtime/shell.{js,css}` | standalone player (rAF clock, keys, scrubber); never shipped to HyperFrames |
| `themes/paper.css`, `themes/obsidian.css` | dual editorial design tokens |
| `fixtures/smoke/`, `fixtures/primitives/` | 9.6 s Gini derivation; 15 s softmax-temperature tour of all four primitives |
| `tests/` | `node --test` suite |

## License

MIT. Third-party components and the LGPL-3.0 `sharp` binaries pulled in by HyperFrames are listed in [`NOTICE`](NOTICE).
