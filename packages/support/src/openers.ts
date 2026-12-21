/**
 * Case openers (support spec S-1, docs/bark/engineering/support/SPEC.md section 1.1).
 *
 * An opener reads one source record and, when the record shows a money problem a person must
 * look at, appends one `opened` entry to the support journal. Rules:
 *
 * - O-1: an order held as `unknown-pending-reconciliation` ("Outcome unknown. Don't retry.").
 * - O-1b: a hand-off to a wallet that ended without a completed send, whatever the order shows
 *   later, `expired` included. The wallet was asked to sign, so it may have signed and sent the
 *   transaction itself (6 Dec #7, 8 Dec evening B2). With no hand-off recorded no case opens (B1).
 * - O-2: a landed order whose settlement is not `filled`.
 * - O-5: a claim request with no receipt that matches it.
 *
 * One case per source record: the case ID is derived from the source kind and ID, so a retry or
 * a replay returns the case that is already there and appends nothing. Every case opens as
 * `money-related`, so `case.ts` keeps it unresolvable (no settlement or payment authority yet).
 *
 * The input types are structural subsets of the source records (@bark/execution `OrderRecord`
 * and `SettlementReport`, the frontier-wallet gate's committed stage, @bark/ledger `ClaimRequest`
 * and `ClaimReceipt`), so this module adds no package dependency. An opener reads its source once
 * and never writes to it. It never retries, cancels, signs or sends anything, and a case grants
 * no trading authority or consent. Malformed or unknown input throws: it is never read as "no
 * case needed".
 */
import { createHash } from "node:crypto";
import type { CaseRepository } from "./case.js";
import type { Case, CaseCategory, CaseEntry, ReferenceLink } from "./types.js";

export type OpenerRule = "O-1" | "O-1b" | "O-2" | "O-5";
export type CaseSourceKind = "order" | "wallet-attempt" | "claim-request";

/** The note that @bark/execution writes on the quoted step recording a wallet hand-off
 * (`WALLET_HANDOFF_NOTE` in order-record.ts). The tests pin it against the built execution package. */
const HANDOFF_NOTE = "handed to a wallet; awaiting its answer";

const ORDER_STATES: readonly string[] = ["quoted", "signed", "submitted", "unknown-pending-reconciliation",
  "reconciled-absent", "pending", "landed", "failed", "expired", "rejected"];
const SETTLEMENTS: readonly string[] = ["filled", "shortfall", "partial", "empty", "excess-input", "anomaly"];
const WALLET_STAGES: readonly string[] = ["handoff", "verified", "simulation", "dispatch"];

/** Structural subset of @bark/execution `OrderRecord`. */
export interface OrderSource {
  readonly requestId: string;
  readonly state: string;
  readonly signature: string | null;
  readonly history: readonly { readonly state: string; readonly note?: string }[];
}

/** Structural subset of @bark/execution `SettlementReport`. */
export interface SettlementSource {
  readonly status: string;
}

/** One attempt of the frontier-wallet signing gate, reported after the gate returned or threw.
 * `committedStage` is the last stage the reservation committed (null: none, not even `handoff`).
 * `dispatchCompleted` is true only when the gate returned after `dispatch`; anything else is
 * read as not completed.
 */
export interface WalletAttemptSource {
  readonly attempt: string;
  readonly committedStage: "handoff" | "verified" | "simulation" | "dispatch" | null;
  readonly dispatchCompleted: boolean;
}

/** Structural subset of @bark/ledger `ClaimRequest`. */
export interface ClaimRequestSource {
  readonly id: string;
  readonly beneficiaryId: string;
  readonly idempotencyKey: string;
}

/** Structural subset of @bark/ledger `ClaimReceipt`. */
export interface ClaimReceiptSource {
  readonly id: string;
  readonly claimRequestId: string;
  readonly beneficiaryId: string;
  readonly idempotencyKey: string;
}

