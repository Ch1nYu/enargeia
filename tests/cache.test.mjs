// Default HyperFrames cache: clean folder on Windows, env always wins, and
// enargeia never touches ACLs (it only chooses where Chrome lives).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { hyperframesCacheDir, hyperframesEnv } from "../src/hyperframes.mjs";

test("explicit HYPERFRAMES_CACHE_DIR always wins", () => {
  assert.deepEqual(hyperframesCacheDir({ HYPERFRAMES_CACHE_DIR: "D:\\hf" }, "win32"), { dir: "D:\\hf", source: "env" });
  assert.deepEqual(hyperframesCacheDir({ HYPERFRAMES_CACHE_DIR: "/tmp/hf" }, "linux"), { dir: "/tmp/hf", source: "env" });
});

test("Windows default is %USERPROFILE%\\.enargeia\\hyperframes, outside .cache and AppData", () => {
  const r = hyperframesCacheDir({ USERPROFILE: "C:\\Users\\someone" }, "win32");
  assert.equal(r.source, "enargeia-default");
  assert.equal(r.dir, path.join("C:\\Users\\someone", ".enargeia", "hyperframes"));
  assert.doesNotMatch(r.dir, /\.cache|AppData/i);
});

test("other platforms keep HyperFrames' own default", () => {
  assert.deepEqual(hyperframesCacheDir({}, "linux"), { dir: null, source: "hyperframes-default" });
  assert.deepEqual(hyperframesCacheDir({}, "darwin"), { dir: null, source: "hyperframes-default" });
});

test("child env carries the cache dir and the privacy defaults without overriding the caller", () => {
  const before = { ...process.env };
  try {
    delete process.env.HYPERFRAMES_CACHE_DIR;
    process.env.DO_NOT_TRACK = "0";
    const env = hyperframesEnv();
    assert.equal(env.HYPERFRAMES_NO_TELEMETRY, "1");
    assert.equal(env.DO_NOT_TRACK, "0", "caller's choice is kept");
    if (process.platform === "win32") assert.match(env.HYPERFRAMES_CACHE_DIR, /\.enargeia[\\/]hyperframes$/);
    process.env.HYPERFRAMES_CACHE_DIR = "X:\\mine";
    assert.equal(hyperframesEnv().HYPERFRAMES_CACHE_DIR, "X:\\mine");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
});

test("enargeia source never edits ACLs", () => {
  for (const f of ["src/hyperframes.mjs", "src/doctor.mjs"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /icacls|Set-Acl|takeown|cacls/i, f);
  }
});
