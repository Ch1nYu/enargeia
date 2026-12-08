// Headless Chrome for audit / shots / tests: HyperFrames' own Chrome
// (same binary that renders the MP4), driven through puppeteer-core.
import { pathToFileURL } from "node:url";
import { ensureChrome } from "./hyperframes.mjs";

export const fileUrl = (p) => pathToFileURL(p).href;

/** Launch HyperFrames' headless Chrome at 1920x1080, DPR 1. */
export async function launchChrome() {
  const { default: puppeteer } = await import("puppeteer-core");
  const { path: executablePath, note } = await ensureChrome();
  if (!executablePath) throw new Error(`Chrome not found (${note || "run: node bin/enargeia.mjs doctor"})`);
  // Autoplay without a gesture lets tests drive the player's <audio> clock.
  const args = ["--hide-scrollbars", "--force-device-scale-factor=1", "--font-render-hinting=none", "--autoplay-policy=no-user-gesture-required"];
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
    // The HyperFrames soundtrack <audio> lives only in the composition.
    if (el.tagName === "AUDIO") continue;
    const style = el.getAttribute("style") || "";
    const cls = el.getAttribute("class") || "";
    const geo = el.tagName === "rect" ? `${el.getAttribute("y")}/${el.getAttribute("height")}` : "";
    const txt = el.hasAttribute("data-num") ? el.textContent : "";
    parts.push(`${el.tagName}.${cls}|${style}|${geo}|${txt}`);
  }
  for (const sel of [".en-chapter", ".en-title", ".en-caption", ".en-footnote"]) {
    parts.push(`${sel}=${root.querySelector(sel).textContent}`);
  }
  return parts.join("\n");
}

/** Seek a page and return serializeState() at each time. */
export async function statesAt(page, times) {
  const out = {};
  for (const t of times) {
    out[t] = await page.evaluate(
      (tt, fn) => {
        window.seek(tt);
        return new Function(`return (${fn})()`)();
      },
      t,
      serializeState.toString(),
    );
  }
  return out;
}