/** IDs the host binds to the source record. The opener links them; it never resolves them. */
export interface CaseLinks {
  /** The account that owns the source record. The case opens as that account's requester entry. */
  readonly accountId: string;
  /** Opaque host-bound reconciliation ID (types.ts, TODO Q08). Required: a money case needs one. */
  readonly reconciliationId: string;
  readonly quoteId?: string;
  readonly consentId?: string;
  readonly receiptId?: string;
}

/** A claim case links the claim, any disagreeing receipts, the reconciliation and the account. */
export type ClaimLinks = Pick<CaseLinks, "accountId" | "reconciliationId">;

export interface OpenerContext {
  readonly repository: CaseRepository;
  /** Trusted host UTC ISO-8601 time of the opening entry. */
  readonly at: string;
  readonly synthetic?: true;
}

export type CaseOpening =
  | { readonly outcome: "opened"; readonly rule: OpenerRule; readonly case: Case }
  | { readonly outcome: "existing"; readonly case: Case }
  | { readonly outcome: "none"; readonly reason: string };

function refuse(reason: string): never {
  throw new Error("Case opener refused: " + reason);
}

function idOf(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) refuse(field);
  return value;
}

function optionalId(value: unknown, field: string): string | undefined {
  return value === undefined ? undefined : idOf(value, field);
}

function grouped(label: string, value: string): string {
  const hex = createHash("sha256").update(label + "\u0000" + value, "utf8").digest("hex");
  // Hyphens keep the digest out of the journal's key-shaped hex and base58 bands (secrets.ts).
  return [hex.slice(0, 16), hex.slice(16, 32), hex.slice(32, 48), hex.slice(48)].join("-");
}

/** The source key of a record: its kind and a digest of its ID. Raw IDs can be key-shaped,
 * which the journal refuses, so the case is keyed by the digest. It is the case's `subjectId`. */
export function caseSourceKey(kind: CaseSourceKind, sourceId: string): string {
  return kind + ":" + grouped(kind, idOf(sourceId, "source id"));
}

/** The case ID for a source record, opened or not. */
export function supportCaseIdFor(kind: CaseSourceKind, sourceId: string): string {
  return "case:" + caseSourceKey(kind, sourceId);
}

/** The evidence reference that binds a case to one transaction signature. The journal refuses the
 * signature itself (key-shaped base58), so the reference holds only its SHA-256 digest. */
export function signatureEvidence(signature: string): ReferenceLink {
  return { kind: "evidence", id: "signature-sha256:" + grouped("signature", idOf(signature, "signature")) };
}

function readLinks(links: CaseLinks): Required<Pick<CaseLinks, "accountId" | "reconciliationId">> & CaseLinks {
  if (!links || typeof links !== "object") refuse("links");
  const { accountId, reconciliationId, quoteId, consentId, receiptId } = links;
  return {
    accountId: idOf(accountId, "accountId"),
    reconciliationId: idOf(reconciliationId, "reconciliationId"),
    quoteId: optionalId(quoteId, "quoteId"),
    consentId: optionalId(consentId, "consentId"),
    receiptId: optionalId(receiptId, "receiptId"),
  };
}

interface Opening {
  readonly rule: OpenerRule;
  readonly category: CaseCategory;
  readonly summary: string;
  readonly links: readonly ReferenceLink[];
  /** Reference kinds the rule links that the host could not supply. Named, never left out silently. */
  readonly unknown: readonly string[];
}

/** Links the order rules share: quote, consent, receipt, reconciliation, account, signature. */
function orderOpening(rule: OpenerRule, summary: string, links: ReturnType<typeof readLinks>,
  signature: string | null, receiptRequired: boolean): Opening {
  const linked: ReferenceLink[] = [];
  const unknown: string[] = [];
  if (links.quoteId !== undefined) linked.push({ kind: "quote", id: links.quoteId }); else unknown.push("quote");
  if (links.consentId !== undefined) linked.push({ kind: "consent", id: links.consentId }); else unknown.push("consent");
  if (links.receiptId !== undefined) linked.push({ kind: "receipt", id: links.receiptId });
  else if (receiptRequired) unknown.push("receipt");
  linked.push({ kind: "reconciliation", id: links.reconciliationId }, { kind: "account", id: links.accountId });
  if (signature !== null) linked.push(signatureEvidence(signature)); else unknown.push("signature");
  return { rule, category: "trading", summary, links: linked, unknown };
}

