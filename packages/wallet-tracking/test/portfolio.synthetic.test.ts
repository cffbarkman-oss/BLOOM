import assert from "node:assert/strict";
import test from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { encodeBase58 } from "@bark/solana";
import { PortfolioStore, type PortfolioBalanceObservation, type PortfolioTransferObservation,
  type PortfolioPriceObservation, type PortfolioCandleClose } from "../src/portfolio.js";
import { WalletTrackingStore } from "../src/store.js";

const publicAddress = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = publicAddress(7), OTHER = publicAddress(8), A = publicAddress(10),
  B = publicAddress(11), C = publicAddress(12), QUOTE = publicAddress(13);
const local = { synthetic: true, chain: "solana-localnet" } as const;
const balance = (mint: string, amountBaseUnits: bigint | "unknown", decimals: number | "unknown", observedAt = 60): PortfolioBalanceObservation =>
  ({ ...local, address: ADDRESS, mint, amountBaseUnits, decimals, observedAt, source: "balance-source" });
const transfer = (mint: string, deltaBaseUnits: bigint, from: number, observedAt: number, complete: boolean): PortfolioTransferObservation =>
  ({ ...local, address: ADDRESS, mint, deltaBaseUnits, decimals: 2, from, observedAt, complete, source: "transfer-source" });
const price = (mint: string, numerator: bigint | "unknown", denominator: bigint | "unknown", observedAt = 120): PortfolioPriceObservation =>
  ({ ...local, mint, decimals: 2, quoteMint: QUOTE, quoteDecimals: 6, numerator, denominator,
    observedAt, source: "candle-source", candleClosed: true }) as PortfolioPriceObservation;
const close = (closedAt: number, mint = A): PortfolioCandleClose =>
  ({ ...local, mint, quoteMint: QUOTE, quoteDecimals: 6, source: "candle-source", closedAt });
function setup(maxEntries?: number) {
  const tracking = new WalletTrackingStore({ enabled: true });
  const a = tracking.add("alice", { address: ADDRESS, label: "Synthetic A" }, 1, "first")!;
  const b = tracking.add("bob", { address: ADDRESS, label: "Synthetic B" }, 1, "first")!;
  const p = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60, maxEntries });
  const view = (now = 120) => p.view("alice", a.id, now)!;
  return { p, a, b, tracking, view };
}

test("portfolio: unknown mint precision and absent price remain visible and excluded", () => {
  const { p, view } = setup();
  assert.deepEqual(view(), {
    ...local, indicative: true, trackingId: view().trackingId, address: ADDRESS, asOf: 120,
    coverage: "unknown", holdings: [], quoteMint: QUOTE, quoteDecimals: 6, totalValueBaseUnits: "unknown", excludedCount: 0,
    freshness: { level: "unknown", reasons: ["coverage-unknown"], asOf: 120, maxAgeSeconds: 60 }, conflicts: [],
  });
  p.observeBalance(balance(A, 100n, 2));
  p.observeBalance(balance(B, 500n, "unknown"));
  p.observeBalance(balance(C, "unknown", 2));
  p.observePrice(price(B, 100n, 1n)); // No holding precision; do not infer it from a mark.
  assert.equal(view().coverage, "partial");
  assert.equal(view().holdings.length, 3);
  const [a, b, c] = [A, B, C].map(m => view().holdings.find(h => h.mint === m)!);
  assert.equal(a!.amountBaseUnits, "100");
  assert.equal(b!.decimals, "unknown");
  assert.equal(c!.amountBaseUnits, "unknown");
  for (const holding of [a, b, c]) {
    assert.equal(holding!.synthetic, true);
    assert.equal(holding!.indicative, true);
    assert.equal(holding!.price, "unknown");
    assert.equal(holding!.valueBaseUnits, "unknown");
  }
  assert.equal(view().totalValueBaseUnits, "unknown");
  assert.equal(view().excludedCount, 3);
});

