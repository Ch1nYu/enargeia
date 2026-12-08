// Thin wrapper around the project-local HyperFrames CLI (Apache-2.0).
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

/** Absolute path of the installed hyperframes CLI entry, or null. */
export function hyperframesBin() {
  try {
    const pkgPath = require.resolve("hyperframes/package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const rel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.hyperframes;
    const bin = path.join(path.dirname(pkgPath), rel);
    return existsSync(bin) ? { bin, version: pkg.version } : null;
  } catch {
    return null;
  }
}

/** HyperFrames' own default cache (~/.cache/hyperframes). */
export const legacyCacheDir = () => path.join(os.homedir(), ".cache", "hyperframes");

/**
 * Where HyperFrames keeps Chrome and its caches for enargeia.
 *
 * An explicit HYPERFRAMES_CACHE_DIR always wins. Otherwise, on Windows,
 * enargeia uses %USERPROFILE%\.enargeia\hyperframes: a folder that only
 * inherits the profile's standard ACL. HyperFrames' default
 * (%USERPROFILE%\.cache\hyperframes) can inherit extra ACEs that other
 * sandbox tools add to .cache (AppContainer SIDs), and Chrome's sandboxed
 * GPU/renderer children then crash on start (docs/PHASE0-SMOKE.md §3.1).
 * enargeia never changes any ACL; it just keeps Chrome somewhere clean.
 * Elsewhere HyperFrames' default is kept (returns null).
 * @returns {{ dir: string|null, source: "env"|"enargeia-default"|"hyperframes-default" }}
 */
export function hyperframesCacheDir(env = process.env, platform = process.platform) {
  if (env.HYPERFRAMES_CACHE_DIR) return { dir: env.HYPERFRAMES_CACHE_DIR, source: "env" };
  if (platform === "win32") {
    const home = env.USERPROFILE || os.homedir();
    return { dir: path.join(home, ".enargeia", "hyperframes"), source: "enargeia-default" };
  }
  return { dir: null, source: "hyperframes-default" };
}

/**
 * Environment for HyperFrames child processes: telemetry, update checks and
 * global skill installs are off unless the caller already set them, and the
 * cache dir defaults to hyperframesCacheDir().
 * HYPERFRAMES_CHROME_SANDBOX is passed through untouched (see PHASE0-SMOKE.md).
 */
export function hyperframesEnv(extra = {}) {
  const env = { ...process.env };
  const cache = hyperframesCacheDir(env);
  const defaults = {
    HYPERFRAMES_NO_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
    HYPERFRAMES_NO_UPDATE_CHECK: "1",
    HYPERFRAMES_SKIP_SKILLS: "1",
    ...(cache.dir ? { HYPERFRAMES_CACHE_DIR: cache.dir } : {}),
  };
  for (const [k, v] of Object.entries(defaults)) if (env[k] == null) env[k] = v;
  return { ...env, ...extra };
}

/** Run `hyperframes <args>`; resolves { code, stdout, stderr }. */
export function runHyperframes(args, { cwd, inherit = false, timeoutMs = 600_000 } = {}) {
  const hf = hyperframesBin();
  if (!hf) return Promise.reject(new Error("hyperframes is not installed (npm install)"));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hf.bin, ...args], {
      cwd,
      env: hyperframesEnv(),
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr?.setEncoding("utf8").on("data", (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`hyperframes ${args[0]} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Path of the Chrome binary HyperFrames renders with (no download). */
export function hyperframesChromePath() {
  if (process.env.HYPERFRAMES_BROWSER_PATH && existsSync(process.env.HYPERFRAMES_BROWSER_PATH)) {
    return process.env.HYPERFRAMES_BROWSER_PATH;
  }
  const hf = hyperframesBin();
  if (!hf) return null;
  const r = spawnSync(process.execPath, [hf.bin, "browser", "path"], {
    env: hyperframesEnv(),
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
  });
  const line = (r.stdout || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .pop();
  return line && existsSync(line) ? line : null;
}

/**
 * Make sure HyperFrames' Chrome exists in the active cache dir.
 * When enargeia's clean default dir is empty and HyperFrames' legacy cache
 * already holds chrome-headless-shell, copy it over (local copy, no
 * download; the copies inherit the clean folder's ACL). Otherwise run
 * `hyperframes browser ensure` (downloads Chrome once).
 * @returns {Promise<{ path: string|null, action: "present"|"copied"|"downloaded"|"failed", note?: string }>}
 */
export async function ensureChrome({ quiet = true } = {}) {
  const cache = hyperframesCacheDir();
  const legacy = path.join(legacyCacheDir(), "chrome");
  // Seed before asking HyperFrames: `hyperframes browser path` downloads
  // Chrome by itself when the cache is empty.
  const empty = cache.dir && !existsSync(path.join(cache.dir, "chrome"));
  if (!process.env.HYPERFRAMES_BROWSER_PATH && cache.source === "enargeia-default" && empty && existsSync(legacy)) {
    try {
      const dest = path.join(cache.dir, "chrome");
      mkdirSync(dest, { recursive: true });
      // Copy only the newest build of each product (e.g. chrome-headless-shell/win64-158…).
      for (const product of readdirSync(legacy)) {
        const versions = readdirSync(path.join(legacy, product)).sort((x, y) => x.localeCompare(y, "en", { numeric: true }));
        const newest = versions.pop();
        if (!newest) continue;
        cpSync(path.join(legacy, product, newest), path.join(dest, product, newest), { recursive: true, force: false, errorOnExist: false });
      }
      writeFileSync(path.join(cache.dir, "SEEDED-BY-ENARGEIA.txt"), `Chrome copied from ${legacy} on ${new Date().toISOString()}\n`, "utf8");
      const copied = hyperframesChromePath();
      if (copied) return { path: copied, action: "copied", note: `copied Chrome from ${legacy}` };
    } catch (err) {
      if (!quiet) console.error(`enargeia: could not copy Chrome from ${legacy}: ${err.message}`);
    }
  }
  const existing = hyperframesChromePath();
  if (existing) return { path: existing, action: "present" };
  const res = await runHyperframes(["browser", "ensure"], { inherit: !quiet });
  const p = hyperframesChromePath();
  return p ? { path: p, action: "downloaded" } : { path: null, action: "failed", note: `${res.stdout || ""}${res.stderr || ""}`.trim().slice(-400) };
}

/** Extract the JSON envelope printed by `hyperframes check --json`. */
export function parseCheckJson(stdout) {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON in hyperframes check output");
  return JSON.parse(stdout.slice(start, end + 1));
}

/** Flatten every finding ({code, severity, message}) from a check report. */
export function checkFindings(report) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if (typeof node.code === "string" && typeof node.severity === "string") {
        out.push({ code: node.code, severity: node.severity, message: node.message || "" });
      }
      Object.values(node).forEach(walk);
    }
  };
  walk(report);
  const seen = new Set();
  return out.filter((f) => {
    const k = `${f.severity}:${f.code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
