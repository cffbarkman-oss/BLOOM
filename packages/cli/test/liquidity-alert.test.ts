import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MINT = "A".repeat(32);

test("liqalert rejects invalid liquidity without corrupting the persisted baseline", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const fixture = join(dir, "pairs.json");
  const baseline = JSON.stringify({ [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } }) + "\n";
  writeFileSync(state, baseline);
  const run = (usd: number) => {
    writeFileSync(fixture, JSON.stringify({ pairs: [{ liquidity: { usd } }] }));
    const result = spawnSync(process.execPath, [CLI, "liqalert", MINT, "--fixture", fixture, "--state", state, "--json"], {
      encoding: "utf8", timeout: 10_000, env: {},
    });
    assert.ifError(result.error);
    return result;
  };

  const invalid = run(-1);
  assert.equal(invalid.status, 2, invalid.stdout + invalid.stderr);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /^liqalert: .*liquidity/);
  assert.equal(readFileSync(state, "utf8"), baseline);

  const recovered = run(50);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(JSON.parse(recovered.stdout).alert.dropBps, 5000);
  assert.equal(JSON.parse(readFileSync(state, "utf8"))[MINT].usd, 50);
});
