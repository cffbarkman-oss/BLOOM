import assert from "node:assert/strict";
import { test } from "node:test";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { ListingService, MarketService } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, discover, FixtureReplaySource, projectEvents, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { PortfolioStore, WalletTrackingStore, readPortfolioCandleClose, type PortfolioCandleRequest } from "@bark/wallet-tracking";

const mint = encodeBase58(new Uint8Array(32).fill(17));
const quoteMint = encodeBase58(new Uint8Array(32).fill(19));
const otherQuote = encodeBase58(new Uint8Array(32).fill(21));
const chain = "solana-localnet";
const at = 1_800_000_000;
const synthetic = true;
const request: PortfolioCandleRequest = { synthetic, chain, mint, quoteMint, decimals: 6, quoteDecimals: 9,
  interval: "1s", closedAt: at + 2 };

function market() {
  const programId = "synthetic-portfolio-curve";
  const projectId = "synthetic-portfolio-market";
  const observedAt = new Date(at * 1000).toISOString();
  function event(slot: number, quote: string, baseSize: bigint, quoteSize: bigint,
    commitment: FixtureEvent["commitment"] = "finalized"): FixtureEvent {
    const signature = "synthetic-portfolio-trade-" + slot;
    return { synthetic, id: signature + ":0", signature, slot, index: 0, blockTime: at + slot,
      observedAt: new Date((at + slot) * 1000).toISOString(), commitment, source: "bark", kind: "trade",
      chain, projectId, mint, programId, payload: { type: "trade", baseSize, quoteSize, quoteMint: quote } };
  }
  const projection = projectEvents(new FixtureReplaySource([
    event(1, quoteMint, 9007199254740993n, 9007199254740994n),
    event(3, otherQuote, 5n, 10n),
    event(4, quoteMint, 1n, 2n, "confirmed"),
  ]), createVenueRegistry([{ programId, name: "Synthetic portfolio source", role: "curve", accounts: {} }]));
  const listings = new ListingService(new InMemoryRepository(() => observedAt));
  const service = new MarketService({ projection, discover, commitment: "finalized", tools: { evidence, createEvidenceBundle },
    listings, inputs: new Map([[projectId, { origin: { status: "observed", value: "bark-launched",
      evidence: { id: "synthetic-listing", source: "fixture", observedAt } } }]]) });
  return { service, projectId, observedAt };
}

test("portfolio candle adapter binds finalized exact ratio and explicit unknowns", () => {
  const { service, projectId, observedAt } = market();
  assert.equal(readPortfolioCandleClose(service, request, at + 2), null);
  service.review(projectId, "synthetic-reviewer", observedAt);
  const reading = readPortfolioCandleClose(service, request, at + 2)!;
  assert.equal(reading.synthetic, true);
  assert.equal(reading.indicative, true);
  assert.deepEqual(reading.close, { synthetic, chain, mint, quoteMint, quoteDecimals: 9,
    source: "market-candles-finalized:1s", closedAt: at + 2 });
  assert.equal(reading.price.observedAt, at + 2);
  assert.equal(reading.price.numerator, 9007199254740994n * 1_000_000n);
  assert.equal(reading.price.denominator, 9007199254740993n);
  for (const closedAt of [at + 3, at + 4, at + 5]) {
    const unavailable = readPortfolioCandleClose(service, { ...request, closedAt }, closedAt)!;
    assert.equal(unavailable.price.numerator, "unknown", "gap, wrong denomination and confirmed-only bucket");
    assert.equal(unavailable.price.denominator, "unknown");
    assert.equal(unavailable.close.closedAt, closedAt);
  }
  assert.equal(readPortfolioCandleClose(service, { ...request, decimals: "unknown" }, at + 2)?.price.numerator, "unknown");
  assert.equal(readPortfolioCandleClose(service, { ...request, chain: "solana-devnet" }, at + 2), null);
  assert.throws(() => readPortfolioCandleClose(service, request, at + 1), /Invalid portfolio candle close/);
  service.delist(projectId, "administrative", "synthetic-reviewer", observedAt);
  assert.equal(readPortfolioCandleClose(service, request, at + 2), null);
});

test("accepted market closes drive immutable indicative history, including gaps", () => {
  const { service, projectId, observedAt } = market();
  service.review(projectId, "synthetic-reviewer", observedAt);
  const tracking = new WalletTrackingStore({ enabled: true });
  const address = encodeBase58(new Uint8Array(32).fill(23));
  const tracked = tracking.add("synthetic-owner", { address, label: "Synthetic portfolio" }, at, "track")!;
  const portfolio = new PortfolioStore({ tracking, quoteMint, quoteDecimals: 9, staleSeconds: 60 });
  portfolio.observeBalance({ synthetic, chain, address, mint, decimals: 6,
    amountBaseUnits: 9007199254740993n, source: "synthetic-balance", observedAt: at });
  const first = readPortfolioCandleClose(service, request, at + 2)!;
  portfolio.observePrice(first.price);
  const initial = portfolio.recordClose("synthetic-owner", tracked.id, first.close)!;
  assert.equal(initial.totalValueBaseUnits, "9007199254740994");
  assert.equal(initial.excludedCount, 0);
  const gap = readPortfolioCandleClose(service, { ...request, closedAt: at + 3 }, at + 3)!;
  portfolio.observePrice(gap.price);
  const unavailable = portfolio.recordClose("synthetic-owner", tracked.id, gap.close)!;
  assert.equal(unavailable.totalValueBaseUnits, "unknown");
  assert.equal(unavailable.excludedCount, 1);
  assert.equal(unavailable.holdings[0]?.price, "unknown");
  assert.deepEqual(portfolio.history("synthetic-owner", tracked.id), [initial, unavailable]);
  assert.equal(portfolio.history("another-owner", tracked.id), null);
});
