/**
 * What support sees of the B2 close flow (support spec S-6, docs/bark/engineering/support/SPEC.md section 3).
 *
 * An order whose outcome is unknown closes only when two proofs are observed (6 Dec #7, 8 Dec evening B2):
 * proof A, a block height read at finality is past the order's `lastValidBlockHeight`, so it can no longer
 * land; proof B, nothing matching it executed in that window. Only then may the user place a new order, and
 * only with fresh consent. The proof logic itself belongs to the order side (@bark/execution `reconcileAbsence`,
 * later recovery-01). This module only maps what the order side recorded and read to the step that support shows:
 *
 *   1  Outcome unknown. Don't retry.                    in the flow; no proof read yet, and the order is not expired
 *   2  Waiting: can it still land?                      proof A is not observed
 *   3  Waiting: did it already execute?                 proof A is observed, proof B is not
 *   4  Proven not executed. You may place a new order.  both proofs are observed
 *   5  New order needs fresh consent.                   released, and a fresh consent is recorded on the order
 *
 * A proof counts as observed in two ways only. The order carries the receipt `reconcileAbsence` writes when it
 * releases the order (state `reconciled-absent`), or the supplied readings pass the checks `reconcileAbsence`
 * makes on its evidence. Those readings are split in two: the height reading (proof A) and the history reading
 * (proof B). The history must reach the bank where proof A was read, so the pair covers the window that one
 * bank covers in `reconcileAbsence`. Nothing else counts: a processed or confirmed height, expiry alone (an
 * order that shows `expired`), a reading that is `unknown` or `unavailable`, or a reading not taken yet.
 *
 * A matching transaction ends the flow: the order is reconciled as landed or failed, and a case that is open
 * stays open (O-2 when the settlement is not `filled`). So does a chain status on the order itself.
 *
 * The notice "Outcome unknown. Don't retry." stands while the outcome is unknown, steps 1 to 3, and never
 * from step 4 on or outside the flow. Steps 4 and 5 close the attempt, not the case: this module writes
 * nothing, so a support case stays as it is (whether it may resolve before F10/F15 is open question C1).
 *
 * The input types are structural subsets of the @bark/execution records, so this module adds no package
 * dependency. Malformed input throws; it is never read as "not in the flow" or as a proof. A reading that
 * names another signature, payer or destination is not about this order, and is refused the same way.
 */
import type { OrderSource } from "./openers.js";
import type { EvidenceState } from "./types.js";

export const OUTCOME_UNKNOWN = "Outcome unknown. Don't retry.";

/** The support-visible state of each step, copied word for word from the spec's section 3 table. */
export const B2_STEP_LABELS = {
  1: OUTCOME_UNKNOWN,
  2: "Waiting: can it still land?",
  3: "Waiting: did it already execute?",
  4: "Proven not executed. You may place a new order.",
  5: "New order needs fresh consent.",
} as const;

export type B2Step = keyof typeof B2_STEP_LABELS;
export type Commitment = "processed" | "confirmed" | "finalized";

/** Structural subset of @bark/execution `OrderRecord`, as `OrderReconciler.get()` and `all()` present it. */
export interface B2OrderSource extends OrderSource {
  readonly lastValidBlockHeight: bigint;
  readonly slot: number | null;
  readonly recoveryTerms?: {
    readonly payer: string;
    readonly destination: string;
    readonly startSlot: number;
    readonly remainingQuantity: string;
  };
  /** The receipt that `reconcileAbsence` writes: the finalized bank, and the history start it proved absence with. */
  readonly absence?: { readonly slot: number; readonly blockHeight: string; readonly historyFromSlot: number };
  /** The fresh consent recorded on the released order, for its replacement. */
  readonly consentReceipt?: { readonly consentId: string; readonly currentCost: string; readonly expiresAt: number };
  /** Present once a chain status contradicted the absence release (an incident). */
  readonly contradiction?: unknown;
  /** SHA-256 of the message bytes handed to a wallet that never answered (exec-06). */
  readonly handoff?: { readonly messageSha256: string };
}

