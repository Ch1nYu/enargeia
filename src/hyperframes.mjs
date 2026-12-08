// Thin wrapper around the project-local HyperFrames CLI (Apache-2.0).
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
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

/**
 * Environment for HyperFrames child processes: telemetry, update checks and
 * global skill installs are off unless the caller already set them.
 * HYPERFRAMES_CHROME_SANDBOX is passed through untouched (see PHASE0-SMOKE.md).
 */
export function hyperframesEnv(extra = {}) {
  const env = { ...process.env };
  const defaults = {
    HYPERFRAMES_NO_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
    HYPERFRAMES_NO_UPDATE_CHECK: "1",
    HYPERFRAMES_SKIP_SKILLS: "1",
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
