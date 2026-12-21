import assert from "node:assert/strict";
import test from "node:test";
import type { LifecycleState } from "@bark/lifecycle";
import { label } from "../src/model.synthetic.js";
import type { GuardView, Proof } from "../src/guards.synthetic.js";
import {
  MAX_RECONCILE_GUARD_CASES, MAX_RECONCILE_GUARD_LIST, summarizeReconcileGuardDiagnostics, type ReconcileGuardCase,
} from "../src/guard-diagnostics.js";

// Self-contained synthetic snapshots, so the pinned digests do not drift with shared fixtures.
const view: GuardView = { ...label, project: "diag-launch", binding: "diag-policy", path: "dbc-damm-v2",
  predecessor: "rev-7", state: "draft", attempts: [] };
const bound = { ...label, project: view.project, binding: view.binding, path: view.path, predecessor: view.predecessor,
  policy: { config: view.binding, version: "v1", timing: 30n, mint: "diag-mint", maxSupply: 1_000n, allocations: [600n, 400n] },
  mint: { mint: "diag-mint", supply: 1_000n, mintAuthority: null, freezeAuthority: null } };
const draftProof: Proof = { ...bound, guard: "validateDraft" };
const packet = (anchor: LifecycleState): Proof => ({ ...bound, guard: "restore",
  recovery: { anchor, obligationsClosed: true, coverage: "complete", reviewed: true, authorityCurrent: true } });
const unresolved = [{ step: "initial-funding", reservation: "cmd", reserved: true, outcome: "unresolved" as const }];
const at = (state: LifecycleState, patch: Partial<GuardView> = {}): GuardView => ({ ...view, state, ...patch });
const restoreAt = (state: LifecycleState, target: LifecycleState, patch: Partial<GuardView> = {}): ReconcileGuardCase => ({
  id: "restore", view: at(state, patch), restore: { anchor: target, target, packet: packet(target), currentAuthority: true } });
const one = (item: ReconcileGuardCase) => summarizeReconcileGuardDiagnostics([item]).cases[0];

const draftCase: ReconcileGuardCase = { id: "a-draft", view, guard: { name: "validateDraft", proof: draftProof },
  amounts: [{ name: "supply", value: "1000" }] };
const fundingCase: ReconcileGuardCase = { id: "b-funding", view: at("funding"),
  steps: ["funding-continuation", "publish-curve"], amounts: [{ name: "reserve", value: "18446744073709551615" }] };
const restoreCase: ReconcileGuardCase = { ...restoreAt("incomplete", "funding"), id: "c-restore" };
const refusedCase: ReconcileGuardCase = { id: "d-refused", view, guard: { name: "beginFunding", proof: draftProof },
  steps: ["initial-funding"] };
const blockedCase: ReconcileGuardCase = { ...restoreAt("incomplete", "funding", { attempts: unresolved }), id: "e-blocked" };
const unparsedCase: ReconcileGuardCase = { id: "f-unparsed", view, guard: { name: "validateDraft", proof: draftProof },
  amounts: [{ name: "fee", value: "007" }] };
const emptyCase: ReconcileGuardCase = { id: "g-empty", view };
const batch = [draftCase, fundingCase, restoreCase, refusedCase, blockedCase, unparsedCase, emptyCase];

test("admissible draft snapshot pins its full diagnostic and evidence digest", () => {
  assert.deepEqual(one(draftCase), {
    id: "a-draft", status: "admissible", state: "draft", path: "dbc-damm-v2",
    guard: { name: "validateDraft", decision: { allowed: true, next: "validated" } },
    steps: [], restore: null, units: [{ name: "supply", status: "parsed", units: 1_000n }],
    evidenceDigest: "28c6e4c3872cfe80232accb9139bdf978770e5045bbce70de4da38205081a6cd",
  });
  assert.deepEqual(one(fundingCase).steps, [{ step: "funding-continuation", admissible: true }, { step: "publish-curve", admissible: true }]);
  assert.equal(one(fundingCase).status, "admissible");
  assert.deepEqual(one(fundingCase).units, [{ name: "reserve", status: "parsed", units: 2n ** 64n - 1n }]);
  assert.deepEqual(one(restoreCase).restore, { target: "funding", decision: { allowed: true, next: "funding" } });
  assert.equal(one(restoreCase).status, "admissible");
});

