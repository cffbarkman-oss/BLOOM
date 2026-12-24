import test from "node:test";
import assert from "node:assert/strict";
import { previewConductAction, publishedConductCategories, type ConductEvidence } from "../src/conduct.js";
import { researchReport } from "../src/measurement.js";
import {
  proposalOrders, proposalStatuses, summarizeConductProvenanceAudit,
  type ConductProposalCase, type ConductProvenanceAuditInput,
} from "../src/conduct-provenance-audit.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

// Synthetic fixtures only: no keys, no signing, no network, no mainnet.
const item = { synthetic: true, decisionRef: "case-A", category: "spam", action: "warn",
  kind: "direct-conduct-observation", itemRef: "observation-A", sourceRef: "origin-A" } as const;
const proposed = { decisionRef: item.decisionRef, category: item.category, action: item.action } as const;
const report = researchReport(window, [trades[0]], [{ ...intents[0], finalizedSignature: trades[0].projection.signature }]);
const prototypeNames = ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"];
const noCounts = { previewed: 0, withheld: 0, "invalid-proposal": 0, "unpublished-category": 0, "conflicting-decision": 0 };
const invalidRow = { status: "invalid-proposal", decisionRef: null, category: null, action: null, label: null, preview: null };

// A case with two distinct origins, so it previews unless something else is wrong with it.
function corroborated(decisionRef: string, category = "spam", action = "warn") {
  const row = { ...item, decisionRef, category, action };
  return { proposed: { decisionRef, category, action },
    evidence: [row, { ...row, itemRef: "observation-B", sourceRef: "origin-B" }] } as unknown as ConductProposalCase;
}
const good = corroborated("case-A");
const audit = (overrides: Partial<ConductProvenanceAuditInput> = {}) =>
  summarizeConductProvenanceAudit({ proposals: [good], report, ...overrides });
const auditCases = (...cases: unknown[]) => audit({ proposals: cases as ConductProposalCase[] });
const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, count) => sum + count, 0);

