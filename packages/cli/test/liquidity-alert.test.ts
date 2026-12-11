import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../../../scripts/liquidity-watch.mjs", import.meta.url));
const MINT = "A".repeat(32);

test("liqalert rejects invalid liquidity without corrupting the persisted baseline", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const fixture = join(dir, "pairs.synthetic.json");
  const baseline = JSON.stringify({ [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } }) + "\n";
  writeFileSync(state, baseline);
  const run = (usd: number) => {
    writeFileSync(fixture, JSON.stringify({ synthetic: true, pairs: [scopedPair(usd)] }));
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

type Writer = "cli" | "script";

function writerArgs(writer: Writer, state: string, mint: string, usd: number, at: number): string[] {
  // Stub the provider before either entry point starts. IPC gates the first
  // writer precisely after it has loaded its baseline, without timing sleeps.
  const mock = `
    import { once } from "node:events";
    Date.now = () => ${at * 1000};
    globalThis.fetch = async (input) => {
      if (String(input) !== ${JSON.stringify("https://api.dexscreener.com/latest/dex/tokens/" + mint)}) {
        throw new Error("unexpected fetch: " + input);
      }
      if (process.send) {
        const gate = once(process, "message");
        process.send("ready");
        await gate;
        process.disconnect();
      }
      return Response.json({ pairs: [{ synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "p", baseToken: { address: ${JSON.stringify(mint)} }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: ${usd} } }] });
    };
  `;
  const preload = "data:text/javascript;base64," + Buffer.from(mock).toString("base64");
  const command = writer === "cli" ? [CLI, "liqalert", mint, "--json"] : [SCRIPT, mint];
  return ["--import", preload, ...command, "--state", state];
}

function runWriter(args: string[]) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  return result;
}

async function whilePolling<T>(args: string[], during: () => T) {
  const owner = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe", "ipc"], timeout: 20_000, env: {} });
  let output = "";
  assert.ok(owner.stdout && owner.stderr);
  owner.stdout.on("data", (chunk) => { output += chunk; });
  owner.stderr.on("data", (chunk) => { output += chunk; });
  const closed = once(owner, "close");
  try {
    const [ready] = await Promise.race([once(owner, "message"), closed]);
    assert.equal(ready, "ready", output);
    const value = during();
    owner.send("release");
    const [status] = await closed;
    return { status, output, value };
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill();
    await closed;
  }
}

async function overlap(state: string, first: string[], second: string[]) {
  const { status, output, value: { contender, intermediate } } = await whilePolling(first, () => ({
    contender: runWriter(second),
    intermediate: readFileSync(state, "utf8"),
  }));
  assert.equal(status, 0, output);
  const final = readFileSync(state, "utf8");
  assert.notEqual(contender.status, 0, "overlapping writer reported success; intermediate: " + intermediate + "; final: " + final);
  assert.match(contender.stderr, /liquidity state is locked/i);
  return { intermediate: JSON.parse(intermediate), final: JSON.parse(final) };
}

test("liquidity script and CLI share exclusive state ownership for independent mints", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const baseline = { [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } };
  writeFileSync(state, JSON.stringify(baseline));
  const alias = join(dir, "alias.json");
  symlinkSync(state, alias);
  const firstMint = "B".repeat(32);
  const secondMint = "C".repeat(32);
  const first = writerArgs("script", state, firstMint, 200, 2);
  const second = writerArgs("cli", alias, secondMint, 300, 3);

  const { intermediate, final } = await overlap(state, first, second);
  assert.deepEqual(intermediate, baseline);
  const firstCommitted = { ...baseline, [firstMint]: { usd: 200, observedAt: 2, peakUsd: 200 } };
  assert.deepEqual(final, firstCommitted);
  const retry = runWriter(second);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
    ...firstCommitted,
    [secondMint]: { usd: 300, observedAt: 3, peakUsd: 300 },
  });
  assert.ok(lstatSync(alias).isSymbolicLink());
  assert.equal(readFileSync(alias, "utf8"), readFileSync(state, "utf8"));
});

