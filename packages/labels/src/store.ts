/**
 * A file-backed label store.
 *
 * @bark/labels validates and resolves labels but persists nothing, which made item 13 a
 * half-feature: every label lived only as long as the process. This is the smallest store that
 * fixes that, following the same pattern as the event store - JSONL, append-only, torn lines
 * tolerated - because a second storage idiom in one repository is a second thing to get wrong.
 *
 * Validation happens on write and on read: imported labels must also carry provenance.
 *
 * The file keeps every distinct row, so its answers never depend on which row came first. A claim that
 * contradicts another stays on record beside it. So does a withdrawal (`revoke`). A withdrawn label
 * stays withdrawn, whatever is added before or after. `resolveFor` lists such disputes in `conflicts`;
 * `provenanceFor` also gives the reasons.
 */

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createLogger, observabilityMetrics, type Logger, type ObservabilityMetrics } from "@bark/telemetry";
import {
  creatorLabelEvidence,
  gateCreatorLabel,
  type CreatorEvidenceReading,
  type CreatorLabelTrust,
  type CreatorSubject,
} from "./gate-creator-label-trust.js";
import { resolve, validateLabel, type LabelCoverage, type LabelError, type LabelRecord, type Resolution } from "./labels.js";
import {
  observationOf,
  provenanceErrors,
  walletProvenance,
  type ProvenancedLabel,
  type WalletProvenance,
} from "./merge-conflicting-provenance.js";

export interface AddResult {
  added: number;
  duplicates: number;
  rejected: LabelError[];
}

export interface LabelStoreTelemetry {
  logger?: Logger;
  metrics?: ObservabilityMetrics;
}

type StoreOperation = "load" | "recover" | "append";
type StoreEvent = "write-failed" | "read-failed" | "poisoned" | "recovered";

/** Provenance of one wallet's stored labels. No stored label is ever `verified`. */
export interface StoredProvenance extends WalletProvenance {
  readonly coverage: Readonly<LabelCoverage>;
}

/**
 * Identity of a label record: the same claim observed twice is one label (`observationOf`). A
 * withdrawal is identified by all of its fields, so no two of them contradict each other.
 */
function keyOf(row: ProvenancedLabel): string {
  if (row.standing !== "revoked") return JSON.stringify(observationOf(row));
  const { address, label, kind, source, confidence, observedAt, evidence } = row;
  return JSON.stringify([address, label, kind, source, confidence, observedAt, evidence ?? null, "revoked"]);
}

/** Equal for two rows about one label, which is a wallet, a kind and a text. */
function nameOf({ address, kind, label }: LabelRecord): string {
  return JSON.stringify([address, kind, label]);
}

function sameClaim(a: LabelRecord, b: LabelRecord): boolean {
  return a.kind === b.kind && a.confidence === b.confidence && a.evidence === b.evidence;
}

/** True when a creator label is about this token, on its network or without naming one. */
function namesToken({ kind, evidence }: LabelRecord, token: CreatorSubject): boolean {
  return kind === "creator" && (evidence === "mint:" + token.mint || evidence === creatorLabelEvidence(token));
}

/**
 * The format of a withdrawal row: a label row with this version and the standing `revoked`. A build
 * that does not know withdrawals refuses the version, so it cannot read the row as a live label.
 */
const WITHDRAWAL_VERSION = 2;

const KINDS: ReadonlySet<unknown> = new Set<LabelRecord["kind"]>([
  "exchange", "creator", "fund", "bot", "team", "personal", "contract", "behavior",
]);

/**
 * Check the row format before passing untrusted data on. A row is an unversioned claim or a withdrawal.
 * Another standing is refused. It describes one check at one time, and a row cannot vouch for itself.
 */
function isLabelRow(value: unknown): value is ProvenancedLabel {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const versioned = Object.hasOwn(row, "schemaVersion");
  return !Object.hasOwn(row, "version") &&
    (row.standing === undefined ? !versioned
      : row.standing === "revoked" && (!versioned || row.schemaVersion === WITHDRAWAL_VERSION)) &&
    typeof row.address === "string" &&
    typeof row.label === "string" &&
    KINDS.has(row.kind) &&
    typeof row.source === "string" &&
    typeof row.confidence === "number" &&
    typeof row.observedAt === "number" && Number.isFinite(row.observedAt) &&
    (row.evidence === undefined || typeof row.evidence === "string");
}

/**
 * Several handles may use the same file in one process. Each synchronous add refreshes,
 * deduplicates and appends before another handle can enter; queries refresh too.
 * Concurrent writes from other processes are not supported.
 */
