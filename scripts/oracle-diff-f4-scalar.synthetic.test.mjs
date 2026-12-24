import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { inspect } from "node:util";
import { compareLeg, compareLegs } from "../docs/oracles/staged/dist/src/f4-scalar.js";
import { f4ScalarVectors } from "../docs/oracles/staged/dist/src/f4-scalar.synthetic.js";
import { compareScalarImplementation, scalarHasAggregate } from "./oracle-diff-f4-scalar.mjs";
import { buildReport } from "./oracle-diff.mjs";

// Every value here is invented. Nothing is a capture or a real asset.
const U64 = 18446744073709551615n;
const unsupported = "unsupported: scalar worksheet has no obligation manifest";
const absences = ["unknown", "unavailable"];
const bindings = ["same", "wrong-effect", "unbound"];
const qualifications = ["finalized", "confirmed", "unqualified"];

// Frozen inputs make any write by the adapter throw.
const leg = (changes = {}) => Object.freeze({
  id: "principal", expected: 7n, actual: 7n, binding: "same", evidence: "finalized", ...changes,
});
const sheet = (manifest, ...legs) => Object.freeze({ manifest: manifest && Object.freeze(manifest), legs: Object.freeze(legs) });
const single = changes => sheet(["principal"], leg(changes));

/** Compares one leg and returns only its verdict and difference. */
function compareOne(changes) {
  const { legs, aggregate } = compareScalarImplementation(single(changes));
  assert.equal(aggregate, null);
  assert.equal(legs.length, 1);
  const { id, ...result } = legs[0];
  assert.equal(id, "principal");
  return result;
}
const malformed = reason => ({ name: "TypeError", message: "malformed F4 scalar input: " + reason });

/** Runs the adapter against a replacement for the implementation's scalar(). */
async function withScalar(replacement, run) {
  const bridge = Symbol.for("bark.synthetic.f4-scalar");
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return context.parentURL?.endsWith("/oracle-diff-f4-scalar.mjs?replaced") && specifier.endsWith("/scalar.synthetic.js")
        ? { url: "synthetic:scalar", format: "module", shortCircuit: true } : next(specifier, context);
    },
    load(url, context, next) {
      return url === "synthetic:scalar" ? { format: "module", shortCircuit: true,
        source: 'export const scalar = input => globalThis[Symbol.for("bark.synthetic.f4-scalar")](input);' } : next(url, context);
    },
  });
  globalThis[bridge] = replacement;
  try {
    return run(await import("./oracle-diff-f4-scalar.mjs?replaced"));
  } finally {
    delete globalThis[bridge];
    hooks.deregister();
  }
}

test("only one leg matching a one-entry manifest is not an aggregate", () => {
  const other = leg({ id: "residual" });
  for (const [input, expected] of [
    [sheet(["principal"], leg()), false],
    [sheet(null), true],
    [sheet(null, leg()), true],
    [sheet([]), true],
    [sheet([], leg()), true],
    [sheet(["principal"]), true],
    [sheet(["principal", "residual"], leg()), true],
    [sheet(["principal", "residual"], leg(), other), true],
    [sheet(["principal", "principal"], leg()), true],
    [sheet(["principal"], leg(), leg()), true],
    [sheet(["principal"], leg(), other), true],
    [sheet(["principal"], other), true],
    [sheet(["Principal"], leg()), true],
    [sheet(["principal "], leg()), true],
  ]) {
    assert.equal(scalarHasAggregate(input), expected, inspect(input));
    assert.equal(compareScalarImplementation(input).aggregate, expected ? unsupported : null, inspect(input));
  }
});

test("differences are exact and signed across the whole u64 range", () => {
  for (const [expected, actual, difference] of [
    [0n, 0n, 0n], [0n, 1n, 1n], [1n, 0n, -1n],
    [9007199254740992n, 9007199254740993n, 1n],
    [9007199254740993n, 9007199254740992n, -1n],
    [U64 - 1n, U64, 1n], [U64, U64, 0n], [0n, U64, U64], [U64, 0n, -U64],
  ]) {
    assert.deepEqual(compareOne({ expected, actual }),
      { verdict: difference === 0n ? "matched" : "mismatched", difference }, expected + " to " + actual);
  }
});

test("absent evidence stays unresolved and never yields a number", () => {
  let cases = 0;
  for (const absent of absences) for (const other of [0n, 7n, U64, ...absences]) {
    for (const binding of bindings) for (const evidence of qualifications) {
      for (const facts of [{ expected: absent, actual: other }, { expected: other, actual: absent }]) {
        assert.deepEqual(compareOne({ ...facts, binding, evidence }),
          { verdict: "unresolved", difference: "unknown" }, inspect({ ...facts, binding, evidence }));
        cases++;
      }
    }
  }
  assert.equal(cases, 180);
});

