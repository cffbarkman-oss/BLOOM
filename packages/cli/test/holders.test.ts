import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { analyseConcentration, buildHolderSnapshot } from "@bark/market-intel";
import { renderHolders } from "../src/holders.js";

test("renders concentration with a truncation warning", () => {
  const snapshot = buildHolderSnapshot([
    { address: "ata-1", amount: 600n },
    { address: "ata-2", amount: 400n },
  ]);
  const report = analyseConcentration(snapshot.balances, 1_000n);
  const text = renderHolders("Mint111", snapshot, report, 6);

  assert.match(text, /mint {7}Mint111/);
  assert.match(text, /top1 {7}60\.00%/);
  assert.match(text, /top10 {6}100\.00%/);
  assert.match(text, /effective 1\.9/);
  assert.match(text, /measured per token account/);
});

test("flags when the snapshot hits the RPC cap", () => {
  const accounts = Array.from({ length: 20 }, (_, i) => ({
    address: "ata-" + i,
    amount: BigInt(20 - i) * 1_000_000n,
  }));
  const snapshot = buildHolderSnapshot(accounts);
  const report = analyseConcentration(snapshot.balances, 1_000_000_000n);
  const text = renderHolders("Mint111", snapshot, report, 6);
  assert.match(text, /capped at 20 by the RPC/);
});

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));

function runHoldersFixture(t: TestContext, amount: string) {
  const dir = mkdtempSync(join(tmpdir(), "bark-holders-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "holders.json");
  // Write the literal JSON amount, so an unsafe number is not rounded by the test itself.
  writeFileSync(fixture, `{"supply":{"amount":"18014398509481986","decimals":0},"largest":[{"address":"A","amount":${amount}}]}`);
  const result = spawnSync(process.execPath, [CLI, "holders", "SAMPLE", "--rpc", "http://example.invalid", "--fixture", fixture], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  return result;
}

test("holders fixtures reject unsafe numeric amounts before string coercion", (t) => {
  for (const amount of ["9007199254740993", "9007199254740992", "[9007199254740993]"]) {
    const result = runHoldersFixture(t, amount);
    assert.equal(result.status, 2, result.stdout || result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /holders:.*safe integer/);
  }
});

test("holders fixtures preserve exact quoted amounts above the safe integer boundary", (t) => {
  const result = runHoldersFixture(t, '"9007199254740993"');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /A  50\.00%  9,007,199,254,740,993/);
});

test("holders fixtures still accept safe numeric amounts", (t) => {
  const result = runHoldersFixture(t, "9007199254740991");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /A  50\.00%  9,007,199,254,740,991/);
});

test.todo("TODO(frontier: F16) AUD-069: typed program and account validation across live account callers");
test.todo("TODO(frontier: F16) AUD-141: CLI full-holder output distinguishes requested scan mode, achieved coverage, and fixture provenance");
