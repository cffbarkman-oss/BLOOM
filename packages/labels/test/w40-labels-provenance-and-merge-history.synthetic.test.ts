// Missing launch symbols in the audit, and the merge explanation. Every fixture is synthetic, never chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  explainEntityLabels,
  labelsFromLaunches,
  mergeEntityLabels,
  type EntityExplanation,
  type ExplainedClaim,
  type LabelRecord,
  type LaunchRecord,
} from "../src/index.js";
import { auditLaunchTradeLabels } from "../src/provenance-audit.js";

const CREATOR = "C".repeat(32);
const MINT = "M".repeat(32);
const W1 = "W".repeat(32);
const W2 = "X".repeat(32);
const PLAIN = "creator of MMMMMM...";
const SEED = 20261229;
const BLANKS: unknown[] = [undefined, null, "", " ", " \t\r\n ", "\u00a0", "\u2003\ufeff"];

function launch(fields: Record<string, unknown> = {}): LaunchRecord {
  return { mint: MINT, creator: CREATOR, observedAt: 90, ...fields } as unknown as LaunchRecord;
}

function claim(fields: Record<string, unknown> = {}): LabelRecord {
  const base = { address: W1, label: "desk", kind: "exchange", source: "s-a", confidence: 0.5, observedAt: 10 };
  return { ...base, ...fields } as unknown as LabelRecord;
}

function explainOne(records: LabelRecord[]): EntityExplanation {
  const { explanations } = explainEntityLabels(records);
  assert.equal(explanations.length, 1);
  return explanations[0]!;
}

