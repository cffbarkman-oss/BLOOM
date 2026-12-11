import assert from "node:assert/strict";
import test from "node:test";
import {
  CompliancePendingError, PRIVACY_STORES, PrivacyRequests, SyntheticPrivacyStore,
} from "@bark/compliance";
import { encodeBase58 } from "@bark/solana";
import { PortfolioStore, WalletTrackingStore } from "../src/index.js";
import { portfolioPrivacyPort } from "../src/portfolio-privacy.js";

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const address = wallet(7);
const mint = wallet(8);
const otherMint = wallet(9);
const quoteMint = wallet(10);
const chain = "solana-localnet" as const;
const amount = 987654321012345678901234567890n;
const close = { synthetic: true as const, chain, mint, source: "synthetic-candles",
  quoteMint, quoteDecimals: 6, closedAt: 120 };

function setup() {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address, label: "Alice watch" }, 60, "alice-add")!;
  const foreign = tracking.add("bob", { address, label: "Bob watch" }, 60, "bob-add")!;
  const portfolio = new PortfolioStore({ tracking, quoteMint, quoteDecimals: 6, staleSeconds: 100 });
  portfolio.observeBalance({ synthetic: true, chain, address, mint, decimals: 6,
    amountBaseUnits: amount, source: "synthetic-balances", observedAt: 90 });
  portfolio.observeBalance({ synthetic: true, chain, address, mint: otherMint, decimals: 9,
    amountBaseUnits: 400n, source: "synthetic-balances", observedAt: 100 });
  portfolio.observePrice({ synthetic: true, chain, mint, decimals: 6, quoteMint, quoteDecimals: 6,
    observedAt: close.closedAt, source: close.source, numerator: 2n, denominator: 1n, candleClosed: true });
  portfolio.recordClose("alice", own.id, close);
  portfolio.recordClose("bob", foreign.id, close);
  return { portfolio, tracking, own, foreign };
}

test("portfolio export flattens owned indicative snapshots; foreign generations stay private", () => {
  const { portfolio, own, foreign, tracking } = setup();
  const port = portfolioPrivacyPort(portfolio);
  const rows = port.exportRows("alice");
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.fields.every(field => field.subject === "alice" && field.disclosure === "subject-only")));
  const flattened = rows.map(row => Object.fromEntries(row.fields.map(field => [field.name, field.value])));
  assert.ok(flattened.every(row => row.synthetic === true && row.indicative === true && row.trackingId === own.id));
  assert.equal(flattened.find(row => row.record === "snapshot")?.excludedCount, 1);
  const priced = flattened.find(row => row.mint === mint);
  assert.equal(priced?.amountBaseUnits, amount.toString());
  assert.equal(priced?.priceSource, close.source);
  assert.equal(priced?.priceObservedAt, close.closedAt);
  assert.equal(priced?.priceStale, false);
  assert.equal(priced?.priceNumerator, "2");
  assert.equal(priced?.priceDenominator, "1");
  assert.equal(priced?.quoteMint, quoteMint);
  assert.equal(priced?.quoteDecimals, 6);
  assert.equal(priced?.asOf, close.closedAt);
  const unpriced = flattened.find(row => row.mint === otherMint);
  assert.equal(unpriced?.price, "unknown");
  assert.equal(unpriced?.valueBaseUnits, "unknown");
  assert.ok(!Object.hasOwn(unpriced ?? {}, "priceObservedAt"));
  assert.ok(!JSON.stringify(rows).includes(foreign.id));
  assert.deepEqual(port.exportRows("unrelated-owner"), []);
  assert.throws(() => port.exportRows("alice\n"));
  assert.equal(tracking.remove("alice", own.id), true);
  assert.deepEqual(port.exportRows("alice"), []);
  const next = tracking.add("alice", { address, label: "New watch" }, 121, "new-generation")!;
  assert.notEqual(next.id, own.id);
  assert.deepEqual(port.exportRows("alice"), []);
  assert.equal(portfolio.history("alice", own.id), null);
  assert.ok(port.exportRows("bob").length > 0);
});

