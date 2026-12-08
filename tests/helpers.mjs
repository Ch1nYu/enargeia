// Shared test helpers (UTF-8 everywhere).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../src/build.mjs";

export { fileUrl, launchChrome, openFilm, serializeState, statesAt } from "../src/browser.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SMOKE = path.join(ROOT, "fixtures", "smoke");
export const PRIMITIVES = path.join(ROOT, "fixtures", "primitives");
export const CLI = path.join(ROOT, "bin", "enargeia.mjs");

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
