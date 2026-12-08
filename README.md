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

`v0.1.0-alpha` — Phase 0 (core skeleton + HyperFrames `0.10.23` Windows smoke test) done 2026-12-08.
See [`docs/ARCHITECTURE-PLAN.md`](docs/ARCHITECTURE-PLAN.md) for the roadmap and [`docs/RESEARCH-2026-12.md`](docs/RESEARCH-2026-12.md) for the reference teardown and open-source benchmark.

## Quickstart (Phase 0)

```powershell
npm install
node bin/enargeia.mjs doctor
node bin/enargeia.mjs build fixtures/smoke --theme all   # dist/<theme>/index.html = offline player
node bin/enargeia.mjs check fixtures/smoke --theme all   # HyperFrames gate
node bin/enargeia.mjs render fixtures/smoke --theme paper --quality draft
npm test
```

Open `fixtures/smoke/dist/paper/index.html` in a browser: Space play/pause, ←/→ ±1 s, `,`/`.` ±1 frame, `[`/`]` or 1–9 chapter jump, drag the bar. Automation calls `window.seek(t)`. Windows notes and HyperFrames findings: [`docs/PHASE0-SMOKE.md`](docs/PHASE0-SMOKE.md).

| Path | Purpose |
| :--- | :--- |
| `bin/enargeia.mjs` | CLI: `doctor`, `build`, `check`, `render` |
| `src/` | build pipeline, font subsetting, HyperFrames wrapper, doctor |
| `runtime/film.{js,css}` | deterministic `window.seek(t)` engine, HUD, captions, footnotes, motion primitives |
| `runtime/shell.{js,css}` | standalone player (rAF clock, keys, scrubber); never shipped to HyperFrames |
| `themes/paper.css`, `themes/obsidian.css` | dual editorial design tokens |
| `fixtures/smoke/` | 3-beat 8.4 s reference scene |
| `tests/` | `node --test` suite (CLI, build, seek determinism, layout zones, playback, HyperFrames check) |

## License

MIT.
