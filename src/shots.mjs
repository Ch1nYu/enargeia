// enargeia shots: 3x4 contact sheets for low-token visual review.
//
// Frames are captured by `hyperframes snapshot --at …` on the HyperFrames
// composition (the exact pipeline that renders the MP4). HyperFrames' own
// contact sheet is a fixed 3x3 grid, so the 3x4 sheets (one cell per
// step-end / transition-middle frame, labelled with time and step) are
// composed here in headless Chrome from those PNGs - no image library.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileUrl, launchChrome, openFilm } from "./browser.mjs";
import { runHyperframes } from "./hyperframes.mjs";
import { collectMotion, shotPlan } from "./timeline.mjs";

export const COLS = 3;
export const ROWS = 4;
const TILE_W = 640;
const TILE_H = 360;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function sheetHtml(cells, title) {
  const tiles = cells
    .map(
      (c, i) => `<figure><img src="${esc(fileUrl(c.file))}"><figcaption><b>${i + 1}</b> ${c.t.toFixed(2)} s · ${esc(c.label)}</figcaption></figure>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:#1b1b1b;color:#eee;font:16px/1.2 "Segoe UI",system-ui,sans-serif}
header{height:34px;line-height:34px;padding:0 12px;font-weight:600;color:#ccc}
main{display:grid;grid-template-columns:repeat(${COLS},${TILE_W}px);gap:6px;padding:0 6px 6px}
figure{margin:0;width:${TILE_W}px}
img{display:block;width:${TILE_W}px;height:${TILE_H}px}
figcaption{height:26px;line-height:26px;padding:0 8px;background:#262626;white-space:nowrap;overflow:hidden}
b{color:#f2c94c;margin-right:6px}
</style></head><body><header>${esc(title)}</header><main>${tiles}</main></body></html>`;
}

/**
 * Capture frames and write 3x4 sheets.
 * @param {object} o
 * @param {object} o.built     result of build() for one theme
 * @param {string} o.outDir    e.g. <project>/shots/<theme>
 * @param {object} [o.browser] puppeteer browser to reuse
 * @returns {Promise<{ sheets: string[], frames: {t:number,label:string,file:string}[] }>}
 */
export async function shots({ built, outDir, browser }) {
  const own = !browser;
  browser ??= await launchChrome();
  try {
    // 1) Plan the times from the built film's own motion windows.
    const { page } = await openFilm(browser, built.outFile);
    const motion = await page.evaluate(`(${collectMotion.toString()})()`);
    await page.close();
    const plan = shotPlan(built.scene, motion, { perSheet: COLS * ROWS });

    // 2) Frames through HyperFrames' snapshot pipeline.
    const tmp = mkdtempSync(path.join(os.tmpdir(), "enargeia-shots-"));
    const at = plan.map((p) => String(p.t)).join(",");
    const res = await runHyperframes(["snapshot", built.compositionDir, "--at", at, "--no-end", "-o", tmp, "--json"]);
    if (res.code !== 0) throw new Error(`hyperframes snapshot failed (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(-600)}`);
    const pngs = readdirSync(tmp)
      .filter((f) => /^frame-\d+.*\.png$/.test(f))
      .sort();
    if (pngs.length !== plan.length) throw new Error(`hyperframes snapshot wrote ${pngs.length} frames, expected ${plan.length}`);

    rmSync(outDir, { recursive: true, force: true });
    const framesDir = path.join(outDir, "frames");
    mkdirSync(framesDir, { recursive: true });
    const frames = plan.map((p, i) => {
      const file = path.join(framesDir, `${String(i + 1).padStart(2, "0")}-t${p.t.toFixed(2)}.png`);
      copyFileSync(path.join(tmp, pngs[i]), file);
      return { ...p, file };
    });
    rmSync(tmp, { recursive: true, force: true });

    // 3) 3x4 sheets composed in Chrome.
    const sheets = [];
    const per = COLS * ROWS;
    const total = Math.ceil(frames.length / per);
    const sheetPage = await browser.newPage();
    for (let s = 0; s < total; s++) {
      const cells = frames.slice(s * per, (s + 1) * per);
      const html = path.join(outDir, `.sheet-${s + 1}.html`);
      writeFileSync(html, sheetHtml(cells, `${built.scene.title} · ${built.theme} · sheet ${s + 1}/${total} · ${COLS}x${ROWS}`), "utf8");
      const rows = Math.ceil(cells.length / COLS);
      await sheetPage.setViewport({ width: COLS * TILE_W + (COLS + 1) * 6, height: 34 + rows * (TILE_H + 26 + 6), deviceScaleFactor: 1 });
      await sheetPage.goto(fileUrl(html), { waitUntil: "load" });
      await sheetPage.evaluate(() => Promise.all([...document.images].map((im) => im.decode())));
      const file = path.join(outDir, `sheet-${String(s + 1).padStart(2, "0")}.jpg`);
      await sheetPage.screenshot({ path: file, type: "jpeg", quality: 85, fullPage: true });
      rmSync(html, { force: true });
      sheets.push(file);
    }
    await sheetPage.close();
    return { sheets, frames };
  } finally {
    if (own) await browser.close();
  }
}

