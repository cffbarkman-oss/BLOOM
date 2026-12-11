import assert from "node:assert/strict";
import { test } from "node:test";
import { schemaProblems } from "../src/index.js";
import { schemas } from "../src/generated.js";

const asset = { chain: "solana-localnet", address: "synthetic-asset" };
const rule = { asset, metric: "volume", sourceId: "market-candles-finalized", unit: "base-units",
  intervalSeconds: 60, cooldownSeconds: 30, condition: { kind: "below", threshold: "9007199254740993" } };
const fixture = { synthetic: true, assets: [asset], rules: [rule] } as const;

test("watchlist wire distinguishes exact thresholds, metric units and closed condition variants", () => {
  const schema = schemas.MarketWatchlistInput!;
  const valid = (rules: readonly unknown[]) => schemaProblems(schema, { assets: fixture.assets, rules }, schemas);
  assert.deepEqual(valid(fixture.rules), []);
  assert.deepEqual(valid([{ ...rule, condition: { kind: "percent-change", direction: "decrease", threshold: "2.5", windowSeconds: 120 } }]), []);
  assert.deepEqual(valid([{ ...rule, condition: { kind: "stale", staleSeconds: 120 } }]), []);
  for (const rules of [
    [{ ...rule, intervalSeconds: 2 }],
    [{ ...rule, cooldownSeconds: -1 }],
    [{ ...rule, condition: { kind: "below", threshold: 1 } }],
    [{ ...rule, condition: { kind: "above", threshold: "1e2" } }],
    [{ ...rule, condition: { kind: "stale", staleSeconds: 120, threshold: "1" } }],
    [{ ...rule, condition: { kind: "percent-change", threshold: "1", windowSeconds: 120 } }],
    [{ ...rule, condition: { kind: "stale", staleSeconds: "120" } }],
    [{ ...rule, unit: "holders" }],
    [{ ...rule, metric: "price" }],
    [{ ...rule, command: "trade" }],
    Array.from({ length: 51 }, () => rule),
  ]) assert.notEqual(valid(rules).length, 0);
});
