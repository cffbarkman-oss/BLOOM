import assert from "node:assert/strict";
import { test } from "node:test";
import { splitFee } from "../src/fees.js";
import type { LaunchConfig } from "../src/config.js";

process.env.BARK_FRONTIER_PROFILE = "test";

test("AUD-050 characterizes the residual pending the Q03 rate basis", () => {
  const fixture = { synthetic: true, profile: "test", gross: 10_000n };
  const config: LaunchConfig = {
    totalSupply: 100_000n, onCurveBps: 5000, targetLamports: 85_000_000_000n,
    protocolFeeBps: 95, creatorFeeBps: 30, referralFeeBps: 10,
    feeSchedule: { mode: "fixed", cliffBps: 135, floorBps: 135, periods: 0 },
    migration: "cpmm",
  };
  assert.deepEqual(splitFee(fixture.gross, config), {
    gross: 10_000n, protocol: 9960n, creator: 30n, referral: 10n, dust: 9865n,
  });
});

test("AUD-050 refuses non-test fee splitting before reading any amounts", () => {
  for (const profile of ["devnet", "localnet", "production"]) {
    const previous = process.env.BARK_FRONTIER_PROFILE;
    try {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => splitFee(-1n, {} as LaunchConfig), { question: "Q03", site: "launch.splitFee" });
    } finally {
      if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
      else process.env.BARK_FRONTIER_PROFILE = previous;
    }
  }
});
