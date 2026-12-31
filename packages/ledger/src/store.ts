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
   */
  claimFacts?(projectId: ProjectId, beneficiary: BeneficiaryId): readonly (JournalEntry | ClaimReceipt)[];
  /** Optional scoped read of the receipts that touch one claim, under the same rules as claimFacts. */
  claimReceipts?(claim: ClaimTrace): readonly ClaimReceipt[];
}

export interface LedgerStore extends LedgerReadStore {
  /**
   * Exact replay is a no-op; a different record with the same table-local id/key is a conflict.
   * A claim replayed under a new id and key passes unseen. Record claims with recordClaimReceipt.
   */
  append(record: LedgerRecord): "appended" | "duplicate";
}

export class RecordConflictError extends Error {
  override readonly name = "RecordConflictError";
}

function idKey(record: LedgerRecord): string {
  return JSON.stringify([record.kind, record.id]);
}

function idempotencyKey(record: LedgerRecord): string | undefined {
  return "idempotencyKey" in record ? JSON.stringify([record.kind, record.idempotencyKey]) : undefined;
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
