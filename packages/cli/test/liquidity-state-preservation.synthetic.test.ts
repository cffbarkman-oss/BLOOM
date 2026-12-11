import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../../../scripts/liquidity-watch.mjs", import.meta.url));
const mint = "synthetic-mint-".padEnd(32, "A");
const other = "synthetic-other";
const entry = { synthetic: true, usd: 100, observedAt: 1, peakUsd: 100 };
const stored = JSON.stringify({ [mint]: entry }, null, 2) + "\n";
const torn = stored.trimEnd().slice(0, -1);
const mixed = JSON.stringify({
  [mint]: entry,
  [other]: { synthetic: true, usd: "unavailable", observedAt: 1, peakUsd: 100 },
});

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-liquidity-state-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.synthetic.json");
  const fixture = join(dir, "pairs.synthetic.json");
  const run = (writer: "cli" | "script", usd: number | null, flags: string[] = []) => {
    const payload = {
      synthetic: true,
      pairs: usd === null ? [] : [
        { synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "synthetic-pair",
          baseToken: { address: mint }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd } },
      ],
    };
    writeFileSync(fixture, JSON.stringify(payload));
    // Both subprocesses are offline, with a deterministic observation time.
    const mock = `Date.now = () => 2000; globalThis.fetch = async () => Response.json(${JSON.stringify(payload)});`;
    const preload = "data:text/javascript;base64," + Buffer.from(mock).toString("base64");
    const args = writer === "cli" ? [CLI, "liqalert", mint, "--fixture", fixture] : [SCRIPT, mint];
    const result = spawnSync(process.execPath, ["--import", preload, ...args, "--state", state, ...flags], {
      encoding: "utf8", timeout: 10_000, env: {},
    });
    assert.ifError(result.error);
    return result;
  };
  const backups = () => readdirSync(dir).filter(name => name.startsWith("state.synthetic.json.unreadable-"));
  const assertUnlocked = () => assert.equal(existsSync(state + ".lock"), false);
  const assertPreserved = (bytes: string) => {
    assert.equal(readFileSync(state, "utf8"), bytes);
    assert.deepEqual(backups(), []);
    assertUnlocked();
  };
  return { dir, state, run, backups, assertPreserved, assertUnlocked };
}

test("AUD-174: torn baseline without pair evidence is refused and preserved by both entry points", t => {
  const { state, run, assertPreserved } = setup(t);
  for (const writer of ["cli", "script"] as const) {
    writeFileSync(state, torn);
    const result = run(writer, null);
    assert.notEqual(result.status, 0);
    assert.equal(readFileSync(state, "utf8"), torn);
    assert.match(result.stderr, /baseline unreadable/);
    assertPreserved(torn);
  }
});

test("AUD-174: unsupported baseline root shapes are not mistaken for missing files", t => {
  const { state, run, assertPreserved } = setup(t);
  for (const writer of ["cli", "script"] as const) {
    for (const bytes of ["null", "[]", "123", "\"\""]) {
      writeFileSync(state, bytes);
      const result = run(writer, 50);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /baseline unreadable/);
      assertPreserved(bytes);
    }
  }
});

test("AUD-174: mixed-invalid baseline requires deliberate recovery even with fresh observations", t => {
  const { state, run, assertPreserved } = setup(t);
  for (const writer of ["cli", "script"] as const) {
    writeFileSync(state, mixed);
    const result = run(writer, 50);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /baseline unreadable.*1 invalid state entr/);
    assertPreserved(mixed);
  }
});

test("AUD-174: no observation neither rewrites a valid baseline nor creates a missing one", t => {
  const { state, run, assertPreserved, assertUnlocked } = setup(t);
  for (const writer of ["cli", "script"] as const) {
    writeFileSync(state, stored);
    const unavailable = run(writer, null);
    assert.notEqual(unavailable.status, null);
    assert.doesNotMatch(unavailable.stdout, /state written/);
    assertPreserved(stored);
    rmSync(state);
    const missing = run(writer, null);
    assert.notEqual(missing.status, null);
    assert.doesNotMatch(missing.stdout, /state written/);
    assert.equal(existsSync(state), false);
    assertUnlocked();
    // A subsequent accepted observation can seed the missing baseline.
    const accepted = run(writer, 100);
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
    assert.equal(JSON.parse(readFileSync(state, "utf8"))[mint].usd, 100);
    assertUnlocked();
  }
});