test("portfolio: contiguous transfers extend a balance but missing intervals do not", () => {
  const { p, view } = setup();
  p.observeBalance(balance(A, 200n, 2));
  p.observeTransfer(transfer(A, 50n, 60, 70, true));
  p.observeTransfer(transfer(B, 20n, 60, 70, true)); // No balance anchor.
  p.observeTransfer(transfer(A, -25n, 70, 80, true));
  p.observeTransfer(transfer(A, 5n, 80, 90, false));
  const holding = (mint: string, now: number) => view(now).holdings.find(h => h.mint === mint)!;
  assert.equal(holding(A, 80).amountBaseUnits, "225");
  assert.equal(holding(A, 80).source, "transfer-source");
  assert.equal(holding(B, 80).amountBaseUnits, "unknown");
  assert.equal(holding(A, 90).amountBaseUnits, "unknown");
  p.observeBalance(balance(A, 100n, 2, 100));
  p.observeTransfer(transfer(A, 25n, 105, 110, true)); // Gap after anchor.
  assert.equal(holding(A, 110).amountBaseUnits, "unknown");
  p.observeBalance(balance(A, 1n, 2, 111));
  p.observeTransfer(transfer(A, -2n, 111, 120, true)); // Negative inferred amount is contradictory.
  assert.equal(holding(A, 120).amountBaseUnits, "unknown");
  assert.equal(view(59).coverage, "unknown");
});

test("portfolio: bigint valuation scales the base precision in quote units", () => {
  const { p, view } = setup();
  const large = 900719925474099312345678901234567891n;
  p.observeBalance(balance(A, large, 2));
  p.observeBalance(balance(B, 20n, 2));
  p.observeBalance(balance(C, 123n, 2));
  p.observePrice(price(A, 12_345_678n, 3n));
  p.observePrice(price(B, 100n, 1n));
  const snapshot = view();
  const a = snapshot.holdings.find(h => h.mint === A)!;
  const b = snapshot.holdings.find(h => h.mint === B)!;
  const c = snapshot.holdings.find(h => h.mint === C)!;
  assert.equal(a.amountBaseUnits, large.toString());
  assert.deepEqual(a.price, { synthetic: true, indicative: true, observedAt: 120, source: "candle-source",
    stale: false, numerator: "12345678", denominator: "3" });
  assert.equal(a.valueBaseUnits, (large * 12_345_678n / 300n).toString());
  assert.equal(b.valueBaseUnits, "20");
  assert.equal(c.price, "unknown");
  assert.equal(snapshot.totalValueBaseUnits, (large * 12_345_678n / 300n + 20n).toString());
  assert.equal(snapshot.excludedCount, 1);
  assert.doesNotThrow(() => JSON.stringify(snapshot));
});

test("portfolio: stale marks keep provenance but no stale contribution", () => {
  const { p, view } = setup();
  for (const at of [60, 150]) p.observeBalance(balance(A, 100n, 2, at)); // The amount is never the old part here.
  p.observePrice(price(A, 1000n, 1n));
  assert.equal(view(119).holdings[0]!.price, "unknown");
  assert.equal(view(180).totalValueBaseUnits, "1000");
  const stale = view(181);
  assert.equal(stale.holdings[0]!.valueBaseUnits, "unknown");
  assert.deepEqual(stale.holdings[0]!.price, { synthetic: true, indicative: true, observedAt: 120,
    source: "candle-source", stale: true, numerator: "1000", denominator: "1" });
  assert.equal(stale.totalValueBaseUnits, "unknown");
  assert.equal(stale.excludedCount, 1);
  p.observePrice(price(A, "unknown", "unknown", 150));
  assert.equal(view(160).holdings[0]!.price, "unknown"); // Explicit unknown candle supersedes the prior mark.
  p.observePrice({ ...price(A, 123n, 1n, 170), decimals: 3 });
  assert.equal(view(180).holdings[0]!.price, "unknown");
});

test("portfolio: observed zero is distinct from an unknown value", () => {
  const { p, view } = setup();
  p.observeBalance(balance(A, 0n, 2));
  assert.equal(view().holdings[0]!.amountBaseUnits, "0");
  assert.equal(view().totalValueBaseUnits, "unknown"); // Zero balance does not manufacture a mark.
  p.observePrice(price(A, 99n, 1n));
  assert.equal(view().holdings[0]!.valueBaseUnits, "0");
  assert.equal(view().totalValueBaseUnits, "0");
  assert.equal(view().excludedCount, 0);
});

