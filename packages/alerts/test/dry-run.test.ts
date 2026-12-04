import assert from "node:assert/strict";
import { test } from "node:test";
import { countingChannel, summarizeDryRun, renderDryRun } from "../src/dry-run.js";
import { createEngine } from "../src/engine.js";
import type { AlertRule } from "../src/alerts.js";

const QUOTE = "So11111111111111111111111111111111111111112";

const rule = (id: string, overrides: Partial<AlertRule> = {}): AlertRule => ({ id, source: { kind: "token", mint: "MINT" }, channels: ["app"], ...overrides });

test("a counting channel records deliveries without sending anything", async () => {
  const channel = countingChannel();
  const engine = createEngine({ rules: [rule("a")], channels: [channel] });
  await engine.handle({ mint: "MINT", quoteSize: 1n, quoteMint: QUOTE, quoteDecimals: 9, at: 1 }, "e1");
  assert.equal(channel.deliveries.length, 1);
});

test("the summary counts fires, suppressions and duplicates per rule", async () => {
  const channel = countingChannel();
  const engine = createEngine({ rules: [rule("a"), rule("b", { minQuote: 10n, quoteMint: QUOTE, quoteDecimals: 9 })], channels: [channel] });
  const outcomes = [];
  outcomes.push(await engine.handle({ mint: "MINT", quoteSize: 1n, quoteMint: QUOTE, quoteDecimals: 9, at: 1 }, "e1"));
  outcomes.push(await engine.handle({ mint: "MINT", quoteSize: 1n, quoteMint: QUOTE, quoteDecimals: 9, at: 2 }, "e1"));
  const summary = summarizeDryRun(outcomes);
  assert.equal(summary.events, 1);
  assert.equal(summary.duplicates, 1);
  assert.equal(summary.wouldDeliver, 1);
  const a = summary.perRule.find((entry) => entry.ruleId === "a");
  const b = summary.perRule.find((entry) => entry.ruleId === "b");
  assert.equal(a?.fired, 1);
  assert.equal(b?.fired, 0);
  assert.equal(b?.suppressed[0]?.reason, "below the value threshold");
});

test("a rule that saw nothing is called out separately from a strict one", async () => {
  const channel = countingChannel();
  const engine = createEngine({ rules: [rule("watcher", { source: { kind: "token", mint: "OTHER" } })], channels: [channel] });
  const summary = summarizeDryRun([await engine.handle({ mint: "MINT", quoteSize: 1n, quoteMint: QUOTE, quoteDecimals: 9, at: 1 }, "e1")]);
  const text = renderDryRun(summary, "rules.json", "events.jsonl");
  assert.match(text, /no delivery was attempted/);
  assert.match(text, /no event mentions what these rules watch/);
});
