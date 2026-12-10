# Phase 2: narration, alignment, mix and sound in the film

Date: 2026-12-09 · Machine: Windows 11, Node 22.20.0, PowerShell 7, ffmpeg 8.1.1, HyperFrames 0.10.23. No paid API was called while building or testing this phase.

## 1. Pipeline

```powershell
node bin/enargeia.mjs tts fixtures/voiced-smoke --dry-run   # plan: new vs cached lines, characters, cost
node bin/enargeia.mjs tts fixtures/voiced-smoke             # audio/cache/<sha256>.wav + audio/manifest.json
node bin/enargeia.mjs align fixtures/voiced-smoke           # timing.json, captions.json, audio/align-report.json
node bin/enargeia.mjs mix fixtures/voiced-smoke             # audio/master.wav + master.m4a + audio/mix-report.json
node bin/enargeia.mjs audit fixtures/voiced-smoke --theme all
node bin/enargeia.mjs check fixtures/voiced-smoke --theme all --strict
node bin/enargeia.mjs render fixtures/voiced-smoke --theme paper --quality draft
```

`build`, `audit`, `check`, `shots` and `render` pick up `timing.json`, `captions.json` and `audio/master.m4a` by themselves. Change one line of narration and run `tts → align → mix → build` again: only that line is synthesised, and every cue-timed motion moves with the new voice.

## 2. `narration.json`

```json
{
  "lang": "zh-TW",
  "tts": { "engine": "sapi", "voice": "auto", "rate": 0 },
  "timing": { "leadIn": 0.6, "pauseAfter": 0.45, "chapterGap": 1.0, "tail": 1.4 },
  "chapters": [
    { "id": "c2", "label": "02 THE FORMULA", "lines": [
      { "id": "s2.1", "text": "@gini-formula「Gini 不純度」，等於一，[pause 0.4s]減去平方和。", "pauseAfter": 0.6 }
    ] }
  ],
  "mix": { "chime": "chapter-soft", "foley": [{ "at": "@gini-value", "sound": "tick-light" }] }
}
```

`mix` is optional. Without it (the default since Phase 2.5) the film is **voice only with natural silence**: no BGM, no chime, no foley. See §5.

| Markup | Meaning |
| :-- | :-- |
| `[pause 0.5s]`, `[pause 500ms]` | Deliberate silence inside a line (SAPI `<break>`; other engines get an exact gap between segments). |
| `pauseAfter` | Silence after the line (default `timing.pauseAfter`). |
| `@name「text」` | Cue anchor `name` at the first syllable of `text`; `@「text」` names the cue by its text. Cues do not change the synthesis text, so renaming a cue never re-synthesises. |
| `lang` | `zh-TW` or `en`, on the file, a chapter or a line. |
| line ids | Default `s<chapter>.<n>`; chapter ids default `c<n>`. |

Timeline: the first line starts at `leadIn`; each line is followed by its `pauseAfter`; a new chapter starts there (HUD switch + chime), and its first line waits `chapterGap`; the film ends `tail` after the last line.

## 3. TTS adapters and the cache

Each line is cached as `audio/cache/<sha256(engine, voice, rate, text)>.wav` plus a `.json` with its word boundaries. `audio/manifest.json` lists the line → hash map. `--dry-run` prints every line as `hit` or `NEW`, the character count and the estimated cost, and writes nothing.

| Engine | Status on this machine | Notes |
| :-- | :-- | :-- |
| `fake` | ✅ built in | Deterministic tone bursts with real TTS pause structure (comma 0.22 s, full stop 0.35 s, inline pauses exact) and exact word boundaries. Used by tests and silent layout. |
| `sapi` | ✅ tested | Windows `System.Speech` through `pwsh` (sees OneCore voices such as **Microsoft Yating**; Windows PowerShell 5.1 sees only Desktop voices). `auto` picks Yating → Hanhan → any zh-TW voice, Zira/David for `en`. Writes 16 kHz mono WAV because `SpeakProgress.AudioPosition` is reported at 16 kHz; at 24 kHz the boundaries drift by ×1.5 (measured). Five fixture lines synthesise in ~1.1 s. |
| `edge` | ⚪ not installed | Optional free `edge-tts` CLI (online, no key). Segments are synthesised separately and joined with exact pauses; VTT cues become word boundaries. Untested here. |
| `kokoro` | ⚪ not installed | Optional offline neural TTS through Python `kokoro`; `doctor` prints the install hint. Untested here. |
| `gemini` | 🔒 gated | Paid. Refused unless the run passes `--yes` **and** `GEMINI_API_KEY`/`GOOGLE_API_KEY` is set; cached lines never need `--yes`. `--dry-run` estimates cost from list prices in `src/tts.mjs` (`GEMINI`). Tests replace `fetch` with a thrower and assert zero calls. CLI exit code 3 on refusal. |