/** [kind, strongest label, rival labels] of each reported conflict. */
function conflictTexts(explanation: EntityExplanation): Array<[string, string, string[]]> {
  return explanation.conflicts.map((conflict) =>
    [conflict.kind, conflict.strongest.claim.label, conflict.rivals.map((rival) => rival.claim.label)]);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

/** The paths inside a value whose objects are not frozen. */
function thawedPaths(value: unknown, path = "$"): string[] {
  if (typeof value !== "object" || value === null) return [];
  return [
    ...(Object.isFrozen(value) ? [] : [path]),
    ...Object.entries(value).flatMap(([key, inner]) => thawedPaths(inner, path + "." + key)),
  ];
}

// ---- launch symbols in the audit ------------------------------------------------------------------

test("the audit reads a null or blank symbol as no symbol", () => {
  const expected = auditLaunchTradeLabels({ launches: [launch()], now: 100 });
  assert.equal(expected.status, "conformant");
  assert.equal(expected.merged.entities[0]!.best.label, PLAIN);
  for (const symbol of BLANKS) {
    const audit = auditLaunchTradeLabels({ launches: [launch({ symbol })], now: 100 });
    assert.deepEqual(audit, expected, "symbol " + JSON.stringify(symbol));
  }
});

test("the audit accepts what labelsFromLaunches derives from the same launches", () => {
  for (const symbol of [...BLANKS, "SYN"]) {
    const launches = [launch({ symbol })];
    const audit = auditLaunchTradeLabels({ launches, labels: labelsFromLaunches(launches), now: 100 });
    assert.deepEqual(audit.refused, [], "symbol " + JSON.stringify(symbol));
    assert.equal(audit.coverage.acceptedClaims, 1);
    assert.equal(audit.coverage.duplicateClaims, 1);
  }
});

test("a symbol that is padded or not text is still refused", () => {
  const padded = "symbol must not have leading or trailing whitespace";
  const untyped = "symbol must be a string when present";
  const cases: Array<[unknown, string, string]> = [
    [" SYN", "invalid-symbol", padded],
    ["SYN\n", "invalid-symbol", padded],
    ["\u00a0SYN", "invalid-symbol", padded],
    [0, "invalid-launch", untyped],
    [false, "invalid-launch", untyped],
    [Number.NaN, "invalid-launch", untyped],
    [[], "invalid-launch", untyped],
    [{}, "invalid-launch", untyped],
  ];
  for (const [symbol, code, message] of cases) {
    const audit = auditLaunchTradeLabels({ launches: [launch({ symbol })] });
    assert.deepEqual(audit.refused, [{ input: "launches", index: 0, errors: [{ code, message }] }]);
    assert.deepEqual(audit.merged.entities, []);
    assert.equal(audit.status, "nonconformant");
  }
});

test("a blank symbol hides no other fault of its launch", () => {
  const audit = auditLaunchTradeLabels({ launches: [launch({ symbol: null, mint: "bad", creator: "", observedAt: "90" })] });
  assert.deepEqual(audit.refused[0]!.errors.map((error) => error.code), ["invalid-mint", "invalid-creator", "invalid-launch"]);
});

test("blank sightings of one mint agree and a named one still disagrees with them", () => {
  const blank = auditLaunchTradeLabels({ launches: BLANKS.map((symbol) => launch({ symbol })) });
  assert.deepEqual(blank.refused, []);
  assert.equal(blank.coverage.acceptedClaims, 1);
  assert.equal(blank.coverage.duplicateClaims, BLANKS.length - 1);

  // Unknown is not the same as "SYN", so the audit does not pick the known symbol.
  const mixed = auditLaunchTradeLabels({ launches: [launch({ symbol: "SYN" }), launch({ symbol: "" })] });
  assert.deepEqual(mixed.refused.map((row) => row.errors.map((error) => error.code)), [["conflicting-symbol"], ["conflicting-symbol"]]);
});

test("for any symbol text the audit refuses padding or keeps the derived claim", () => {
  const tally = { blank: 0, padded: 0, named: 0 };
  const spaces = [" ", "\t", "\n", "\u00a0", "\u3000"];
  const character = fc.oneof(fc.constantFrom(...spaces), fc.constantFrom("S", "Y", "(", "\u200b"));
  fc.assert(fc.property(fc.array(character, { maxLength: 4 }), (characters) => {
    // The oracle looks only at which characters stand where; it never trims.
    const isSpace = characters.map((one) => spaces.includes(one));
    const kind = isSpace.every(Boolean) ? "blank" : isSpace[0] || isSpace.at(-1) ? "padded" : "named";
    tally[kind] += 1;
    const launches = [launch({ symbol: characters.join("") })];
    const audit = auditLaunchTradeLabels({ launches });
    assert.deepEqual(audit.refused.flatMap((row) => row.errors.map((error) => error.code)), kind === "padded" ? ["invalid-symbol"] : []);
    assert.deepEqual(audit.merged.entities.flatMap((entity) => entity.considered), kind === "padded" ? [] : labelsFromLaunches(launches));
  }), { seed: SEED, numRuns: 400 });
  assert.ok(Object.values(tally).every((count) => count >= 30), JSON.stringify(tally));
});

// ---- merge explanation ----------------------------------------------------------------------------

test("the explanation traces each label to its claims and input rows", () => {
  const fund = claim({ label: "Synthetic Fund", kind: "fund", source: "s-b", confidence: 0.8, observedAt: 20 });
  const deskA = claim({ confidence: 0.6 });
  const deskB = claim({ source: "s-c", confidence: 0.7, observedAt: 5 });
  const rival = claim({ label: "other desk", source: "s-d", confidence: 0.55, evidence: "note:synthetic" });
  const lone = claim({ address: W2, label: "bot", kind: "bot" });
  const records = [deskA, lone, fund, deskB, deskA, claim({ source: "" }), rival, deskA].map((record) => ({ ...record }));

  const result = explainEntityLabels(records);

  const best: ExplainedClaim = { claim: fund, rows: [2] };
  const first: ExplainedClaim = { claim: deskB, rows: [3] };
  const second: ExplainedClaim = { claim: deskA, rows: [0, 4, 7] };
  const third: ExplainedClaim = { claim: rival, rows: [6] };
  const only: ExplainedClaim = { claim: lone, rows: [1] };
  assert.deepEqual(result.explanations, [
    {
      address: W1,
      best,
      decidedBy: "confidence",
      labels: [
        { label: "Synthetic Fund", kind: "fund", tag: "fund", confidence: 0.8, sources: ["s-b"], claims: [best] },
        // Two sources agree on this text. The confidence stays the higher of the two.
        { label: "desk", kind: "exchange", tag: "exchange", confidence: 0.7, sources: ["s-a", "s-c"], claims: [first, second] },
        { label: "other desk", kind: "exchange", tag: "exchange", confidence: 0.55, sources: ["s-d"], claims: [third] },
      ],
      conflicts: [{ kind: "exchange", strongest: first, rivals: [third] }],
    },
    {
      address: W2,
      best: only,
      decidedBy: "only-claim",
      labels: [{ label: "bot", kind: "bot", tag: "bot", confidence: 0.5, sources: ["s-a"], claims: [only] }],
      conflicts: [],
    },
  ]);
  // The entity alone does not show the dispute, because its badge has another kind.
  assert.deepEqual(result.entities[0]!.conflicts, []);
  assert.equal(result.coverage.status, "partial");
  assert.deepEqual(result.rejected.map((row) => row.index), [5]);
});

test("conflicts follow the band of resolve within every kind, the badge kind first", () => {
  const records = [
    claim({ label: "Team A", kind: "team", confidence: 0.4 }),
    claim({ label: "Team B", kind: "team", confidence: 0.2 }),
    claim({ label: "Desk A", confidence: 0.8 }),
    claim({ label: "Desk B", confidence: 0.6 }),
    claim({ label: "Desk C", confidence: 0.59 }),
    claim({ label: "Bot A", kind: "bot", confidence: 0.7 }),
    claim({ label: "Bot B", kind: "bot", confidence: 0.4 }),
    claim({ label: "Fund A", kind: "fund", confidence: 0.5 }),
    claim({ label: "Fund A", kind: "fund", source: "s-b", confidence: 0.5 }),
  ];
  const explanation = explainOne(records);
  // Desk C and Bot B sit outside the band. Both Fund A claims agree.
  assert.deepEqual(conflictTexts(explanation), [["exchange", "Desk A", ["Desk B"]], ["team", "Team A", ["Team B"]]]);
  // An outranked label is no conflict. The explanation lists it all the same.
  assert.deepEqual(explanation.labels.map((node) => node.label), [
    "Desk A", "Bot A", "Desk B", "Desk C", "Fund A", "Bot B", "Team A", "Team B",
  ]);
});

test("decidedBy names the first field that puts the badge ahead of the runner-up", () => {
  const base = claim({ evidence: "e-1" });
  const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ["confidence", { confidence: 0.6 }, { observedAt: 99, source: "a" }],
    ["observedAt", { observedAt: 11 }, { source: "a", label: "a" }],
    ["source", { source: "s-0" }, { label: "a", kind: "bot" }],
    ["label", { label: "a" }, { kind: "bot", evidence: "e-0" }],
    ["kind", { kind: "bot" }, { evidence: "e-0" }],
    ["evidence", { evidence: undefined }, {}],
  ];
  for (const [field, winner, loser] of cases) {
    const won = { ...base, ...winner };
    if (won.evidence === undefined) delete won.evidence;
    const lost = { ...base, ...loser };
    for (const records of [[won, lost], [lost, won]]) {
      const explanation = explainOne(records);
      assert.equal(explanation.decidedBy, field);
      assert.deepEqual(explanation.best.claim, won, field);
    }
  }
  assert.equal(explainOne([base, { ...base }]).decidedBy, "only-claim", "a duplicate is no runner-up");
});

