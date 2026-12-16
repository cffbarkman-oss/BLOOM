import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateEvent } from "@bark/stream";
import { indexTransactions, type DecodedTrade, type IndexerOptions, type RpcTransaction, type TradeDecoder } from "../src/indexer.js";

const observation: RpcTransaction & { synthetic: true } = {
  synthetic: true,
  signature: "synthetic-observation",
  slot: 42,
  transactionIndex: 0,
  blockTime: 1_700_000_000,
  transaction: { message: { accountKeys: ["synthetic-mint"] } },
  meta: { err: null, logMessages: [] },
};

describe("synthetic indexer decoder contract", () => {
  it("passes a complete observation to the injected decoder and preserves its result", () => {
    const decode: TradeDecoder = (tx) => {
      assert.deepEqual(tx, observation);
      return {
        version: "0",
        trades: [{ mint: "synthetic-mint", baseSize: 1n, quoteMint: "unknown", price: null }],
      };
    };
    const { events, stats } = indexTransactions([observation], { source: "pumpfun", decode });
    assert.equal(events.length, 1);
    assert.deepEqual(validateEvent(events[0]), []);
    assert.equal(events[0].signature, observation.signature);
    assert.equal(events[0].transactionIndex, 0);
    assert.equal(events[0].blockTime, observation.blockTime);
    // Source comes from the caller; this indexer does not inspect program identity.
    assert.equal(events[0].source, "pumpfun");
    assert.deepEqual(events[0].payload, { baseSize: 1n, price: null, quoteMint: "unknown" });
    assert.deepEqual(stats.versions, { "0": 1 });
    assert.equal(stats.unverifiedMint, 0);
  });

  it("reports the missing observation time without calling the decoder or inventing an event", () => {
    const unavailable = { ...observation, blockTime: null };
    const reported: RpcTransaction[] = [];
    const { events, stats } = indexTransactions([unavailable], {
      source: "pumpfun",
      decode: () => assert.fail("unavailable time must not reach the decoder"),
      onUnclassified: (tx) => reported.push(tx),
    });
    assert.deepEqual(events, []);
    assert.equal(stats.failed, 0);
    assert.equal(stats.unclassified, 1);
    assert.deepEqual(stats.unclassifiedReasons, { "missing-block-time": 1 });
    assert.deepEqual(reported, [unavailable]);
  });

  it("keeps missing metadata, failed transactions, and absent decoder evidence distinct", () => {
    const withoutMetadata = { ...observation, signature: "synthetic-missing-meta", meta: null };
    const failed = { ...observation, signature: "synthetic-reverted", meta: { err: "reverted" } };
    const withoutLogs = { ...observation, signature: "synthetic-missing-logs", meta: { err: null, logMessages: null } };
    const emptyLogs = { ...observation, signature: "synthetic-empty-logs" };
    const called: string[] = [];
    const reported: string[] = [];
    const { events, stats } = indexTransactions([withoutMetadata, failed, withoutLogs, emptyLogs], {
      source: "pumpfun",
      decode: (tx) => {
        called.push(tx.signature);
        // A typed callback supplies its own classification; the indexer does not parse logs.
        return tx.meta?.logMessages === null ? { trades: [], reason: "missing-logs" } : null;
      },
      onUnclassified: (tx) => reported.push(tx.signature),
    });
    assert.deepEqual(events, []);
    assert.equal(stats.failed, 1);
    assert.equal(stats.unclassified, 3);
    assert.deepEqual(stats.unclassifiedReasons, {
      "missing-metadata": 1,
      "missing-logs": 1,
      unreported: 1,
    });
    assert.deepEqual(called, [withoutLogs.signature, emptyLogs.signature]);
    assert.deepEqual(reported, [withoutMetadata.signature, withoutLogs.signature, emptyLogs.signature]);
  });
});

