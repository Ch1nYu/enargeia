# Enargeia v1 Architecture & Overhaul Plan

Status: **Draft Blueprint (2026-12-08)** — ready for milestone sign-off before Phase 0 implementation.

## 1. Product Positioning (The Learning Trio)

| Project | Role | Primary Output |
| :--- | :--- | :--- |
| `philomatheia` | Curriculum, prerequisite graph, mastery evidence | `.philomatheia/` state + adaptive loops |
| `lykeion` | Slide-to-lecture interactive study site | Single-file HTML site + interactive Labs + levelled quiz |
| **`enargeia`** | Visual intuition & cue-synced narrated explainer | Seekable offline HTML film + optional MP4 + `FACTS.md` trail |

## 2. Target Pipeline (6 Stages, 4 User Checkpoints)

| Stage | Responsibility | Artifact | Gate / Checkpoint |
| :--- | :--- | :--- | :--- |
| **0. Research & Facts** | Multi-angle source gathering (or course-slide ingestion); numeric verification script | `FACTS.md`, `verify_numbers.py` | **CP1**: Scope & facts approved; real citations vs. `ILLUSTRATIVE` separated |
| **1. Script & Timing** | Speakable script (Chinese or English) with deliberate pauses (`[pause 0.6s]`), cached TTS, local word-level forced alignment | `script.json`, `audio/`, `timing.json`, `captions.json` | **CP2**: Script & TTS dry-run cost approved; pronunciation check pass |
| **2. Storyboard & Theme** | Per-beat visual composition (`paper` or `obsidian` theme), one hero subject ≥50% stage, minimal chapter HUD, micro-citations | `STORYBOARD.md`, `scene-plan.json` | **CP3 (Gate G3)**: Pilot segment (first scene / 30–60 s) visually approved before full build |
| **3. Scene Build** | Modular HTML/SVG/GSAP primitives + deterministic `window.seek(t)` timeline on HyperFrames `v0.10.x` | `scenes/*.js`, `index.html` | Builds cleanly offline; zero console errors |
| **4. Audio Polish** | Subtle ducked BGM (royalty-free local stems), chapter chimes, optional diegetic micro-foley | `audio/mix.wav` | Peak/LUFS & silence checks pass |
| **5. Verify & Render** | Automated `window.seek(t)` audit (overlap, caption zone, font floor, WCAG 2.1 contrast, static-frame detector) + 3×4 contact-sheet review + segmented MP4 render | `checks/report.md`, `shots/sheet-*.jpg`, optional `renders/*.mp4` | **CP4**: Visual review & final delivery |

## 3. Core Technical Modules to Build

1. **CLI & Engine (`bin/enargeia.mjs`, `src/`)**
   - Deterministic HTML player (`window.seek(t)`, spacebar play/pause, chapter jump, keyboard scrub) that runs standalone in any browser AND plugs directly into HyperFrames `v0.10.x` for MP4 export.
   - Dual design-token CSS themes: `themes/paper.css` (migrated from `explainer-lab/EXPLAINER-STANDARD.md`) and `themes/obsidian.css` (dark technical editorial).
   - Reusable visual primitive library (`primitives/`):
     - `hud`: minimal top-left chapter label + top-right themed progress dots
     - `footnote`: quiet bottom-corner source citation / `ILLUSTRATIVE` badge
     - `derivation`: KaTeX `=`-aligned wipe-in math lines with step-back dimming
     - `unit-grid`: exact dot matrices & waffle bars (`one square = N units`)
     - `distribution`: morphing bar charts with parameter gauge/dial
     - `flow` / `tree`: stateful node/edge diagrams with identity-preserving `emerge`/`draw`/`morph` transitions
2. **Audio & Alignment (`scripts/tts.py`, `scripts/align.py`, `scripts/mix.py`)**
   - Pluggable TTS interface (offline local default: Kokoro / SAPI / Edge TTS; optional GCP Gemini TTS with hash cache + `--dry-run` cost gate).
   - Word-level forced alignment (`faster-whisper` / `FireRedASR2-CTC` for Chinese-English mixed speech, with RMS-pause fallback) producing exact cue timestamps and ≤15-char short-line subtitles.
   - Lightweight ffmpeg audio mixer for ducked BGM + chapter chimes.
3. **Verification Harness (`scripts/audit.mjs`, `scripts/contact_sheet.py`)**
   - Automated checks: DOM overlap, caption safe zone, font-size floor, subject area ≥50%, WCAG 2.1 text contrast, determinism across repeated `seek(t)`, static-frame stall detection, and pronunciation diff.
   - Generates 3×4 contact sheets at transition anchors + end-of-step frames for low-token multimodal review.
4. **Agent Skill Packaging (`SKILL.md`, `references/`)**
   - Open Agent Skill layout compatible with `npx skills add Ch1nYu/enargeia` (Claude Code, Codex, Cursor, Gemini CLI, etc.), mirroring `lykeion` and `philomatheia`.

## 4. Phased Implementation Roadmap

- **Phase 0 — Foundation & HyperFrames v0.10.x Windows Smoke Test**
  - Verify `hyperframes@latest` (`0.10.x`) render/check stability on Windows.
  - Scaffold `enargeia` package structure, theme tokens (`paper` + `obsidian`), minimal HUD, and `window.seek(t)` player shell.
- **Phase 1 — Core Primitives & Verification Harness**
  - Implement core SVG/KaTeX primitives + automated `audit.mjs` (overlap, caption zone, WCAG contrast, determinism) + 3×4 `contact_sheet.py`.
- **Phase 2 — Audio, Forced Alignment & Polish Layer**
  - Build hash-cached TTS adapter + local word-level alignment + ducked BGM/chime mixer.
- **Phase 3 — Reference Pilot Film (Gate G3 Validation)**
  - Produce one 3–4 min end-to-end CS/AI explainer (e.g., porting Gini/Attention or a fresh topic) from `FACTS.md` → Pilot → Full Film, validating both `paper` and `obsidian` themes.
- **Phase 4 — Cross-Agent Skill Packaging & `lykeion` Bridge**
  - Finalize `SKILL.md`, `references/`, automated tests, and explore optional embeddable player mode for `lykeion` study pages.
