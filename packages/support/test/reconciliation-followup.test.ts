import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";
import { F4_OUTCOMES, followUpFor, supportVerdictFor } from "../src/reconciliation-followup.js";
import type { F4Outcome, FollowUpContext } from "../src/reconciliation-followup.js";
import { replayCase } from "../src/case.js";
import { SecretInputError } from "../src/secrets.js";
import { validateEntry } from "../src/validate.js";
import type { Case, CaseEntry } from "../src/types.js";
import { baseEntry, opening, reconciliation, resolution } from "./fixtures/case.synthetic.js";

// Expected rows, written out by hand: outcome, verdict, entry types on an open
// case whose reconciliation is already linked, status after replay.
const TABLE: readonly (readonly [F4Outcome, string, readonly string[], string])[] = [
  ["unresolved", "unresolved", ["reconciliation-recorded", "note"], "open"],
  ["confirmed", "unresolved", ["reconciliation-recorded", "note"], "open"],
  ["finalized-unreconciled", "unresolved", ["reconciliation-recorded", "note"], "open"],
  ["matched", "matched", ["reconciliation-recorded", "note"], "open"],
  ["mismatch", "mismatched", ["status-changed", "reconciliation-recorded", "note"], "in-progress"],
  ["incident", "mismatched", ["status-changed", "reconciliation-recorded", "note"], "in-progress"],
  ["partial", "unresolved", ["reconciliation-recorded", "note"], "open"],
  ["proven-no-dispatch", "matched", ["reconciliation-recorded", "note"], "open"],
  ["finalized-no-success", "matched", ["reconciliation-recorded", "note"], "open"],
];

const LATER = "2026-01-01T02:00:00.000Z";
const FORBIDDEN_TYPES = ["payment-instruction-recorded", "compensation-recorded", "correction-recorded",
  "opened", "compliance-review-required", "notification-intended", "response-recorded"];

function context(record: Case, extra: Partial<FollowUpContext> = {}): FollowUpContext {
  return { record, reconciliationId: reconciliation.id, actorId: "reconcile-bridge", at: LATER,
    idPrefix: "f4-1", synthetic: true, ...extra };
}

function assertNoResolutionOrMoney(entries: readonly CaseEntry[]): void {
  for (const entry of entries) {
    assert.ok(!FORBIDDEN_TYPES.includes(entry.type), entry.type);
    assert.ok(!(entry.type === "status-changed" && entry.status === "resolved"));
    assert.equal(entry.role, "system");
  }
}

/** A non-money case, resolved with one matched reconciliation. */
function resolvedHistory(): CaseEntry[] {
  const open: CaseEntry = { ...opening, financialImpact: "not-money-related", references: [reconciliation] };
  const matched: CaseEntry = { ...baseEntry, id: "obs-matched", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } };
  const resolve: CaseEntry = { ...baseEntry, id: "entry-resolve", type: "status-changed", status: "resolved",
    resolution: { summary: "Matched.", evidence: [{ reference: reconciliation, state: "observed" }] } };
  return [open, matched, resolve];
}

test("table: nine F4 outcomes map to verdicts and replayable proposed entries", () => {
  assert.deepEqual(TABLE.map(row => row[0]).sort(), [...F4_OUTCOMES].sort());
  for (const [outcome, verdict, types, status] of TABLE) {
    const history: CaseEntry[] = [opening];
    const proposal = followUpFor(outcome, context(replayCase(history)));
    assert.equal(proposal.state, "proposed");
    assert.equal(proposal.outcome, outcome);
    assert.equal(proposal.verdict, verdict, outcome);
    assert.equal(supportVerdictFor(outcome), verdict);
    assert.deepEqual(proposal.entries.map(entry => entry.type), types, outcome);
    for (const entry of proposal.entries) assert.doesNotThrow(() => validateEntry(entry));
    assertNoResolutionOrMoney(proposal.entries);
    const observation = proposal.entries.find(entry => entry.type === "reconciliation-recorded");
    assert.deepEqual(observation && observation.type === "reconciliation-recorded" && observation.observation,
      { reconciliationId: reconciliation.id, state: "observed", verdict });
    const note = proposal.entries.find(entry => entry.type === "note");
    assert.ok(note?.type === "note" && note.text.includes(`"${outcome}"`) && note.text.includes(`"${verdict}"`));
    const record = replayCase([...history, ...proposal.entries]);
    assert.equal(record.status, status, outcome);
    assert.deepEqual(record.reconciliations, [{ reconciliationId: reconciliation.id, state: "observed", verdict }]);
    // A money case stays unresolvable after every proposal, matched included.
    assert.throws(() => replayCase([...history, ...proposal.entries, { ...resolution, at: LATER }]), /unresolved/);
  }
});