test("portfolio: candle snapshots are immutable, exact-close and generation scoped", () => {
  const { p, a, b, tracking, view } = setup();
  p.observeBalance(balance(A, 100n, 2));
  p.observePrice(price(A, 1n, 1n));
  p.observePrice(price(A, 3n, 1n, 180));
  p.observeBalance(balance(A, 200n, 2, 160));
  assert.throws(() => p.recordClose("alice", a.id, close(121)));
  const first = p.recordClose("alice", a.id, close(120))!;
  assert.equal(first.asOf, 120);
  assert.equal(first.totalValueBaseUnits, "1");
  assert.equal(view(180).totalValueBaseUnits, "6");
  p.observeBalance(balance(A, 500n, 2, 110)); // Late source fact does not rewrite an earlier saved snapshot.
  assert.deepEqual(p.recordClose("alice", a.id, close(120)), first);
  assert.throws(() => { (first.holdings[0] as { amountBaseUnits: string }).amountBaseUnits = "999"; }, TypeError);
  const second = p.recordClose("alice", a.id, close(180))!;
  assert.equal(second.totalValueBaseUnits, "6");
  assert.deepEqual(p.history("alice", a.id), [first, second]);
  assert.deepEqual(p.history("bob", b.id), []);
  assert.equal(p.history("bob", a.id), null);
  assert.equal(p.view("bob", a.id, 180), null);
  assert.equal(p.recordClose("bob", a.id, close(180)), null);
  assert.equal(tracking.remove("alice", a.id), true);
  assert.equal(p.history("alice", a.id), null);
  const replacement = tracking.add("alice", { address: ADDRESS, label: "New" }, 190, "new")!;
  assert.deepEqual(p.history("alice", replacement.id), []);
  assert.throws(() => p.recordClose("alice", replacement.id, close(180)));
  p.observePrice(price(A, "unknown", "unknown", 240));
  assert.equal(p.recordClose("alice", replacement.id, close(240))!.totalValueBaseUnits, "unknown");
});

test("portfolio: evidence rejects wrong chain, denomination, conflicts and overcapacity", () => {
  const { p, view } = setup(2);
  const first = balance(A, 100n, 2);
  for (const invalid of [
    { ...first, synthetic: false }, { ...first, chain: "solana-devnet" }, { ...first, mint: "not-a-mint" },
    { ...first, observedAt: NaN }, { ...first, source: " " }, { ...first, source: "valid-looking\n" }, { ...first, amountBaseUnits: -1n },
    { ...first, decimals: 256 }, { ...first, amountBaseUnits: 10n ** 129n },
  ]) assert.throws(() => p.observeBalance(invalid as PortfolioBalanceObservation));
  p.observeBalance(first);
  p.observeBalance(first);
  assert.throws(() => p.observeBalance({ ...first, amountBaseUnits: 101n }));
  assert.throws(() => p.observeBalance({ ...first, observedAt: 61, decimals: 3 }));
  assert.throws(() => p.observePrice({ ...price(A, 1n, 1n), quoteMint: OTHER }));
  assert.throws(() => p.observePrice({ ...price(A, 1n, 1n), quoteDecimals: 9 }));
  assert.throws(() => p.observePrice(price(A, 1n, 0n)));
  p.observePrice(price(A, 7n, 1n));
  assert.throws(() => p.observeBalance(balance(B, 5n, 1)));
  assert.deepEqual([view().totalValueBaseUnits, view().holdings.length], ["unknown", 1]);
  assert.deepEqual(view().conflicts.map(conflict => conflict.fact), ["amount", "decimals"]); // Neither first claim wins.
  assert.throws(() => p.privacyTrackingIds("alice\n"));
});

