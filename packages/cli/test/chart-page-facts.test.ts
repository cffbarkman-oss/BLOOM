import assert from "node:assert/strict";
import { test } from "node:test";
import { summarisePage, renderPageFacts } from "../src/chart-page.js";

const trade = (timestamp: number, price: number) => ({ timestamp, price });

test("an empty store reports no activity and lists what is missing", () => {
  const facts = summarisePage([], []);
  assert.equal(facts.trades, 0);
  assert.equal(facts.lastPrice, null);
  const text = renderPageFacts(facts, "MINT", "s.jsonl");
  assert.match(text, /no trades for this mint/);
  assert.match(text, /identity, launch phase, risk factors/);
});

test("the window is between the first and last trade, not the process clock", () => {
  const facts = summarisePage([trade(1_000, 1), trade(1_090, 2)], [{ time: 1_000 }]);
  assert.equal(facts.firstAt, 1_000);
  assert.equal(facts.lastAt, 1_090);
  assert.equal(facts.spanSeconds, 90);
  assert.equal(facts.lastPrice, 2);
});

test("phase is never inferred from the presence of trades", () => {
  const text = renderPageFacts(summarisePage([trade(1, 1)], []), "MINT", "s");
  assert.doesNotMatch(text, /phase:\s*(curve|pool|graduated)/i);
  assert.match(text, /launch phase/);
});