test("only the row positions follow the input order", () => {
  const records = [
    claim({ confidence: 0.7 }),
    claim({ label: "other desk", confidence: 0.6 }),
    claim({ label: "Synthetic Fund", kind: "fund", source: "s-b", confidence: 0.7 }),
    claim({ address: W2, confidence: 0 }),
    claim({ address: W2, confidence: -0 }),
  ];
  /** The explanations, with each position replaced by the claim that it points at. */
  const resolved = (input: LabelRecord[]): unknown => JSON.parse(JSON.stringify(
    explainEntityLabels(input).explanations,
    (key, value: unknown) => (key === "rows" ? (value as number[]).map((row) => input[row]) : value),
  ));
  const orders = permutations(records);
  assert.equal(orders.length, 120);
  const baseline = resolved(records);
  for (const order of orders) {
    assert.deepEqual(resolved(order), baseline);
    for (const { labels } of explainEntityLabels(order).explanations) {
      for (const { rows } of labels.flatMap((node) => node.claims)) assert.deepEqual(rows, [...rows].sort((a, b) => a - b));
    }
  }
});

test("for any claims the explanation agrees with the merge and accounts for every row", () => {
  const tally = { conflicts: 0, hidden: 0, duplicates: 0, refused: 0 };
  // Tenths keep the oracle in whole numbers: a band of 0.2 is two tenths.
  const row = fc.record({
    address: fc.constantFrom(W1, W2),
    label: fc.constantFrom("A", "B", "C", ""),
    kind: fc.constantFrom("exchange", "fund", "bot"),
    source: fc.constantFrom("s-a", "s-b"),
    tenths: fc.integer({ min: 0, max: 8 }),
    observedAt: fc.integer({ min: 0, max: 2 }),
  });
  const rows = fc.tuple(fc.array(row, { minLength: 1, maxLength: 12 }), fc.array(fc.nat(), { maxLength: 3 }))
    .map(([drawn, repeats]) => [...drawn, ...repeats.map((at) => drawn[at % drawn.length]!)]);
  fc.assert(fc.property(rows, (drawn) => {
    const records = drawn.map(({ tenths, ...fields }) => claim({ ...fields, confidence: tenths / 10 }));
    const { explanations, ...merged } = explainEntityLabels(records, { now: 10 });
    assert.deepEqual(merged, mergeEntityLabels(records, { now: 10 }));
    assert.deepEqual(explanations.map((one) => one.address), merged.entities.map((entity) => entity.address));

    const stated: number[] = merged.rejected.map((refused) => refused.index);
    explanations.forEach((explanation, at) => {
      const entity = merged.entities[at]!;
      assert.deepEqual(explanation.best.claim, entity.best);
      assert.deepEqual(
        explanation.labels.map(({ label, tag, confidence, sources }) => ({ label, tag, confidence, sources })),
        entity.arkham.labels,
      );
      for (const node of explanation.labels) {
        for (const { claim: held, rows } of node.claims) {
          assert.deepEqual([held.label, held.kind], [node.label, node.kind]);
          for (const position of rows) assert.deepEqual(records[position], held);
          stated.push(...rows);
          if (rows.length > 1) tally.duplicates += 1;
        }
      }
      // An oracle in tenths: a kind is disputed when another text lies within two tenths of its strongest.
      const disputed = (["exchange", "fund", "bot"] as const).flatMap((kind) => {
        const same = entity.considered.filter((one) => one.kind === kind);
        const rivals = same.filter((one) => one.label !== same[0]!.label &&
          Math.round(same[0]!.confidence * 10) - Math.round(one.confidence * 10) <= 2);
        return rivals.length === 0 ? [] : [{ kind, strongest: same[0]!, rivals, rank: entity.considered.indexOf(same[0]!) }];
      }).sort((a, b) => a.rank - b.rank);
      assert.deepEqual(
        explanation.conflicts.map(({ kind, strongest, rivals }) =>
          ({ kind, strongest: strongest.claim, rivals: rivals.map((rival) => rival.claim) })),
        disputed.map(({ kind, strongest, rivals }) => ({ kind, strongest, rivals })),
      );
      const own = explanation.conflicts.find((conflict) => conflict.kind === entity.best.kind);
      assert.deepEqual((own?.rivals ?? []).map((rival) => rival.claim), entity.conflicts);
      tally.conflicts += explanation.conflicts.length;
      if (explanation.conflicts.length > 0 && entity.conflicts.length === 0) tally.hidden += 1;
    });
    // Each input row is refused or stands behind exactly one claim.
    assert.deepEqual(stated.sort((a, b) => a - b), records.map((_, position) => position));
    tally.refused += merged.rejected.length;
  }), { seed: SEED, numRuns: 400 });
  assert.ok(Object.values(tally).every((count) => count >= 30), JSON.stringify(tally));
});

