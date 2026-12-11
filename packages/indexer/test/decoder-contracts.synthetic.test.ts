import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateEvent } from "@bark/stream";
import { indexTransactions, type RpcTransaction, type TradeDecoder } from "../src/indexer.js";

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
