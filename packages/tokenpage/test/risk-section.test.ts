import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRiskSection, type RiskFact } from "../src/risk-section.js";

const AT = 1_700_000_000;

function fullFacts(): RiskFact[] {
  return [
    { id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "mint-account", observedAt: AT, evidence: "E1" },
    { id: "top10", label: "Top ten holders", state: "observed", present: true, severity: "high", sentence: "top ten wallets hold 41% of supply", source: "holder-index", observedAt: AT },
    { id: "freeze-authority", label: "Freeze authority", state: "observed", present: true, severity: "medium", sentence: "freeze authority present", source: "mint-account", observedAt: AT, evidence: "E2" },
    { id: "lookalike", label: "Lookalike symbol", state: "observed", present: true, severity: "low", sentence: "symbol collides with an older token", source: "symbol-index", observedAt: AT },
    { id: "lp-locked", label: "LP locked", state: "observed", present: true, severity: "high", sentence: "pool liquidity is not locked", source: "pool-account", observedAt: AT },
  ];
}

function partialFacts(): RiskFact[] {
  return [
    { id: "transfer-restrictions", label: "Transfer restrictions", state: "unavailable", reason: "analysis not integrated" },
    { id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "mint-account", observedAt: AT },
    { id: "lp-locked", label: "LP locked", state: "unknown", reason: "lock status is not readable for this pool type", source: "pool-account", observedAt: AT },
    { id: "freeze-authority", label: "Freeze authority", state: "observed", present: true, severity: "low", sentence: "freeze authority present", source: "mint-account", observedAt: AT },
    { id: "source-match", label: "Source match", state: "unavailable", reason: "definition pending" },
  ];
}

test("a full set of observed facts is ordered by severity with absences last", () => {
  const section = buildRiskSection(fullFacts());
  assert.deepEqual(section.rows.map((r) => r.id), ["lp-locked", "top10", "freeze-authority", "lookalike", "mint-authority"]);
  assert.deepEqual(section.rows.map((r) => r.severity), ["high", "high", "medium", "low", null]);
  assert.equal(section.highest?.id, "lp-locked");
  assert.deepEqual(section.coverage, { total: 5, observed: 5, present: 4, absent: 1, unknown: 0, unavailable: 0, summary: "complete" });
});

test("rows carry the supplied fact without inventing fields", () => {
  const section = buildRiskSection(fullFacts());
  const absent = section.rows.find((r) => r.id === "mint-authority");
  assert.deepEqual(absent, {
    id: "mint-authority", label: "Mint authority", state: "observed", finding: "absent", severity: null,
    text: "mint authority revoked", source: "mint-account", observedAt: AT, evidence: "E1",
  });
  const present = section.rows.find((r) => r.id === "top10");
  assert.equal(present?.evidence, null);
  assert.equal(present?.finding, "present");
});

test("partial input keeps unknown and unavailable rows ahead of observed absences", () => {
  const section = buildRiskSection(partialFacts());
  assert.deepEqual(section.rows.map((r) => [r.id, r.state, r.finding]), [
    ["freeze-authority", "observed", "present"],
    ["lp-locked", "unknown", null],
    ["source-match", "unavailable", null],
    ["transfer-restrictions", "unavailable", null],
    ["mint-authority", "observed", "absent"],
  ]);
  const unknown = section.rows[1]!;
  assert.equal(unknown.text, "lock status is not readable for this pool type");
  assert.equal(unknown.source, "pool-account");
  assert.equal(unknown.observedAt, AT);
  const unavailable = section.rows[2]!;
  assert.equal(unavailable.source, null);
  assert.equal(unavailable.observedAt, null);
  assert.deepEqual(section.coverage, { total: 5, observed: 2, present: 1, absent: 1, unknown: 1, unavailable: 2, summary: "partial" });
});

