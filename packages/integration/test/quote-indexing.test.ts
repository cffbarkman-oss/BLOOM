import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildCandles } from "@bark/chart";
import { FileEventStore, runOnce } from "@bark/runner";
import { tradesFromEvents, type EventEnvelope, type TradePayload } from "@bark/stream";

test("a token-quoted trade retains its denomination through indexing, storage and charting", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-quote-indexing-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.jsonl");
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const quoteMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const payload = { price: 2, baseSize: 100n, quoteSize: 200n, quoteMint };
  const blockTime = 1_700_000_040;
  const indexed = runOnce(new FileEventStore(path), [{
    signature: "quote-trade",
    slot: 100,
    blockTime,
    transaction: { message: { accountKeys: [mint] } },
    meta: { err: null },
  }], "pumpfun", () => [{ mint, ...payload }]);
  assert.equal(indexed.stats.stored, 1);

  const reopened = new FileEventStore(path);
  const events = reopened.all() as EventEnvelope<TradePayload>[];
  assert.deepEqual(events[0]?.payload, payload);
  const expected = [{ timestamp: blockTime, ...payload }];
  assert.deepEqual(tradesFromEvents(events), expected);
  assert.deepEqual(reopened.tradesFor(mint), expected);
  assert.deepEqual(buildCandles(reopened.tradesFor(mint), "1m"), [{
    time: blockTime, open: 2, high: 2, low: 2, close: 2,
    volumeBase: 100n, volumeQuote: 200n, trades: 1, quoteMint,
  }]);
});
