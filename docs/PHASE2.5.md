# Phase 2.5: clean voice default, zero synthesised audio, CC0 SFX kit

Date: 2026-12-09 · Machine: Windows 11, Node 22.20.0, ffmpeg 8.1.1, HyperFrames 0.10.23. No paid API was called.

## Why

The owner listened to `fixtures/voiced-smoke` (Phase 2): voice, captions and cue timing were good, but the synthesised ambient drone, triad chime and `drop` blip sounded eerie. Decision: default to **clean voice + natural silence**, remove every formula-based sound generator, and offer a small kit of real **CC0 1.0** UI sounds instead.

## What changed

| Area | Change |
| :-- | :-- |
| `src/mix.mjs` | `synthChime`, `synthFoley`, `synthAmbient` removed. Defaults: `bgm: "none"`, `chime: false`, `foley: []`, `foleyGainDb: -22`. Chime, foley and BGM are decoded from real files by ffmpeg, then only scaled (peak / RMS), placed and ducked. The report gains `chimeSound` and per-foley `sound` / `gainDb`. |
| `src/sfx.mjs` (new) | Catalog of the 10 bundled presets (`SFX_PRESETS`, `listSfx`), `resolveSound` (preset name or local file path), `mixErrors` (static validation). |
| `src/narration.mjs` | `narration.json` `mix` blocks are validated when loaded. |
| Validation | `"bgm": "ambient"` → *"Enargeia does not synthesise background music. Use "none" (default) or a path to a real local audio file"*. Unknown preset → *"mix.chime: unknown SFX preset "triad" — bundled CC0 presets: …"*. Missing file → *"audio file not found: …"*. `enargeia mix` exits 2 on these. |
| `chime: true` | Kept as a shorthand for the real preset `chapter-soft` (never synthesised). |
| `foley[].kind` | Kept as an alias of `foley[].sound`; the old `click` / `drop` kinds are now unknown presets and fail. |
| CLI | `enargeia sfx [--json]` lists presets; `mix --chime <preset|file>`; `--bgm <file>|none` (no `ambient`). |
| Fixture | `fixtures/voiced-smoke/narration.json` has no `mix` block: pure voice. |
| `assets/sfx/` | 10 Ogg Vorbis clips (50.6 KB), `CREDITS.md`, offline `audition.html`. Shipped in the npm package (`files`). |

## The CC0 kit

Source: Kenney **Interface Sounds** 1.0 (CC0 1.0 Universal) via `github.com/Calinou/kenney-interface-sounds` @ `4596a49`. Kenney **UI Audio** (`Calinou/kenney-ui-audio`, CC0) was also measured; none of its clips made the cut (mostly bright, long-tailed switches). Downloads were made in a scratch folder outside the repo and deleted after curation.

All 100 + 50 candidates were measured (duration, effective length to −50 dB, peak, RMS, spectral centroid at the onset). Picks favour short, warm, non-arcade sounds; sci-fi `maximize/minimize`, `error`, `glitch`, `scratch`, `scroll` and `question` sounds were excluded. Each pick was downmixed to mono, resampled to 48 kHz, trimmed of trailing silence (20 ms fade), peak-normalised to about −3 dBFS and encoded with libvorbis `-q:a 5`.

| Preset | Category | Duration | Kenney file |
| :-- | :-- | --: | :-- |
| `chapter-soft` | chapter | 0.316 s | `confirmation_001` |
| `chapter-glass` | chapter | 0.292 s | `glass_001` |
| `chapter-bong` | chapter | 0.132 s | `bong_001` |
| `click-soft` | emphasis | 0.041 s | `click_003` |
| `tick-light` | emphasis | 0.055 s | `tick_004` |
| `tap-glass` | emphasis | 0.124 s | `glass_005` |
| `pop-subtle` | emphasis | 0.202 s | `drop_002` |
| `pluck-light` | emphasis | 0.112 s | `pluck_001` |
| `switch-clean` | step | 0.168 s | `switch_002` |
| `select-soft` | step | 0.062 s | `select_002` |

`assets/sfx/audition.html` plays each clip solo (file peak) and at −14 / −18 / −22 dBFS peak, has a "play all at −18 dB" button and keep/drop marks exported as JSON (kept in the browser's localStorage). Checked in headless Chrome at 390 px width: 10 rows, all clips decode, no horizontal scroll, no page errors.

## Results

`fixtures/voiced-smoke`, SAPI Microsoft Yating, default mix (voice only):

| Step | Result |
| :-- | :-- |
| `tts` / `align` | 5 lines, $0.0000; boundary 5 / fallback 0; 9 captions; 30.145 s. |
| `mix` | chime off · foley 0 · bed off; peak −4.5 dBFS, −18.6 LUFS, 30.145 s. Only finding: `audio_levels` (info). |
| `audit --theme all` | paper and obsidian **PASS, 0 error / 0 warning**, 187 samples each. |
| `check --theme all --strict` | paper and obsidian **PASS**. |

`npm test`: **109 / 109 pass, 0 skipped** (167 s). New or rewritten tests: voice-only default (fx stem is digital silence, chapter gap < −80 dBFS), CC0 chime/foley at the expected timestamps with a −20 dBFS chime peak and no clipping, real BGM file ducked 17–23 dB (envelope) and sidechain, clear failures for `ambient` / unknown presets / missing files (mixer, narration loader and CLI exit 2), a guard that `src/mix.mjs` and `src/sfx.mjs` contain no `Math.sin/cos/random` synthesis, and that every preset is a 48 kHz mono file credited in `CREDITS.md`.

## Not verified

- The clips were chosen from measurements, not listened to by the agent. The owner should audition them (`assets/sfx/audition.html`) before any film uses them.
- The test BGM is a tone written by the test itself into a temp project (a fixture for ducking); the mixer has no generator.