test("liquidity CLI ownership prevents script overlap and preserves same-mint chronology", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const baseline = { [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } };
  writeFileSync(state, JSON.stringify(baseline));
  const first = writerArgs("cli", state, MINT, 200, 2);
  const second = writerArgs("script", state, MINT, 50, 3);

  const { intermediate, final } = await overlap(state, first, second);
  assert.deepEqual(intermediate, baseline);
  assert.deepEqual(final, { [MINT]: { usd: 200, observedAt: 2, peakUsd: 200 } });
  const retry = runWriter(second);
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(retry.stdout, /ALERT .*liquidity fell/);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
    [MINT]: { usd: 50, observedAt: 3, peakUsd: 200, lastAlertAt: 3 },
  });
});

test("liquidity writer releases ownership and staging files when saving fails", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  // Force replacement to fail after the writer has loaded state and started polling.
  const args = writerArgs("script", state, MINT, 200, 2);
  const result = await whilePolling(args, () => mkdirSync(state));
  assert.notEqual(result.status, null, result.output);
  assert.notEqual(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /state written/);
  assert.ok(lstatSync(state).isDirectory());
  rmSync(state, { recursive: true });
  assert.deepEqual(readdirSync(dir), []);
  const retry = runWriter(args);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
    [MINT]: { usd: 200, observedAt: 2, peakUsd: 200 },
  });
});

test("AUD-108: script and CLI preserve persisted cooldown between invocations", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const seeded = runWriter(writerArgs("script", state, MINT, 100, 1));
  assert.equal(seeded.status, 0, seeded.stderr);
  const drop = runWriter(writerArgs("cli", state, MINT, 50, 2));
  assert.equal(drop.status, 0, drop.stderr);
  assert.equal(JSON.parse(drop.stdout).alert.dropBps, 5000);
  const quiet = runWriter(writerArgs("script", state, MINT, 50, 901));
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.doesNotMatch(quiet.stdout, /ALERT/);
  const expired = runWriter(writerArgs("cli", state, MINT, 50, 902));
  assert.equal(expired.status, 0, expired.stderr);
  assert.equal(JSON.parse(expired.stdout).alert.dropBps, 5000);
});

function scopedPair(usd: number) {
  return { synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "synthetic-pair",
    baseToken: { address: MINT }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd } };
}

test("AUD-010/130: liquidity preview only persists complete scoped observations", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.synthetic.json");
  const fixture = join(dir, "pairs.synthetic.json");
  const baseline = JSON.stringify({ [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } });
  writeFileSync(state, baseline);
  for (const [payload, expected] of [
    [{ synthetic: true, pairs: [] }, 1],
    [{ synthetic: true, pairs: null }, 2],
    [{ synthetic: true, pairs: [{ ...scopedPair(50), chainId: "base" }] }, 2],
  ] as const) {
    writeFileSync(fixture, JSON.stringify(payload));
    const result = runWriter([CLI, "liqalert", MINT, "--fixture", fixture, "--state", state, "--json"]);
    assert.equal(result.status, expected, result.stderr);
    assert.equal(readFileSync(state, "utf8"), baseline);
    if (expected === 1) assert.equal(JSON.parse(result.stdout).liquidityUsd, null);
    else assert.match(result.stderr, /liquidity observation/);
  }
});

test("AUD-010: an unavailable provider response preserves the last liquidity observation", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-liqalert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.synthetic.json");
  const baseline = JSON.stringify({ [MINT]: { usd: 100, observedAt: 1, peakUsd: 100 } });
  writeFileSync(state, baseline);
  const offline = "data:text/javascript," + encodeURIComponent(
    'globalThis.fetch = async () => Response.json({ synthetic: true, pairs: [] }, { status: 503 });',
  );
  const result = runWriter(["--import", offline, CLI, "liqalert", MINT, "--state", state, "--json"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /liquidity HTTP status 503/);
  assert.equal(readFileSync(state, "utf8"), baseline);
});
