import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

// Exercise the real script without provider calls or real sleeps, recording the polling cadence.
const mock = `
globalThis.fetch = async input => {
  console.log("mock fetch");
  return Response.json({ pairs: [{ synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: new URL(input).pathname.split("/").at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: 123 } }] });
};
globalThis.setTimeout = (callback, delay) => {
  console.log("mock sleep " + delay);
  queueMicrotask(callback);
};
`;
const preload = "data:text/javascript;base64," + Buffer.from(mock).toString("base64");

function runWatch(t: TestContext, flags: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-liquidity-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statePath = join(dir, "state.json");
  const result = spawnSync(process.execPath, [
    "--import", preload, "scripts/liquidity-watch.mjs", "sample", "--state", statePath, ...flags,
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  return { result, statePath };
}

function assertRefused(t: TestContext, flags: string[], diagnostic: RegExp) {
  const { result, statePath } = runWatch(t, flags);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, diagnostic);
  assert.equal(result.stdout, "", "invalid options must not start polling or sleeping");
  assert.equal(existsSync(statePath), false, "invalid options must not write state");
}

test("liquidity-watch refuses invalid, subminimum and overflowing scheduler intervals", (t) => {
  for (const value of ["oops", "NaN", "Infinity", "0", "-1", "", "59.999", "2147483.648", "1e308"]) {
    assertRefused(t, ["--iterations", "2", "--interval", value], /interval/i);
  }
});

test("liquidity-watch refuses missing or misspelled interval options", (t) => {
  assertRefused(t, ["--iterations", "2", "--interval"], /interval/i);
  assertRefused(t, ["--interval", "--iterations", "2"], /interval/i);
  assertRefused(t, ["--iterations", "2", "--inteval", "60"], /inteval/i);
});

test("liquidity-watch keeps valid scheduler delays including the default and timer limit", (t) => {
  for (const [flags, delay] of [
    [[], 60_000],
    [["--interval", "60"], 60_000],
    [["--interval", "60.5"], 60_500],
    [["--interval", "2147483.647"], 2_147_483_647],
  ] as const) {
    const { result } = runWatch(t, ["--iterations", "2", ...flags]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.split("\n").filter(line => line.startsWith("mock ")), [
      "mock fetch", "mock sleep " + delay, "mock fetch",
    ]);
  }
});

test("liquidity-watch validates a supplied interval even for one round, without requiring a delay", (t) => {
  assertRefused(t, ["--interval", "oops"], /interval/i);
  const { result } = runWatch(t, ["--interval", "1"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.split("\n").filter(line => line.startsWith("mock ")), ["mock fetch"]);
});

test("AUD-163: round subtotal counts only fresh measurements and retains last-good baselines", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liquidity-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statePath = join(dir, "state.json");
  const sequence = `
    let round = 1;
    Date.now = () => round * 60_000;
    globalThis.setTimeout = callback => { round += 1; queueMicrotask(callback); };
    globalThis.fetch = async input => {
      const mint = new URL(input).pathname.split("/").at(-1);
      const identity = { synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: mint }, quoteToken: { address: "synthetic-quote" } };
      if (round === 1) return Response.json({ pairs: [{ ...identity, liquidity: { usd: mint === "A" ? 100 : 200 } }] });
      if (round === 2 && mint === "A") return Response.json({ pairs: [{ ...identity, liquidity: { usd: 80 } }] });
      if (mint === "B") return new Response(null, { status: 503 });
      return Response.json({ pairs: [] });
    };
  `;
  const result = spawnSync(process.execPath, [
    "--import", "data:text/javascript;base64," + Buffer.from(sequence).toString("base64"),
    "scripts/liquidity-watch.mjs", "A", "B", "C", "--state", statePath, "--iterations", "3",
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /round 1: observed 3 of 3, failed 0, alerts 0, observed subtotal \$500\n/);
  assert.match(result.stdout, /round 2: observed 1 of 3, failed 1, alerts 0, observed subtotal \$80 \| moves A -20\.0%\n/);
  assert.match(result.stdout, /round 3: observed 0 of 3, failed 1, alerts 0, observed subtotal unavailable\n/);
  assert.deepEqual(JSON.parse(readFileSync(statePath, "utf8")), {
    A: { usd: 80, observedAt: 120, peakUsd: 100 },
    B: { usd: 200, observedAt: 60, peakUsd: 200 },
    C: { usd: 200, observedAt: 60, peakUsd: 200 },
  });
});

test("AUD-010/130: liquidity watch preserves last-good baseline on unrelated or malformed provider rows", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liquidity-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statePath = join(dir, "state.synthetic.json");
  const baseline = { A: { usd: 100, observedAt: 1, peakUsd: 100 } };
  // First two responses have no eligible pair evidence, third is truly empty.
  const sequence = `
    let round = 1;
    Date.now = () => round * 60_000;
    globalThis.setTimeout = callback => { round += 1; queueMicrotask(callback); };
    globalThis.fetch = async () => {
      const pair = { synthetic: true, chainId: "ethereum", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: "A" }, quoteToken: { address: "B" }, liquidity: { usd: 1 } };
      return Response.json(round === 1 ? { pairs: [pair] } : round === 2 ? {} : { pairs: [] });
    };
  `;
  writeFileSync(statePath, JSON.stringify(baseline));
  const result = spawnSync(process.execPath, [
    "--import", "data:text/javascript;base64," + Buffer.from(sequence).toString("base64"),
    "scripts/liquidity-watch.mjs", "A", "--state", statePath, "--iterations", "3",
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /round 1: observed 0 of 1, failed 1, alerts 0/);
  assert.match(result.stdout, /round 2: observed 0 of 1, failed 1, alerts 0/);
  assert.match(result.stdout, /round 3: observed 0 of 1, failed 0, alerts 0/);
  assert.deepEqual(JSON.parse(readFileSync(statePath, "utf8")), baseline);
});