No engine clones a voice.

## 4. Alignment (`enargeia align`)

Per line, in order:

1. **Engine word boundaries** (`sapi`, `edge`, `fake`) or **faster-whisper** word timestamps (`--aligner whisper`, local only). Words are mapped onto character offsets of the spoken text; a caption switches in the silence just before its first word (midpoint), else 40 ms before the word.
2. **RMS pause map** (zero dependencies, always available): 20 ms RMS windows, threshold relative to the line's own loud level, interior silences ≥ 120 ms. The longest silences map in time order onto the clause boundaries (punctuation and inline pauses); a caption switches at the middle of its silence; cue times interpolate by character weight between silence edges. A clause whose time share differs from its weight share by more than 2× rejects the map.
3. **Ratio fallback**: speech span split by character weight (inline pauses keep their length). Flagged `fallback` in `audio/align-report.json`.

`--aligner rms|ratio|boundary|whisper` forces a tier. With `--aligner whisper --pronunciation`, `audio/pronunciation-report.json` lists latin technical terms the ASR did not hear and CJK runs that differ after folding common homophones (的/得/地, 在/再, 他/她/它, …). faster-whisper is not installed on this machine, so this path is untested.

Captions (superseded by the semantic segmenter in [COMPOSITION-CAPTIONS.md](COMPOSITION-CAPTIONS.md)): clauses end at punctuation and inline pauses, pack greedily up to **15 units** (a CJK character = 1, a latin word = 2) or **8 words** for `en`, never across a deliberate pause, and a clause still too long splits evenly at word boundaries. Trailing `，。、` are dropped. A caption holds through gaps ≤ 0.4 s.

Outputs: `timing.json` (lines with wav and voice start/end, chapters, `cues` in absolute seconds), `captions.json`, `audio/align-report.json` (method per line, fallback count). `align` refuses to run if `narration.json` changed after the last `tts`.

### Using the timing in a scene

| Where | Syntax |
| :-- | :-- |
| `scene.json` | `"duration": "auto"`, `"chapters": "auto"`, any `start` / `end` / `at`: `"@cue"`, `"@cue+0.3"`, `"line:s2.1"`, `"line:s2.1:end"`, `"chapter:c2"`, `"chapter:c2:end"`, `"end"` |
| `scene.html` | any time attribute (`at`, `data-at`, `data-out`, `hl-at`, `dim-at`, `legend-out`, …), JSON `"at"` keys in `data-track` / `data-num`, and arrays such as `at='[7.6, "@x"]'` |

Captions come from `captions.json` unless `scene.json` has its own `captions` (or `"captions": false`). Unknown names fail the build with the list of known cues.

## 5. Mix (`enargeia mix`)

Stems are laid out sample-exact in Node from `timing.json`; ffmpeg resamples every line to 48 kHz, sums the stems (`amix`, optional `sidechaincompress`) and encodes AAC 192 kb/s.