test("another asset is a mismatch without a numeric difference", () => {
  for (const evidence of ["finalized", "confirmed"]) for (const actual of [0n, 6n, 7n, 8n, U64]) {
    assert.deepEqual(compareOne({ actual, evidence, binding: "wrong-effect" }), { verdict: "mismatched", difference: "unknown" });
  }
  // An unqualified source cannot prove even that contradiction.
  assert.deepEqual(compareOne({ binding: "wrong-effect", evidence: "unqualified" }), { verdict: "unresolved", difference: "unknown" });
});

test("amounts outside u64 are refused by the implementation", () => {
  for (const amount of [-1n, -U64, U64 + 1n, U64 * U64]) {
    for (const facts of [{ expected: amount }, { actual: amount }, { expected: amount, actual: amount }]) {
      assert.deepEqual(compareOne(facts), { verdict: "refused", difference: "unknown" }, inspect(facts));
    }
  }
});

test("each leg keeps its own result, order and identity", () => {
  const input = sheet(["a", "b", "c", "d", "e"],
    leg({ id: "a", actual: 5n }), leg({ id: "b", actual: "unavailable" }), leg({ id: "c", expected: -1n }),
    leg({ id: "d", binding: "wrong-effect" }), leg({ id: "e" }));
  assert.deepEqual(compareScalarImplementation(input), {
    legs: [
      { id: "a", verdict: "mismatched", difference: -2n },
      { id: "b", verdict: "unresolved", difference: "unknown" },
      { id: "c", verdict: "refused", difference: "unknown" },
      { id: "d", verdict: "mismatched", difference: "unknown" },
      { id: "e", verdict: "matched", difference: 0n },
    ],
    aggregate: unsupported,
  });
});

test("a match or a number needs two exact comparable facts", () => {
  const amounts = [-1n, 0n, 1n, U64, U64 + 1n, ...absences];
  const inRange = amount => typeof amount === "bigint" && amount >= 0n && amount <= U64;
  let cases = 0, matches = 0, gaps = 0;
  for (const expected of amounts) for (const actual of amounts) {
    for (const binding of bindings) for (const evidence of qualifications) {
      const facts = { expected, actual, binding, evidence };
      const { verdict, difference } = compareOne(facts);
      cases++;
      const comparable = inRange(expected) && inRange(actual) && binding !== "wrong-effect" && evidence !== "unqualified";
      assert.equal(difference, comparable ? actual - expected : "unknown", inspect(facts));
      assert.equal(verdict === "matched", comparable && actual === expected, inspect(facts));
      if (verdict !== "matched") continue;
      matches++;
      // The worksheet has no scope or finality field, a recorded gap.
      // Only there may it match while the oracle stays unresolved.
      const gap = binding === "unbound" || evidence === "confirmed";
      assert.equal(compareLeg(leg(facts)).verdict, gap ? "unresolved" : "matched", inspect(facts));
      if (gap) gaps++;
    }
  }
  assert.deepEqual({ cases, matches, gaps }, { cases: 441, matches: 12, gaps: 9 });
});

test("the implementation receives declared absences, assets and sources unchanged", async () => {
  const seen = [];
  const record = input => { seen.push(input); return { verdict: "unresolved", difference: { status: "unknown" } }; };
  await withScalar(record, adapter => adapter.compareScalarImplementation(sheet(null,
    leg({ id: "absent", expected: "unknown", actual: "unavailable" }),
    leg({ id: "other", expected: 3n, actual: 4n, binding: "wrong-effect" }),
    leg({ id: "hint", expected: 5n, actual: 6n, evidence: "unqualified" }))));
  const observed = (id, units, assetId = "quote", source = "synthetic") => ({
    status: "observed", value: { asset: { kind: "chainAsset", assetId, chain: "synthetic", decimals: 0 }, units },
    evidence: { id, source, observedAt: "2026-12-07T00:00:00Z" },
  });
  assert.deepEqual(seen, [
    { launchId: "synthetic-launch", stepId: "absent",
      expected: { status: "unknown" }, observed: { status: "unavailable", reason: "synthetic fact unavailable" } },
    { launchId: "synthetic-launch", stepId: "other",
      expected: observed("other-expected", 3n), observed: observed("other-actual", 4n, "other") },
    { launchId: "synthetic-launch", stepId: "hint",
      expected: observed("hint-expected", 5n), observed: observed("hint-actual", 6n, "quote", "unqualified-synthetic-hint") },
  ]);
});