function permutations<T>(values: readonly T[]): T[][] {
  return values.length < 2 ? [[...values]] : values.flatMap((value, at) =>
    permutations(values.filter((_, other) => other !== at)).map(rest => [value, ...rest]));
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

test("a case that brings its own status is invalid, whichever status it names", () => {
  const claims = [...prototypeNames, "", " ", "approved", "Previewed", ...proposalStatuses, 0, false, null, {}, ["previewed"]];
  for (const status of claims) {
    for (const row of [{ ...good, status }, { ...good, proposed: { ...good.proposed, status } }]) {
      const summary = auditCases(row, good);
      assert.deepEqual(summary.proposals[0], { index: 0, ...invalidRow }, String(status));
      assert.equal(summary.proposals[1].status, "previewed");
      assert.deepEqual(summary.counts, { ...noCounts, previewed: 1, "invalid-proposal": 1 });
      assert.deepEqual(Object.keys(summary.counts), [...proposalStatuses]);
      assert.equal(summary.verdict, "refused");
    }
  }
  // @ts-expect-error The type refuses a claimed status as well.
  const typed: ConductProposalCase = { ...good, status: "previewed" };
  assert.equal(auditCases(typed).verdict, "refused");
  // An absent status and an undefined one are the same claim: none.
  assert.deepEqual(auditCases({ ...good, status: undefined }), audit());
});

test("prototype names are plain text as references and unknown as actions", () => {
  const cases = prototypeNames.map(name => corroborated(name));
  const summary = auditCases(...cases);
  assert.deepEqual(summary.proposals.map(row => [row.status, row.decisionRef, row.preview?.appeal.decisionRef]),
    prototypeNames.map(name => ["previewed", name, name]));
  assert.equal(summary.verdict, "consistent");
  for (const name of prototypeNames) {
    assert.deepEqual(auditCases(corroborated("case-A", "spam", name)).proposals, [{ index: 0, ...invalidRow }]);
    const category = auditCases(corroborated("case-A", name));
    assert.deepEqual([category.proposals[0].status, category.proposals[0].category], ["unpublished-category", null]);
    // Two readings of one such reference still conflict.
    assert.deepEqual(auditCases(corroborated(name), corroborated(name, "spam", "block")).counts,
      { ...noCounts, "conflicting-decision": 2 });
  }
});

test("a hole in the proposal list is an invalid row, never a skipped one", () => {
  const empty = audit({ proposals: new Array(3) as ConductProposalCase[] });
  assert.deepEqual(empty.proposals, [0, 1, 2].map(index => ({ index, ...invalidRow })));
  assert.deepEqual(empty.counts, { ...noCounts, "invalid-proposal": 3 });
  assert.equal(empty.verdict, "refused");
  const gap = [good, good, good];
  delete gap[1];
  const mixed = audit({ proposals: gap });
  assert.deepEqual(mixed.proposals.map(row => row.status), ["previewed", "invalid-proposal", "previewed"]);
  assert.equal(total(mixed.counts), 3);
  assert.equal(mixed.verdict, "refused");
  // Holes among evidence or verifications still corroborate nothing.
  assert.equal(auditCases({ ...good, evidence: [item, , ], verifications: new Array(2) }).proposals[0].status, "withheld");
});

test("an entry inherited from the prototype of a list never fills a hole", () => {
  const verification = { ...item, kind: undefined, reviewerRef: "reviewer-A" };
  const behind = (own: unknown[], inherited: readonly unknown[]) => Object.setPrototypeOf(own, [...inherited]);
  const cases = audit({ proposals: behind([good, , ], [null, corroborated("case-B")]) });
  assert.deepEqual(cases.proposals.map(row => row.status), ["previewed", "invalid-proposal"]);
  assert.deepEqual(cases.proposals[1], { index: 1, ...invalidRow });
  assert.equal(cases.verdict, "refused");
  // One owned observation plus one inherited observation or review corroborates nothing.
  for (const [evidence, verifications] of [
    [behind([item, , ], good.evidence), []],
    [[item], behind(new Array(1), [verification])],
  ]) {
    const borrowed = auditCases({ proposed, evidence, verifications });
    assert.deepEqual([borrowed.proposals[0].status, borrowed.proposals[0].preview], ["withheld", null]);
    // The same entries preview once the case owns them.
    const owned = auditCases({ proposed, evidence: Array.from(evidence), verifications: Array.from(verifications) });
    assert.equal(owned.proposals[0].status, "previewed");
  }
});

test("a list with replaced methods cannot hide a proposal", () => {
  class Shrinking<T> extends Array<T> {
    static override get [Symbol.species]() { return class { constructor() { return []; } } as unknown as ArrayConstructor; }
  }
  const lists = [
    Object.assign([good, null], { map: () => [], some: () => false, every: () => true, filter: () => [] }),
    Object.assign([good, null], { [Symbol.iterator]: () => [][Symbol.iterator]() }),
    Shrinking.from([good, null]),
  ];
  for (const proposals of lists) {
    const summary = audit({ proposals: proposals as ConductProposalCase[] });
    assert.deepEqual(summary.counts, { ...noCounts, previewed: 1, "invalid-proposal": 1 });
    assert.equal(summary.verdict, "refused");
  }
});

test("fields that arrive through a prototype never count as given", () => {
  // Object.assign copies a parsed "__proto__" key by setting the prototype of its target.
  const inject = (own: object, inherited: object) => {
    const target = Object.assign({ ...own }, JSON.parse(JSON.stringify({ x: inherited }).replace('"x"', '"__proto__"')));
    assert.equal(Object.getPrototypeOf(target) === Object.prototype, false);
    return target;
  };
  for (const row of [Object.create(good), inject({ proposed }, { evidence: good.evidence }),
    { ...good, proposed: Object.create(proposed) }, { ...good, proposed: inject({ category: "spam", action: "warn" }, { decisionRef: "case-A" }) }]) {
    const summary = auditCases(row);
    assert.deepEqual(summary.proposals, [{ index: 0, ...invalidRow }]);
    assert.equal(summary.verdict, "refused");
  }
  const { synthetic, ...unmarked } = good.evidence[1];
  const { sourceRef, ...unsourced } = good.evidence[1];
  for (const row of [inject(unmarked, { synthetic }), inject(unsourced, { sourceRef })]) {
    assert.equal(auditCases({ ...good, evidence: [item, row] }).proposals[0].status, "withheld");
  }
  const { reviewerRef, ...unnamed } = { ...item, reviewerRef: "reviewer-A" };
  const byReviewer = (verification: unknown) => auditCases({ proposed, evidence: [item], verifications: [verification] }).proposals[0].status;
  assert.equal(byReviewer({ ...unnamed, reviewerRef }), "previewed");
  assert.equal(byReviewer(inject(unnamed, { reviewerRef })), "withheld");
});

test("contradicting evidence withholds a case however the row carries its fields", () => {
  const contradiction = { ...good.evidence[0], sourceRef: "origin-C" };
  const { sourceRef, ...unsourced } = contradiction;
  class Observation { get sourceRef() { return sourceRef; } }
  const support = good.evidence;
  const hole = Object.setPrototypeOf([...support, , ], [, , contradiction]);
  assert.equal(Object.hasOwn(hole, 2), false);
  const verifications = [{ ...item, reviewerRef: "reviewer-A" }];
  const lists: Record<string, ConductEvidence[]> = {
    "plain object": [...support, contradiction],
    "inherited fields": [...support, Object.create(contradiction)],
    "class getter": [...support, Object.assign(new Observation(), unsourced)],
    "behind a hole": hole,
    "function object": [...support, Object.assign(() => {}, contradiction)],
    "replaced iterator": Object.assign([...support], { [Symbol.iterator]: () => [...support, contradiction].values() }),
    "hidden keys": [...support, new Proxy(contradiction, { has: () => false, getOwnPropertyDescriptor: () => undefined })],
  };
  for (const [name, evidence] of Object.entries(lists)) {
    // The conduct module refuses each of these, so the audit may not preview one.
    assert.equal(previewConductAction(good.proposed, evidence), null, name);
    for (const row of [{ ...good, evidence }, { ...good, evidence, verifications }]) {
      const summary = auditCases(row);
      assert.deepEqual([summary.proposals[0].status, summary.proposals[0].preview], ["withheld", null], name);
      assert.deepEqual(summary.counts, { ...noCounts, withheld: 1 }, name);
    }
  }
  // Without the contradiction the same evidence previews, and rows that carry nothing change nothing.
  for (const evidence of [support, [...support, null, , {}, "text", 0, () => {}]]) {
    assert.equal(auditCases({ ...good, evidence }).proposals[0].status, "previewed");
  }
});

test("each proposal field is read once, so the echoed value is the checked value", () => {
  const reads: Record<string, number> = {};
  // The first read answers honestly. Any later read answers with a forged value.
  const flipping = (name: string, values: object) => Object.defineProperties({}, Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { enumerable: true, get() {
      const label = name + "." + key;
      reads[label] = (reads[label] ?? 0) + 1;
      return reads[label] === 1 ? value : " forged " + key;
    } }])));
  const verification = { ...item, kind: undefined, reviewerRef: "reviewer-A" };
  const row = flipping("case", {
    proposed: flipping("proposed", proposed),
    evidence: [flipping("evidence", item)],
    verifications: [flipping("verification", verification)],
  });
  const summary = auditCases(row);
  assert.deepEqual(summary, auditCases({ proposed, evidence: [item], verifications: [verification] }));
  assert.deepEqual(summary.proposals[0].preview, { synthetic: true, profile: "test", ...proposed,
    appeal: { procedure: "ListingAppealModel", decisionRef: "case-A" } });
  assert.equal(Object.keys(reads).length, 3 + 3 + 7 + 6);
  for (const [label, count] of Object.entries(reads)) assert.equal(count, 1, label);
});

