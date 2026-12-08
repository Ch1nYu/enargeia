// Shared test helpers (UTF-8 everywhere).
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "../src/build.mjs";
import { hyperframesChromePath } from "../src/hyperframes.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SMOKE = path.join(ROOT, "fixtures", "smoke");
export const CLI = path.join(ROOT, "bin", "enargeia.mjs");

/** Build both themes of the smoke fixture into a fresh temp folder. */
export function buildSmoke() {
  const base = mkdtempSync(path.join(os.tmpdir(), "enargeia-test-"));
  const out = {};
  for (const theme of ["paper", "obsidian"]) {
    out[theme] = build({ projectDir: SMOKE, theme, outDir: path.join(base, theme) });
  }
  return { base, ...out };
}

export const fileUrl = (p) => pathToFileURL(p).href;

/** Launch HyperFrames' headless Chrome through puppeteer-core. */
export async function launchChrome() {
  const { default: puppeteer } = await import("puppeteer-core");
  const executablePath = hyperframesChromePath();
  if (!executablePath) throw new Error("Chrome not found: run `npx hyperframes browser ensure`");
  const args = ["--hide-scrollbars", "--force-device-scale-factor=1"];
  // Some sandboxed agent shells cannot start Chrome's own sandbox; honour the
  // same switch HyperFrames uses (see docs/PHASE0-SMOKE.md).
  if (process.env.HYPERFRAMES_CHROME_SANDBOX === "0") args.push("--no-sandbox");
  return puppeteer.launch({
    executablePath,
    headless: true,
    args,
    defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 },
  });
}

/** Open a built film and wait until fonts are loaded and the API is ready. */
export async function openFilm(browser, file) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(fileUrl(file), { waitUntil: "load" });
  await page.evaluate(() => window.__enargeia.ready);
  return { page, errors };
}

/** In-page: serialise everything seek(t) controls into one string. */
export function serializeState() {
  const root = document.querySelector(".en-root");
  const parts = [];
  for (const el of root.querySelectorAll("*")) {
    const style = el.getAttribute("style") || "";
    const cls = el.getAttribute("class") || "";
    const geo = el.tagName === "rect" ? `${el.getAttribute("y")}/${el.getAttribute("height")}` : "";
    parts.push(`${el.tagName}.${cls}|${style}|${geo}`);
  }
  for (const sel of [".en-chapter", ".en-title", ".en-caption", ".en-footnote"]) {
    parts.push(`${sel}=${root.querySelector(sel).textContent}`);
  }
  return parts.join("\n");
}
