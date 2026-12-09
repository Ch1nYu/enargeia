// Bundled CC0 sound effects + mix settings validation (MIT code; clips CC0 1.0).
//
// Enargeia never synthesises music or sound effects. Every sound in a mix is
// either a real clip from assets/sfx/ (Kenney, CC0 1.0 Universal; see
// assets/sfx/CREDITS.md) or a local audio file the author passes by path.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SFX_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "assets", "sfx");
export const AUDIO_EXT = [".wav", ".ogg", ".mp3", ".m4a", ".flac", ".opus", ".aac"];
export const DEFAULT_CHIME = "chapter-soft";

/** name -> { category, file, duration (s), upstream } — durations measured with ffprobe. */
export const SFX_PRESETS = Object.freeze({
  "chapter-soft": { category: "chapter", file: "chapter-soft.ogg", duration: 0.316, upstream: "confirmation_001" },
  "chapter-glass": { category: "chapter", file: "chapter-glass.ogg", duration: 0.292, upstream: "glass_001" },
  "chapter-bong": { category: "chapter", file: "chapter-bong.ogg", duration: 0.132, upstream: "bong_001" },
  "click-soft": { category: "emphasis", file: "click-soft.ogg", duration: 0.041, upstream: "click_003" },
  "tick-light": { category: "emphasis", file: "tick-light.ogg", duration: 0.055, upstream: "tick_004" },
  "tap-glass": { category: "emphasis", file: "tap-glass.ogg", duration: 0.124, upstream: "glass_005" },
  "pop-subtle": { category: "emphasis", file: "pop-subtle.ogg", duration: 0.202, upstream: "drop_002" },
  "pluck-light": { category: "emphasis", file: "pluck-light.ogg", duration: 0.112, upstream: "pluck_001" },
  "switch-clean": { category: "step", file: "switch-clean.ogg", duration: 0.168, upstream: "switch_002" },
  "select-soft": { category: "step", file: "select-soft.ogg", duration: 0.062, upstream: "select_002" },
});

export function listSfx() {
  return Object.entries(SFX_PRESETS).map(([name, p]) => ({ name, ...p, path: path.join(SFX_DIR, p.file) }));
}

const presetHint = () => `bundled CC0 presets: ${Object.keys(SFX_PRESETS).join(", ")} (see \`enargeia sfx\`)`;
const looksLikeFile = (s) => AUDIO_EXT.includes(path.extname(s).toLowerCase());

/**
 * Resolve a sound reference to a real audio file: a bundled preset name, or a
 * path (relative to the project) to a local audio file. Never synthesises.
 * @returns {{ file: string, source: string }}
 */
export function resolveSound(spec, projectDir = ".", what = "sound") {
  if (typeof spec !== "string" || !spec) throw new Error(`${what}: expected a preset name or an audio file path, got ${JSON.stringify(spec)}`);
  if (SFX_PRESETS[spec]) return { file: path.join(SFX_DIR, SFX_PRESETS[spec].file), source: spec };
  if (!looksLikeFile(spec)) throw new Error(`${what}: unknown SFX preset "${spec}" — ${presetHint()}, or a path to a ${AUDIO_EXT.join("/")} file`);
  const file = path.resolve(projectDir, spec);
  if (!existsSync(file)) throw new Error(`${what}: audio file not found: ${file}`);
  return { file, source: path.relative(path.resolve(projectDir), file).split(path.sep).join("/") };
}

/** Static checks of a mix block (names and shapes; files are checked by resolveSound at mix time). */
export function mixErrors(mix = {}) {
  const errors = [];
  const sound = (spec, where) => {
    if (typeof spec !== "string" || !spec) errors.push(`${where} must be a preset name or an audio file path`);
    else if (!SFX_PRESETS[spec] && !looksLikeFile(spec)) errors.push(`${where}: unknown SFX preset "${spec}" — ${presetHint()}, or a path to a ${AUDIO_EXT.join("/")} file`);
  };
  if (mix.bgm === "ambient") errors.push('mix.bgm "ambient" is gone: Enargeia does not synthesise background music. Use "none" (default) or a path to a real local audio file (.mp3/.wav/.ogg/.m4a)');
  else if (mix.bgm != null && mix.bgm !== false && mix.bgm !== "none") {
    if (typeof mix.bgm !== "string" || !looksLikeFile(mix.bgm)) errors.push(`mix.bgm must be "none" or a path to a local audio file (${AUDIO_EXT.join("/")}), got ${JSON.stringify(mix.bgm)}`);
  }
  if (mix.chime != null && mix.chime !== false && mix.chime !== true) sound(mix.chime, "mix.chime");
  if (mix.foley != null && !Array.isArray(mix.foley)) errors.push("mix.foley must be an array");
  (Array.isArray(mix.foley) ? mix.foley : []).forEach((f, i) => {
    if (!f || typeof f !== "object") return errors.push(`mix.foley[${i}] must be an object { at, sound, gainDb? }`);
    if (f.at == null) errors.push(`mix.foley[${i}].at is required ("@cue" or seconds)`);
    sound(f.sound ?? f.kind, `mix.foley[${i}].sound`);
    if (f.gainDb != null && typeof f.gainDb !== "number") errors.push(`mix.foley[${i}].gainDb must be a number`);
  });
  for (const k of ["chimeGainDb", "foleyGainDb", "bgmGainDb", "duckDb", "voiceRmsDb", "peakCeilingDb"]) {
    if (mix[k] != null && typeof mix[k] !== "number") errors.push(`mix.${k} must be a number`);
  }
  if (mix.duckMode != null && !["envelope", "sidechain"].includes(mix.duckMode)) errors.push('mix.duckMode must be "envelope" or "sidechain"');
  return errors;
}