test("an unrelated implementation fault is never reported as a refusal", async () => {
  await withScalar(() => { throw new Error("synthetic fault"); }, adapter => {
    assert.throws(() => adapter.compareScalarImplementation(single()), { name: "Error", message: "synthetic fault" });
  });
  await withScalar(() => { throw new Error("invalid base units"); }, adapter => {
    assert.deepEqual(adapter.compareScalarImplementation(single()).legs,
      [{ id: "principal", verdict: "refused", difference: "unknown" }]);
  });
});

test("a malformed obligation sheet throws in both exports", () => {
  const good = leg();
  for (const [reason, input] of [
    ["input", undefined], ["input", null], ["input", "principal"], ["input", 1n],
    ["manifest", {}], ["manifest", { legs: [good] }],
    // A one-character string equals its own first entry.
    ["manifest", { manifest: "p", legs: [leg({ id: "p" })] }],
    ["manifest", { manifest: { 0: "principal", length: 1 }, legs: [good] }],
    ["manifest", { manifest: [""], legs: [good] }],
    ["manifest", { manifest: [7], legs: [good] }],
    ["manifest", { manifest: [undefined], legs: [good] }],
    ["manifest", { manifest: new Array(1), legs: [good] }],
    ["manifest", { manifest: ["principal", null], legs: [good] }],
    ["legs", { manifest: null }], ["legs", { manifest: null, legs: null }],
    ["legs", { manifest: ["principal"], legs: { 0: good, length: 1 } }],
    ["legs", { manifest: null, legs: new Array(2) }],
    ["legs", { manifest: null, legs: [null] }],
    ["legs", { manifest: null, legs: ["principal"] }],
    ["legs", { manifest: ["principal"], legs: [leg({ id: undefined })] }],
    ["legs", { manifest: ["principal"], legs: [leg({ id: "" })] }],
    ["legs", { manifest: ["principal"], legs: [leg({ id: 7 })] }],
    ["legs", { manifest: ["principal"], legs: [good, leg({ id: ["principal"] })] }],
  ]) {
    assert.throws(() => scalarHasAggregate(input), malformed(reason), inspect(input));
    assert.throws(() => compareScalarImplementation(input), malformed(reason), inspect(input));
  }
});

test("a malformed leg throws instead of earning any verdict", () => {
  const amounts = [undefined, null, 7, NaN, "7", "", "Unknown", "unknown ", true, {}, [7n], Object(7n)];
  const cases = [
    ...amounts.flatMap(value => [["amount", { expected: value }], ["amount", { actual: value }]]),
    // These once hid a missing amount behind another verdict.
    ["amount", { actual: undefined, binding: "wrong-effect" }],
    ["amount", { actual: undefined, evidence: "unqualified" }],
    ["amount", { actual: undefined, expected: "unknown" }],
    ...[undefined, null, "", "Same", "wrong_effect", "wrong-effect ", 0, ["same"]].map(binding => ["binding", { binding }]),
    ...[undefined, null, "", "Finalized", "unqualifed", "processed", 0, ["finalized"]].map(evidence => ["evidence", { evidence }]),
  ];
  for (const [reason, changes] of cases) {
    assert.throws(() => compareScalarImplementation(single(changes)), malformed(reason), inspect(changes));
    // A sound first leg must not hide a bad second.
    assert.throws(() => compareScalarImplementation(sheet(["principal", "residual"], leg(), leg({ id: "residual", ...changes }))),
      malformed(reason), inspect(changes));
  }
});

test("a mistyped vector can never be reported as agreement", async () => {
  // The oracle has no runtime guard and matches both of these.
  const vectors = [["binding", { binding: "wrong_effect" }], ["evidence", { evidence: "unqualifed" }]]
    .map(([name, changes]) => ({ id: "synthetic.mistyped-" + name, synthetic: true, input: single(changes) }));
  const project = result => ({ legs: result.legs.map(({ id, verdict, difference }) => ({ id, verdict, difference })), aggregate: null });
  const rows = await buildReport(vectors, input => project(compareLegs(input)), compareScalarImplementation);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.oracle.legs[0].verdict, "matched");
    assert.deepEqual(row.implementation, { $evaluation: "threw" });
    assert.equal(row.verdict, "disagree");
  }
});

test("the committed scalar rows still hold for every oracle vector", async () => {
  const committed = JSON.parse(readFileSync(new URL("../docs/oracles/f4-diffs.synthetic.json", import.meta.url), "utf8"))
    .filter(row => row.id.startsWith("f4.scalar."));
  const rows = await buildReport(f4ScalarVectors, () => null, compareScalarImplementation);
  assert.ok(rows.length > 0);
  assert.deepEqual(rows.map(({ id, implementation }) => ({ id, implementation })),
    committed.map(({ id, implementation }) => ({ id, implementation })));
});