test("S74 export and deletion jobs target the actual portfolio history", () => {
  const { portfolio, tracking, own, foreign } = setup();
  const port = portfolioPrivacyPort(portfolio, subject =>
    subject === "alice" ? { triggerAt: 120n, hold: false } : { triggerAt: null, hold: "unknown" });
  assert.throws(() => port.purge("alice"));
  const retention = Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 60n]));
  const adapters = PRIVACY_STORES.filter(def => def.id !== "privacy-requests" && def.id !== port.id)
    .map(def => new SyntheticPrivacyStore(def.id));
  const job = new PrivacyRequests({ synthetic: true, adapters: [port, ...adapters], retention });
  const request = job.create("alice", "export", 130n);
  assert.equal(job.run(request.id, 130n)?.status, "complete");
  const bundle = job.bundle("alice", request.id, 130n);
  const rows = bundle?.stores.find(store => store.storeId === port.id)?.rows;
  assert.ok(rows?.some(row => row.record === "snapshot" && row.trackingId === own.id && row.indicative === true));
  assert.ok(rows?.some(row => row.record === "holding" && row.amountBaseUnits === amount.toString()));
  assert.ok(!JSON.stringify(bundle).includes(foreign.id));
  assert.equal(job.bundle("bob", request.id, 130n), null);

  const deleteRequest = job.create("alice", "delete", 140n);
  assert.equal(job.run(deleteRequest.id, 140n)?.stores.find(store => store.storeId === port.id)?.reason, "retention-window");
  assert.ok(portfolio.history("alice", own.id)?.length);
  const deleted = job.run(deleteRequest.id, 180n);
  assert.equal(deleted?.status, "review-required"); // No all-store erasure claim.
  assert.equal(deleted?.stores.find(store => store.storeId === port.id)?.status, "purged");
  assert.equal(job.bundle("alice", request.id, 180n), null);
  assert.deepEqual(port.exportRows("alice"), []);
  assert.equal(portfolio.view("alice", own.id, 180), null);
  assert.equal(portfolio.history("alice", own.id), null);
  // The separate tracking store has not been purged by this adapter. A
  // current membership still does not grant access to withdrawn snapshots.
  assert.equal(tracking.get("alice", own.id), own);
  assert.equal(portfolio.recordClose("alice", own.id, close), null);
  assert.deepEqual(port.exportRows("alice"), []);
  assert.equal(portfolio.history("alice", own.id), null);
  assert.ok(portfolio.history("bob", foreign.id)?.length);
  assert.ok(portfolio.view("bob", foreign.id, 180));
});

test("unknown retention facts block purge; profile changes revoke adapter access", () => {
  const { portfolio, own, tracking } = setup();
  const port = portfolioPrivacyPort(portfolio);
  assert.deepEqual(port.retentionFacts("alice"), { triggerAt: null, hold: "unknown" });
  const job = new PrivacyRequests({ synthetic: true, adapters: [port], retention: { "retention.wallet-portfolio.seconds": 1n } });
  const request = job.create("alice", "delete", 180n);
  assert.equal(job.run(request.id, 180n)?.stores.find(store => store.storeId === port.id)?.reason, "hold-unknown");
  assert.ok(portfolio.history("alice", own.id)?.length);
  const original = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["production", "devnet", "localnet", "simulation"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => portfolioPrivacyPort(portfolio), CompliancePendingError);
      assert.throws(() => port.exportRows("alice"), CompliancePendingError);
      assert.throws(() => port.retentionFacts("alice"), CompliancePendingError);
      assert.throws(() => port.tombstone("alice"), CompliancePendingError);
      assert.throws(() => port.purge("alice"), CompliancePendingError);
      assert.throws(() => tracking.remove("alice", own.id), CompliancePendingError);
    }
  } finally {
    if (original === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = original;
  }
  assert.ok(portfolio.history("alice", own.id)?.length);
  assert.equal(tracking.get("alice", own.id), own);
});

test("retiring a tracking generation releases snapshot capacity immediately", () => {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const records = ["alice", "bob", "carol"].map(userId =>
    tracking.add(userId, { address, label: "Watch" }, 60, userId)!);
  const portfolio = new PortfolioStore({ tracking, quoteMint, quoteDecimals: 6, staleSeconds: 100, maxEntries: 2 });
  portfolio.observeBalance({ synthetic: true, chain, address, mint, decimals: 6,
    amountBaseUnits: 1n, source: "synthetic-balances", observedAt: 90 });
  portfolio.observePrice({ synthetic: true, chain, mint, decimals: 6, quoteMint, quoteDecimals: 6,
    observedAt: close.closedAt, source: close.source, numerator: 2n, denominator: 1n, candleClosed: true });
  assert.ok(portfolio.recordClose("alice", records[0]!.id, close));
  assert.ok(portfolio.recordClose("bob", records[1]!.id, close));
  assert.throws(() => portfolio.recordClose("carol", records[2]!.id, close), /capacity/);
  assert.equal(tracking.remove("alice", records[0]!.id), true);
  // Carol's write cannot prune Alice's old records by scanning her membership.
  assert.ok(portfolio.recordClose("carol", records[2]!.id, close));
  assert.equal(portfolio.recordClose("alice", records[0]!.id, close), null);
  assert.deepEqual(portfolioPrivacyPort(portfolio).exportRows("alice"), []);
  assert.ok(portfolio.history("bob", records[1]!.id)?.length);
});

test("synthetic retirement listener is bounded, deduplicated and fails closed", () => {
  const tracking = new WalletTrackingStore({ enabled: true, chain });
  const own = tracking.add("alice", { address, label: "Watch" }, 60, "watch")!;
  let calls = 0;
  const listener = (userId: string, trackingId: string) => {
    assert.equal(userId, "alice");
    assert.equal(trackingId, own.id);
    calls++;
  };
  tracking.onRemove(listener);
  tracking.onRemove(listener);
  for (let i = 0; i < 14; i++) tracking.onRemove(() => {});
  tracking.onRemove(() => { throw new Error("test retirement unavailable"); });
  assert.throws(() => tracking.onRemove(() => {}), /capacity/);
  assert.equal(tracking.remove("bob", own.id), false);
  assert.equal(calls, 0);
  assert.throws(() => tracking.remove("alice", own.id), /retirement unavailable/);
  assert.equal(calls, 1);
  assert.equal(tracking.get("alice", own.id), own);
});
