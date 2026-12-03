import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

// Exercise the real script without provider calls or real sleeps, recording the polling cadence.
const mock = `
globalThis.fetch = async () => {
  console.log("mock fetch");
  return Response.json({ pairs: [{ liquidity: { usd: 123 } }] });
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