test("AUD-174: explicit recovery of a torn baseline waits for an observation and backs up original bytes", t => {
  const { dir, state, run, backups, assertPreserved, assertUnlocked } = setup(t);
  for (const writer of ["cli", "script"] as const) {
    writeFileSync(state, torn);
    const unavailable = run(writer, null, ["--recover-baseline"]);
    assert.match(unavailable.stderr, /baseline unreadable/);
    assert.doesNotMatch(unavailable.stdout, /state written/);
    assertPreserved(torn);

    const recovered = run(writer, 50, ["--recover-baseline"]);
    assert.equal(recovered.status, 0, recovered.stdout + recovered.stderr);
    assert.match(recovered.stderr, /baseline unreadable/);
    assert.match(recovered.stderr, /original baseline preserved/);
    assert.doesNotMatch(recovered.stdout, /ALERT|liquidity fell/);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
      [mint]: { usd: 50, observedAt: 2, peakUsd: 50 },
    });
    const saved = backups();
    assert.equal(saved.length, 1);
    assert.equal(readFileSync(join(dir, saved[0]!, "state.json"), "utf8"), torn);
    assertUnlocked();
    rmSync(join(dir, saved[0]!), { recursive: true });
  }
});

test("AUD-174: explicit recovery salvages valid rows and preserves every prior backup", t => {
  const { dir, state, run, backups, assertUnlocked } = setup(t);
  let count = 0;
  for (const writer of ["cli", "script"] as const) {
    writeFileSync(state, mixed);
    const result = run(writer, 50, ["--recover-baseline"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /baseline unreadable.*1 invalid state entr/);
    assert.match(result.stdout, /liquidity fell/);
    assert.deepEqual(JSON.parse(readFileSync(state, "utf8")), {
      [mint]: { usd: 50, observedAt: 2, peakUsd: 100, lastAlertAt: 2 },
    });
    const saved = backups();
    assert.equal(saved.length, ++count);
    for (const name of saved) assert.equal(readFileSync(join(dir, name, "state.json"), "utf8"), mixed);
    assertUnlocked();
  }
});

test("AUD-174: explicit recovery obeys existing writer ownership", t => {
  const { state, run, backups } = setup(t);
  writeFileSync(state, torn);
  mkdirSync(state + ".lock");
  for (const writer of ["cli", "script"] as const) {
    const result = run(writer, 50, ["--recover-baseline"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /liquidity state is locked/);
    assert.equal(readFileSync(state, "utf8"), torn);
    assert.equal(existsSync(state + ".lock"), true);
    assert.deepEqual(backups(), []);
  }
});

test("AUD-174: recovery never replaces a non-regular state path", t => {
  const { state, run, backups, assertUnlocked } = setup(t);
  mkdirSync(state);
  const child = join(state, "keep.synthetic.json");
  const bytes = JSON.stringify({ synthetic: true });
  writeFileSync(child, bytes);
  for (const writer of ["cli", "script"] as const) {
    const result = run(writer, 50, ["--recover-baseline"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /baseline unreadable/);
    assert.equal(readFileSync(child, "utf8"), bytes);
    assert.deepEqual(backups(), []);
    assertUnlocked();
  }
});

test("AUD-174: a failed provider round cannot create a missing baseline", t => {
  const { state, run, assertUnlocked } = setup(t);
  // Invalid liquidity is not a usable observation.
  for (const writer of ["cli", "script"] as const) {
    const result = run(writer, -1);
    assert.notEqual(result.status, null);
    assert.doesNotMatch(result.stdout, /state written/);
    assert.equal(existsSync(state), false);
    assertUnlocked();
  }
});

test("AUD-174: ambiguous CLI recovery flags cannot authorize state replacement", t => {
  const { state, run, assertPreserved } = setup(t);
  writeFileSync(state, torn);
  const result = run("cli", 50, ["--fixture", "--recover-baseline"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--fixture needs a value/);
  assertPreserved(torn);
});
