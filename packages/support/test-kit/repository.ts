/** Dev-only support repository parity; observations are records, not payment
 * authorization. First open is empty, later opens share the committed store. */
import assert from "node:assert/strict";
import type { CaseRepository } from "../src/case.js";
import type { CaseJournal } from "../src/repository.js";
import type { CaseEntry } from "../src/types.js";

const fixture = { synthetic: true, at: "2026-01-01T00:00:00.000Z" } as const;
export const repositoryClock = () => fixture.at;
export interface SyntheticEntry {
  readonly synthetic: true;
  readonly caseId: string;
  readonly id: string;
  readonly nested: { text: string; units: bigint };
}
type Journal = Pick<CaseJournal<SyntheticEntry>, "append" | "caseIds" | "history">;

/** The underlying journal uses expected case version, not entry-global identity. */
export function caseJournalContract(open: () => Journal): void {
  const repo = open();
  assert.deepEqual(repo.caseIds(), []);
  assert.deepEqual(repo.history("missing"), []);
  const first = { synthetic: true as const, caseId: "z-case", id: "entry-1", nested: { text: "note", units: 2n ** 70n } };
  const second = { ...first, id: "entry-2", nested: { text: "second", units: 0n } };
  const other = { ...first, caseId: "a-case" };
  const expected = structuredClone([first, second]);
  repo.append(first, 0);
  assert.throws(() => repo.append(first, 0));
  repo.append(other, 0);
  assert.throws(() => repo.append(second, 2));
  repo.append(second, 1);
  first.nested.text = "mutated input";
  repo.history(first.caseId)[0]!.nested.units = 0n;
  assert.deepEqual(repo.history(first.caseId), expected);
  assert.deepEqual(repo.caseIds(), [first.caseId, other.caseId]);
  const recovered = open();
  assert.deepEqual(recovered.history(first.caseId), expected);
  assert.deepEqual(recovered.history(other.caseId), [{ ...expected[0], caseId: other.caseId }]);
  assert.deepEqual(recovered.caseIds(), [first.caseId, other.caseId]);
}

function opening(caseId: string): Extract<CaseEntry, { type: "opened" }> {
  return { ...fixture, id: "synthetic-opening", caseId, actorId: "synthetic-requester", role: "requester",
    type: "opened", category: "account", subjectId: "synthetic-account", summary: "Synthetic case",
    references: [{ kind: "project", id: "synthetic-project" }], financialImpact: "unknown" };
}

/** Public case repository adds per-case entry uniqueness, replay validation,
 * deterministic state/history and detached records. */
export function caseRepositoryContract(open: () => CaseRepository): void {
  let repo = open();
  const first = opening("z-case"), other = opening("a-case");
  assert.deepEqual(repo.all(), []);
  assert.equal(repo.get(first.caseId), undefined);
  const initial = repo.append(first, 0);
  assert.equal(initial.version, 1);
  assert.equal(initial.financialImpact, "unknown");
  assert.throws(() => repo.append(first, 0));
  repo.append(other, 0); // entry IDs are local to each case
  const note: CaseEntry = { ...fixture, caseId: first.caseId, id: "synthetic-note", actorId: "synthetic-agent",
    role: "support-agent", type: "note", text: "Synthetic note" };
  assert.throws(() => repo.append(note, 0));
  assert.throws(() => repo.append(note, 2));
  assert.equal(repo.append(note, 1).version, 2);
  assert.throws(() => repo.append(note, 2), /Duplicate case entry/);
  assert.deepEqual(repo.history(first.caseId), [first, note]);
  (repo.get(first.caseId)!.references as unknown[]).splice(0);
  (repo.history(first.caseId) as unknown[]).splice(0);
  assert.deepEqual(repo.history(first.caseId), [first, note]);

  const expected = repo.all();
  repo = open();
  assert.deepEqual(repo.all(), expected);
  assert.throws(() => repo.append({ ...note, id: "synthetic-old", at: "2025-01-01T00:00:00.000Z" }, 2), /backwards/);
  assert.deepEqual(repo.all(), expected);
  const status: CaseEntry = { ...fixture, id: "synthetic-progress", caseId: first.caseId, actorId: "synthetic-agent",
    role: "support-agent", type: "status-changed", status: "in-progress" };
  const latest = repo.append(status, 2);
  assert.equal(latest.status, "in-progress");
  assert.equal(latest.version, 3);
  const recovered = open();
  assert.deepEqual(recovered.history(first.caseId), [first, note, status]);
  assert.deepEqual(recovered.history(other.caseId), [other]);
  assert.deepEqual(recovered.get(first.caseId), latest);
  assert.deepEqual(recovered.all().map(row => row.id), [first.caseId, other.caseId]);
}
