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
4. **Word-level cue sync + audio polish**: Forced timestamp alignment, cached TTS with cost gates, and intentional pauses. Default soundtrack is clean voice with natural silence; optional chimes / foley / BGM use real files only (a bundled CC0 kit in `assets/sfx/`), never synthesised audio.
5. **Two-stage verification**: Automated `window.seek(t)` geometry/overlap/WCAG-contrast checks plus 3×4 contact-sheet visual review and a pilot approval gate before full rollout.

## Status

Phase 2.5 (2026-12-09): voice-first default (no BGM / chime / foley), all programmatic BGM/SFX synthesis removed, and a curated 10-clip **CC0 1.0** Kenney SFX kit in `assets/sfx/` (`enargeia sfx` lists it; open `assets/sfx/audition.html` to listen). See [`docs/PHASE2.5.md`](docs/PHASE2.5.md).

`v0.2.0-alpha` — Phase 2 (2026-12-09): `narration.json` with pauses and `@cue「…」` anchors, hash-cached pluggable TTS (`fake`, offline Windows `sapi`; optional `edge`, `kokoro`; paid `gemini` behind `--dry-run` + `--yes`), local alignment (engine word boundaries → RMS pauses → flagged ratio fallback) into `timing.json` / ≤ 15-character `captions.json`, a mix (voice levelling, optional chime / foley / ducked BGM file), and sound in both the offline player and the HyperFrames MP4 (H.264 + AAC). See [`docs/PHASE2.md`](docs/PHASE2.md).

Phase 1 (2026-12-08): offline KaTeX math, four core primitives (`derivation`, `unit-grid`, `distribution`, `flow`), `enargeia audit` / `enargeia shots`, and a clean default HyperFrames cache on Windows. Phase 0 (skeleton + HyperFrames `0.10.23` Windows smoke test) is done.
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

Narrated film (offline, $0):

```powershell
node bin/enargeia.mjs tts fixtures/voiced-smoke --dry-run   # what would be synthesised, and the cost
node bin/enargeia.mjs tts fixtures/voiced-smoke             # Windows SAPI; --engine fake elsewhere
node bin/enargeia.mjs align fixtures/voiced-smoke
node bin/enargeia.mjs mix fixtures/voiced-smoke             # voice only by default
node bin/enargeia.mjs sfx                                    # bundled CC0 SFX presets (optional)
node bin/enargeia.mjs render fixtures/voiced-smoke --theme paper --quality draft
```

Open `fixtures/primitives/dist/paper/index.html` (or `obsidian`) in a browser. Keys: Space play/pause, ←/→ ±1 s, `,`/`.` ±1 frame, `[`/`]` or 1–9 chapter jump, drag the bar to scrub. Automation calls `window.seek(t)`.

On Windows, HyperFrames' Chrome lives in `%USERPROFILE%\.enargeia\hyperframes` unless you set `HYPERFRAMES_CACHE_DIR`: `%USERPROFILE%\.cache` can carry ACEs that crash Chrome's sandbox (docs/PHASE0-SMOKE.md §3.1). enargeia never changes ACLs.

| Path | Purpose |
| :--- | :--- |
| `bin/enargeia.mjs` | CLI: `doctor`, `build`, `check`, `audit`, `shots`, `render`, `tts`, `align`, `mix`, `sfx` |
| `src/narration.mjs`, `src/tts.mjs`, `src/sapi.ps1` | narration format + caption splitting, cached TTS adapters, SAPI bridge |
| `src/align.mjs`, `src/timeref.mjs`, `src/mix.mjs`, `src/wav.mjs` | alignment, `@cue` / `line:` / `chapter:` time references, mixer + audio gate, WAV I/O |
| `src/sfx.mjs`, `assets/sfx/` | CC0 SFX preset catalog + mix validation; clips, `CREDITS.md`, offline `audition.html` |
| `src/build.mjs`, `src/math.mjs`, `src/primitives.mjs` | build pipeline, build-time KaTeX, primitive expansion |
| `src/audit.mjs`, `src/shots.mjs`, `src/timeline.mjs` | seek-time audit, 3×4 contact sheets, sampling plans |
| `src/hyperframes.mjs`, `src/doctor.mjs`, `src/browser.mjs`, `src/fonts.mjs` | HyperFrames wrapper + clean cache, toolchain doctor, Chrome driver, font subsetting |
| `runtime/film.{js,css}` | deterministic `window.seek(t)` engine, HUD, captions, footnotes, motion + primitive styles |
| `runtime/shell.{js,css}` | standalone player (rAF clock, keys, scrubber); never shipped to HyperFrames |
| `themes/paper.css`, `themes/obsidian.css` | dual editorial design tokens |
| `fixtures/smoke/`, `fixtures/primitives/` | 9.6 s Gini derivation; 15 s softmax-temperature tour of all four primitives |
| `fixtures/voiced-smoke/` | the Gini film narrated: `narration.json` + cue-timed `scene.html` (~30 s) |
| `tests/` | `node --test` suite |

## License

MIT. Third-party components and the LGPL-3.0 `sharp` binaries pulled in by HyperFrames are listed in [`NOTICE`](NOTICE).
