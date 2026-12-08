// enargeia shots: frames via `hyperframes snapshot`, composed into 3x4 sheets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { hyperframesBin } from "../src/hyperframes.mjs";
import { shotPlan } from "../src/timeline.mjs";
import { CLI, PRIMITIVES } from "./helpers.mjs";

const skip = process.env.ENARGEIA_SKIP_HF === "1" ? "ENARGEIA_SKIP_HF=1" : !hyperframesBin() ? "hyperframes not installed" : false;

/** Width/height of a baseline or progressive JPEG (SOF0/SOF2 marker). */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xc0 || marker === 0xc2) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

test("shot plan: every step's end - 0.2 s and a transition middle, filled to 12", () => {
  const scene = { duration: 9.6, beats: [{ start: 0 }, { start: 2.8 }, { start: 5.6 }], title: "" };
  const motion = [
    { start: 0.15, end: 0.6 },
    { start: 3.0, end: 3.7 },
    { start: 5.9, end: 6.7 },
    { start: 6.9, end: 7.7 },
    { start: 7.75, end: 8.25 },
    { start: 1.0, end: 1.4 },
  ];
  const plan = shotPlan(scene, motion);
  assert.equal(plan.length % 12, 0, "full 3x4 sheets");
  const ts = plan.map((p) => p.t);
  for (const t of [2.6, 5.4, 9.4]) assert.ok(ts.includes(t), `step end ${t}`);
  for (const t of [0.375, 3.35, 6.3]) assert.ok(ts.includes(t), `transition middle ${t}`);
  assert.deepEqual(ts, ts.slice().sort((a, b) => a - b));
  assert.ok(ts.every((t, i) => i === 0 || t - ts[i - 1] >= 0.15), "no near-duplicate frames");
});

test("CLI shots writes a 3x4 contact sheet per theme from HyperFrames snapshots", { skip, timeout: 600_000 }, () => {
  const out = path.join(mkdtempSync(path.join(os.tmpdir(), "enargeia-shots-")), "dist");
  const r = spawnSync(process.execPath, [CLI, "shots", PRIMITIVES, "--theme", "paper", "--out", out], { encoding: "utf8", windowsHide: true, timeout: 540_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /shots paper: 12 frames, 1 sheet\(s\)/);
  const dir = path.join(PRIMITIVES, "shots", "paper");
  const sheet = path.join(dir, "sheet-01.jpg");
  assert.ok(existsSync(sheet));
  const size = jpegSize(readFileSync(sheet));
  // 3 columns of 640 px tiles (+ gutters), 4 rows of 360 px tiles + captions.
  assert.ok(size.w >= 3 * 640 && size.w < 3 * 640 + 40, `sheet width ${size.w}`);
  assert.ok(size.h >= 4 * 360 && size.h < 4 * (360 + 40) + 40, `sheet height ${size.h}`);
  const frames = readdirSync(path.join(dir, "frames")).filter((f) => f.endsWith(".png"));
  assert.equal(frames.length, 12);
  // Every step end (end - 0.2 s) is on the sheet: 3.4, 6.8, 10.4, 14.8.
  for (const t of ["3.40", "6.80", "10.40", "14.80"]) assert.ok(frames.some((f) => f.includes(`-t${t}.png`)), `frame at ${t}`);
});
