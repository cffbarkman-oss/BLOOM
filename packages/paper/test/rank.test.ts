import assert from "node:assert/strict";
import test from "node:test";
import { loadPaperConfig, paperRank, PaperConfigError, PaperLedger, parsePaperConfig, UnassignedLeaderboard } from "../src/index.js";
import { ledgerFixture } from "./fixtures/ledger.synthetic.js";
import { rankFixture } from "./fixtures/rank.synthetic.js";

test("paper rank reads configured display labels with explicitly unknown thresholds and method", () => {
  const config = loadPaperConfig();
  assert.deepEqual(config.rankThresholds.map((tier) => tier.name), ["rookie", "bronze", "silver", "gold", "platinum", "diamond"]);
  assert.deepEqual(config.rankQualificationMethod, { status: "unknown" });
  for (const tier of config.rankThresholds) assert.deepEqual(tier.threshold, { status: "unknown" });
  assert.equal(parsePaperConfig(rankFixture.config).rankThresholds.length, 2);
  assert.throws(() => parsePaperConfig({ ...rankFixture.config, rankQualificationMethod: "volume" }), PaperConfigError);
  assert.throws(() => parsePaperConfig({
    ...rankFixture.config, rankThresholds: [{ name: "rookie", threshold: { status: "observed", value: "0" } }, rankFixture.config.rankThresholds[1]],
  }), PaperConfigError);
  assert.throws(() => parsePaperConfig({ ...rankFixture.config, rankThresholds: [rankFixture.config.rankThresholds[0]] }), PaperConfigError);
});

test("no paper volume, observed zero, enormous or unknown, earns live rewards, cashback or referral income", () => {
  const account = new PaperLedger(ledgerFixture.seed).createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  for (const volume of [
    { status: "observed", value: 0n }, { status: "observed", value: rankFixture.paperVolume },
    { status: "unknown" }, { status: "unavailable", reason: "history incomplete" },
  ] as const) {
    const rank = paperRank(account, volume);
    assert.deepEqual(rank.paperVolume, volume);
    assert.deepEqual(rank.rank, { status: "unknown" });
    assert.deepEqual(rank.liveEligibility, { rewards: "ineligible", cashback: "ineligible", referralIncome: "ineligible" });
    assert.deepEqual(rank.disclosure, account.disclosure);
    assert.equal(rank.mode, "paper");
  }
  assert.throws(() => paperRank(account, { status: "observed", value: -1n }), TypeError);
});

test("unassigned leaderboard is explicitly empty and disclosed", () => {
  const account = new PaperLedger(ledgerFixture.seed).createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  const result = new UnassignedLeaderboard().list(account);
  assert.deepEqual(result, {
    mode: "paper", disclosure: account.disclosure, status: "unassigned", reason: "owner-decision", rows: [],
  });
});

test("paper rank qualification method and thresholds", { todo: "TODO Q03: owner decision" });
test("public paper leaderboard and rewards rules", { todo: "TODO: owner decision, unassigned question" });