export class FileLabelStore {
  private readonly path: string;
  /** Every distinct row in file order: claims, claims that contradict them, and withdrawals. */
  private records: ProvenancedLabel[];
  /** The distinct claims behind each key. Several of them contradict each other. */
  private keys: Map<string, ProvenancedLabel[]>;
  private duplicateRows = 0;
  private problems: string[] = [];
  private writeUncertain = false;
  private readonly logger: Logger;
  private readonly metrics: ObservabilityMetrics;
  private readonly failedWrites = new Set<StoreOperation>();
  private observedRejectedRows = 0;
  private observedUnterminatedTail = false;

  constructor(path: string, telemetry: LabelStoreTelemetry = {}) {
    this.path = path;
    this.logger = telemetry.logger ?? createLogger("label-store");
    this.metrics = telemetry.metrics ?? observabilityMetrics;
    this.records = [];
    this.keys = new Map();
    this.refresh();
  }

  /** No paths, addresses, label text, evidence or original exceptions enter diagnostics. */
  private observe(event: StoreEvent, operation: StoreOperation, counts: Record<string, number> = {}): void {
    try { void Promise.resolve(this.metrics.store("label", event)).catch(() => {}); } catch {}
    try {
      void Promise.resolve(this.logger.log(
        event === "recovered" ? "info" : event === "poisoned" ? "warn" : "error",
        "store." + event.replace("-", "_"), { store: "label", operation, ...counts },
      )).catch(() => {});
    } catch {}
  }

  private observeProblems(operation: StoreOperation, unterminated: boolean): void {
    if ((this.problems.length > 0 && this.problems.length !== this.observedRejectedRows) ||
        (unterminated && !this.observedUnterminatedTail)) {
      this.observe("poisoned", operation, { rejectedRows: this.problems.length });
    }
    this.observedRejectedRows = this.problems.length;
    this.observedUnterminatedTail = unterminated;
  }

  private attemptWrite(operation: StoreOperation, write: () => void | boolean, reconciling = false): void {
    try {
      if (write() === true) reconciling = true;
    } catch (error) {
      this.failedWrites.add(operation);
      this.observe("write-failed", operation);
      if (this.writeUncertain) this.observe("poisoned", operation);
      throw error;
    }
    const wasFailed = this.failedWrites.delete(operation);
    if (operation === "recover" && reconciling) this.failedWrites.delete("append");
    if (wasFailed || reconciling) this.observe("recovered", operation);
  }

  /** Health is local persistence/readability, never a claim that a wallet is unlabelled. */
  healthState(): "ok" | "degraded" | "unknown" {
    try {
      this.refresh();
      return this.problems.length > 0 || this.writeUncertain || this.observedUnterminatedTail || this.failedWrites.size > 0
        ? "degraded" : "ok";
    } catch {
      return "degraded";
    }
  }

