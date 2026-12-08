// HyperFrames gate: `hyperframes check` must pass on both themes.
// Set ENARGEIA_SKIP_HF=1 to skip (e.g. machines without the HF Chrome).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { buildSmoke } from "./helpers.mjs";
import { checkFindings, hyperframesBin, parseCheckJson, runHyperframes } from "../src/hyperframes.mjs";

const skip = process.env.ENARGEIA_SKIP_HF === "1" ? "ENARGEIA_SKIP_HF=1" : !hyperframesBin() ? "hyperframes not installed" : false;

let built;
before(() => {
  if (!skip) built = buildSmoke();
});

test("hyperframes is the pinned 0.10.x line", { skip }, () => {
  assert.match(hyperframesBin().version, /^0\.10\.\d+$/);
});

for (const theme of ["paper", "obsidian"]) {
  test(`hyperframes check passes: ${theme}`, { skip, timeout: 300_000 }, async () => {
    const res = await runHyperframes(["check", built[theme].compositionDir, "--json", "--no-cache"]);
    const report = parseCheckJson(res.stdout);
    const findings = checkFindings(report);
    const errors = findings.filter((f) => f.severity === "error");
    const warnings = findings.filter((f) => f.severity === "warning");
    assert.equal(report.browserSkipped, false, "browser session ran (layout/contrast really sampled)");
    assert.deepEqual(errors, [], `errors: ${JSON.stringify(errors)}`);
    assert.deepEqual(warnings, [], `warnings: ${JSON.stringify(warnings)}`);
    assert.equal(report.ok, true);
    assert.equal(res.code, 0);
  });
}