test("incident, partial and finalized-unreconciled are never matched; only F4-closed outcomes are", () => {
  for (const outcome of ["incident", "partial", "finalized-unreconciled", "mismatch", "confirmed", "unresolved"] as const) {
    assert.notEqual(supportVerdictFor(outcome), "matched", outcome);
  }
  const matched = F4_OUTCOMES.filter(outcome => supportVerdictFor(outcome) === "matched");
  assert.deepEqual(matched, ["matched", "proven-no-dispatch", "finalized-no-success"]);
  const mismatched = F4_OUTCOMES.filter(outcome => supportVerdictFor(outcome) === "mismatched");
  assert.deepEqual(mismatched, ["mismatch", "incident"]);
});

test("the outcome list equals the F4 Outcome union in frontier-reconcile", () => {
  // A file read, not an import: recon packages may not import frontier packages.
  const path = fileURLToPath(new URL("../../../frontier-reconcile/src/model.synthetic.ts", import.meta.url));
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const alias = source.statements.find((node): node is ts.TypeAliasDeclaration =>
    ts.isTypeAliasDeclaration(node) && node.name.text === "Outcome");
  assert.ok(alias && ts.isUnionTypeNode(alias.type));
  const members = alias.type.types.map(member => {
    assert.ok(ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal));
    return member.literal.text;
  });
  assert.deepEqual([...F4_OUTCOMES], members);
  assert.equal(new Set(F4_OUTCOMES).size, 9);
});

test("mismatched moves the case to in-progress from every other status", () => {
  const waiting: CaseEntry = { ...baseEntry, id: "entry-wait", type: "status-changed", status: "waiting-on-user" };
  const working: CaseEntry = { ...baseEntry, id: "entry-work", type: "status-changed", status: "in-progress" };
  for (const outcome of ["mismatch", "incident"] as const) {
    const fromWaiting = followUpFor(outcome, context(replayCase([opening, waiting])));
    assert.equal(fromWaiting.entries[0]?.type, "status-changed");
    assert.equal(replayCase([opening, waiting, ...fromWaiting.entries]).status, "in-progress");
    // Already in progress: no redundant status entry.
    const fromWorking = followUpFor(outcome, context(replayCase([opening, working])));
    assert.deepEqual(fromWorking.entries.map(entry => entry.type), ["reconciliation-recorded", "note"]);
    assert.equal(replayCase([opening, working, ...fromWorking.entries]).status, "in-progress");
    const history = resolvedHistory();
    const fromResolved = followUpFor(outcome, context(replayCase(history)));
    assert.deepEqual(fromResolved.entries.map(entry => entry.type), ["status-changed", "reconciliation-recorded", "note"]);
    const record = replayCase([...history, ...fromResolved.entries]);
    assert.equal(record.status, "in-progress");
    assert.equal("resolution" in record, false);
  }
});

test("a resolved case reopens before any observation that replay would refuse", () => {
  const history = resolvedHistory();
  for (const outcome of F4_OUTCOMES) {
    const proposal = followUpFor(outcome, context(replayCase(history)));
    const record = replayCase([...history, ...proposal.entries]);
    if (supportVerdictFor(outcome) === "matched") {
      assert.deepEqual(proposal.entries.map(entry => entry.type), ["reconciliation-recorded", "note"]);
      assert.equal(record.status, "resolved");
    } else {
      assert.equal(proposal.entries[0]?.type, "status-changed");
      assert.equal(record.status, "in-progress");
      // Without the reopening entry, replay refuses the observation.
      assert.throws(() => replayCase([...history, ...proposal.entries.slice(1)]), /unresolved/);
    }
  }
  // A new, unlinked reconciliation on a resolved case: reopen, link, observe.
  const proposal = followUpFor("matched", context(replayCase(history), { reconciliationId: "recon-second" }));
  assert.deepEqual(proposal.entries.map(entry => entry.type),
    ["status-changed", "reference-linked", "reconciliation-recorded", "note"]);
  assert.equal(replayCase([...history, ...proposal.entries]).status, "in-progress");
});