test("refused guards and inadmissible steps report the exact guard reason", () => {
  const refused = one(refusedCase);
  assert.equal(refused.status, "inadmissible");
  assert.deepEqual(refused.guard, { name: "beginFunding", decision: { allowed: false, reason: "invalid-predecessor" } });
  assert.deepEqual(refused.steps, [{ step: "initial-funding", admissible: false }]);
  const reason = (item: Omit<ReconcileGuardCase, "id">) => {
    const c = one({ id: "x", ...item });
    assert.equal(c.status, "inadmissible");
    return c.guard?.decision.allowed === false ? c.guard.decision.reason : "allowed";
  };
  assert.equal(reason({ view, guard: { name: "validateDraft" } }), "missing-bound-proof");
  assert.equal(reason({ view, guard: { name: "validateDraft", proof: { ...draftProof, predecessor: "rev-6" } } }), "missing-bound-proof");
  assert.equal(reason({ view, guard: { name: "validateDraft", proof: { ...draftProof, guard: "beginFunding" } } }), "missing-bound-proof");
  assert.equal(reason({ view, guard: { name: "validateDraft",
    proof: { ...draftProof, mint: { ...bound.mint, mintAuthority: "diag-authority" } } } }), "missing-predicate");
  assert.equal(reason({ view: at("draft", { attempts: unresolved }), guard: { name: "validateDraft", proof: draftProof } }),
    "pending-obligation");
  assert.equal(reason({ view: at("curve-trading"), guard: { name: "observeGraduation", proof: draftProof } }),
    "native-evidence-required (F6/F7)");
});

test("a single inadmissible step makes an otherwise admitted snapshot inadmissible", () => {
  const c = one({ id: "x", view: at("funding"), steps: ["publish-curve", "create-direct-pool-and-deposit", "ordinary-buy"] });
  assert.equal(c.status, "inadmissible");
  assert.deepEqual(c.steps.map(step => step.admissible), [true, false, false]);
  const direct = one({ id: "y", view: at("funding", { path: "direct-pool" }), steps: ["create-direct-pool-and-deposit"] });
  assert.deepEqual([direct.status, direct.path, direct.steps[0].admissible], ["admissible", "direct-pool", true]);
  assert.equal(one({ id: "z", view: at("funding"), steps: ["migration-entry"] }).status, "inadmissible");
});

test("restore-blocked snapshots carry the sealed restore refusal reason", () => {
  const blocked = (item: ReconcileGuardCase) => {
    const c = one(item);
    assert.equal(c.status, "restore-blocked");
    return c.restore?.decision.allowed === false ? c.restore.decision.reason : "allowed";
  };
  assert.equal(blocked(restoreAt("draft", "funding")), "invalid-predecessor");
  assert.equal(blocked({ ...restoreCase, restore: { ...restoreCase.restore!, anchor: "validated" } }), "invalid-predecessor");
  assert.equal(blocked({ ...restoreCase, restore: { ...restoreCase.restore!, anchor: undefined } }), "invalid-predecessor");
  assert.equal(blocked(restoreAt("incomplete", "published", { path: "direct-pool" })), "invalid-predecessor");
  assert.equal(blocked(restoreAt("awaiting-reconciliation", "migrating")), "native-evidence-required (F6/F7)");
  assert.equal(blocked({ ...restoreCase, restore: { ...restoreCase.restore!, currentAuthority: false } }), "missing-bound-proof");
  assert.equal(blocked({ ...restoreCase, restore: { ...restoreCase.restore!, packet: undefined } }), "missing-bound-proof");
  assert.equal(blocked({ ...restoreCase, restore: { ...restoreCase.restore!,
    packet: { ...packet("funding"), recovery: { ...packet("funding").recovery!, coverage: "partial" } } } }), "missing-bound-proof");
  assert.equal(blocked(blockedCase), "pending-obligation");
  // A blocked restore outranks a refused guard in the same snapshot.
  const both = one({ ...blockedCase, guard: { name: "validateDraft", proof: draftProof } });
  assert.deepEqual([both.status, both.guard?.decision.allowed], ["restore-blocked", false]);
});

