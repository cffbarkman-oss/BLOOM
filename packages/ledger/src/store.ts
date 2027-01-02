/** Local, append-only facts; no ledger balances, entitlements or settlement are computed. */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isClaimFact, receiptsOfClaim, type ClaimTrace } from "./claim-facts.js";
import { decodeRecord, encodeRecord, parseRecord } from "./codec.js";
import type { BeneficiaryId, ClaimReceipt, JournalEntry, LedgerRecord, ProjectId } from "./types.js";

export interface LedgerReadStore {
  /** Detached records in append order, not an authoritative or complete history. */
  records(): readonly LedgerRecord[];
  /**
   * Optional scoped read: detached matching records in append order, exactly the facts that a caller
   * would select from records(). It throws whenever records() would throw. An empty result means no
   * record matched, never a zero balance. A store without it is read through records().
   * checkClaimConsistency compares the two reads.
   */
  claimFacts?(projectId: ProjectId, beneficiary: BeneficiaryId): readonly (JournalEntry | ClaimReceipt)[];
  /** Optional scoped read of the receipts that touch one claim, under the same rules as claimFacts. */
  claimReceipts?(claim: ClaimTrace): readonly ClaimReceipt[];
}

export interface LedgerStore extends LedgerReadStore {
  /**
   * Exact replay is a no-op; a different record with the same table-local id/key is a conflict.
   * A claim replayed under a new id and key passes unseen. Record claims with recordClaimReceipt.
   * A malformed record, or one with a negative quantity, throws before the log or its file changes.
   */
  append(record: LedgerRecord): "appended" | "duplicate";
}

export class RecordConflictError extends Error {
  override readonly name = "RecordConflictError";
}

/** Names a record without its contents: a faulty read can hand over the record of another person. */
export interface ClaimFactReference {
  /** As the store supplied it. A faulty read can name a kind that the ledger does not have. */
  readonly kind: string;
  readonly id: string;
}

export type ClaimConsistency =
  /** Neither read holds a claim fact, so nothing was compared. This is not an all-clear. */
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  /** Both reads agree on this many facts. It does not show that the log is complete or a claim was paid. */
  | { readonly status: "consistent"; readonly compared: number }
  | {
    readonly status: "inconsistent";
    /** The log holds these claim facts, and claimFacts left them out. */
    readonly missing: readonly ClaimFactReference[];
    /** claimFacts gave one id twice, or the log repeats an id or idempotency key among these facts. */
    readonly duplicated: readonly ClaimFactReference[];
    /** claimFacts gave these out of append order, with other contents, or without a match in the log. */
    readonly mismatched: readonly ClaimFactReference[];
  };

function idKey(record: LedgerRecord): string {
  return JSON.stringify([record.kind, record.id]);
}

function idempotencyKey(record: LedgerRecord): string | undefined {
  return "idempotencyKey" in record ? JSON.stringify([record.kind, record.idempotencyKey]) : undefined;
}

function referenceTo(record: LedgerRecord): ClaimFactReference {
  return { kind: record.kind, id: record.id };
}

/**
 * Holds claimFacts to its contract: exactly the claim facts of records(), once each, in append order.
 * It only reads, and it repairs nothing. It validates the whole log, so use it for audits and adapter
 * tests, not for every request. Two receipts of one claim with separate ids and keys are two facts
 * here. Whether they record one payout is for checkClaimReplay to say.
 */
