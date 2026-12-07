// Review evidence for CLAUDE-money-curve-001 (medium).
// Owner decision 5 (Q03-B): rounding must never erode earned claims; Bark keeps a disclosed residual
// only inside its own approved allocation. These tests are EXPECTED TO FAIL at head 74c3c9a5.
// Run: node --test review-tests/money-curve/CLAUDE-money-curve-001.review.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

process.env.BARK_FRONTIER_PROFILE = "test";
const root = new URL("../../packages/", import.meta.url);
const load = (path) => import(new URL(path, root).href);

const D = 10_000n;
// Configuration A provisional sheet: service 60, creator 3, restricted support 5, pool 12 (0.80% gross).
const rows = [
  { category: "service", bps: 60n },
  { category: "creator", bps: 3n },
  { category: "restrictedSupport", bps: 5n },
  { category: "pool", bps: 12n },
];
const sheet = { synthetic: true, provisional: true, profile: "test", version: "review-001", stages: [rows] };

test("F3 waterfall: 1,000 trades of gross 1,000 must leave the creator its earned 300 units (carry or allocation)", async () => {
  const { waterfall } = await load("frontier-fees/dist/src/waterfall.js");
  let allocated = 0n;
  let exactNumerator = 0n;
  for (let i = 0; i < 1000; i++) {
    const creator = waterfall(1000n, sheet).rows.find((row) => row.category === "creator");
    allocated += creator.units;
    exactNumerator += creator.exactUnits.numerator;
  }
  const earnedWholeUnits = exactNumerator / D; // 1000 * 1000 * 3 / 10000 = 300
  assert.equal(earnedWholeUnits, 300n);
  assert.equal(allocated, earnedWholeUnits,
    "creator earned " + earnedWholeUnits + " whole units over 1,000 trades but was allocated " + allocated);
});

test("F3 waterfall: service must not be allocated more than its own exact share at the beneficiaries' expense", async () => {
  const { waterfall } = await load("frontier-fees/dist/src/waterfall.js");
  const result = waterfall(100n, sheet); // exact shares: 0.60, 0.03, 0.05, 0.12; aggregate ceil = 1
  const service = result.rows.find((row) => row.category === "service");
  const others = result.rows.filter((row) => row.category !== "service");
  const othersExact = others.reduce((sum, row) => sum + row.exactUnits.numerator, 0n); // 0.20 unit
  const othersUnits = others.reduce((sum, row) => sum + row.units, 0n);
  // Service receives 1 whole unit for a 0.60 entitlement, while 0.20 unit earned by creator, support and
  // pool is recorded nowhere. Decision 5 requires that residual to stay inside Bark's own allocation.
  assert.ok(service.units * D <= service.exactUnits.numerator || othersUnits * D >= othersExact,
    "service allocated " + service.units + " for an exact share of " + service.exactUnits.numerator + "/" + D
    + " while beneficiaries with " + othersExact + "/" + D + " earned were allocated " + othersUnits);
});

test("F1 engine: the same erosion appears in quote().fees and the quote carries no fractional witness", async () => {
  const { createTestEngine } = await load("frontier-curve/dist/src/engine.js");
  const { ExactRationalPolicy } = await load("frontier-curve/dist/src/policy.js");
  const { rational } = await load("frontier-curve/dist/src/rational.js");
  const params = {
    maxSupply: 1000000000000000n, saleInventory: 800000000000000n, netPoolTokens: 200000000000000n,
    grossPoolTokens: 200000000000000n, teamTokens: 0n, netQuoteTarget: 25000000000n,
    tokenDecimals: 6, quoteAsset: { assetId: "synthetic-quote", decimals: 6 },
    openingPrice: rational(1n, 128000n), terminalPrice: rational(1n, 8000n),
    feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 },
  };
  const engine = createTestEngine(params, ExactRationalPolicy, "bounded-exact-in");
  let state = engine.opening;
  let creator = 0n;
  let service = 0n;
  for (let i = 0; i < 1000; i++) {
    const quote = engine.quote(state, "buy", "exact-in", 1000n);
    creator += quote.fees.creator;
    service += quote.fees.service;
    state = quote.stateAfter;
  }
  assert.equal(service, 6000n); // service is whole on every trade
  assert.equal(creator, 300n, "creator earned 300 units (3 bps of 1,000,000 gross) but quote().fees credited " + creator);
});

test("legacy routePayout (no Q03 fence): protocol must not take more than its route share plus sub-unit dust it alone owns", async () => {
  const { routePayout } = await load("launch/dist/src/routes.js");
  const wallet = (address) => ({ kind: "wallet", address });
  const routes = [
    { id: "protocol", bps: 1, destination: wallet("P"), permissionless: false, bucket: "protocol" },
    { id: "creator", bps: 3333, destination: wallet("C"), permissionless: true, bucket: "creator" },
    { id: "referral", bps: 3333, destination: wallet("R"), permissionless: true, bucket: "referral" },
    { id: "holders", bps: 3333, destination: { kind: "pda", seeds: ["holders"] }, permissionless: true, bucket: "holders" },
  ];
  let protocol = 0n;
  let creator = 0n;
  for (let i = 0; i < 10_000; i++) {
    const paid = routePayout(999n, routes);
    protocol += paid.find((row) => row.id === "protocol").amount;
    creator += paid.find((row) => row.id === "creator").amount;
  }
  // Exact over 10,000 fees of 999: protocol 999 units, creator 3,329,667 units.
  assert.equal(creator, (999n * 3333n * 10_000n) / D, "creator allocation after 10,000 payouts");
  assert.equal(protocol, (999n * 1n * 10_000n) / D, "protocol allocation after 10,000 payouts");
});
