// Shared test helpers (UTF-8 everywhere).
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../src/build.mjs";

export { fileUrl, launchChrome, openFilm, serializeState, statesAt } from "../src/browser.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SMOKE = path.join(ROOT, "fixtures", "smoke");
export const PRIMITIVES = path.join(ROOT, "fixtures", "primitives");
export const CLI = path.join(ROOT, "bin", "enargeia.mjs");
export const VOICED = path.join(ROOT, "fixtures", "voiced-smoke");

const GENERATED = new Set(["audio", "dist", "checks", "shots", "renders", "timing.json", "captions.json"]);
/** Copy a fixture's authored files (no generated audio/timing/builds) into a fresh temp folder. */
export function copyProject(dir = VOICED, edit = null) {
  const base = mkdtempSync(path.join(os.tmpdir(), "enargeia-voiced-"));
  cpSync(dir, base, { recursive: true, filter: (src) => src === dir || !GENERATED.has(path.relative(dir, src).split(path.sep)[0]) });
  if (edit) edit(base);
  return base;
}

/** Patch narration.json in a copied project. */
export function editNarration(dir, fn) {
  const file = path.join(dir, "narration.json");
  const n = JSON.parse(readFileSync(file, "utf8"));
  fn(n);
  writeFileSync(file, JSON.stringify(n, null, 2), "utf8");
}

/** Build both themes of a fixture into a fresh temp folder. */
export function buildFixture(dir = SMOKE) {
  const base = mkdtempSync(path.join(os.tmpdir(), "enargeia-test-"));
  const out = {};
  for (const theme of ["paper", "obsidian"]) {
    out[theme] = build({ projectDir: dir, theme, outDir: path.join(base, theme) });
  }
  return { base, ...out };
}
export const buildSmoke = () => buildFixture(SMOKE);

/** In-page: seek, then run a serialised function with one argument. */
export async function at(page, t, fn, arg) {
  return page.evaluate(
    (tt, src, a) => {
      window.seek(tt);
      return new Function("a", `return (${src})(a)`)(a);
    },
    t,
    fn.toString(),
    arg ?? null,
  );
}
