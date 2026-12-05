import { fileJournal, memoryJournal } from "./repository.js";
import type { CaseJournal, RepositoryClock } from "./repository.js";
import { assertNoSecrets } from "./secrets.js";
import { timestamp, validateEntry } from "./validate.js";
import type { Case, CaseEntry, EvidenceCitation, ReferenceLink } from "./types.js";

function sameReference(a: ReferenceLink, b: ReferenceLink): boolean {
  return a.kind === b.kind && a.id === b.id;
}

function requireLinked(record: Case, reference: ReferenceLink): void {
  if (!record.references.some(ref => sameReference(ref, reference))) {
    throw new Error("Case reference must be linked first");
  }
}

function requireCitations(record: Case, citations: readonly EvidenceCitation[]): void {
  for (const citation of citations) requireLinked(record, citation.reference);
}

function assertResolvable(record: Case, moneyRecorded: boolean): void {
  if (record.financialImpact === "unknown") throw new Error("Financial impact is unknown");
  const references = record.references.filter(link => link.kind === "reconciliation");
  // Reconciliation links independently trigger the gate. Payment observations
  // cannot be used to relabel a financial case as non-money-related.
  const financial = moneyRecorded || record.financialImpact === "money-related" ||
    record.paymentInstructions.length > 0 || record.compensations.length > 0;
  if (financial && references.length === 0) throw new Error("Reconciliation evidence required");
  for (const reference of references) {
    const observation = record.reconciliations.find(item => item.reconciliationId === reference.id);
    if (observation?.state !== "observed" || observation.verdict !== "matched") {
      throw new Error("Reconciliation remains unresolved");
    }
  }
  // TODO(frontier: F10) Supplied reconciliation facts cannot establish settlement.
  // TODO(frontier: F15) Actual payment/compensation resolution requires reviewed authority (Q06).
  if (financial) throw new Error("unresolved: frontier-pending (F10/F15)");
}

/** Financial history remains relevant even after a later classification change.
 * Imported payment/compensation records are facts only, never payment authority.
 */
export function hasMoneyHistory(entries: readonly CaseEntry[]): boolean {
  return entries.some(entry =>
    ((entry.type === "opened" || entry.type === "financial-impact-recorded") &&
      entry.financialImpact === "money-related") ||
    entry.type === "payment-instruction-recorded" || entry.type === "compensation-recorded");
}

/** Deterministic local projection. It uses recorded observations, not a live
 * reconciliation calculation or provider lookup. No input entry is mutated.
 */
