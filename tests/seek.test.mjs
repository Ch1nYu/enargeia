// Browser tests: window.seek(t) determinism, layout zones, HUD/footnote/
// caption behaviour and standalone playback, in HyperFrames' own Chrome.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { buildSmoke, launchChrome, openFilm, serializeState, statesAt } from "./helpers.mjs";

const SAMPLES = [0, 0.3, 1.0, 1.55, 2.8, 3.35, 4.2, 5.6, 5.95, 6.4, 7.15, 8.4, 9.6];
let built;
let browser;

before(async () => {
  built = buildSmoke();
  browser = await launchChrome();
});
after(async () => {
  await browser?.close();
});

// Deterministic shuffle (mulberry32), so failures are reproducible.
function shuffled(list, seed) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

for (const theme of ["paper", "obsidian"]) {
  test(`${theme}: seek(t) is deterministic in any order`, async () => {
    const { page, errors } = await openFilm(browser, built[theme].outFile);
    const forward = await statesAt(page, SAMPLES);
    const backward = await statesAt(page, SAMPLES.slice().reverse());
    const random = await statesAt(page, shuffled(SAMPLES, 42));
    for (const t of SAMPLES) {
      assert.equal(backward[t], forward[t], `t=${t} differs (reverse order)`);
      assert.equal(random[t], forward[t], `t=${t} differs (shuffled order)`);
    }
    // Distinct moments really are distinct frames.
    assert.notEqual(forward[0], forward[3.35]);
    assert.notEqual(forward[5.95], forward[7.15]);
    // HyperFrames' hf-seek event lands on the same frame as window.seek.
    for (const t of [1.55, 6.4]) {
      const viaEvent = await page.evaluate((tt, fn) => {
        window.seek(0);
        window.dispatchEvent(new CustomEvent("hf-seek", { detail: { time: tt } }));
        return new Function(`return (${fn})()`)();
      }, t, serializeState.toString());
      assert.equal(viaEvent, forward[t], `hf-seek at ${t}`);
    }
    // seek clamps and survives garbage input.
    assert.equal(await page.evaluate(() => window.seek(-5)), 0);
    assert.equal(await page.evaluate(() => window.seek(99)), 9.6);
    assert.equal(await page.evaluate(() => window.seek("nope")), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test(`${theme}: composition (film only) renders the same frames as the player`, async () => {
    const player = await openFilm(browser, built[theme].outFile);
    const comp = await openFilm(browser, path.join(built[theme].compositionDir, "index.html"));
    assert.equal(await comp.page.evaluate(() => typeof window.__enargeia.play), "undefined");
    const a = await statesAt(player.page, SAMPLES);
    const b = await statesAt(comp.page, SAMPLES);
    for (const t of SAMPLES) assert.equal(b[t], a[t], `t=${t}`);
    assert.deepEqual(comp.errors, []);
    await player.page.close();
    await comp.page.close();
  });

  test(`${theme}: zones, type floor and no-card rules hold at every sample`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    for (const t of SAMPLES) {
      const r = await page.evaluate((tt) => {
        window.seek(tt);
        const box = (sel) => {
          const b = document.querySelector(sel).getBoundingClientRect();
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height };
        };
        const visible = (el) => {
          for (let n = el; n && n !== document.body; n = n.parentElement) {
            const cs = getComputedStyle(n);
            if (cs.visibility === "hidden" || Number(cs.opacity) < 0.02) return false;
          }
          return true;
        };
        // A top-level container is measured by its visible children: lines
        // of a derivation that have not wiped in yet may sit below the stage
        // while the container rests on a starting pose (smoke, beat 2).
        const stageItems = [...document.querySelectorAll(".en-stage > *, .en-cell, .en-drow")]
          .filter(visible)
          .map((el) => {
            const kids = el.parentElement.classList.contains("en-stage") ? [...el.children].filter(visible) : [];
            const rs = (kids.length ? kids : [el]).map((k) => k.getBoundingClientRect());
            return { id: el.id || el.className.baseVal || el.className, top: Math.min(...rs.map((b) => b.top)), bottom: Math.max(...rs.map((b) => b.bottom)) };
          });
        const decorated = [...document.querySelectorAll(".en-root *")].filter((el) => {
          const cs = getComputedStyle(el);
          return cs.boxShadow !== "none" || (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none");
        }).map((el) => el.className);
        const sizes = [...document.querySelectorAll(".en-root *")]
          .filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.replace(/[\s\u200b]/g, "")))
          .filter(visible)
          .map((el) => ({ cls: String(el.className.baseVal ?? el.className), size: parseFloat(getComputedStyle(el).fontSize), tag: el.tagName }));
        const caption = document.querySelector(".en-caption");
        return {
          caption: box(".en-caption"),
          captionText: caption.textContent,
          captionLines: Math.round(caption.getBoundingClientRect().height / parseFloat(getComputedStyle(caption).lineHeight)),
          chapter: box(".en-chapter"),
          title: box(".en-title"),
          dots: box(".en-dots"),
          footnote: box(".en-footnote"),
          heroSize: parseFloat(getComputedStyle(document.getElementById("hero")).fontSize),
          stageItems,
          decorated,
          sizes,
        };
      }, t);
      const at = `t=${t}`;
      if (r.captionText) {
        assert.ok(r.caption.top >= 890 && r.caption.bottom <= 1030, `${at} caption inside y 890-1030`);
        assert.equal(r.captionLines, 1, `${at} caption is one line`);
      }
      for (const k of ["chapter", "title", "dots"]) {
        assert.ok(r[k].top >= 56 && r[k].bottom <= 180, `${at} ${k} inside header y 56-180 (${r[k].top}-${r[k].bottom})`);
      }
      assert.ok(r.footnote.top >= 860 && r.footnote.bottom <= 890, `${at} footnote in the 860-890 gutter`);
      for (const s of r.stageItems) {
        assert.ok(s.top >= 210 && s.bottom <= 860, `${at} stage item ${s.id} inside y 210-860 (${s.top}-${s.bottom})`);
      }
      assert.ok(r.heroSize >= 64, `${at} hero formula >= 64px`);
      assert.deepEqual(r.decorated, [], `${at} no borders or shadows (no cards)`);
      for (const s of r.sizes) {
        const floor = s.tag === "SUB" || s.tag === "SUP" ? 24 : 28;
        assert.ok(s.size >= floor, `${at} ${s.tag}.${s.cls} font ${s.size}px >= ${floor}`);
      }
    }
    await page.close();
  });

  test(`${theme}: HUD chapters, progress dots, footnotes and captions follow t`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const look = (t) =>
      page.evaluate((tt) => {
        window.seek(tt);
        const q = (s) => document.querySelector(s);
        return {
          chapter: q(".en-chapter").textContent,
          num: q(".en-chapter .num")?.textContent,
          title: q(".en-title").textContent,
          caption: q(".en-caption").textContent,
          footnote: q(".en-footnote").textContent,
          illustrative: q(".en-footnote").classList.contains("is-illustrative"),
          dots: [...document.querySelectorAll(".en-dot")].map((d) =>
            d.classList.contains("is-done") ? "done" : d.classList.contains("is-current") ? "current" : "todo",
          ),
          dotStyle: q(".en-dots").getAttribute("data-style"),
          chapterOpacity: Number(q(".en-chapter").style.opacity),
        };
      }, t);
    const s0 = await look(0);
    assert.equal(s0.num, "01");
    assert.equal(s0.chapter, "01THE IDEA");
    assert.equal(s0.chapterOpacity, 1, "frame 0 is never empty");
    assert.deepEqual(s0.dots, ["current", "todo", "todo"]);
    assert.equal(s0.dotStyle, "droplet");
    assert.ok(s0.illustrative);
    assert.match(s0.footnote, /^ILLUSTRATIVE7 紅/);
    assert.equal(s0.caption, "這袋糖果，紅藍混在一起");

    const s1 = await look(4.2);
    assert.equal(s1.chapter, "02THE FORMULA");
    assert.deepEqual(s1.dots, ["done", "current", "todo"]);
    assert.equal(s1.illustrative, false);
    assert.match(s1.footnote, /Breiman/);
    assert.equal(s1.caption, "吉尼不純度衡量混雜程度");

    const s2 = await look(9.6);
    assert.deepEqual(s2.dots, ["done", "done", "current"]);
    assert.equal(s2.title, "代入比例");
    assert.equal(s2.caption, "代入比例，得到 0.42");
    await page.close();
  });

  test(`${theme}: standalone playback, keys, scrubbing and chapter jumps`, async () => {
    const { page } = await openFilm(browser, built[theme].outFile);
    const chromeShown = () => page.evaluate(() => getComputedStyle(document.querySelector(".en-chrome")).display !== "none");
    assert.equal(await chromeShown(), false, "chrome hidden until the viewer interacts");

    await page.evaluate(() => window.seek(0));
    await page.keyboard.press("Space");
    assert.equal(await chromeShown(), true, "chrome appears after a key press");
    await new Promise((r) => setTimeout(r, 500));
    const playing = await page.evaluate(() => ({ p: window.__enargeia.isPlaying(), t: window.__enargeia.getTime() }));
    assert.equal(playing.p, true);
    assert.ok(playing.t > 0.2 && playing.t < 2, `rAF clock advanced (t=${playing.t})`);
    await page.keyboard.press("Space");
    const paused = await page.evaluate(() => ({ p: window.__enargeia.isPlaying(), t: window.__enargeia.getTime() }));
    assert.equal(paused.p, false);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await page.evaluate(() => window.__enargeia.getTime()), paused.t, "paused time holds");

    const keyTime = async (key) => {
      await page.keyboard.press(key);
      return page.evaluate(() => Math.round(window.__enargeia.getTime() * 1000) / 1000);
    };
    await page.evaluate(() => window.seek(1));
    assert.equal(await keyTime("ArrowRight"), 2);
    assert.equal(await keyTime("ArrowLeft"), 1);
    assert.equal(await keyTime("."), 1.017);
    assert.equal(await keyTime("]"), 2.8);
    assert.equal(await keyTime("]"), 5.6);
    assert.equal(await keyTime("["), 2.8);
    assert.equal(await keyTime("1"), 0);
    assert.equal(await keyTime("3"), 5.6);
    assert.equal(await keyTime("End"), 9.6);
    assert.equal(await keyTime("Home"), 0);

    // Drag the scrubber to the middle: lands near duration / 2.
    const box = await page.evaluate(() => {
      const b = document.querySelector(".en-scrub").getBoundingClientRect();
      return { x: b.left, y: b.top + b.height / 2, w: b.width };
    });
    await page.mouse.move(box.x + 2, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.w * 0.25, box.y, { steps: 4 });
    await page.mouse.move(box.x + box.w * 0.5, box.y, { steps: 4 });
    await page.mouse.up();
    const t = await page.evaluate(() => window.__enargeia.getTime());
    assert.ok(Math.abs(t - 4.8) < 0.15, `scrubbed to ${t}`);

    // Playing to the end stops there.
    await page.evaluate(() => { window.seek(9.4); window.__enargeia.play(); });
    await new Promise((r) => setTimeout(r, 600));
    const end = await page.evaluate(() => ({ p: window.__enargeia.isPlaying(), t: window.__enargeia.getTime() }));
    assert.deepEqual(end, { p: false, t: 9.6 });
    await page.close();
  });
}