- **Voice**: levelled to −17 dBFS speech RMS, peak kept under −1.5 dBFS.
- **Default (Phase 2.5)**: voice only. `bgm: "none"`, `chime: false`, `foley: []`; chapters are separated by the natural `chapterGap` silence.
- **Zero synthesis**: Enargeia never generates music or sound effects from formulas. Every optional sound is a real audio file: a bundled **CC0 1.0** preset from `assets/sfx/` (Kenney Interface Sounds; list with `enargeia sfx`, listen in `assets/sfx/audition.html`) or a local file path (`.wav`/`.ogg`/`.mp3`/`.m4a`/`.flac`). The mixer only scales (peak or RMS), places and ducks them.
- **Chapter chime** (`"chime": "<preset>|<file>"`; `true` = `chapter-soft`): peak `chimeGainDb` (−20 dBFS), 50 ms after each chapter change (not the first unless `chimeFirst`).
- **Micro-foley** (`"foley": [{ "at": "@cue"|seconds, "sound": "<preset>|<file>", "gainDb"? }]`, `kind` is an alias of `sound`): peak `gainDb` or `foleyGainDb` (−22 dBFS).
- **Bed** (`"bgm": "<file>"`): loops a real local file with 2 s / 2.5 s fades at `bgmGainDb` (−27 dBFS RMS). `duckMode: "envelope"` (default) ducks it `duckDb` (20) under every voice span with 0.15 s attack / 0.45 s release; `"sidechain"` uses ffmpeg `sidechaincompress` on the voice instead.
- **Clear failures**: `"bgm": "ambient"` (the removed Phase 2 drone), an unknown preset name, or a missing file fail validation (`enargeia mix` exits 2) with the list of presets.
- **Quality gate** (in `mix` and `audit`): `audio_clipping` (full-scale samples or peak ≥ −0.1 dBFS = error, > −1 dBFS = warning), `audio_silent_line` (a line's voice window under −45 dBFS RMS), `audio_duration` (master vs `timing.json` or `scene.json` > 0.1 s), plus loudness (ffmpeg `ebur128`) as info.

Phase 2 originally synthesised a triad chime, an ambient drone and click/drop foley in `src/mix.mjs`; that code was removed in Phase 2.5 (see [`PHASE2.5.md`](PHASE2.5.md)) after the owner found it eerie.

## 6. Player and HyperFrames

- **Offline player**: `audio/master.m4a` is embedded as a `data:audio/mp4` URI (`--audio external` writes `soundtrack.m4a` beside `index.html`; `--audio none` builds silent). The `<audio>` element is the master clock: rAF keeps a smooth wall clock and re-locks to `audio.currentTime` when they drift > 80 ms; Space, scrub, arrow keys, chapter keys and Home/End move both. `M` or the Mute button toggles sound. Without audio the player is the Phase 1 rAF player.
- **HyperFrames**: the composition gets `<audio id="en-soundtrack" class="clip" src="soundtrack.m4a" data-start="0" data-duration="<film>" data-track-index="1" data-volume="1">` inside the root. `film.js` is unchanged; HyperFrames mixes the clip into the MP4.
- **Audit**: player and composition must still serialise identically, so `serializeState` skips `<audio>`. Timed captions fade in over 0.2 s; those windows now count as motion (`timeline.collectMotion`, kind `caption`), so a caption mid-fade is not judged as a settled frame. Contact-sheet picks ignore them.

## 7. Results

`fixtures/voiced-smoke` (the Phase 1 Gini film, narrated in zh-TW by SAPI **Microsoft Yating**, 5 lines in 3 chapters):

| Step | Result |
| :-- | :-- |
| `tts --dry-run` / `tts` | 5 new lines, 97 characters, $0.0000; synthesised in ~1.1 s. A second run: 0 to synthesise, 5 cache hits. |
| `align` | 5/5 lines `boundary` (SAPI word events), 0 fallback; 9 captions; cues `@dots` 2.142 s, `@gini-formula` 12.007 s, `@substitute` 20.464 s, `@minus` 25.019 s, `@gini-value` 27.085 s; film 30.145 s. `--aligner rms` alone gives the same 9 captions and puts every cue within 0.14 s of the boundary times. |
| `mix` (Phase 2 settings, since removed) | chimes at 10.957 s and 17.924 s, foley drop at `@gini-value`, ambient bed ducked 19.5 dB (measured: −30.3 dBFS in pauses, −49.8 under the voice); peak −4.4 dBFS, −18.9 LUFS, 30.145 s. |
| `audit --theme all` | paper and obsidian **PASS, 0 error / 0 warning**, 187 samples each (audio gate included). |
| `check --theme all --strict` | paper and obsidian **PASS, 0 error / 0 warning**; no `film_silent`, no `audio_none`. |
| `render --quality draft` | `renders/paper.mp4`: H.264 1920×1080 30.167 s + AAC 48 kHz stereo 30.166 s (film 30.145 s; the extra 0.02 s is frame rounding at 30 fps). First speech onset in the MP4 vs the voice stem: 0.721 s vs 0.717 s. 21 s to render. |
| player | `dist/paper/index.html` 1.24 MB with the 714 KiB AAC embedded; plays offline with sound. |

`npm test`: **104 / 104 pass, 0 skipped** (115 s). New suites: `tests/narration.test.mjs` (markup, ≤ 15-unit captions, time references), `tests/tts.test.mjs` (hash cache, dry-run, paid gate with a throwing `fetch`, CLI exit 3, fake and real SAPI synthesis), `tests/audio.test.mjs` (boundary vs RMS agreement, ratio fallback, stale-audio refusal, chime / duck depth / foley, sidechain and user BGM, clipping / silent-line / length gate), `tests/voiced.test.mjs` (cue resolution, embedded/external/no soundtrack, player audio sync / scrub / chapter keys / mute, silent player unchanged, seek audit + audio gate, one-line edit moves the picture, HyperFrames check 0/0 on both themes, render with ffprobe). The existing `smoke` and `primitives` tests, including their HyperFrames checks, still pass unchanged.

## 8. Not verified

- `edge`, `kokoro`, `gemini` synthesis and `--aligner whisper` were not run (not installed / paid). Their code paths are covered only by the gate and availability checks.
- The player's audio sync was measured in headless Chrome (|film − audio| < 0.15 s while playing, < 0.03 s after seeks); it was not listened to on speakers.