test("a report cannot swap its profile after the check", () => {
  const seen = new Set<string>();
  for (let honest = 0; honest <= 12; honest++) {
    let reads = 0;
    const swapping = Object.defineProperty({ ...report }, "profile", { enumerable: true,
      get: () => reads++ < honest ? "test" : "mainnet" }) as typeof report;
    const summary = audit({ report: swapping });
    seen.add(summary.provenance.report);
    if (summary.provenance.report === "valid") {
      assert.deepEqual(summary.provenance, { report: "valid", window: "valid", reportProfile: "test" });
    } else {
      assert.deepEqual(summary.provenance, { report: "invalid", window: "valid", reportProfile: null });
      assert.equal(summary.verdict, "refused");
    }
  }
  assert.deepEqual([...seen], ["invalid", "valid"]);
});

test("planner options that are not a plain record of fixed values are malformed", () => {
  const enabled = { "scheduled-opening": true };
  class Options { get "scheduled-opening"() { return true; } }
  let reads = 0;
  const getter = Object.defineProperty({}, "scheduled-opening", { enumerable: true, get: () => reads++ > 0 });
  const bad = [Object.create(enabled), Object.assign({}, JSON.parse('{"__proto__":{"scheduled-opening":true}}')),
    Object.defineProperty({}, "scheduled-opening", { value: true }), { [Symbol("scheduled-opening")]: true },
    new Map([["scheduled-opening", true]]), new Options(), new Date(0), getter,
    Object.setPrototypeOf([true], null)];
  for (const [at, plannerOptions] of bad.entries()) {
    const summary = audit({ plannerOptions });
    assert.deepEqual(summary.planner, { status: "malformed", refused: [] }, "option set " + at);
    assert.equal(summary.verdict, "refused");
  }
  assert.equal(reads, 0);
  const bare = (values: object) => Object.assign(Object.create(null), values);
  assert.deepEqual(audit({ plannerOptions: bare({ "scheduled-opening": false }) }).planner, { status: "disabled", refused: [] });
  assert.deepEqual(audit({ plannerOptions: bare(enabled) }).planner, { status: "refused", refused: ["scheduled-opening"] });
  assert.equal(audit({ plannerOptions: Object.freeze({ "exclusive-relay": false }) }).verdict, "consistent");
});

