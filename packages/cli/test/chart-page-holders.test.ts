import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHolderConfig, concentrationOf, renderConcentration } from "../src/chart-page.js";

const owner = (digit: string) => digit.repeat(32);

test("a valid snapshot parses into amounts and supply", () => {
  const parsed = parseHolderConfig({ supply: "1000", holders: [{ owner: owner("A"), amount: "400" }, { owner: owner("B"), amount: "100" }] });
  assert.equal(parsed.problems.length, 0);
  assert.equal(parsed.config?.holders.length, 2);
});

test("a duplicate owner is refused, because it double-counts their share", () => {
  const parsed = parseHolderConfig({ supply: "1000", holders: [{ owner: owner("A"), amount: "400" }, { owner: owner("A"), amount: "400" }] });
  assert.equal(parsed.config, null);
  assert.match(parsed.problems.join(" "), /duplicate owner/);
});

test("zero amounts and a zero supply are refused rather than silently skewing the math", () => {
  const parsed = parseHolderConfig({ supply: "0", holders: [{ owner: owner("A"), amount: "0" }] });
  assert.equal(parsed.config, null);
  assert.match(parsed.problems.join(" "), /supply must be positive/);
  assert.match(parsed.problems.join(" "), /amount must be positive/);
});

test("concentration reports top-10 and HHI from the supplied numbers", () => {
  const parsed = parseHolderConfig({ supply: "1000", holders: [{ owner: owner("A"), amount: "500" }, { owner: owner("B"), amount: "100" }] });
  const report = concentrationOf(parsed.config as NonNullable<typeof parsed.config>);
  assert.equal(report.topShares["10"], 0.6);
  const text = renderConcentration(report);
  assert.match(text, /top 10 hold 60\.0% of supply/);
  assert.match(text, /from the supplied file/);
});