test("portfolio: non-test profiles refuse synthetic history and valuation", () => {
  const old = process.env.BARK_FRONTIER_PROFILE;
  const { p, a, tracking } = setup();
  p.observePrice(price(A, 1n, 1n));
  p.recordClose("alice", a.id, close(120));
  try {
    process.env.BARK_FRONTIER_PROFILE = "production";
    assert.throws(() => setup(), CompliancePendingError);
    assert.throws(() => p.view("alice", a.id, 120), CompliancePendingError);
    assert.throws(() => p.history("alice", a.id), CompliancePendingError);
    assert.throws(() => p.observeBalance(balance(A, 1n, 2)), CompliancePendingError);
    assert.throws(() => p.observePrice(price(A, 1n, 1n)), CompliancePendingError);
    assert.throws(() => p.observeTransfer(transfer(A, 1n, 60, 70, true)), CompliancePendingError);
    assert.throws(() => p.recordClose("alice", a.id, close(120)), CompliancePendingError);
    assert.throws(() => p.privacyTrackingIds("alice"), CompliancePendingError);
    assert.throws(() => p.tombstoneSubject("alice"), CompliancePendingError);
    assert.throws(() => p.purgeSubject("alice"), CompliancePendingError);
    assert.throws(() => tracking.remove("alice", a.id), CompliancePendingError);
  } finally {
    if (old === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = old;
  }
  assert.equal(p.history("alice", a.id)?.length, 1);
});

test("portfolio: a stale balance at a fresh price has no value and is excluded", () => {
  const { p, view } = setup();
  p.observeBalance(balance(A, 100n, 2));
  p.observeBalance(balance(B, 20n, 2, 61));
  for (const mint of [A, B]) p.observePrice(price(mint, 1000n, 1n));
  const read = (now: number) => {
    const { holdings, totalValueBaseUnits, excludedCount, freshness } = view(now);
    return { values: [A, B].map(mint => holdings.find(holding => holding.mint === mint)!.valueBaseUnits),
      totalValueBaseUnits, excludedCount, level: freshness.level, reasons: freshness.reasons };
  };
  assert.deepEqual(read(121), { values: ["unknown", "200"], totalValueBaseUnits: "200", excludedCount: 1,
    level: "stale", reasons: ["stale-amount"] });
  // The old amount and the fresh price stay visible. Only what was made of the two is gone.
  const { amountBaseUnits, observedAt, price: mark } = view(121).holdings.find(({ mint }) => mint === A)!;
  assert.deepEqual([amountBaseUnits, observedAt, mark], ["100", 60, { synthetic: true, indicative: true, source: "candle-source",
    observedAt: 120, stale: false, numerator: "1000", denominator: "1" }]);
  // With no holding left to value, the total is unknown and not zero.
  assert.deepEqual(read(122), { values: ["unknown", "unknown"], totalValueBaseUnits: "unknown", excludedCount: 2,
    level: "stale", reasons: ["stale-amount"] });
  // A balance that arrives late, but is still too old, does not help. A newer one does.
  p.observeBalance(balance(A, 300n, 2, 61));
  assert.deepEqual(read(122).values, ["unknown", "unknown"]);
  p.observeBalance(balance(A, 300n, 2, 62));
  assert.deepEqual(read(122), { values: ["3000", "unknown"], totalValueBaseUnits: "3000", excludedCount: 1,
    level: "stale", reasons: ["stale-amount"] });
});

test("portfolio: a balance exactly at the limit is valued, one second later it is not", () => {
  for (const [amount, value] of [[100n, "1000"], [0n, "0"], [2n ** 64n - 1n, "184467440737095516150"]] as const) {
    const { p, view } = setup();
    p.observeBalance(balance(A, amount, 2));
    for (const at of [120, 121]) p.observePrice(price(A, 1000n, 1n, at));
    const seen = [120, 121].map(view);
    assert.deepEqual(seen.map(({ holdings, totalValueBaseUnits, excludedCount, freshness }) =>
      [holdings[0]!.valueBaseUnits, totalValueBaseUnits, excludedCount, freshness.level]),
    [[value, value, 0, "current"], ["unknown", "unknown", 1, "stale"]]);
  }
});

test("portfolio: the age of an amount counts from the last transfer that extends it", () => {
  const { p, view } = setup();
  p.observeBalance(balance(A, 200n, 2));
  p.observeTransfer(transfer(A, 50n, 60, 100, true));
  p.observePrice(price(A, 100n, 1n));
  const value = (now: number) => view(now).holdings[0]!.valueBaseUnits;
  assert.deepEqual([121, 160, 161].map(value), ["250", "250", "unknown"]);
  // An incomplete transfer is newer evidence, but it does not say how much is left there.
  p.observeTransfer(transfer(A, 1n, 100, 110, false));
  assert.deepEqual([value(121), view(121).freshness.reasons], ["unknown", ["amount-unknown"]]);
});

test("portfolio: a recorded close leaves out a balance that was stale at the close", () => {
  const { p, a } = setup();
  p.observeBalance(balance(A, 100n, 2));
  for (const at of [120, 121]) p.observePrice(price(A, 1000n, 1n, at));
  const fresh = p.recordClose("alice", a.id, close(120))!;
  const stale = p.recordClose("alice", a.id, close(121))!;
  assert.deepEqual([fresh.totalValueBaseUnits, fresh.excludedCount], ["1000", 0]);
  assert.deepEqual([stale.totalValueBaseUnits, stale.excludedCount, stale.holdings[0]!.amountBaseUnits], ["unknown", 1, "100"]);
  // A balance that comes later does not rewrite the record.
  p.observeBalance(balance(A, 100n, 2, 121));
  assert.equal(p.recordClose("alice", a.id, close(121)), stale);
  assert.deepEqual(p.history("alice", a.id), [fresh, stale]);
});

test.todo("TODO(frontier: F14): real-purpose portfolio scope and retention await Q05/Q14 and Q08 durability");