/** Proof A as read: the block height of one bank, at the commitment it was read at. */
export type HeightReading =
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly commitment: Commitment; readonly slot: number; readonly blockHeight: bigint };

/** Proof B as read through bank `slot`: the status lookup for the order's signature (`status` null: none
 * found) and the payer's history from `historyFromSlot`, with any debit or credit matching the order. */
export type HistoryReading =
  | { readonly state: "unknown" | "unavailable" }
  | {
      readonly state: "observed";
      readonly commitment: Commitment;
      readonly slot: number;
      readonly signature: string | null;
      readonly status: unknown;
      readonly historyFromSlot: number;
      readonly payer: string;
      readonly destination: string;
      readonly matchingDebit: boolean;
      readonly matchingCredit: boolean;
    }
  | {
      readonly state: "observed";
      readonly commitment: Commitment;
      readonly slot: number;
      readonly messageSha256: string;
      readonly historyFromSlot: number;
      readonly payer: string;
      readonly matchingMessage: boolean;
    };

/** One proof as support sees it. Only `observed` proves; `reason` says what is missing. */
export interface ProofView {
  readonly state: EvidenceState;
  readonly reason: string;
}

export type B2View =
  | { readonly flow: "outside"; readonly reason: string }
  | { readonly flow: "left"; readonly reason: string }
  | {
      readonly flow: "b2";
      readonly step: B2Step;
      readonly label: (typeof B2_STEP_LABELS)[B2Step];
      /** The B2 notice, shown while the outcome is unknown (steps 1 to 3); null from step 4 on. */
      readonly notice: typeof OUTCOME_UNKNOWN | null;
      readonly proofA: ProofView;
      readonly proofB: ProofView;
      /** No retry is offered before both proofs; after them, any new order needs a fresh consent. */
      readonly newOrder: "refused" | "fresh-consent-required";
      /** Exact decimal strings from the order record, or "unknown" when the record has none. */
      readonly remaining: { readonly quantity: string; readonly cost: string };
      /** Step 5: the fresh consent recorded on the released order, for the trail of the case. */
      readonly freshConsent: { readonly consentId: string; readonly expiresAt: number } | null;
    };

const HELD = "unknown-pending-reconciliation";
const RELEASED = "reconciled-absent";
/** The note @bark/execution writes on the quoted step that records a wallet hand-off (as in openers.ts). */
const HANDOFF_NOTE = "handed to a wallet; awaiting its answer";
const ORDER_STATES: readonly string[] = ["quoted", "signed", "submitted", HELD, RELEASED, "pending", "landed",
  "failed", "expired", "rejected"];
const CHAIN_STATUS_STATES: readonly string[] = ["pending", "landed", "failed"];
const COMMITMENTS: readonly string[] = ["processed", "confirmed", "finalized"];
const EVIDENCE: readonly string[] = ["unknown", "unavailable", "observed"];
const SHA256_HEX = /^[0-9a-f]{64}$/u;

function refuse(reason: string): never {
  throw new Error("B2 view refused: " + reason);
}

function validSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) refuse(field);
  return value;
}

function readTerms(order: B2OrderSource): NonNullable<B2OrderSource["recoveryTerms"]> | undefined {
  const terms = order.recoveryTerms;
  if (terms === undefined) return undefined;
  if (!terms || typeof terms !== "object" || !validSlot(terms.startSlot) ||
      typeof terms.remainingQuantity !== "string" || !/^[1-9]\d*$/.test(terms.remainingQuantity)) refuse("recovery terms");
  return { payer: text(terms.payer, "recovery terms"), destination: text(terms.destination, "recovery terms"),
    startSlot: terms.startSlot, remainingQuantity: terms.remainingQuantity };
}

