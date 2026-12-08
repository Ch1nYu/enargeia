// enargeia doctor: check the local toolchain (Node, Python, ffmpeg,
// HyperFrames, Chrome, uvx/fonts) and probe whether headless Chrome can
// start with its sandbox in this process context.
import { spawnSync } from "node:child_process";
import { ensureChrome, hyperframesBin, hyperframesCacheDir, hyperframesChromePath, hyperframesEnv } from "./hyperframes.mjs";
import { FAMILIES, findFontFile, hasUvx } from "./fonts.mjs";

const MIN_NODE = [22, 19, 0]; // hyperframes@0.10.x engines: node >= 22.19.0

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 30_000, ...opts });
  return { ok: r.status === 0, out: `${r.stdout || ""}${r.stderr || ""}`.trim(), status: r.status, error: r.error };
}
const firstLine = (s) => (s || "").split(/\r?\n/)[0].trim();
const cmpVer = (a, b) => {
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
};

/** Try to start headless Chrome; returns "ok" | "needs-no-sandbox" | "fail". */
export function probeChrome(chromePath) {
  const args = ["--headless", "--disable-gpu", "--dump-dom", "data:text/html,<p>enargeia</p>"];
  const withSandbox = run(chromePath, args, { timeout: 45_000, env: hyperframesEnv() });
  if (withSandbox.ok && withSandbox.out.includes("enargeia")) return "ok";
  const noSandbox = run(chromePath, ["--no-sandbox", ...args], { timeout: 45_000 });
  if (noSandbox.ok && noSandbox.out.includes("enargeia")) return "needs-no-sandbox";
  return "fail";
}

export async function doctor({ probe = true } = {}) {
  const checks = [];
  const add = (name, status, detail, hint, required = true) => checks.push({ name, status, detail, hint, required });

  const nodeVer = process.versions.node.split(".").map(Number);
  add(
    "node",
    cmpVer(nodeVer, MIN_NODE) >= 0 ? "ok" : "fail",
    `v${process.versions.node}`,
    cmpVer(nodeVer, MIN_NODE) >= 0 ? null : `Node >= ${MIN_NODE.join(".")} is required (hyperframes engines)`,
  );

  const py = run(process.platform === "win32" ? "python" : "python3", ["--version"]);
  const pyVer = (/Python (\d+)\.(\d+)/.exec(py.out) || []).slice(1).map(Number);
  add(
    "python",
    py.ok && cmpVer(pyVer, [3, 10]) >= 0 ? "ok" : "warn",
    py.ok ? firstLine(py.out) : "not found",
    py.ok ? null : "Python 3.10+ is needed from Phase 1 (verify/align scripts)",
    false,
  );

  for (const tool of ["ffmpeg", "ffprobe"]) {
    const r = run(tool, ["-version"]);
    add(tool, r.ok ? "ok" : "fail", r.ok ? firstLine(r.out).replace(/ Copyright.*$/, "") : "not found", r.ok ? null : `install ${tool} and put it on PATH`);
  }

  const hf = hyperframesBin();
  add(
    "hyperframes",
    hf ? "ok" : "fail",
    hf ? `v${hf.version} (project-local)` : "not installed",
    hf ? null : "run `npm install` in the enargeia folder",
  );

  const cache = hyperframesCacheDir();
  add(
    "hf-cache",
    "ok",
    cache.dir
      ? `${cache.dir} (${cache.source === "env" ? "HYPERFRAMES_CACHE_DIR" : "enargeia default, clean ACL; HyperFrames' ~/.cache is not used"})`
      : "HyperFrames default (~/.cache/hyperframes)",
    null,
    false,
  );

  let chrome = null;
  if (hf) {
    // With probing on, make sure Chrome exists in the active cache (copied
    // from HyperFrames' legacy cache when possible, else downloaded once).
    if (probe) {
      const ensured = await ensureChrome();
      chrome = ensured.path;
      if (ensured.action === "copied") add("chrome-seed", "ok", ensured.note, null, false);
    } else chrome = hyperframesChromePath();
  }
  if (!chrome) {
    add("chrome", "fail", "not downloaded", "run `node bin/enargeia.mjs doctor` (downloads Chrome into the cache above)");
  } else if (!probe) {
    add("chrome", "ok", chrome, null);
  } else {
    const p = probeChrome(chrome);
    if (p === "ok") add("chrome", "ok", `${chrome} (sandbox ok)`, null);
    else if (p === "needs-no-sandbox") {
      const set = process.env.HYPERFRAMES_CHROME_SANDBOX === "0";
      add(
        "chrome",
        set ? "ok" : "warn",
        `${chrome} (starts only with --no-sandbox in this process context)`,
        set
          ? null
          : "keep the sandbox: point HYPERFRAMES_CACHE_DIR at a folder without extra inherited ACEs (or unset it to use the enargeia default), then rerun doctor; or set HYPERFRAMES_CHROME_SANDBOX=0 (docs/PHASE0-SMOKE.md)",
        false,
      );
    } else add("chrome", "fail", `${chrome} (cannot start)`, "run `npx hyperframes browser ensure --force`");
  }

  // Narration (Phase 2): TTS engines and aligners. All optional except a
  // working local path (fake is always there; sapi on Windows).
  const { engines, pyModule } = await import("./tts.mjs");
  for (const name of ["sapi", "edge", "kokoro", "gemini"]) {
    let a;
    try {
      a = engines[name].available();
    } catch (err) {
      a = { ok: false, detail: err.message };
    }
    add(`tts:${name}`, a.ok ? "ok" : "warn", a.detail, a.ok ? null : a.hint, false);
  }
  add("tts:fake", "ok", "built in (deterministic test/layout voice)", null, false);
  const fw = pyModule("faster_whisper");
  add("align:faster-whisper", fw ? "ok" : "warn", fw ? "found (--aligner whisper, pronunciation check)" : "not installed (optional)", fw ? null : "optional: `uv pip install faster-whisper` for word timestamps + pronunciation diff", false);
  add("align:rms", "ok", "built in (20 ms RMS pause alignment, always available)", null, false);

  const uvx = hasUvx();
  add("uvx", uvx ? "ok" : "warn", uvx ? "found (font subsetting)" : "not found", uvx ? null : "install uv for embedded fonts; builds fall back to local()", false);
  for (const f of FAMILIES) {
    const file = findFontFile(f.files);
    add(`font:${f.family}`, file ? "ok" : "warn", file || "no Noto TC file found", file ? null : `install ${f.local[0]} (SIL OFL)`, false);
  }

  const ok = checks.every((c) => c.status !== "fail" || !c.required);
  return { ok, checks };
}