test("unit parse failures are reported per amount and never thrown", () => {
  const values: [unknown, string][] = [
    ["0", "parsed"], ["18446744073709551615", "parsed"], ["", "noncanonical base units"], ["007", "noncanonical base units"],
    ["1.5", "noncanonical base units"], ["-1", "noncanonical base units"], [" 1", "noncanonical base units"],
    ["+1", "noncanonical base units"], ["1e3", "noncanonical base units"], ["0x10", "noncanonical base units"],
    ["100000000000000000000", "noncanonical base units"], [5, "noncanonical base units"], [5n, "noncanonical base units"],
    [null, "noncanonical base units"], [undefined, "noncanonical base units"], [{}, "noncanonical base units"],
    ["18446744073709551616", "invalid base units"], ["99999999999999999999", "invalid base units"],
  ];
  const c = one({ id: "u", view, amounts: values.map(([value], i) => ({ name: "amount-" + i, value })) });
  assert.equal(c.status, "unit-parse-failure");
  assert.deepEqual(c.units.map(unit => unit.status === "parsed" ? "parsed" : unit.reason), values.map(([, want]) => want));
  assert.deepEqual(c.units.slice(0, 2).map(unit => unit.status === "parsed" && unit.units), [0n, 2n ** 64n - 1n]);
  assert.deepEqual(c.units[3], { name: "amount-3", status: "unparsed", reason: "noncanonical base units" });
});

test("unit parse failures outrank restore and guard refusals", () => {
  const amounts = [{ name: "ok", value: "1" }, { name: "bad", value: "1_000" }];
  for (const item of [blockedCase, refusedCase, draftCase, restoreCase]) {
    const c = one({ ...item, amounts });
    assert.equal(c.status, "unit-parse-failure", item.id);
    assert.deepEqual(c.units[1], { name: "bad", status: "unparsed", reason: "noncanonical base units" });
  }
  assert.deepEqual(one(unparsedCase).guard?.decision, { allowed: true, next: "validated" });
  assert.equal(one(unparsedCase).status, "unit-parse-failure");
});

test("snapshots without guard, step or restore checks stay unchecked", () => {
  assert.equal(one(emptyCase).status, "unchecked");
  assert.equal(one({ id: "s", view, steps: [] }).status, "unchecked");
  assert.equal(one({ id: "p", view, amounts: [{ name: "supply", value: "1000" }] }).status, "unchecked");
  const none = summarizeReconcileGuardDiagnostics([]);
  assert.deepEqual([none.cases, Object.values(none.counts).every(n => n === 0)], [[], true]);
  assert.match(none.digest, /^[0-9a-f]{64}$/);
  assert.notEqual(none.digest, summarizeReconcileGuardDiagnostics([emptyCase]).digest);
});