test("the explanation is frozen, shares nothing and reads each field once", () => {
  const reads: Record<string, number> = {};
  const fields = claim({ evidence: "note:synthetic" });
  const watched = Object.freeze(Object.defineProperties({}, Object.fromEntries(Object.entries(fields).map(([key, value]) =>
    [key, { enumerable: true, get: () => { reads[key] = (reads[key] ?? 0) + 1; return value; } }])))) as LabelRecord;
  const input = Object.freeze([watched, Object.freeze(claim({ label: "other desk" }))]);

  const result = explainEntityLabels(input);

  assert.deepEqual(reads, { address: 1, label: 1, kind: 1, source: 1, confidence: 1, observedAt: 1, evidence: 1 });
  assert.deepEqual(thawedPaths(result.explanations), []);
  // Editing the returned entity cannot rewrite the account of how it was built.
  const before = structuredClone(result.explanations);
  const entity = result.entities[0]!;
  entity.best.label = "edited later";
  entity.considered.reverse();
  entity.conflicts.pop();
  assert.deepEqual(result.explanations, before);
  assert.throws(() => { (result.explanations[0]!.best.rows as number[]).push(9); }, TypeError);
});

test("refused rows stay visible and never enter an explanation", () => {
  const records = [claim({ address: W2, confidence: 0.95 }), claim(), claim({ label: "future desk", observedAt: 500 })];
  const result = explainEntityLabels(records, { now: 100 });
  assert.deepEqual(result.explanations.map((one) => [one.address, one.labels.map((node) => node.label)]), [[W1, ["desk"]]]);
  assert.deepEqual(result.rejected.map((row) => [row.index, row.errors.map((error) => error.code)]), [
    [0, ["high-confidence-without-evidence"]],
    [2, ["future-observation"]],
  ]);
  assert.equal(result.coverage.status, "partial");
  assert.deepEqual(explainEntityLabels([]), { ...mergeEntityLabels([]), explanations: [] });
});

test("bad arguments throw under the name of the called function", () => {
  const calls: Array<[unknown, unknown, typeof TypeError | typeof RangeError, string]> = [
    [null, {}, TypeError, "records must be an array"],
    [[], [], TypeError, "options must be an object; an array or a class instance is refused"],
    [[], { now: "5" }, TypeError, "now must be a number"],
    [[], { now: Number.NaN }, RangeError, "now must be finite"],
    [[], { ttlSeconds: "5" }, TypeError, "ttlSeconds must be a number"],
    [[], { ttlSeconds: -1 }, RangeError, "ttlSeconds must be finite and at least 0"],
  ];
  for (const run of [mergeEntityLabels, explainEntityLabels]) {
    for (const [records, options, type, message] of calls) {
      assert.throws(() => run(records as LabelRecord[], options as { now?: number }), (error: unknown) => {
        assert.ok(error instanceof type);
        assert.equal(error.message, run.name + ": " + message);
        return true;
      });
    }
  }
});
