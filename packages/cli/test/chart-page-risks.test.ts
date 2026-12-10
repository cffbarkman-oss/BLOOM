import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRiskConfig, renderRisks } from "../src/chart-page.js";

const risk = (overrides: Record<string, unknown> = {}) => ({ id: "mint-authority", severity: "high", sentence: "the mint authority can still print tokens", ...overrides });

test("a valid risk list is accepted and sorted by severity", () => {
  const parsed = parseRiskConfig([{ id: "low-1", severity: "low", sentence: "thin liquidity on the curve" }, risk()]);
  assert.equal(parsed.problems.length, 0);
  assert.equal(parsed.risks[0]?.severity, "high");
  assert.equal(parsed.risks[1]?.id, "low-1");
});

test("every problem is reported with its risk id", () => {
  const parsed = parseRiskConfig([risk({ severity: "critical" }), risk({ id: "x", sentence: "short" }), "junk"]);
  assert.equal(parsed.risks.length, 0);
  assert.equal(parsed.problems.length, 3);
  assert.match(parsed.problems[0] as string, /severity must be low, medium or high/);
});

test("a duplicate id is refused rather than shown twice", () => {
  const parsed = parseRiskConfig([risk(), risk({ sentence: "a different sentence about the same risk" })]);
  assert.equal(parsed.risks.length, 1);
  assert.match(parsed.problems[0] as string, /duplicate id/);
});

test("the render says the risks were supplied, not fetched", () => {
  const text = renderRisks(parseRiskConfig([risk()]).risks);
  assert.match(text, /supplied by file \(not fetched\)/);
  assert.match(text, /\[high\] mint-authority/);
});