test("mixed batch counts every case status and every check", () => {
  const summary = summarizeReconcileGuardDiagnostics(batch);
  assert.deepEqual(summary.counts, {
    cases: 7, admissible: 3, inadmissible: 1, restoreBlocked: 1, unitParseFailure: 1, unchecked: 1,
    guardsAllowed: 2, guardsRefused: 1, stepsAdmissible: 2, stepsInadmissible: 1,
    restoresAllowed: 1, restoresBlocked: 1, unitsParsed: 2, unitsUnparsed: 1,
  });
  assert.deepEqual(summary.cases.map(c => [c.id, c.status]), [["a-draft", "admissible"], ["b-funding", "admissible"],
    ["c-restore", "admissible"], ["d-refused", "inadmissible"], ["e-blocked", "restore-blocked"],
    ["f-unparsed", "unit-parse-failure"], ["g-empty", "unchecked"]]);
  // Tallies count checks, not case statuses: a refusal behind a higher status still counts.
  const hidden = summarizeReconcileGuardDiagnostics([
    { ...blockedCase, guard: { name: "beginFunding", proof: draftProof }, steps: ["initial-funding"] },
    { id: "h-hidden", view: at("funding"), guard: { name: "validateDraft", proof: draftProof }, steps: ["publish-curve"],
      restore: { anchor: "funding", target: "funding", packet: packet("funding"), currentAuthority: true },
      amounts: [{ name: "fee", value: "-5" }] },
  ]);
  assert.deepEqual(hidden.counts, {
    cases: 2, admissible: 0, inadmissible: 0, restoreBlocked: 1, unitParseFailure: 1, unchecked: 0,
    guardsAllowed: 0, guardsRefused: 2, stepsAdmissible: 1, stepsInadmissible: 1,
    restoresAllowed: 0, restoresBlocked: 2, unitsParsed: 0, unitsUnparsed: 1,
  });
});

test("summary is labelled synthetic and its digest is pinned", () => {
  const summary = summarizeReconcileGuardDiagnostics(batch);
  assert.deepEqual([summary.synthetic, summary.profile, summary.genesis], [true, "test", "synthetic-f4"]);
  assert.equal(summary.digest, "e12cec6a8b519b08b64fe9e4454aa2cc85709f82882413b3c7089d80b7cfe55b");
  assert.deepEqual(summarizeReconcileGuardDiagnostics(batch), summary);
});

test("input order never changes the summary or its digest", () => {
  const forward = summarizeReconcileGuardDiagnostics(batch);
  assert.deepEqual(summarizeReconcileGuardDiagnostics([...batch].reverse()), forward);
  assert.deepEqual(summarizeReconcileGuardDiagnostics([batch[4], batch[0], batch[6], batch[2], batch[5], batch[1], batch[3]]), forward);
  // Code-unit order, as in the model digest: upper case sorts before lower case.
  assert.deepEqual(summarizeReconcileGuardDiagnostics([{ id: "b", view }, { id: "B", view }, { id: "a", view }]).cases.map(c => c.id),
    ["B", "a", "b"]);
});

test("digests move with evidence leaves and with parsed units", () => {
  const base = summarizeReconcileGuardDiagnostics(batch);
  const evidence = one(draftCase).evidenceDigest;
  const recount = summarizeReconcileGuardDiagnostics([{ ...draftCase, amounts: [{ name: "supply", value: "1001" }] }, ...batch.slice(1)]);
  assert.equal(recount.cases[0].evidenceDigest, evidence);
  assert.notEqual(recount.digest, base.digest);
  const moved = (item: ReconcileGuardCase) => assert.notEqual(one(item).evidenceDigest, evidence, JSON.stringify(Object.keys(item)));
  moved({ ...draftCase, id: "a-draft-2" });
  moved({ ...draftCase, guard: { name: "validateDraft", proof: { ...draftProof, policy: { ...bound.policy, version: "v2" } } } });
  moved({ ...draftCase, guard: { name: "validateDraft" } });
  moved({ ...draftCase, guard: undefined });
  moved({ ...draftCase, view: { ...view, predecessor: "rev-8" } });
  moved({ ...draftCase, steps: ["initial-funding"] });
  moved({ ...draftCase, restore: { target: "draft", currentAuthority: false } });
  // Absent and empty step lists are the same request, so they share one digest.
  assert.equal(one({ ...draftCase, steps: [] }).evidenceDigest, evidence);
  // An absent restore anchor is encoded apart from every named anchor.
  assert.notEqual(one({ ...restoreCase, restore: { ...restoreCase.restore!, anchor: undefined } }).evidenceDigest,
    one(restoreCase).evidenceDigest);
});