export function replayCase(entries: readonly CaseEntry[]): Case {
  assertNoSecrets(entries);
  let record: Case | undefined;
  const ids = new Set<string>();
  let moneyRecorded = false;
  for (const entry of entries) {
    validateEntry(entry);
    moneyRecorded = moneyRecorded || hasMoneyHistory([entry]);
    if (ids.has(entry.id)) throw new Error("Duplicate case entry");
    ids.add(entry.id);
    if (!record) {
      if (entry.type !== "opened") throw new Error("Case must start with an opening entry");
      if (entry.references.some((link, index) =>
        entry.references.slice(0, index).some(previous => sameReference(link, previous)))) {
        throw new Error("Duplicate case reference");
      }
      record = {
        id: entry.caseId,
        category: entry.category,
        subjectId: entry.subjectId,
        summary: entry.summary,
        openedAt: entry.at,
        updatedAt: entry.at,
        financialImpact: entry.financialImpact,
        references: entry.references,
        reconciliations: [],
        corrections: [],
        compensations: [],
        paymentInstructions: [],
        flags: [],
        intendedNotifications: [],
        version: 1,
        status: "open",
      };
      continue;
    }
    if (entry.caseId !== record.id) throw new Error("Case entry belongs to another case");
    if (timestamp(entry.at) < timestamp(record.updatedAt)) throw new Error("Case time moved backwards");
    record = { ...record, updatedAt: entry.at, version: record.version + 1 };
    switch (entry.type) {
      case "opened":
        throw new Error("Case is already opened");
      case "note":
      case "response-recorded":
        break; // Full text is in the immutable journal.
      case "financial-impact-recorded":
        record = { ...record, financialImpact: entry.financialImpact };
        break;
      case "reference-linked":
        if (record.references.some(link => sameReference(link, entry.reference))) {
          throw new Error("Duplicate case reference");
        }
        record = { ...record, references: [...record.references, entry.reference] };
        break;
      case "reconciliation-recorded":
        requireLinked(record, { kind: "reconciliation", id: entry.observation.reconciliationId });
        record = { ...record, reconciliations: [
          ...record.reconciliations.filter(item => item.reconciliationId !== entry.observation.reconciliationId),
          entry.observation,
        ] };
        break;
      case "status-changed":
        if (entry.status === "resolved") {
          if (record.status === "resolved") throw new Error("Reopen before replacing resolution");
          requireCitations(record, entry.resolution.evidence);
          assertResolvable(record, moneyRecorded);
          record = { ...record, status: "resolved", resolution: entry.resolution };
        } else {
          // Explicit reopening does not remove the original resolution from history.
          if (record.status === "resolved") {
            const { resolution: _prior, ...facts } = record;
            record = { ...facts, status: entry.status };
          } else {
            record = { ...record, status: entry.status };
          }
        }
        break;
      case "correction-recorded":
        requireLinked(record, entry.correction.target);
        requireCitations(record, entry.correction.evidence);
        if (record.corrections.some(correction => correction.id === entry.correction.id)) {
          throw new Error("Duplicate correction record");
        }
        record = { ...record, corrections: [...record.corrections, entry.correction] };
        break;
      case "compensation-recorded":
        requireCitations(record, entry.compensation.evidence);
        if (!record.paymentInstructions.some(instruction => instruction.id === entry.compensation.paymentInstructionId)) {
          throw new Error("Compensation requires a separate instruction record");
        }
        if (record.compensations.some(compensation => compensation.id === entry.compensation.id)) {
          throw new Error("Duplicate compensation record");
        }
        record = { ...record, compensations: [...record.compensations, entry.compensation] };
        break;
      case "payment-instruction-recorded":
        if (entry.instruction.caseId !== record.id) throw new Error("Instruction belongs to another case");
        // Imported snapshots, not a state-transition or approval API.
        record = { ...record, paymentInstructions: [...record.paymentInstructions, entry.instruction] };
        break;
      case "compliance-review-required":
        record = { ...record, flags: ["compliance-review-required"] };
        break;
      case "notification-intended":
        record = { ...record, intendedNotifications: [...record.intendedNotifications, entry.notification] };
        break;
    }
    // A newly unresolved link/observation must be recorded after reopening.
    // A resolved case cannot silently retain a now-invalid resolution.
    if (record.status === "resolved") assertResolvable(record, moneyRecorded);
  }
  if (!record) throw new Error("Case history is empty");
  return structuredClone(record);
}

export interface CaseRepository {
  append(entry: CaseEntry, expectedVersion: number): Case;
  get(caseId: string): Case | undefined;
  history(caseId: string): readonly CaseEntry[];
  all(): readonly Case[];
}

class JournalCaseRepository implements CaseRepository {
  constructor(private readonly journal: CaseJournal<CaseEntry>) {
    // Fail closed on malformed persisted domain histories, not just malformed JSONL.
    for (const caseId of journal.caseIds()) replayCase(journal.history(caseId));
  }

  append(entry: CaseEntry, expectedVersion: number): Case {
    // Inspect the entire input before validation, lookup, or a persistence error
    // could expose any supplied fields.
    assertNoSecrets(entry);
    validateEntry(entry);
    const history = this.journal.history(entry.caseId);
    if (history.length !== expectedVersion) throw new Error("Case version conflict");
    const next = replayCase([...history, entry]);
    this.journal.append(entry, expectedVersion);
    return next;
  }

  get(caseId: string): Case | undefined {
    const entries = this.journal.history(caseId);
    return entries.length ? replayCase(entries) : undefined;
  }

  history(caseId: string): readonly CaseEntry[] {
    return this.journal.history(caseId);
  }

  all(): readonly Case[] {
    return this.journal.caseIds().map(caseId => replayCase(this.journal.history(caseId)));
  }
}

export function inMemoryCaseRepository(clock: RepositoryClock): CaseRepository {
  return new JournalCaseRepository(memoryJournal(clock));
}

/** Local single-writer repository. Uses the same replay rules as memory. */
export function fileCaseRepository(path: string, clock: RepositoryClock): CaseRepository {
  try {
    return new JournalCaseRepository(fileJournal(path, clock));
  } catch {
    // A corrupted external log can contain arbitrary text. Don't expose parser
    // errors or their causes, which can include excerpts of the original input.
    throw new Error("Unable to open support journal");
  }
}
