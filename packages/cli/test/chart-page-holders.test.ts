import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHolderConfig, concentrationOf, renderConcentration } from "../src/chart-page.js";

const owner = (digit: string) => digit.repeat(32);

test("a valid snapshot parses into amounts and supply", () => {
  const parsed = parseHolderConfig({ supply: "1000", holders: [{ owner: owner("A"), amount: "400" }, { owner: owner("B"), amount: "100" }] });
  assert.equal(parsed.problems.length, 0);
  assert.equal(parsed.config?.holders.length, 2);
});

test("unsafe numeric supply is refused instead of silently rounded", () => {
  for (const supply of ["9007199254740993", "9007199254740992", "[9007199254740993]"]) {
    const parsed = parseHolderConfig(JSON.parse(`{"supply":${supply},"holders":[{"owner":"${owner("A")}","amount":"1"}]}`));
    assert.equal(parsed.config, null);
    assert.match(parsed.problems.join(" "), /supply must be an integer string or a safe integer/);
  }
});

test("unsafe numeric holder amounts are refused instead of silently rounded", () => {
  for (const amount of ["9007199254740993", "9007199254740992", "[9007199254740993]"]) {
    const parsed = parseHolderConfig(JSON.parse(`{"supply":"9007199254740993","holders":[{"owner":"${owner("A")}","amount":${amount}}]}`));
    assert.equal(parsed.config, null);
    assert.match(parsed.problems.join(" "), /amount must be an integer string or a safe integer/);
  }
});

test("quoted amounts above the safe integer boundary retain their exact value", () => {
  const parsed = parseHolderConfig(JSON.parse(`{"supply":"9007199254740993","holders":[{"owner":"${owner("A")}","amount":"9007199254740993"}]}`));
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.config, { supply: 9007199254740993n, holders: [{ owner: owner("A"), amount: 9007199254740993n }] });
});

test("safe numeric amounts remain supported up to the safe integer boundary", () => {
  const parsed = parseHolderConfig({ supply: Number.MAX_SAFE_INTEGER, holders: [{ owner: owner("A"), amount: Number.MAX_SAFE_INTEGER }] });
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.config, { supply: 9007199254740991n, holders: [{ owner: owner("A"), amount: 9007199254740991n }] });
});

test("a snapshot whose combined balances exceed supply is refused", () => {
  for (const [supply, a, b] of [["100", "80", "80"], ["9007199254740992", "9007199254740992", "1"]]) {
    const parsed = parseHolderConfig({ supply, holders: [{ owner: owner("A"), amount: a }, { owner: owner("B"), amount: b }] });
    assert.equal(parsed.config, null);
    assert.match(parsed.problems.join(" "), /holder balances exceed total supply/);
  }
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