export function checkClaimConsistency(
  store: LedgerReadStore, projectId: ProjectId, beneficiary: BeneficiaryId,
): ClaimConsistency {
  let returned: readonly LedgerRecord[] | undefined;
  let logged: readonly LedgerRecord[];
  try {
    // Copies: no later change, and no code of the store, can affect the comparison.
    returned = structuredClone(store.claimFacts?.(projectId, beneficiary));
    // Comparing records() with itself would always agree, so that would be a false all-clear.
    if (returned === undefined) return { status: "unavailable", reason: "Ledger record store has no scoped claim read" };
    const log = structuredClone(store.records());
    if (!Array.isArray(returned) || !Array.isArray(log)) throw new Error("Expected ledger record lists");
    for (const record of returned) {
      if (typeof record.kind !== "string" || typeof record.id !== "string") throw new Error("Expected named ledger records");
    }
    // One invalid record could be a damaged claim of this person. So every record has to be valid.
    logged = Array.from(log, record => parseRecord(record, false))
      .filter(record => isClaimFact(record, projectId, beneficiary));
  } catch {
    return { status: "unavailable", reason: "Ledger records could not be read and compared" };
  }
  const places = new Map<string, number>();
  const keys = new Set<string | undefined>();
  const found = new Set<string>();
  const duplicated = new Map<string, ClaimFactReference>();
  const mismatched = new Map<string, ClaimFactReference>();
  for (const [place, fact] of logged.entries()) {
    const id = idKey(fact);
    const key = idempotencyKey(fact);
    // append refuses both repeats, so such a log was not written through it.
    if (places.has(id) || keys.has(key)) duplicated.set(id, referenceTo(fact));
    if (!places.has(id)) places.set(id, place);
    keys.add(key);
  }
  let latest = -1;
  for (const fact of returned) {
    const id = idKey(fact);
    const place = places.get(id);
    const again = found.has(id);
    found.add(id);
    if (again) duplicated.set(id, referenceTo(fact));
    if (place === undefined || !isDeepStrictEqual(fact, logged[place]) || (place < latest && !again)) {
      mismatched.set(id, referenceTo(fact));
    } else {
      latest = Math.max(latest, place);
    }
  }
  const missing = [...places].filter(([id]) => !found.has(id)).map(([, place]) => referenceTo(logged[place]));
  if (missing.length + duplicated.size + mismatched.size > 0) {
    return { status: "inconsistent", missing, duplicated: [...duplicated.values()], mismatched: [...mismatched.values()] };
  }
  return logged.length === 0 ? { status: "unknown" } : { status: "consistent", compared: logged.length };
}

export class InMemoryLedgerStore implements LedgerStore {
  private readonly log: LedgerRecord[] = [];
  private readonly ids = new Map<string, LedgerRecord>();
  private readonly keys = new Set<string>();

  append(record: LedgerRecord): "appended" | "duplicate" {
    this.assertOpen();
    const snapshot = parseRecord(record, false);
    const existing = this.ids.get(idKey(snapshot));
    if (existing !== undefined && isDeepStrictEqual(snapshot, existing)) return "duplicate";
    this.assertUnique(snapshot);
    // Persist first; a failed disk append never advances the in-memory record history.
    this.persist(snapshot);
    this.replay(snapshot);
    return "appended";
  }

  records(): readonly LedgerRecord[] {
    this.assertOpen();
    return structuredClone(this.log);
  }

  claimFacts(projectId: ProjectId, beneficiary: BeneficiaryId): readonly (JournalEntry | ClaimReceipt)[] {
    this.assertOpen();
    // Select before copying, so the copy grows with the matches, not with the log.
    return structuredClone(this.log.filter(record => isClaimFact(record, projectId, beneficiary)));
  }

  claimReceipts(claim: ClaimTrace): readonly ClaimReceipt[] {
    this.assertOpen();
    return structuredClone(receiptsOfClaim(this.log, claim));
  }

  private assertUnique(record: LedgerRecord): void {
    if (this.ids.has(idKey(record))) throw new RecordConflictError("Duplicate ledger record id");
    const key = idempotencyKey(record);
    if (key !== undefined && this.keys.has(key)) throw new RecordConflictError("Duplicate ledger idempotency key");
  }

  protected replay(record: LedgerRecord): void {
    this.assertUnique(record);
    this.log.push(record);
    this.ids.set(idKey(record), record);
    const key = idempotencyKey(record);
    if (key !== undefined) this.keys.add(key);
  }

  protected assertOpen(): void {}
  protected persist(_record: LedgerRecord): void {}
}

/** Single-writer JSONL prototype, never a payment authority. TODO(Q08): production datastore/durability. */
export class FileLedgerStore extends InMemoryLedgerStore {
  private writeFailed = false;
  private readonly path: string;

  constructor(path: string) {
    super();
    // Bind the journal at open; a later change to cwd must not redirect appends.
    this.path = resolve(path);
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(this.path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (content.length === 0) return;
    if (!content.endsWith("\n")) throw new Error("Incomplete ledger record log");
    for (const [index, line] of content.slice(0, -1).split("\n").entries()) {
      try {
        this.replay(decodeRecord(line));
      } catch (error) {
        throw new Error("Invalid ledger record log at line " + (index + 1), { cause: error });
      }
    }
  }

  protected override assertOpen(): void {
    if (this.writeFailed) throw new Error("Ledger write failed previously; reopen and validate the log");
  }

  protected override persist(record: LedgerRecord): void {
    const line = encodeRecord(record) + "\n";
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, line, { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      // A write error may have left a partial line; do not present stale history as current data.
      this.writeFailed = true;
      throw error;
    }
  }
}