function open(context: OpenerContext, kind: CaseSourceKind, sourceId: string, accountId: string,
  decide: () => Opening | string): CaseOpening {
  if (!context || typeof context !== "object") refuse("context");
  const { repository, at, synthetic } = context;
  if (synthetic !== undefined && synthetic !== true) refuse("synthetic");
  const subjectId = caseSourceKey(kind, sourceId);
  const caseId = "case:" + subjectId;
  const existing = (): Case | undefined => {
    const found = repository.get(caseId);
    if (found !== undefined && found.subjectId !== subjectId) refuse("case ID belongs to another source");
    return found;
  };
  const before = existing();
  if (before !== undefined) return { outcome: "existing", case: before };
  const decision = decide();
  if (typeof decision === "string") return { outcome: "none", reason: decision };
  const summary = decision.summary +
    (decision.unknown.length ? " Not linked (unknown): " + decision.unknown.join(", ") + "." : "");
  const entry: CaseEntry = {
    ...(synthetic && { synthetic }),
    id: caseId + ":opened",
    caseId,
    actorId: accountId,
    role: "requester",
    at,
    type: "opened",
    category: decision.category,
    subjectId,
    summary,
    financialImpact: "money-related",
    references: decision.links,
  };
  try {
    return { outcome: "opened", rule: decision.rule, case: repository.append(entry, 0) };
  } catch (error) {
    // Another writer may have opened the same source since the lookup: return its case.
    const raced = existing();
    if (raced !== undefined) return { outcome: "existing", case: raced };
    throw error;
  }
}

/** O-1, O-1b (a hand-off recorded on the order) and O-2. */
export function openOrderCase(context: OpenerContext,
  input: { readonly order: OrderSource; readonly settlement?: SettlementSource; readonly links: CaseLinks }): CaseOpening {
  if (!input || typeof input !== "object" || !input.order || typeof input.order !== "object") refuse("order");
  const { order, settlement, links } = input;
  const { requestId, state, signature, history } = order;
  idOf(requestId, "requestId");
  if (!ORDER_STATES.includes(state)) refuse("order state");
  if (signature !== null) idOf(signature, "signature");
  if (!Array.isArray(history) || history.length === 0) refuse("order history");
  const steps = history.map(step => {
    if (!step || typeof step !== "object") refuse("order history");
    const { state: stepState, note } = step;
    if (!ORDER_STATES.includes(stepState) || (note !== undefined && typeof note !== "string")) refuse("order history");
    return { state: stepState, handoff: stepState === "quoted" && note === HANDOFF_NOTE };
  });
  if (steps[steps.length - 1].state !== state) refuse("order history does not end in the order state");
  let status: string | undefined;
  if (settlement !== undefined) {
    if (!settlement || typeof settlement !== "object") refuse("settlement");
    status = settlement.status;
    if (!SETTLEMENTS.includes(status)) refuse("settlement status");
  }
  const bound = readLinks(links);
  return open(context, "order", requestId, bound.accountId, () => {
    let handoff = -1;
    let submitted = -1;
    steps.forEach((step, index) => {
      if (step.handoff) handoff = index;
      if (step.state === "submitted") submitted = index;
    });
    // An attempt ends when the order leaves quoted and signed. Until then the wallet may still
    // answer and the send may still be recorded, so nothing is decided yet.
    if (handoff > submitted) {
      if (state === "quoted" || state === "signed") return "wallet attempt still in progress";
      return orderOpening("O-1b",
        "O-1b: handed to a wallet, no completed send; order shows " + state + ". Don't retry.",
        bound, signature, false);
    }
    if (state === "unknown-pending-reconciliation") {
      return orderOpening("O-1", "O-1: Outcome unknown. Don't retry.", bound, signature, false);
    }
    if (state === "landed") {
      if (status === undefined) refuse("a landed order needs its settlement");
      if (status === "filled") return "landed and filled";
      return orderOpening("O-2", "O-2: landed with settlement " + status + ".", bound, signature, true);
    }
    return "order " + state + " opens no case";
  });
}

