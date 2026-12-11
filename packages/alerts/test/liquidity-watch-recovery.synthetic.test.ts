import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

const sample = "synthetic-mint";
const baseline = { [sample]: { usd: 100, observedAt: 1, peakUsd: 100 } };
const preload = (source: string) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-liquidity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.synthetic.json");
  writeFileSync(state, JSON.stringify(baseline));
  const args = (mock: string, mint = sample, flags: string[] = []) => [
    "--import", preload(mock), "scripts/liquidity-watch.mjs", mint, "--state", state, ...flags,
  ];
  return { dir, state, args };
}

const immediate = (usd: number, seconds: number) => `
  Date.now = () => ${seconds} * 1000;
  globalThis.fetch = async input => Response.json({ synthetic: true, pairs: [{ chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: new URL(input).pathname.split("/").at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: ${usd} } }] });
`;

function run(args: string[]) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  return result;
}

const gated = `
  import { once } from "node:events";
  Date.now = () => 2000;
  globalThis.fetch = async (input, { signal }) => {
    if (!signal) throw new Error("missing request cancellation");
    const gate = once(process, "message");
    process.send("ready");
    await gate;
    process.disconnect();
    return Response.json({ synthetic: true, pairs: [{ chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: new URL(input).pathname.split("/").at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: 200 } }] });
  };
`;

async function withOwner<T>(args: string[], during: (owner: ReturnType<typeof spawn>) => T | Promise<T>) {
  const owner = spawn(process.execPath, args, {
    stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 15_000, env: {},
  });
  let output = "";
  owner.stdout!.on("data", chunk => { output += chunk; });
  owner.stderr!.on("data", chunk => { output += chunk; });
  const closed = once(owner, "close");
  try {
    const [ready] = await Promise.race([once(owner, "message"), closed]);
    assert.equal(ready, "ready", output);
    const value = await during(owner);
    const [code, signal] = await closed;
    return { code, signal, value, output };
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill("SIGKILL");
    await closed;
  }
}

test("AUD-154: two concurrent script writers cannot lose committed observations", async t => {
  const { state, args } = setup(t);
  const second = args(immediate(300, 3), "synthetic-other");
  const result = await withOwner(args(gated), owner => {
    const contender = run(second);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
    owner.send("release");
    return contender;
  });
  assert.equal(result.code, 0, result.output);
  assert.notEqual(result.value.status, 0);
  assert.match(result.value.stderr, /liquidity state is locked/);
  const retried = run(second);
  assert.equal(retried.status, 0, retried.stderr);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
    [sample]: { usd: 200, observedAt: 2, peakUsd: 200 },
    "synthetic-other": { usd: 300, observedAt: 3, peakUsd: 300 },
  });
});

test("AUD-154: orderly SIGTERM on a pending uncooperative read releases ownership without saving a partial round", async t => {
  const { dir, state, args } = setup(t);
  // An in-flight adapter never resolves. The signal must unwind the script, not
  // rely on that adapter to honor cancellation or on the OS to delete its lock.
  const mock = `
    globalThis.fetch = async () => {
      process.send("ready");
      process.disconnect();
      return new Promise(() => {});
    };
  `;
  const result = await withOwner(args(mock), owner => { assert.equal(owner.kill("SIGTERM"), true); });
  assert.equal(result.code, 143, result.output);
  assert.equal(result.signal, null);
  assert.match(result.output, /interrupted; last saved state preserved/);
  assert.doesNotMatch(result.output, /state written/);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  assert.deepEqual(readdirSync(dir), ["state.synthetic.json"]);
  const retry = run(args(immediate(200, 2)));
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(readFileSync(state, "utf8"))[sample].usd, 200);
});

test("AUD-154: even a stalled response body is bounded and preserves the last-good baseline", t => {
  const { state, args } = setup(t);
  const mock = `globalThis.fetch = async () => ({ ok: true, json: async () => new Promise(() => {}) });`;
  const result = run(args(mock, sample, ["--request-timeout-ms", "20"]));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /observed 0 of 1, failed 1, alerts 0, observed subtotal unavailable/);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), baseline);
  assert.equal(existsSync(state + ".lock"), false);
});

test("AUD-154: an unreadable existing state is not a cold baseline and is not overwritten", t => {
  const { state, args } = setup(t);
  writeFileSync(state, "{incomplete");
  const result = run(args(immediate(300, 3)));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /state file unreadable/);
  assert.equal(readFileSync(state, "utf8"), "{incomplete");
  assert.equal(existsSync(state + ".lock"), false);
});