// Every status, a repeated case, and one decision reached by a previewed and a withheld case.
const mixture = deepFreeze([
  good, good, { proposed, evidence: [item] }, corroborated("case-B", "phishing", "review"), corroborated("case-B", "phishing", "block"),
  corroborated("case-C", "rugpull"), { ...good, status: "previewed" },
]) as readonly ConductProposalCase[];

test("canonical order gives one deeply equal summary for every permutation", () => {
  const plannerOptions = { zeta: false, "exclusive-relay": true, alpha: 1 };
  const expected = audit({ proposals: mixture, order: "canonical", plannerOptions: plannerOptions as never });
  assert.deepEqual(expected.proposals.map(row => [row.index, row.decisionRef, row.category, row.action, row.status]), [
    [0, "case-A", "spam", "warn", "previewed"],
    [1, "case-A", "spam", "warn", "previewed"],
    [2, "case-A", "spam", "warn", "withheld"],
    [3, "case-B", "phishing", "block", "conflicting-decision"],
    [4, "case-B", "phishing", "review", "conflicting-decision"],
    [5, "case-C", null, "warn", "unpublished-category"],
    [6, null, null, null, "invalid-proposal"],
  ]);
  assert.deepEqual(expected.counts, { previewed: 2, withheld: 1, "invalid-proposal": 1, "unpublished-category": 1, "conflicting-decision": 2 });
  assert.deepEqual(expected.planner.refused, ["alpha", "exclusive-relay", "zeta"]);
  const reversedOptions = Object.fromEntries(Object.entries(plannerOptions).reverse());
  const text = JSON.stringify(expected);
  let tried = 0;
  for (const cases of permutations(mixture)) {
    const proposals = cases.map(row => ({ ...row, evidence: [...row.evidence].reverse() }));
    const summary = audit({ proposals, order: "canonical", plannerOptions: reversedOptions as never });
    if (JSON.stringify(summary) !== text) assert.deepEqual(summary, expected);
    tried++;
  }
  assert.equal(tried, 5040);
  assert.deepEqual(audit({ proposals: [...mixture].reverse(), order: "canonical", plannerOptions: plannerOptions as never }), expected);
});