// Owner pick A8 (8 Dec 2026) and 6 Dec 2026 #4. The decoders below are synthetic stand-ins shaped like
// the pump.fun and PumpSwap transaction decoders: trades carry the layout flag, and the outcome counts
// every extended-unknown event the decoder saw.
describe("synthetic indexer layout drift on the read path", () => {
  type Paused = NonNullable<IndexerOptions["pausedVenues"]>;
  const SOL = "So11111111111111111111111111111111111111112";
  const at = (signature: string, slot: number): RpcTransaction => ({ ...observation, signature, slot });
  const trade = (side: "buy" | "sell", drifted: boolean): DecodedTrade => ({
    mint: "synthetic-mint", baseSize: 10n, quoteSize: 20n, quoteMint: SOL, price: 2, side,
    ...(drifted ? { layout: "extended-unknown" as const } : {}),
  });
  const decode: TradeDecoder = tx => tx.signature.startsWith("drift")
    ? { trades: [trade("sell", true), trade("buy", true)], extendedUnknown: { events: 2 } }
    : { trades: [trade("buy", false)] };
  const layoutOf = (payload: unknown) => (payload as { layout?: string }).layout;
  const pauseAt = (signature: string, slot: number) => ({
    state: "unavailable",
    reason: "venue-program-changed",
    message: "unavailable: venue program changed",
    evidence: { kind: "transaction", signature, slot },
  });

  it("counts an extended-unknown sell and buy and keeps them indexed and flagged off mainnet", () => {
    for (const network of ["devnet", "localnet", "synthetic"] as const) {
      const pausedVenues: Paused = {};
      const { events, stats, venue } = indexTransactions([at("known", 1), at("drift", 2)],
        { source: "pumpfun", decode, network, pausedVenues });
      assert.equal(events.length, 3);
      assert.deepEqual(events.map(event => layoutOf(event.payload)), [undefined, "extended-unknown", "extended-unknown"]);
      assert.deepEqual(events.map(event => (event.payload as { side?: string }).side), ["buy", "sell", "buy"]);
      assert.deepEqual(stats.extendedUnknown, { pumpfun: { events: 2, accounts: 0 } });
      assert.equal(stats.indexed, 2);
      assert.deepEqual(venue, { state: "observed" });
      assert.deepEqual(pausedVenues, {});
    }
  });

  it("on mainnet an unknown layout pauses the venue and none of its trades is indexed or priced", () => {
    const pausedVenues: Paused = {};
    const reported: string[] = [];
    const { events, stats, venue } = indexTransactions([at("known", 1), at("drift", 2)], {
      source: "pumpfun", decode, network: "mainnet", pausedVenues,
      onUnclassified: tx => reported.push(tx.signature),
    });
    assert.deepEqual(events, []);
    assert.equal(stats.indexed, 0);
    assert.equal(stats.unclassified, 2);
    assert.deepEqual(stats.unclassifiedReasons, { "venue-program-changed": 2 });
    assert.deepEqual(stats.extendedUnknown, { pumpfun: { events: 2, accounts: 0 } });
    assert.deepEqual(venue, pauseAt("drift", 2));
    assert.deepEqual(pausedVenues, { pumpfun: pauseAt("drift", 2) });
    assert.deepEqual(reported, ["known", "drift"]);
  });

  it("keeps the pause for later batches of the process while another venue keeps indexing", () => {
    const pausedVenues: Paused = {};
    indexTransactions([at("drift", 2)], { source: "pumpfun", decode, network: "mainnet", pausedVenues });
    const later = indexTransactions([at("known-later", 3)], { source: "pumpfun", decode, network: "mainnet", pausedVenues });
    assert.deepEqual(later.events, []);
    assert.deepEqual(later.stats.unclassifiedReasons, { "venue-program-changed": 1 });
    assert.deepEqual(later.stats.extendedUnknown, {});
    assert.deepEqual(later.venue, pauseAt("drift", 2));
    const pumpswap = indexTransactions([at("known-pumpswap", 4)], { source: "pumpswap", decode, network: "mainnet", pausedVenues });
    assert.equal(pumpswap.events.length, 1);
    assert.equal(pumpswap.events[0]?.source, "pumpswap");
    assert.deepEqual(pumpswap.venue, { state: "observed" });
    assert.deepEqual(Object.keys(pausedVenues), ["pumpfun"]);
  });

  it("counts reported accounts and events that made no trade, and pauses on them on mainnet", () => {
    const reportOnly: TradeDecoder = () => ({ trades: [], reason: "no-trade-event", extendedUnknown: { events: 1, accounts: 2 } });
    const synthetic = indexTransactions([at("create", 5)], { source: "pumpswap", decode: reportOnly, network: "synthetic" });
    assert.deepEqual(synthetic.stats.extendedUnknown, { pumpswap: { events: 1, accounts: 2 } });
    assert.deepEqual(synthetic.stats.unclassifiedReasons, { "no-trade-event": 1 });
    assert.deepEqual(synthetic.venue, { state: "observed" });
    const mainnet = indexTransactions([at("create", 5)], { source: "pumpswap", decode: reportOnly, network: "mainnet" });
    assert.deepEqual(mainnet.venue, pauseAt("create", 5));
    assert.deepEqual(mainnet.stats.extendedUnknown, { pumpswap: { events: 1, accounts: 2 } });
  });

  // T3 decision t290 (13 Dec 2026): an unstated or unknown network is never mainnet. Bark is devnet-only
  // until an audit, so such a batch gets the devnet treatment: counted and flagged, never paused.
  it("never treats an unstated network as mainnet: an unknown layout is counted and flagged, never paused", () => {
    for (const network of [{}, { network: undefined }]) {
      const pausedVenues: Paused = {};
      const { events, stats, venue } = indexTransactions([at("known", 1), at("drift", 2)],
        { source: "pumpfun", decode, pausedVenues, ...network });
      assert.equal(events.length, 3);
      assert.deepEqual(events.map(event => layoutOf(event.payload)), [undefined, "extended-unknown", "extended-unknown"]);
      assert.deepEqual(stats.extendedUnknown, { pumpfun: { events: 2, accounts: 0 } });
      assert.equal(stats.indexed, 2);
      assert.deepEqual(stats.unclassifiedReasons, {});
      assert.deepEqual(venue, { state: "observed" });
      assert.deepEqual(pausedVenues, {});
    }
    // The flags of a bare trade array count the same way.
    const bare: TradeDecoder = () => [trade("sell", true)];
    const result = indexTransactions([at("drift-bare", 6)], { source: "pumpfun", decode: bare });
    assert.equal(result.events.length, 1);
    assert.deepEqual(result.venue, { state: "observed" });
    assert.deepEqual(result.stats.extendedUnknown, { pumpfun: { events: 1, accounts: 0 } });
  });

  it("never treats an unknown network value as mainnet, including one from untyped input", () => {
    for (const value of ["testnet", "Mainnet", "MAINNET", " mainnet", "mainnet-beta", "", null, 1]) {
      const pausedVenues: Paused = {};
      const network = value as unknown as IndexerOptions["network"];
      const { events, stats, venue } = indexTransactions([at("drift", 2)], { source: "pumpfun", decode, network, pausedVenues });
      assert.equal(events.length, 2, String(value));
      assert.deepEqual(stats.extendedUnknown, { pumpfun: { events: 2, accounts: 0 } });
      assert.deepEqual(venue, { state: "observed" });
      assert.deepEqual(pausedVenues, {});
    }
  });

  it("only an explicit mainnet pauses; a later batch with no network neither adds nor applies a pause", () => {
    const pausedVenues: Paused = {};
    const mainnet = indexTransactions([at("drift", 2)], { source: "pumpfun", decode, network: "mainnet", pausedVenues });
    assert.deepEqual(mainnet.venue, pauseAt("drift", 2));
    assert.deepEqual(pausedVenues, { pumpfun: pauseAt("drift", 2) });
    // A batch that states no network is off mainnet: it is indexed and flagged, and the pause is unchanged.
    const unstated = indexTransactions([at("drift-later", 3)], { source: "pumpfun", decode, pausedVenues });
    assert.equal(unstated.events.length, 2);
    assert.deepEqual(unstated.venue, { state: "observed" });
    assert.deepEqual(pausedVenues, { pumpfun: pauseAt("drift", 2) });
  });

  it("never renders the paused state as safe or as a zero", () => {
    const { events, venue } = indexTransactions([at("known", 1), at("drift", 2)], { source: "pumpfun", decode, network: "mainnet" });
    assert.equal(venue.state, "unavailable");
    assert.notEqual(venue.state, "unknown");
    assert.equal("price" in venue, false);
    assert.doesNotMatch(JSON.stringify(venue), /safe|price|"0"|:0[,}]/i);
    assert.equal(events.length, 0);
  });
});
