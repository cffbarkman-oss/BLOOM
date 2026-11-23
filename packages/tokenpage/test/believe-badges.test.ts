import assert from "node:assert/strict";
import { test } from "node:test";
import { believeBadges } from "../src/believe-badges.js";
import type { BelieveCoinRecord } from "../src/believe-record.js";

const base: BelieveCoinRecord = {
  mint: "MintA",
  ticker: "THEDEV",
  name: "The Dev comeback",
  status: "IN_PRESALE",
  verificationStatus: "UNVERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "VycY0cF4",
  blockCreatorFees: false,
  coinHealth: "TBD",
  source: "IOS",
  totalSupply: 1_000_000_000,
  marketSummary: null,
  mintedAt: null,
  version: 4,
};

test("the observed record yields the five product badges with their source fields", () => {
  const badges = believeBadges(base);
  assert.deepEqual(badges.map((badge) => badge.id), ["presale", "unverified", "health", "source", "vanity"]);
  assert.equal(badges.find((badge) => badge.id === "health")?.field, "flags.coinHealth");
  assert.equal(badges.find((badge) => badge.id === "source")?.label, "Launched on IOS");
});

test("creator fee blocking adds a warn badge, and verified removes the unverified one", () => {
  const badges = believeBadges({ ...base, blockCreatorFees: true, verificationStatus: "VERIFIED" });
  assert.equal(badges.some((badge) => badge.id === "creator-fees-blocked"), true);
  assert.equal(badges.some((badge) => badge.id === "unverified"), false);
});

test("a sparse record produces only the badges its fields justify", () => {
  const sparse: BelieveCoinRecord = { ...base, status: "LIVE", verificationStatus: "UNKNOWN", vanityId: null, coinHealth: null, source: null };
  assert.deepEqual(believeBadges(sparse), []);
});