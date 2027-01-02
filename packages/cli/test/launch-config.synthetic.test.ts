import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { invokeCli, spawnCli } from "./cli-invoke.js";

const NO_NETWORK = "data:text/javascript," + encodeURIComponent('globalThis.fetch = async () => { throw new Error("offline test: unexpected fetch"); };');

async function runPage(launchJson: string, json = true, spawn = false) {
  const dir = mkdtempSync(join(tmpdir(), "bark-launch-config-"));
  try {
    const storePath = join(dir, "events.synthetic.jsonl");
    const launchPath = join(dir, "launch.synthetic.json");
    writeFileSync(storePath, "");
    writeFileSync(launchPath, launchJson);
    const argv = ["page", "synthetic-mint", "--store", storePath, "--launch", launchPath, ...(json ? ["--json"] : [])];
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error("offline test: unexpected fetch"); }) as typeof fetch;
    try {
      const result = spawn
        ? spawnCli(argv, { timeout: 10_000, env: {}, execArgv: ["--import", NO_NETWORK] })
        : await invokeCli(argv, { env: {} });
      assert.ifError(result.error);
      return result;
    } finally {
      globalThis.fetch = previousFetch;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("AUD-172: launch phase preserves exact base units and rejects unsafe JSON numbers", async () => {
  const smoke = await runPage('{"synthetic":true,"targetLamports":"9007199254740993","raisedLamports":"9007199254740992"}', true, true);
  assert.equal(smoke.status, 0, smoke.stderr);
  const exact = await runPage('{"synthetic":true,"targetLamports":"9007199254740993","raisedLamports":"9007199254740992"}');
  assert.equal(exact.status, 0, exact.stderr);
  assert.equal(JSON.parse(exact.stdout).phase, "curve");

  const unsafe = await runPage('{"synthetic":true,"targetLamports":9007199254740993,"raisedLamports":"9007199254740992"}');
  assert.equal(unsafe.status, 2, unsafe.stderr);
  assert.match(unsafe.stderr, /targetLamports.*safe integer/i);
  assert.equal(unsafe.stdout, "");

  const unsafeRaised = await runPage('{"synthetic":true,"targetLamports":"9007199254740993","raisedLamports":9007199254740993}', true, true);
  assert.equal(unsafeRaised.status, 2, unsafeRaised.stderr);
  assert.match(unsafeRaised.stderr, /raisedLamports.*safe integer/i);
  assert.equal(unsafeRaised.stdout, "");
});

test("AUD-172: missing raised evidence is unavailable rather than a zero raise", async () => {
  const config = '{"synthetic":true,"targetLamports":"100"}';
  const json = await runPage(config);
  assert.equal(json.status, 0, json.stderr);
  const facts = JSON.parse(json.stdout);
  assert.equal(facts.phase, "unavailable");
  assert.ok(facts.missing.includes("launch phase"));

  const text = await runPage(config, false);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /phase\s+unavailable/);
  assert.doesNotMatch(text.stdout, /phase\s+(curve|target-reached|graduated|unknown)/);
});

test("AUD-172: malformed launch configurations are refused with a field-specific error", async () => {
  for (const [overrides, field] of [
    [{ targetLamports: undefined }, "targetLamports"],
    [{ targetLamports: "0" }, "targetLamports"],
    [{ targetLamports: true }, "targetLamports"],
    [{ targetLamports: "1.5" }, "targetLamports"],
    [{ targetLamports: "0x64" }, "targetLamports"],
    [{ targetLamports: -10 }, "targetLamports"],
    [{ raisedLamports: "-1" }, "raisedLamports"],
    [{ raisedLamports: null }, "raisedLamports"],
    [{ raisedLamports: false }, "raisedLamports"],
    [{ raisedLamports: "" }, "raisedLamports"],
    [{ raisedLamports: "2.5" }, "raisedLamports"],
    [{ reservedReleasedBps: -1 }, "reservedReleasedBps"],
    [{ reservedReleasedBps: 10_001 }, "reservedReleasedBps"],
    [{ reservedReleasedBps: 1.5 }, "reservedReleasedBps"],
    [{ reservedReleasedBps: "0" }, "reservedReleasedBps"],
  ] as const) {
    const result = await runPage(JSON.stringify(Object.assign({ synthetic: true, targetLamports: "100", raisedLamports: "10" }, overrides)));
    assert.equal(result.status, 2, JSON.stringify(overrides) + ": " + result.stderr);
    assert.match(result.stderr, new RegExp(field));
    assert.equal(result.stdout, "");
  }
});

test("AUD-172: canonical base-unit strings and safe integers retain ordinary launch phase controls", async () => {
  for (const [targetLamports, raisedLamports, reservedReleasedBps, phase] of [
    ["100", "0", 0, "curve"],
    [100, 99, 10_000, "curve"],
    [100, 100, 0, "target-reached"],
    ["9007199254740993", "9007199254740993", 0, "target-reached"],
  ] as const) {
    const result = await runPage(JSON.stringify({ synthetic: true, targetLamports, raisedLamports, reservedReleasedBps }));
    assert.equal(result.status, 0, result.stderr);
    const facts = JSON.parse(result.stdout);
    assert.equal(facts.phase, phase);
    assert.ok(!facts.missing.includes("launch phase"));
  }
});

test("AUD-172: numeric launch amounts must be integer tokens before JSON number decoding", async () => {
  const result = await runPage('{"synthetic":true,"targetLamports":100.000000000000001,"raisedLamports":"99"}');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /targetLamports.*integer/i);
  assert.equal(result.stdout, "");
});
