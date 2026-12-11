import assert from "node:assert/strict";
import { test } from "node:test";
import { runOptional } from "./ci-optional.mjs";

const captureEnv = {
  BARK_CAPTURE_ENABLED: "1",
  BARK_RPC_URL: "https://api.devnet.solana.com",
  BARK_CAPTURE_PROGRAM: "1".repeat(32),
  BARK_CAPTURE_SIGNATURE: "1".repeat(64),
};

test("optional capture requires explicit opt-in and pinned public input", async () => {
  let called = false;
  const unexpected = async () => { called = true; };
  for (const env of [
    {},
    { ...captureEnv, BARK_CAPTURE_ENABLED: "0" },
    { ...captureEnv, BARK_RPC_URL: "https://example.invalid" },
    { ...captureEnv, BARK_CAPTURE_PROGRAM: "../unexpected" },
    { ...captureEnv, BARK_CAPTURE_SIGNATURE: "bad input" },
    { ...captureEnv, BARK_MAINNET_READ: "1" },
  ]) {
    await assert.rejects(runOptional("capture", { env, capture: unexpected, makeDir: unexpected }));
  }
  assert.equal(called, false);
});

test("optional capture writes only to the derived devnet location", async () => {
  const calls = [];
  await runOptional("capture", {
    env: captureEnv,
    makeDir: async (...args) => calls.push(args),
    capture: async (...args) => calls.push(args),
  });
  assert.deepEqual(calls, [
    ["dist/ci-capture/devnet", { recursive: true }],
    [
      ["--cluster", "devnet", "--signature", captureEnv.BARK_CAPTURE_SIGNATURE,
        "--out", "dist/ci-capture/devnet/" + captureEnv.BARK_CAPTURE_PROGRAM + "-" + captureEnv.BARK_CAPTURE_SIGNATURE.slice(0, 12) + ".recorded.json"],
      { env: { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: "https://api.devnet.solana.com" } },
    ],
  ]);
});

test("optional localnet only probes synthetic loopback health and stops", async () => {
  const calls = [];
  const evidence = { synthetic: true, cluster: "localnet", profile: "test" };
  const start = async () => ({
    evidence,
    rpc: async (method) => { calls.push(method); return "ok"; },
    stop: async () => calls.push("stop"),
  });
  await assert.rejects(runOptional("localnet", { env: {}, start }));
  assert.deepEqual(calls, []);
  const result = await runOptional("localnet", {
    env: { BARK_LOCALNET: "1", BARK_FRONTIER_PROFILE: "test" }, start,
  });
  assert.deepEqual(result, evidence);
  assert.deepEqual(calls, ["getHealth", "stop"]);
});

test("optional localnet refuses unlabelled evidence and still stops", async () => {
  let stopped = false;
  await assert.rejects(runOptional("localnet", {
    env: { BARK_LOCALNET: "1", BARK_FRONTIER_PROFILE: "test" },
    start: async () => ({ evidence: { cluster: "localnet" }, stop: async () => { stopped = true; } }),
  }));
  assert.equal(stopped, true);
});
