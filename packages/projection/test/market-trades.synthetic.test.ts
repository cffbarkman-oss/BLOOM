import assert from "node:assert/strict";
import test from "node:test";
import { fixtureTradeFromIndexer, FixtureReplaySource, projectEvents, type FixtureEvent, type Observation } from "../src/index.js";
import { fixture, key, pumpPool, pumpTrade, PUMP_MINT, PUMP_SWAP } from "./fixtures/replay.synthetic.js";

function observed<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return observation.value;
}
const replay = (...events: FixtureEvent[]) => projectEvents(new FixtureReplaySource(events)).projects.get("project-pump")!;

test("trade projection preserves explicit denomination, occurrence order and independent observations", () => {
  const confirmed = fixture("synthetic-candle", 105, {
    type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 7n, price: 123,
    quoteMint: key(30),
  }, { index: 2, transactionIndex: 4 });
  const legacy = { ...confirmed, id: confirmed.signature + ":2" };
  // Two commitments describe the same occurrence, but remain independent evidence.
  const finalized = { ...confirmed, commitment: "finalized" as const, transactionIndex: 5 };
  const result = replay(legacy, finalized, confirmed);
  const confirmedHistory = observed(result.confirmed.tradeHistory);
  const finalizedHistory = observed(result.finalized.tradeHistory);
  assert.equal(confirmedHistory.length, 1);
  assert.equal(finalizedHistory.length, 1);
  const trade = confirmedHistory[0]!;
  assert.equal(trade.value.id, confirmed.id);
  assert.equal(trade.value.signature, confirmed.signature);
  assert.equal(trade.value.transactionIndex, 4);
  assert.equal(trade.value.eventIndex, 2);
  assert.equal(trade.slot, 105);
  assert.equal(trade.value.quoteMint, key(30));
  assert.equal(trade.value.baseSize, 9_007_199_254_740_993n);
  assert.equal(trade.value.quoteSize, 7n);
  assert.equal(finalizedHistory[0]!.value.transactionIndex, 5);
  assert.equal(finalizedHistory[0]!.commitment, "finalized");
});

test("synthetic indexer trade preserves quote identity without fabricating a transaction position", () => {
  const event = fixture("synthetic-indexed-trade", 105, {type: "trade", baseSize: 8n, quoteSize: 3n, price: 0.375,
    quoteMint: key(30)}, {index: 7});
  const bound = fixtureTradeFromIndexer(event, event);
  const trade = observed(replay(bound).confirmed.tradeHistory)[0]!.value;
  assert.equal(trade.quoteMint, key(30));
  assert.equal(trade.eventIndex, 7);
  assert.equal(trade.signature, event.signature);
  assert.equal("transactionIndex" in trade, false);
  for (const quoteMint of ["", " ", "mint with spaces", PUMP_MINT]) {
    assert.throws(() => new FixtureReplaySource([{...event, payload: {...event.payload, quoteMint}}]), /Invalid fixture payload/);
  }
});

test("decoded trade quote mint is explicit; neither null decoder field nor a pool fills it in", () => {
  const payload = pumpTrade();
  if (payload.type !== "pump-trade") assert.fail("Expected synthetic trade bytes");
  const bytes = Buffer.from(payload.dataHex, "hex");
  bytes.fill(30, 8 + 291, 8 + 323); // Existing v2 layout's quote mint.
  const unknown = fixture("synthetic-unknown-quote", 101, payload);
  const known = fixture("synthetic-known-quote", 102, {...payload, dataHex: bytes.toString("hex")});
  const account = fixture("synthetic-quoted-pool", 103, pumpPool(), {source:"pumpswap", programId:PUMP_SWAP});
  const poolTrade = fixture("synthetic-unbound-quote", 104, {type:"trade", baseSize:2n, quoteSize:3n},
    {source:"pumpswap", programId:PUMP_SWAP});
  const history = observed(replay(unknown, known, account, poolTrade).confirmed.tradeHistory);
  assert.deepEqual(history.map(t => t.value.quoteMint), [undefined, key(30), undefined]);
});