test("malformed envelopes are refused as a whole batch", () => {
  const refuse = (input: unknown, message: string) =>
    assert.throws(() => summarizeReconcileGuardDiagnostics(input as ReconcileGuardCase[]), { message });
  refuse("a-draft", "unsupported case count");
  refuse(undefined, "unsupported case count");
  refuse(Array.from({ length: MAX_RECONCILE_GUARD_CASES + 1 }, (_, i) => ({ id: "c" + i, view })), "unsupported case count");
  assert.equal(summarizeReconcileGuardDiagnostics(Array.from({ length: MAX_RECONCILE_GUARD_CASES },
    (_, i) => ({ id: "c" + i, view }))).counts.unchecked, MAX_RECONCILE_GUARD_CASES);
  refuse([draftCase, { ...emptyCase, id: "a-draft" }], "duplicate case id");
  for (const id of ["", "x".repeat(513), 7, undefined]) refuse([{ id, view }], "invalid case id");
  assert.equal(one({ id: "x".repeat(512), view }).status, "unchecked");
  refuse([null], "invalid case id");
  refuse([{ id: "v" }], "invalid guard view");
  for (const patch of [{ synthetic: false }, { profile: "devnet" }, { genesis: "other" }])
    refuse([{ id: "v", view: { ...view, ...patch } }], "wrong simulation scope");
  refuse([{ id: "g", view, guard: { name: 7 } }], "invalid guard request");
  refuse([{ id: "g", view, guard: null }], "invalid guard request");
  refuse([{ id: "s", view, steps: ["publish-curve", "publish-curve"] }], "invalid step list");
  refuse([{ id: "s", view, steps: [1] }], "invalid step list");
  refuse([{ id: "s", view, steps: "publish-curve" }], "invalid step list");
  refuse([{ id: "s", view, steps: Array.from({ length: MAX_RECONCILE_GUARD_LIST + 1 }, (_, i) => "step-" + i) }], "invalid step list");
  refuse([{ id: "m", view, amounts: [{ name: "fee", value: "1" }, { name: "fee", value: "2" }] }], "invalid amount list");
  refuse([{ id: "m", view, amounts: [{ name: "", value: "1" }] }], "invalid amount list");
  refuse([{ id: "m", view, amounts: [null] }], "invalid amount list");
  refuse([{ id: "r", view, restore: { target: "funding", currentAuthority: "yes" } }], "invalid restore request");
});

test("undigestible evidence leaves throw instead of being skipped", () => {
  const leaf = (item: ReconcileGuardCase) =>
    assert.throws(() => summarizeReconcileGuardDiagnostics([item]), { message: "unsupported evidence value" });
  leaf({ ...draftCase, guard: { name: "validateDraft", proof: { ...draftProof, receipts: undefined } } });
  leaf({ ...draftCase, view: { ...view, attempts: [{ ...unresolved[0], outcome: undefined }] } as unknown as GuardView });
  leaf({ ...restoreCase, restore: { ...restoreCase.restore!, packet: { ...packet("funding"), funding: undefined } } });
  leaf({ id: "n", view: { ...view, extra: 0.5 } as unknown as GuardView });
});

test("the helper neither mutates nor aliases its input", () => {
  const freeze = (value: unknown): unknown => {
    if (value && typeof value === "object") for (const inner of Object.values(value)) freeze(inner);
    return Object.freeze(value);
  };
  const before = structuredClone(batch);
  // Deeply frozen input: any in-place write, such as sorting the caller's array, throws here.
  const frozen = freeze(structuredClone(batch)) as ReconcileGuardCase[];
  const summary = summarizeReconcileGuardDiagnostics(frozen);
  assert.deepEqual(frozen, before);
  const again = summarizeReconcileGuardDiagnostics(batch);
  assert.deepEqual(again, summary);
  // Writing into a returned summary must not reach the input or a later summary.
  (again.cases[1].steps as { step: string; admissible: boolean }[]).push({ step: "ordinary-buy", admissible: true });
  (again.cases[0].units as unknown[]).length = 0;
  assert.deepEqual(batch, before);
  assert.deepEqual(summarizeReconcileGuardDiagnostics(batch), summary);
});