test("an unlinked reconciliation gets a link entry before the observation", () => {
  const record = replayCase([opening]);
  const proposal = followUpFor("partial", context(record, { reconciliationId: "recon-new" }));
  assert.deepEqual(proposal.entries.map(entry => entry.type), ["reference-linked", "reconciliation-recorded", "note"]);
  const replayed = replayCase([opening, ...proposal.entries]);
  assert.ok(replayed.references.some(link => link.kind === "reconciliation" && link.id === "recon-new"));
  assert.equal(replayed.status, "open");
});

test("entries are labelled synthetic only when the source is synthetic, with deterministic ids", () => {
  const record = replayCase([opening]);
  const labelled = followUpFor("mismatch", context(record));
  assert.ok(labelled.entries.every(entry => entry.synthetic === true));
  assert.deepEqual(labelled.entries.map(entry => entry.id), ["f4-1:status", "f4-1:observation", "f4-1:note"]);
  const plain = followUpFor("mismatch", context(record, { synthetic: false }));
  assert.ok(plain.entries.every(entry => !Object.hasOwn(entry, "synthetic")));
  for (const entry of plain.entries) assert.doesNotThrow(() => validateEntry(entry));
  assert.deepEqual(followUpFor("mismatch", context(record)), labelled);
});

test("output is frozen and the input case is not mutated", () => {
  const record = replayCase([opening]);
  const before = structuredClone(record);
  const proposal = followUpFor("incident", context(record));
  assert.deepEqual(record, before);
  assert.ok(Object.isFrozen(proposal) && Object.isFrozen(proposal.entries));
  assert.ok(proposal.entries.every(entry => Object.isFrozen(entry)));
  assert.throws(() => { (proposal.entries as CaseEntry[]).push(proposal.entries[0]!); }, TypeError);
});

test("unknown or hostile outcomes fail closed", () => {
  const record = replayCase([opening]);
  for (const bad of ["mismatched", "MATCHED", "matched ", "", "toString", "__proto__", "constructor",
    "resolved", undefined, null, 0, {}, ["matched"]]) {
    assert.throws(() => followUpFor(bad as unknown as F4Outcome, context(record)), /Invalid reconciliation follow-up/);
    assert.throws(() => supportVerdictFor(bad as unknown as F4Outcome), /Invalid reconciliation follow-up/);
  }
});

test("malformed context fails closed", () => {
  const record = replayCase([opening]);
  const invalid = /Invalid (?:reconciliation follow-up|support record)/;
  assert.throws(() => followUpFor("matched", undefined as unknown as FollowUpContext), invalid);
  assert.throws(() => followUpFor("matched", context(record, { at: "2025-12-31T23:59:59.000Z" })), invalid);
  assert.throws(() => followUpFor("matched", context(record, { at: "2026-01-01 02:00" })), invalid);
  assert.throws(() => followUpFor("matched", context(record, { idPrefix: " " })), invalid);
  assert.throws(() => followUpFor("matched", context(record, { synthetic: "yes" as unknown as boolean })), invalid);
  assert.throws(() => followUpFor("matched", context(record, { reconciliationId: "" })), invalid);
  assert.throws(() => followUpFor("matched", context(record, { actorId: "" })), invalid);
  assert.throws(() => followUpFor("matched", context({ ...record, status: "closed" } as unknown as Case)), invalid);
  assert.throws(() => followUpFor("matched", context({ ...record, references: undefined } as unknown as Case)), invalid);
  // A credential-shaped reference is refused before any entry is returned.
  assert.throws(() => followUpFor("matched", context(record, { reconciliationId: "a".repeat(64) })), SecretInputError);
});