function readHeight(reading: HeightReading | undefined): HeightReading | undefined {
  if (reading === undefined) return undefined;
  if (!reading || typeof reading !== "object" || !EVIDENCE.includes(reading.state)) refuse("height reading");
  if (reading.state !== "observed") return { state: reading.state };
  const { commitment, slot, blockHeight } = reading;
  if (!COMMITMENTS.includes(commitment) || !validSlot(slot) || typeof blockHeight !== "bigint" || blockHeight < 0n) {
    refuse("height reading");
  }
  return { state: "observed", commitment, slot, blockHeight };
}

function readHandoff(order: B2OrderSource, hasHandoffStep: boolean): string | undefined {
  const handoff = order.handoff;
  if (handoff === undefined) return undefined;
  if (!handoff || typeof handoff !== "object" || typeof handoff.messageSha256 !== "string" ||
      !SHA256_HEX.test(handoff.messageSha256) || !hasHandoffStep) refuse("handoff record");
  return handoff.messageSha256;
}

function readHistory(reading: HistoryReading | undefined, order: B2OrderSource,
  terms: ReturnType<typeof readTerms>, handoffDigest: string | undefined): HistoryReading | undefined {
  if (reading === undefined) return undefined;
  if (!reading || typeof reading !== "object" || !EVIDENCE.includes(reading.state)) refuse("history reading");
  if (reading.state !== "observed") return { state: reading.state };
  if ("messageSha256" in reading) {
    const raw = reading as Record<string, unknown>;
    const { commitment, slot, messageSha256, historyFromSlot, payer, matchingMessage } = reading;
    if (!COMMITMENTS.includes(commitment) || !validSlot(slot) || !validSlot(historyFromSlot) ||
        typeof messageSha256 !== "string" || !SHA256_HEX.test(messageSha256) ||
        typeof matchingMessage !== "boolean") refuse("history reading");
    if (raw.signature !== undefined || raw.status !== undefined ||
        raw.matchingDebit !== undefined || raw.matchingCredit !== undefined) {
      refuse("unsigned history reading must not mix signature or transfer fields");
    }
    if (order.signature !== null || handoffDigest === undefined) refuse("message history reading on an order without an unsigned hand-off");
    if (messageSha256 !== handoffDigest) refuse("history reading names another message");
    if (terms === undefined) refuse("a history reading needs the order's recovery terms");
    if (payer !== terms.payer) refuse("history reading names another payer");
    return { state: "observed", commitment, slot, messageSha256, historyFromSlot, payer, matchingMessage };
  }
  const { commitment, slot, signature, status, historyFromSlot, payer, destination, matchingDebit, matchingCredit } = reading;
  if (!COMMITMENTS.includes(commitment) || !validSlot(slot) || !validSlot(historyFromSlot) || status === undefined ||
      typeof matchingDebit !== "boolean" || typeof matchingCredit !== "boolean") refuse("history reading");
  // A reading about another transaction or address says nothing about this order, not even a match.
  if (signature !== order.signature) refuse("history reading names another signature");
  if (signature === null && status !== null) refuse("history reading has a status but the order has no signature");
  if (terms === undefined) refuse("a history reading needs the order's recovery terms");
  if (payer !== terms.payer || destination !== terms.destination) refuse("history reading names another payer or destination");
  return { state: "observed", commitment, slot, signature, status, historyFromSlot, payer, destination,
    matchingDebit, matchingCredit };
}

function readRelease(order: B2OrderSource, terms: ReturnType<typeof readTerms>, held: boolean, handoffDigest: string | undefined): void {
  const receipt = order.absence;
  if (!receipt || typeof receipt !== "object") refuse("a released order needs its absence receipt");
  if (terms === undefined || (order.signature === null && handoffDigest === undefined) || !held) {
    refuse("absence receipt on an order that was never held");
  }
  const { slot, blockHeight, historyFromSlot } = receipt;
  if (!validSlot(slot) || slot < Math.max(terms.startSlot, order.slot ?? 0) || !validSlot(historyFromSlot) ||
      historyFromSlot > terms.startSlot || typeof blockHeight !== "string" || !/^\d+$/.test(blockHeight) ||
      BigInt(blockHeight) <= order.lastValidBlockHeight) refuse("absence receipt does not prove absence");
}

