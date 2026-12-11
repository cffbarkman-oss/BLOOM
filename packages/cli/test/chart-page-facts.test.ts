import assert from "node:assert/strict";
import { test } from "node:test";
import { summarisePage, renderPageFacts } from "../src/chart-page.js";

const trade = (timestamp: number, price: number) => ({ timestamp, price, quoteMint: "synthetic-quote", quoteDecimals: 6 });

test("an empty store reports no activity and lists what is missing", () => {
  const facts = summarisePage([], []);
  assert.equal(facts.trades, 0);
  assert.equal(facts.lastPrice, null);
  const text = renderPageFacts(facts, "MINT", "s.jsonl");
  assert.match(text, /no trades for this mint/);
  assert.match(text, /launch phase, identity, risk factors/);
});

test("the window is between the first and last trade, not the process clock", () => {
  const facts = summarisePage([trade(1_000, 1), trade(1_090, 2)], [{ time: 1_000 }]);
  assert.equal(facts.firstAt, 1_000);
  assert.equal(facts.lastAt, 1_090);
  assert.equal(facts.spanSeconds, 90);
  assert.equal(facts.lastPrice, 2);
});

test("AUD-064: the page's last observation follows time, retaining supplied order for ties", () => {
  const facts = summarisePage([trade(1_090, 2), trade(1_090, 3), trade(1_000, 1)], [{ time: 1_000 }]);
  assert.equal(facts.lastPrice, 3);
  assert.equal(facts.quoteMint, "synthetic-quote");
  assert.equal(facts.quoteDecimals, 6);
});

test("phase is never inferred from the presence of trades", () => {
  const text = renderPageFacts(summarisePage([trade(1, 1)], []), "MINT", "s");
  assert.doesNotMatch(text, /phase:\s*(curve|pool|graduated)/i);
  assert.match(text, /launch phase/);
});


test("no launch config means no phase, not a guessed one", () => {
  const facts = summarisePage([trade(1, 1)], []);
  assert.equal(facts.phase, null);
  assert.equal(facts.missing.includes("launch phase"), true);
});

test("with a launch config the phase comes from the canonical rule", () => {
  const below = summarisePage([trade(1, 1)], [], { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 });
  const at = summarisePage([trade(1, 1)], [], { targetLamports: 85_000_000_000n, raisedLamports: 85_000_000_000n, reservedReleasedBps: 0 });
  assert.equal(below.phase, "curve");
  assert.equal(at.phase, "graduated");
  assert.equal(below.missing.includes("launch phase"), false);
});