  private load(content: string): void {
    // Replace the in-memory view on every rescan, including the diagnostics.
    this.records = [];
    this.keys = new Map();
    this.problems = [];
    this.duplicateRows = 0;
    for (const [index, line] of content.split("\n").entries()) {
      if (line.trim().length === 0) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        this.problems.push("line " + (index + 1) + ": not JSON");
        continue; // a torn final line is a crash artifact, not a reason to refuse the store
      }
      if (!isLabelRow(record)) {
        this.problems.push("line " + (index + 1) + ": invalid or unsupported label schema");
        continue;
      }
      // Like add without a clock, validate structural provenance independently of wall time.
      const errors = provenanceErrors(record);
      if (errors.length > 0) {
        this.problems.push("line " + (index + 1) + ": " + errors.map((error) => error.code).join(", "));
        continue;
      }
      const key = keyOf(record);
      const known = this.keys.get(key) ?? [];
      if (known.some((prior) => sameClaim(prior, record))) {
        this.duplicateRows += 1;
        continue;
      }
      if (known.length > 0) this.problems.push("line " + (index + 1) + ": conflicting-claim");
      this.keep(key, record);
    }
  }

  private keep(key: string, row: ProvenancedLabel): void {
    this.records.push(row);
    const known = this.keys.get(key);
    if (known === undefined) this.keys.set(key, [row]);
    else known.push(row);
  }

  private readContent(): string {
    try {
      return readFileSync(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "";
    }
  }

  private refresh(): void {
    // A failed append must not advance this handle's acknowledged view before recovery.
    if (!this.writeUncertain) {
      try {
        const content = this.readContent();
        this.load(content);
        this.observeProblems("load", content.length > 0 && !content.endsWith("\n"));
      } catch (error) {
        this.observe("read-failed", "load");
        throw error;
      }
    }
  }

  /** Refresh across handles and recover both reopened tails and uncertain writes. */
  private recoverWrite(): boolean {
    const content = this.readContent();
    // Isolate any incomplete final record before writing more JSONL. Keep recovery pending
    // if this itself fails. Like normal appends, recovery is synchronous.
    const unterminated = content.length > 0 && !content.endsWith("\n");
    if (unterminated) {
      appendFileSync(this.path, "\n", "utf8");
    }
    this.load(content);
    this.writeUncertain = false;
    this.observeProblems("recover", unterminated);
    this.observedUnterminatedTail = false;
    return unterminated;
  }

  /**
   * Validates and appends; rejects rather than storing an unsourced claim.
   *
   * A claim that differs from another one with the same source, label and time is reported as
   * `conflicting-claim` and not counted in `added`. It still goes on record beside the other one, so
   * the dispute outlives this call and reads the same whichever claim came first. Coverage is then
   * partial. A row with a `standing` is refused: `revoke` withdraws a label.
   */
  add(incoming: LabelRecord[], now?: number): AddResult {
    return this.append(incoming, (row) => (row.standing === undefined
      ? validateLabel(row, now)
      : [{ code: "invalid-schema", message: "add takes no standing; use revoke to withdraw a label" }]));
  }

  /**
   * Withdraws labels for good. Each row names the label by its wallet, kind and text; `source` and
   * `observedAt` say who withdraws it and when. Evidence is optional at any confidence.
   *
   * The label may be on record already, come later or never. No later claim brings it back, whatever
   * its source. Such a claim is listed as a conflict.
   */
  revoke(withdrawn: readonly LabelRecord[]): AddResult {
    return this.append(
      withdrawn.map((row) => (typeof row === "object" && row !== null ? { ...row, standing: "revoked" as const } : row)),
      (row) => provenanceErrors(row),
    );
  }

  private append(incoming: readonly ProvenancedLabel[], check: (row: ProvenancedLabel) => LabelError[]): AddResult {
    const reconciling = this.writeUncertain || this.observedUnterminatedTail;
    this.writeUncertain = true;
    this.attemptWrite("recover", () => this.recoverWrite(), reconciling);
    const accepted: Array<{ key: string; row: ProvenancedLabel }> = [];
    const staged = new Map<string, ProvenancedLabel[]>();
    const rejected: LabelError[] = [];
    let added = 0;
    let duplicates = 0;

    for (const given of incoming) {
      // One read per field. All public label fields are primitives, so this copy shares nothing.
      const row: unknown = typeof given === "object" && given !== null && !Array.isArray(given) ? { ...given } : given;
      if (!isLabelRow(row)) {
        rejected.push({ code: "invalid-schema", message: "invalid or unsupported label schema" });
        continue;
      }
      const errors = check(row);
      if (errors.length > 0) {
        rejected.push(...errors);
        continue;
      }
      const key = keyOf(row);
      const known = [...(this.keys.get(key) ?? []), ...(staged.get(key) ?? [])];
      if (known.some((prior) => sameClaim(prior, row))) {
        duplicates += 1;
        continue;
      }
      if (known.length === 0) added += 1;
      else rejected.push({ code: "conflicting-claim", message: "claim differs from another one of the same observation; both are on record" });
      staged.set(key, [...(staged.get(key) ?? []), row]);
      accepted.push({ key, row });
    }

    if (accepted.length > 0) {
      this.attemptWrite("append", () => {
        mkdirSync(dirname(this.path), { recursive: true });
        const content = accepted.map(({ row }) =>
          JSON.stringify(row.standing === "revoked" ? { ...row, schemaVersion: WITHDRAWAL_VERSION } : row) + "\n").join("");
        this.writeUncertain = true;
        appendFileSync(this.path, content, "utf8");
        this.writeUncertain = false;
      });
      for (const { key, row } of accepted) this.keep(key, row);
    }
    return { added, duplicates, rejected };
  }

  /** A test for rows whose label is withdrawn, withdrawals included. It covers the rows on record now. */
  private withdrawnTest(): (row: LabelRecord) => boolean {
    const names = new Set(this.records.filter((row) => row.standing === "revoked").map(nameOf));
    return (row) => names.size > 0 && names.has(nameOf(row));
  }

  /**
   * One claim for each observation, without withdrawn labels. Where claims contradict each other, it is
   * the strongest in the order of `resolve`. `rows` has everything.
   */
  all(): LabelRecord[] {
    this.refresh();
    return this.standingClaims().map((record) => ({ ...record }));
  }

  private standingClaims(): LabelRecord[] {
    const isWithdrawn = this.withdrawnTest();
    return [...this.keys.values()].flatMap((known) => {
      const standing = known.filter((row) => !isWithdrawn(row));
      if (standing.length < 2) return standing;
      return [resolve(standing, standing[0]!.address, 0).best!];
    });
  }

  /**
   * Every distinct row on record, with contradicting claims and with withdrawals (standing `revoked`).
   * To merge several stores, pass the rows of all of them to `mergeLabelProvenance`. Give `all` to a
   * reader of plain labels such as `resolve`, which ignores `standing`.
   */
  rows(): ProvenancedLabel[] {
    this.refresh();
    return this.records.map((row) => {
      const copy: ProvenancedLabel & { schemaVersion?: unknown } = { ...row };
      delete copy.schemaVersion;
      return copy;
    });
  }

  /** Line-numbered reasons for rejecting rows during the most recent load or recovery. */
  loadProblems(): string[] {
    this.refresh();
    return [...this.problems];
  }

  /** The number of claims that `all` returns. */
  size(): number {
    this.refresh();
    return this.standingClaims().length;
  }

  private coverage(): LabelCoverage {
    return {
      status: this.problems.length > 0 || this.writeUncertain ? "partial" : "no-rejections",
      acceptedRows: this.keys.size,
      rejectedRows: this.problems.length,
      duplicateRows: this.duplicateRows,
    };
  }

  /**
   * Who created `subject`, for a reader that shows a creator identity. The rules and the errors are
   * those of `gateCreatorLabel`, applied to every stored label; `coverage` is that of `resolveFor`.
   *
   * No stored row can make itself verified: that takes `evidence`, which never comes from this file.
   * The query writes nothing. Labels behind a revoked, expired or conflicting answer remain in
   * the stored history. A file that cannot be read throws.
   *
   * A stored withdrawal does count against a creator. A withdrawn label backs nobody. Once a label
   * about this token and this creator is withdrawn, the answer is `revoked` with the reason
   * `evidence-revoked`, also beside current evidence and a newer label.
   */
  resolveCreator(
    subject: CreatorSubject,
    evidence: CreatorEvidenceReading,
    now: number,
    ttlSeconds?: number,
  ): CreatorLabelTrust & { readonly coverage: Readonly<LabelCoverage> } {
    this.refresh();
    // One read per field, since the token is compared again below. The gate refuses a malformed one.
    const token = typeof subject === "object" && subject !== null
      ? { network: subject.network, genesisHash: subject.genesisHash, mint: subject.mint } : subject;
    const isWithdrawn = this.withdrawnTest();
    const trust = gateCreatorLabel(this.records.filter((row) => !isWithdrawn(row)), token, evidence, now, ttlSeconds);
    const { creator, conflicts, conflictCount } = trust;
    const isRevoked = (creator !== null || trust.reason === "no-label") && this.records.some((row) =>
      isWithdrawn(row) && namesToken(row, token) && (creator === null || creator.address === row.address));
    const answer: CreatorLabelTrust = isRevoked
      ? { status: "revoked", reason: "evidence-revoked", creator: null, conflicts, conflictCount }
      : trust;
    return Object.freeze({ ...answer, coverage: Object.freeze(this.coverage()) });
  }

  /**
   * Resolves one address with the same rules as the in-memory API, exposing import coverage.
   * `best` is a claim, not a verified identity; `resolveCreator` answers who created a token.
   *
   * A withdrawn label is never `best` and is not in `considered`. `conflicts` starts with those
   * of `resolve`. Then come the claims that contradict `best` about its own observation. Claims that
   * assert a withdrawn label come last. So it can hold claims while `best` is null.
   */
  resolveFor(address: string, now: number, ttlSeconds?: number): Resolution {
    this.refresh();
    const isWithdrawn = this.withdrawnTest();
    const own = this.records.filter((row) => row.address === address);
    const resolution = resolve(own.filter((row) => !isWithdrawn(row)).map((row) => ({ ...row })), address, now, ttlSeconds);
    const { best } = resolution;
    const observation = best === null ? null : keyOf(best);
    const contradicting = resolution.considered.filter((row) => row !== best && keyOf(row) === observation);
    const reasserted = walletProvenance(address, own.filter(isWithdrawn), now, ttlSeconds).conflicts
      .filter(({ reason }) => reason === "revoked-and-asserted")
      .flatMap(({ claims }) => claims.filter(({ standing }) => standing !== "revoked").map(({ claim }) => ({ ...claim })));
    return { ...resolution, conflicts: [...resolution.conflicts, ...contradicting, ...reasserted], coverage: this.coverage() };
  }

  /**
   * How far the provenance of each stored label of one wallet holds, and every dispute about it. The
   * file cannot prove a check. So a stored label is `unknown` or `revoked`, never `verified`.
   *
   * An empty list says only that no label of this wallet is on record.
   *
   * @throws as `resolve` does, and when the file cannot be read.
   */
  provenanceFor(address: string, now: number, ttlSeconds?: number): StoredProvenance {
    this.refresh();
    return Object.freeze({
      ...walletProvenance(address, this.records, now, ttlSeconds),
      coverage: Object.freeze(this.coverage()),
    });
  }
}
