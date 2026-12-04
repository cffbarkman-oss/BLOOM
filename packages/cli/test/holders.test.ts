import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { analyseConcentration, buildHolderSnapshot } from "@bark/market-intel";
import { PublicKey, SPL_TOKEN_PROGRAM, type SolanaRpc } from "@bark/solana";
import { commandHolders } from "../src/commands/holders.js";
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

test("AUD-141: a fixture stays partial even with full scan requested", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-holders-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "holders.synthetic.json");
  writeFileSync(fixture, JSON.stringify({ synthetic: true, supply: { amount: "100", decimals: 0 },
    largest: [{ address: "A", amount: "100" }] }));
  const args = [CLI, "holders", "SAMPLE", "--rpc", "http://example.invalid", "--fixture", fixture, "--full"];
  const result = spawnSync(process.execPath, [...args, "--json"], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.coverage, "partial");
  assert.equal(output.fullRequested, true);
  assert.equal(output.full, false);
  assert.equal(output.truncated, true);
  assert.equal(output.source, "fixture");
  assert.equal(output.identity, "token-account");
  assert.equal(output.observationContext, "unknown");
  assert.equal(output.accountsScanned, null);
  assert.equal(output.accountsDecoded, null);
  assert.equal(output.skipped, null);
  assert.equal(output.ownerCount, null);
  const human = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(human.error);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /coverage\s+partial/);
  assert.match(human.stdout, /source\s+fixture/);
});

test("AUD-141: complete and incomplete program scans report account and owner coverage separately", async (t) => {
  const mint = new PublicKey(Buffer.alloc(32, 1));
  const owner = new PublicKey(Buffer.alloc(32, 2));
  const bytes = Buffer.alloc(165);
  bytes.set(mint.toBytes());
  bytes.set(owner.toBytes(), 32);
  bytes.writeBigUInt64LE(50n, 64);
  bytes[108] = 1;
  const account = { data: [bytes.toString("base64"), "base64"], owner: SPL_TOKEN_PROGRAM.toBase58(), executable: false };
  const rows = [3, 4].map(byte => ({ pubkey: new PublicKey(Buffer.alloc(32, byte)).toBase58(), account }));
  let supply = "100";
  let scanRows = rows;
  const rpc = {
    getTokenSupply: async () => ({ amount: supply, decimals: 0 }),
    getProgramAccounts: async (program: string) => program === SPL_TOKEN_PROGRAM.toBase58() ? scanRows : [],
  } as unknown as SolanaRpc;
  const argv = process.argv;
  process.argv = [argv[0]!, argv[1]!, "holders", mint.toBase58(), "--full"];
  let stdout = "";
  const capture = t.mock.method(process.stdout, "write", (chunk: string) => { stdout += chunk; return true; });
  try {
    const run = async () => {
      stdout = "";
      await commandHolders({ command: "holders", target: mint.toBase58(), extra: [], rpcUrl: "http://example.invalid",
        json: true, seconds: 0, taker: "", watchSeconds: 0, outPath: "" }, rpc);
      return JSON.parse(stdout);
    };
    const complete = await run();
    assert.equal(complete.coverage, "complete");
    assert.equal(complete.fullRequested, true);
    assert.equal(complete.full, true);
    assert.equal(complete.truncated, false);
    assert.equal(complete.source, "full-scan");
    assert.equal(complete.identity, "owner");
    assert.equal(complete.observationContext, "unknown");
    assert.equal(complete.accountsScanned, 2);
    assert.equal(complete.accountsDecoded, 2);
    assert.equal(complete.skipped, 0);
    assert.equal(complete.ownerCount, 1);
    assert.equal(complete.covered, 2);
    supply = "150"; // scan succeeded, but does not cover all observed supply
    const incomplete = await run();
    assert.equal(incomplete.coverage, "partial");
    assert.equal(incomplete.full, false);
    assert.equal(incomplete.truncated, true);
    assert.equal(incomplete.accountsDecoded, 2);
    supply = "100";
    scanRows = [rows[0]!, { ...rows[1]!, account: { ...account, data: ["", "base64"] } }];
    const skipped = await run();
    assert.equal(skipped.coverage, "partial");
    assert.equal(skipped.accountsScanned, 2);
    assert.equal(skipped.accountsDecoded, 1);
    assert.equal(skipped.skipped, 1);
    assert.equal(skipped.ownerCount, 1);
  } finally {
    capture.mock.restore();
    process.argv = argv;
  }
});