test("input order keeps one row per case and moves each row with its case", () => {
  const base = audit({ proposals: mixture });
  assert.deepEqual(base, audit({ proposals: mixture, order: "input" }));
  assert.deepEqual(base.proposals.map(row => row.status), ["previewed", "previewed", "withheld",
    "conflicting-decision", "conflicting-decision", "unpublished-category", "invalid-proposal"]);
  const positions = [...mixture.keys()];
  for (let shift = 0; shift < positions.length; shift++) {
    const moved = [...positions.slice(shift), ...positions.slice(0, shift)].reverse();
    const summary = audit({ proposals: moved.map(at => mixture[at]) });
    assert.deepEqual(summary.proposals, moved.map((at, index) => ({ ...base.proposals[at], index })));
    assert.deepEqual({ ...summary, proposals: null }, { ...base, proposals: null });
  }
});

test("canonical order compares code units and puts every null last", () => {
  const sorted = ["Case-B", "__proto__", "case-10", "case-9", "case-B", "case-a", "null", "z", "\u00e9", "\u{1f680}", "\uff5e"];
  for (const refs of [sorted, [...sorted].reverse(), [...sorted.slice(5), ...sorted.slice(0, 5)]]) {
    const summary = audit({ proposals: [null as never, ...refs.map(ref => corroborated(ref))], order: "canonical" });
    assert.deepEqual(summary.proposals.map(row => row.decisionRef), [...sorted, null]);
  }
  // A locale would order these refs otherwise, so the pin above is meaningful.
  assert.notDeepEqual([...sorted].sort((a, b) => a.localeCompare(b, "en")), sorted);
  const categories = Object.keys(publishedConductCategories());
  const cases = ["rugpull", ...categories].flatMap(category => ["warn", "block", "review"].map(action => corroborated("case-A", category, action)));
  assert.deepEqual(audit({ proposals: cases, order: "canonical" }).proposals.map(row => row.category + ":" + row.action),
    ["harassment", "impersonation", "phishing", "promotion", "spam", "null"].flatMap(category =>
      ["block", "review", "warn"].map(action => category + ":" + action)));
});

test("no order sorts or changes the arrays the caller passed", () => {
  for (const order of proposalOrders) {
    const proposals = [corroborated("case-Z"), null as never, corroborated("case-A")];
    const [first, , last] = proposals;
    const evidence = [...first.evidence];
    const plannerOptions = { zeta: false, alpha: false } as never;
    audit({ proposals, order, plannerOptions });
    assert.equal(proposals.length, 3);
    assert.deepEqual([proposals[0] === first, proposals[1] === null, proposals[2] === last], [true, true, true]);
    assert.deepEqual(first, corroborated("case-Z"));
    evidence.forEach((row, at) => assert.equal(first.evidence[at], row));
    assert.deepEqual(Object.keys(plannerOptions), ["zeta", "alpha"]);
    assert.equal(Object.isFrozen(proposals) || Object.isFrozen(first) || Object.isFrozen(first.evidence), false);
    // A frozen input makes any in-place write throw.
    const frozen = audit({ proposals: deepFreeze([...proposals]), order });
    assert.equal(Object.isFrozen(frozen.proposals) && frozen.proposals.every(row => Object.isFrozen(row)), true);
  }
});

test("an unknown order refuses the whole audit", () => {
  for (const order of [...prototypeNames, "", "Canonical", "canonical ", "sorted", null, 0, ["canonical"]]) {
    assert.throws(() => audit({ order: order as never }), { name: "TypeError", message: "Invalid conduct provenance audit input" }, String(order));
  }
  assert.deepEqual(audit({ order: undefined }), audit({ order: "input" }));
  assert.equal(Object.isFrozen(proposalOrders), true);
});

test("evidence that repeats one origin under many forged rows still withholds", () => {
  const copies = [...prototypeNames, "x"].map(itemRef => ({ ...item, itemRef })) as unknown as ConductEvidence[];
  assert.equal(auditCases({ proposed, evidence: copies }).proposals[0].status, "withheld");
  const origins = prototypeNames.map(name => ({ ...item, itemRef: name, sourceRef: name })) as unknown as ConductEvidence[];
  assert.equal(auditCases({ proposed, evidence: origins }).proposals[0].status, "previewed");
});