function readConsent(order: B2OrderSource): B2OrderSource["consentReceipt"] {
  const receipt = order.consentReceipt;
  if (receipt === undefined) return undefined;
  if (!receipt || typeof receipt !== "object" || typeof receipt.currentCost !== "string" ||
      !/^\d+$/.test(receipt.currentCost) || !Number.isSafeInteger(receipt.expiresAt)) refuse("consent receipt");
  return { consentId: text(receipt.consentId, "consent receipt"), currentCost: receipt.currentCost, expiresAt: receipt.expiresAt };
}

function proofA(order: B2OrderSource, terms: ReturnType<typeof readTerms>, reading: HeightReading | undefined): ProofView {
  if (reading === undefined) {
    return { state: "unknown", reason: order.state === "expired" ? "expiry alone: no finalized height read" : "not read yet" };
  }
  if (reading.state !== "observed") return { state: reading.state, reason: "height reading " + reading.state };
  if (reading.commitment !== "finalized") {
    return { state: "unknown", reason: "height read at " + reading.commitment + "; only a finalized height counts" };
  }
  if (reading.blockHeight <= order.lastValidBlockHeight) {
    return { state: "unknown", reason: "finalized height not past lastValidBlockHeight; it can still land" };
  }
  if (reading.slot < Math.max(terms?.startSlot ?? 0, order.slot ?? 0)) {
    return { state: "unknown", reason: "height read at a bank before the order's window" };
  }
  return { state: "observed", reason: "finalized height past lastValidBlockHeight" };
}

function proofB(order: B2OrderSource, terms: ReturnType<typeof readTerms>, handoffDigest: string | undefined,
  a: ProofView, aSlot: number, reading: HistoryReading | undefined): ProofView {
  if (reading === undefined) return { state: "unknown", reason: "not read yet" };
  if (reading.state !== "observed") return { state: reading.state, reason: "history reading " + reading.state };
  if (a.state !== "observed") return { state: "unknown", reason: "waits for proof A: the window's end is not proven" };
  if (reading.commitment !== "finalized") {
    return { state: "unknown", reason: "history read at " + reading.commitment + "; only finalized history counts" };
  }
  // The order side releases a held order either by signature or, for an unanswered wallet hand-off (exec-06),
  // by the recorded hand-off message digest (matchingMessage: false).
  if (order.signature === null && (handoffDigest === undefined || !("messageSha256" in reading))) {
    return { state: "unknown", reason: "the order has no signature to look up" };
  }
  if (order.state !== HELD) return { state: "unknown", reason: "the order is not held for reconciliation" };
  if (terms === undefined || reading.historyFromSlot > terms.startSlot) {
    return { state: "unknown", reason: "history starts after the order's start slot" };
  }
  if (reading.slot < Math.max(terms.startSlot, order.slot ?? 0, aSlot)) {
    return { state: "unknown", reason: "history ends before the bank of proof A" };
  }
  return { state: "observed", reason: "no matching transaction in the window at finality" };
}

/**
 * Maps an order record, and the proof readings taken for it, to what support shows of the B2 close flow.
 * Pure: it reads its input once and writes to nothing. It never resolves or changes a support case.
 */