/** O-1b for an attempt of the frontier-wallet gate, keyed on `ConsumedConsent.attempt`. With no
 * committed stage the wallet was never asked to sign, so no case opens (B1). */
export function openWalletAttemptCase(context: OpenerContext,
  input: { readonly attempt: WalletAttemptSource; readonly links: CaseLinks }): CaseOpening {
  if (!input || typeof input !== "object" || !input.attempt || typeof input.attempt !== "object") refuse("attempt");
  const { attempt, committedStage, dispatchCompleted } = input.attempt;
  idOf(attempt, "attempt");
  if (committedStage !== null && !WALLET_STAGES.includes(committedStage)) refuse("wallet stage");
  if (typeof dispatchCompleted !== "boolean") refuse("dispatchCompleted");
  // The gate returns only after a send at the dispatch stage. A completed send at an earlier stage
  // contradicts the record.
  if (dispatchCompleted && committedStage !== "dispatch") refuse("completed send without a dispatch stage");
  const bound = readLinks(input.links);
  return open(context, "wallet-attempt", attempt, bound.accountId, () => {
    if (committedStage === null) return "no hand-off recorded";
    if (dispatchCompleted) return "send completed";
    return orderOpening("O-1b",
      "O-1b: handed to a wallet, no completed send; last stage " + committedStage + ". Don't retry.",
      bound, null, false);
  });
}

/** O-5: a claim request that no receipt matches. A receipt matches only when its request ID,
 * beneficiary and idempotency key all equal the request's. A receipt that names this request but
 * disagrees on the others is not proof of payout: it is linked to the case for a person to check. */
export function openClaimCase(context: OpenerContext, input: {
  readonly request: ClaimRequestSource; readonly receipts: readonly ClaimReceiptSource[]; readonly links: ClaimLinks;
}): CaseOpening {
  if (!input || typeof input !== "object" || !input.request || typeof input.request !== "object") refuse("claim request");
  const { request, receipts, links } = input;
  const { id, beneficiaryId, idempotencyKey } = request;
  idOf(id, "claim request id");
  idOf(beneficiaryId, "beneficiaryId");
  idOf(idempotencyKey, "idempotencyKey");
  if (!Array.isArray(receipts)) refuse("receipts");
  let matched = false;
  const conflicting: string[] = [];
  for (const receipt of receipts) {
    if (!receipt || typeof receipt !== "object") refuse("receipt");
    const fields = { id: receipt.id, claimRequestId: receipt.claimRequestId,
      beneficiaryId: receipt.beneficiaryId, idempotencyKey: receipt.idempotencyKey };
    idOf(fields.id, "receipt id");
    idOf(fields.claimRequestId, "receipt claimRequestId");
    idOf(fields.beneficiaryId, "receipt beneficiaryId");
    idOf(fields.idempotencyKey, "receipt idempotencyKey");
    if (fields.claimRequestId !== id) continue;
    if (fields.beneficiaryId === beneficiaryId && fields.idempotencyKey === idempotencyKey) matched = true;
    else if (!conflicting.includes(fields.id)) conflicting.push(fields.id);
  }
  const bound = readLinks(links);
  return open(context, "claim-request", id, bound.accountId, () => {
    if (matched) return "claim receipt recorded";
    const linked: ReferenceLink[] = [{ kind: "claim", id }];
    for (const receiptId of conflicting) linked.push({ kind: "receipt", id: receiptId });
    linked.push({ kind: "reconciliation", id: bound.reconciliationId }, { kind: "account", id: bound.accountId });
    return {
      rule: "O-5",
      category: "claims",
      summary: conflicting.length
        ? "O-5: claim receipts disagree with the request."
        : "O-5: claim request with no receipt.",
      links: linked,
      unknown: [],
    };
  });
}