test("unknown stays unknown: never observed, never an absence", () => {
  const section = buildRiskSection([
    { id: "lp-locked", label: "LP locked", state: "unknown", reason: "lock status unreadable", source: "pool-account", observedAt: AT },
    { id: "source-match", label: "Source match", state: "unavailable", reason: "definition pending" },
  ]);
  assert.equal(section.highest, null);
  assert.deepEqual(section.rows.map((r) => r.state), ["unknown", "unavailable"]);
  assert.equal(section.rows.some((r) => r.finding !== null || r.severity !== null), false);
  assert.equal(section.coverage.observed, 0);
  assert.equal(section.coverage.summary, "none-observed");
});

test("observed absences alone give no highest finding and complete coverage", () => {
  const section = buildRiskSection([
    { id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "mint-account", observedAt: AT },
  ]);
  assert.equal(section.highest, null);
  assert.equal(section.coverage.summary, "complete");
});

test("empty input is reported as empty, not as an all-clear", () => {
  const section = buildRiskSection([]);
  assert.deepEqual(section.rows, []);
  assert.equal(section.highest, null);
  assert.deepEqual(section.coverage, { total: 0, observed: 0, present: 0, absent: 0, unknown: 0, unavailable: 0, summary: "empty" });
});

test("the section does not depend on input order", () => {
  const facts = [...fullFacts(), ...partialFacts().filter((f) => f.state !== "observed" && f.id !== "lp-locked")];
  const forward = buildRiskSection(facts);
  const reversed = buildRiskSection([...facts].reverse());
  assert.deepEqual(reversed, forward);
});

test("the output does not alias the supplied facts", () => {
  const facts = fullFacts();
  const section = buildRiskSection(facts);
  (facts[1] as { sentence: string }).sentence = "changed after composition";
  assert.equal(section.rows.find((r) => r.id === "top10")?.text, "top ten wallets hold 41% of supply");
});

test("malformed facts are refused rather than dropped or coerced", () => {
  const base = fullFacts()[1]! as unknown as Record<string, unknown>;
  const cases: Array<[unknown, RegExp]> = [
    [null, /must be an object/],
    [[], /must be an object/],
    [{ ...base, id: " " }, /id must be a non-empty string/],
    [{ ...base, label: 3 }, /label must be a non-empty string/],
    [{ ...base, state: "clear" }, /state must be observed, unknown or unavailable/],
    [{ ...base, present: undefined }, /present set to true or false/],
    [{ ...base, present: "yes" }, /present set to true or false/],
    [{ ...base, sentence: "" }, /sentence must be a non-empty string/],
    [{ ...base, source: undefined }, /source must be a non-empty string/],
    [{ ...base, evidence: "" }, /evidence must be a non-empty string/],
    [{ ...fullFacts()[0]!, severity: "low" }, /absent finding carries no severity/],
    [{ id: "u", label: "U", state: "unknown", reason: "r", source: "s" }, /observedAt must be a nonnegative integer/],
    [{ id: "u", label: "U", state: "unavailable" }, /reason must be a non-empty string/],
  ];
  for (const [fact, pattern] of cases) {
    assert.throws(() => buildRiskSection([fact as RiskFact]), pattern);
  }
  for (const severity of [null, undefined, "critical", "HIGH", "toString", "__proto__", 3]) {
    assert.throws(() => buildRiskSection([{ ...base, severity } as unknown as RiskFact]), /needs a severity of low, medium or high/);
  }
  for (const observedAt of [-1, 1.5, NaN, Infinity, "1700000000", 2 ** 53]) {
    assert.throws(() => buildRiskSection([{ ...base, observedAt } as unknown as RiskFact]), /observedAt/);
  }
  assert.throws(() => buildRiskSection("facts" as unknown as RiskFact[]), /must be an array/);
});

test("refusal messages name the position, not the rejected value", () => {
  const facts = fullFacts();
  (facts[3] as unknown as Record<string, unknown>).severity = "very-secret-value";
  assert.throws(() => buildRiskSection(facts), (error: unknown) => {
    assert.ok(error instanceof TypeError);
    assert.match(error.message, /^risk fact 3: /);
    assert.doesNotMatch(error.message, /very-secret-value/);
    return true;
  });
});

test("a repeated id is refused: one flag counts once", () => {
  const facts = fullFacts();
  assert.throws(() => buildRiskSection([...facts, { ...facts[0]! }]), /risk fact 5: id repeats an earlier fact/);
});