export function b2View(input: {
  readonly order: B2OrderSource;
  readonly proofs?: { readonly height?: HeightReading; readonly history?: HistoryReading };
}): B2View {
  if (!input || typeof input !== "object" || !input.order || typeof input.order !== "object") refuse("order");
  const { order } = input;
  if (input.proofs !== undefined && (!input.proofs || typeof input.proofs !== "object")) refuse("proofs");
  const proofs = input.proofs ?? {};
  const { requestId, state, signature, history } = order;
  text(requestId, "requestId");
  if (!ORDER_STATES.includes(state)) refuse("order state");
  if (signature !== null) text(signature, "signature");
  if (typeof order.lastValidBlockHeight !== "bigint" || order.lastValidBlockHeight < 0n) refuse("lastValidBlockHeight");
  if (!(order.slot === null || validSlot(order.slot))) refuse("slot");
  if (!Array.isArray(history) || history.length === 0) refuse("order history");
  let held = false;
  let handoff = -1;
  let submitted = -1;
  history.forEach((step, index) => {
    if (!step || typeof step !== "object" || !ORDER_STATES.includes(step.state) ||
        (step.note !== undefined && typeof step.note !== "string")) refuse("order history");
    if (step.state === HELD) held = true;
    if (step.state === "quoted" && step.note === HANDOFF_NOTE) handoff = index;
    if (step.state === "submitted") submitted = index;
  });
  if (history[history.length - 1].state !== state) refuse("order history does not end in the order state");
  const terms = readTerms(order);
  const handoffDigest = readHandoff(order, handoff >= 0);
  const consent = readConsent(order);
  const height = readHeight(proofs.height);
  const search = readHistory(proofs.history, order, terms, handoffDigest);
  if (consent !== undefined && order.absence === undefined) refuse("consent receipt on an order that was never released");
  // A hand-off with no send recorded after it: the wallet may have signed and sent it itself.
  const unsent = handoff > submitted;

  if (order.contradiction !== undefined) {
    // After the incident, an empty status lookup puts the order on hold again (applyChainStatus). It keeps its
    // receipt and its incident, so it stays the incident: the absence proofs never release it again.
    if (order.absence === undefined || !(CHAIN_STATUS_STATES.includes(state) || state === HELD)) refuse("contradiction record");
    return { flow: "left", reason: "a chain status contradicts the absence release; incident recorded" };
  }
  if (order.absence !== undefined && state !== RELEASED) refuse("absence receipt on an order that is not released");
  if (state === "quoted" || state === "signed") {
    return { flow: "outside", reason: unsent ? "wallet attempt still in progress" : "order " + state + " is not in the B2 flow" };
  }
  const entered = held || unsent;
  if (CHAIN_STATUS_STATES.includes(state)) {
    return entered
      ? { flow: "left", reason: "a chain status for its signature shows " + state + "; reconciled outside B2" }
      : { flow: "outside", reason: "order " + state + " is not in the B2 flow" };
  }
  if (state === "submitted" || ((state === "expired" || state === "rejected") && !unsent)) {
    return { flow: "outside", reason: "order " + state + " is not in the B2 flow" };
  }
  const matched = search?.state === "observed" && ("messageSha256" in search
    ? search.matchingMessage
    : (search.status !== null || search.matchingDebit || search.matchingCredit));
  if (matched) {
    return { flow: "left", reason: "proof B found a matching transaction: reconcile it as landed or as failed" };
  }

  const released = state === RELEASED;
  let a: ProofView;
  let b: ProofView;
  if (released) {
    readRelease(order, terms, held, handoffDigest);
    a = { state: "observed", reason: "in the order's absence receipt" };
    b = { state: "observed", reason: "in the order's absence receipt" };
  } else {
    a = proofA(order, terms, height);
    b = proofB(order, terms, handoffDigest, a, height?.state === "observed" ? height.slot : 0, search);
  }
  let step: B2Step;
  if (released && consent !== undefined) step = 5;
  else if (a.state === "observed" && b.state === "observed") step = 4;
  // An order that shows `expired` is expiry alone (spec section 3): already past step 1, never past step 3.
  else if (height === undefined && search === undefined && state !== "expired") step = 1;
  else step = a.state === "observed" ? 3 : 2;
  const proven = step >= 4;
  return {
    flow: "b2",
    step,
    label: B2_STEP_LABELS[step],
    notice: proven ? null : OUTCOME_UNKNOWN,
    proofA: a,
    proofB: b,
    newOrder: proven ? "fresh-consent-required" : "refused",
    remaining: { quantity: terms?.remainingQuantity ?? "unknown", cost: consent?.currentCost ?? "unknown" },
    freshConsent: consent === undefined ? null : { consentId: consent.consentId, expiresAt: consent.expiresAt },
  };
}
