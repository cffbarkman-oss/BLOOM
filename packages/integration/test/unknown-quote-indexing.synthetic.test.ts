import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { indexTransactions } from "@bark/indexer";
import { toIndexableTrade, type TradeEventV2 } from "@bark/pumpfun";
import { FileEventStore } from "@bark/runner";
import { PublicKey, UNKNOWN_QUOTE_MINT } from "@bark/solana";

test("AUD-021: unknown-quote activity and observed raw amount survive index/store replay without a chart price", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-unknown-quote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const journal = join(dir, "events.synthetic.jsonl");
  const mint = new PublicKey(new Uint8Array(32).fill(6));
  const user = new PublicKey(new Uint8Array(32).fill(7));
  const fixture = {
    synthetic: true, layout: "v2", mint, user, isBuy: true,
    tokenAmount: 50n, solAmount: 500n, quoteMint: undefined, quoteAmount: 100n,
  } as const;
  const index = indexTransactions([{
    signature: "synthetic-unknown-quote-trade", slot: 5, transactionIndex: 0, blockTime: 100,
    transaction: { message: { accountKeys: [mint.toBase58()] } },
    meta: { err: null },
  }], { source: "pumpfun", decode: () => [toIndexableTrade(fixture as unknown as TradeEventV2)] });
  assert.equal(index.stats.indexed, 1);
  const store = new FileEventStore(journal);
  store.append(index.events.map(event => ({ ...event, synthetic: fixture.synthetic })));
  const reopened = new FileEventStore(journal);
  const rows = reopened.tradeHistoryPage(mint.toBase58(), 10).items;
  assert.equal(rows.length, 1);
  assert.equal((rows[0] as { synthetic?: boolean }).synthetic, true);
  assert.deepEqual(rows[0]?.payload, {
    price: null, baseSize: 50n, quoteMint: UNKNOWN_QUOTE_MINT, quoteSize: 100n,
    trader: user.toBase58(), side: "buy",
  });
  assert.throws(() => reopened.tradesFor(mint.toBase58()), /unknown quote/);
  assert.throws(() => reopened.candleHistoryPage(mint.toBase58(), "1m", 10), /unavailable/);
});
