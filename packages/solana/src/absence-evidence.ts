/**
 * Absence evidence for a held order (owner pick B2, rehearsal D11). Specs:
 * docs/bark/engineering/order-contract/SPEC.md section 1.4, docs/execution.md.
 *
 * A signed order whose outcome is unknown stays held: "Outcome unknown. Don't retry."
 * `reconcileAbsence` (packages/execution/src/order-state.ts) releases it on two proofs.
 * - Proof A: a finalized block height is past the order's last valid one. It can no longer land.
 * - Proof B: nothing that matches the order executed in its validity window.
 *
 * This module builds the record that call reads, or says why there is none. It is a pure function
 * over reads the caller already made:
 * - the payer's finalized history window (readAddressHistoryWindow);
 * - the payer's balances through that window (replayReceipts, one row for each listed transaction);
 * - the destination's lamports at both ends of the window;
 * - one finalized bank (getEpochInfo) and the signature lookup (getSignatureStatuses).
 *
 * The match rule is a proposal pending Q2: what counts as a matching transaction (SPEC section 7).
 * It is the conservative reading. Any payer debit or destination credit inside the window counts as
 * a match. The amount, the asset and the program do not matter, so the user's other trades block
 * too.
 * - A debit is a net fall of the payer's lamports or tokens in one single transaction. A failed
 *   transaction that cost the payer its fee is a debit too.
 * - A credit is a net rise of the destination's lamports, of tokens it owns, or of its own tokens
 *   when the destination is itself a token account.
 * - Each transaction is judged alone. A later refund never hides an earlier debit.
 *
 * The balances also check the listing. A node can miss history without an error, for example
 * between its own ledger and long-term storage. So the payer's lamports must run without a gap from
 * the opening read, through each listed transaction, and on to the closing read. The destination's
 * lamports must equal its opening read plus what the listed transactions moved.
 *
 * What the evidence does not show:
 * - Token credits to the destination in a transaction that never names the payer. The payer signs
 *   the order's own transaction, so that one always names it.
 * - A transaction missing from the listing, when it moved tokens but neither account's lamports.
 * - A token account the payer gives away while someone else pays the fee. `TokenDelta.owner` is the
 *   owner afterwards. When the payer pays the fee, the fee is the debit.
 *
 * Missing is never absent. An incomplete window, an unread transaction or a balance gap gives no
 * evidence. The `synthetic` and `profile` labels come from the caller and are never assumed. Until
 * the N1 fence opens, reconcileAbsence admits synthetic test-profile evidence only, so any other
 * reads give none here either. They still get every other reason, which is what a devnet drill
 * needs.
 *
 * No network call, no send path, no signer, no call into the execution package. Devnet and localnet
 * only; same-model review is not an audit.
 */

import type { AddressHistoryWindow } from "./address-history.js";
import { PublicKey } from "./public-key.js";
import { isReadRecord } from "./read-transport-error.js";
import type { BalanceObservation, ReceiptRow } from "./receipt-replay.js";

/** The label every result carries while order-contract SPEC section 7 Q2 is open. */
export const ABSENCE_MATCH_RULE = "proposal pending Q2: what counts as a matching transaction";

/** The held order, as its record and recovery terms name it. */
export interface HeldOrder {
  /** The first signature of the transaction the payer signed. */
  readonly signature: string;
  readonly payer: string;
  readonly destination: string;
  /** The slot its validity window starts at. */
  readonly startSlot: number;
  readonly lastValidBlockHeight: bigint;
}

/** Slot and block height of one bank, from one `getEpochInfo` reply. */
export interface ExpiryBank {
  readonly commitment: "processed" | "confirmed" | "finalized";
  readonly slot: number;
  readonly blockHeight: bigint;
}

/** One account's lamports in the slot before the window and in its last slot. */
export interface AccountReads {
  readonly account: string;
  readonly opening: BalanceObservation;
  readonly closing: BalanceObservation;
}

/** The balance facts of one listed transaction. A null fact was not read; it is never zero. */
export type AbsenceReceipt = Pick<ReceiptRow, "signature" | "slot" | "finality" | "balance" | "lamportDeltas" | "tokenDeltas">;

/** The payer's reads. A `ReceiptReplay` of the payer has this shape. */
export interface PayerReads extends AccountReads {
  /** One per window entry, oldest first (the window lists newest first). */
  readonly rows: readonly AbsenceReceipt[];
}

export interface AbsenceEvidenceInput {
  /** What the reads below are. Never label any real read as synthetic data. */
  readonly synthetic: boolean;
  readonly profile: string;
  readonly order: HeldOrder;
  readonly bank: ExpiryBank;
  /**
   * The order's `getSignatureStatuses` entry, searched through the whole history, from a bank at or after
   * `bank`. Null when there is none. Undefined when it was not looked up, or when an older bank answered.
   */
  readonly status: unknown;
  /** The payer's history window, read with the order's signature as a run signature. */
  readonly window: AddressHistoryWindow;
  readonly payer: PayerReads;
  readonly destination: AccountReads;
}

/**
 * Exactly the fields `reconcileAbsence` reads for a signed order.
 * A type alias, so that it can be passed as the open record that call takes.
 */
export type AbsenceEvidence = Readonly<{
  synthetic: true;
  profile: "test";
  signature: string;
  commitment: "finalized";
  status: null;
  blockHeight: bigint;
  /** The slot of the bank `blockHeight` was read from. */
  slot: number;
  /** First slot the payer's history covers. */
  historyFromSlot: number;
  payer: string;
  destination: string;
  matchingDebit: false;
  matchingCredit: false;
}>;

/**
 * - `match`: something in the window may be this order. It stays held.
 * - `pending`: the order can still land.
 * - `unknown`: a proof is missing, or the reads do not fit together.
 * - `fenced`: the reads are not synthetic test-profile reads (N1).
 */
export type AbsenceReasonKind = "match" | "pending" | "unknown" | "fenced";

export interface AbsenceReason {
  readonly kind: AbsenceReasonKind;
  /** The transaction it is about; null when it names none. */
  readonly signature: string | null;
  /** Fixed text plus public chain facts (slots, heights, amounts), never text from a provider. */
  readonly text: string;
}

export interface AbsenceEvidenceResult {
  readonly matchRule: typeof ABSENCE_MATCH_RULE;
  /** Null unless every check holds. */
  readonly evidence: AbsenceEvidence | null;
  /** Everything in the way; empty exactly when there is evidence. */
  readonly reasons: readonly AbsenceReason[];
}

type Say = (kind: AbsenceReasonKind, text: string, signature?: string) => void;

function refuse(name: string, expected: string): never {
  throw new TypeError("absence evidence: " + name + " must be " + expected);
}

function fieldsOf(value: unknown, name: string): Record<string, unknown> {
  return isReadRecord(value) ? value : refuse(name, "an object");
}

/** A copy of a list; a hole becomes undefined, which every reader below refuses. */
function listOf(value: unknown, name: string): unknown[] {
  return Array.isArray(value) ? [...value] : refuse(name, "a list");
}

function plainText(value: unknown, name: string): string {
  return typeof value === "string" ? value : refuse(name, "a string");
}

function slotOf(value: unknown, name: string): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : refuse(name, "a slot number");
}

function amountOf(value: unknown, name: string): bigint {
  return typeof value === "bigint" && value >= 0n ? value : refuse(name, "a bigint of at least 0");
}

function deltaOf(value: unknown, name: string): bigint {
  return typeof value === "bigint" ? value : refuse(name, "a bigint");
}

/** A canonical base58 address. A mistyped one would match no credit, and that would read as "none". */
function addressOf(value: unknown, name: string): string {
  if (typeof value === "string" && value.length <= 44) {
    try {
      if (new PublicKey(value).toBase58() === value) return value;
    } catch {
      // Not base58, or not 32 bytes: refused below.
    }
  }
  return refuse(name, "a base58 address");
}

function readsOf(value: unknown, name: string): AccountReads {
  const { account, opening, closing } = fieldsOf(value, name);
  const observed = (read: unknown, at: string): BalanceObservation => {
    const { lamports, slot } = fieldsOf(read, at);
    return { lamports: amountOf(lamports, at + ".lamports"), slot: slotOf(slot, at + ".slot") };
  };
  return {
    account: plainText(account, name + ".account"),
    opening: observed(opening, name + ".opening"),
    closing: observed(closing, name + ".closing"),
  };
}

/** A transaction in the window. */
function entryOf(value: unknown): { signature: string; slot: number } {
  const { signature, slot } = fieldsOf(value, "window entry");
  return { signature: plainText(signature, "window entry signature"), slot: slotOf(slot, "window entry slot") };
}

/** A signature the window was read for; its slot is null when no used page lists it. */
function runOf(value: unknown): { signature: string; slot: number | null } {
  const { signature, slot } = fieldsOf(value, "window run entry");
  return { signature: plainText(signature, "window run signature"), slot: slot === null ? null : slotOf(slot, "window run slot") };
}

interface Movement {
  account: string;
  owner: string | null;
  delta: bigint;
}

interface Receipt {
  signature: string;
  slot: number | null;
  finalized: boolean;
  balance: { pre: bigint; post: bigint } | null;
  lamports: Movement[] | null;
  tokens: Movement[] | null;
}

function receiptOf(value: unknown, name: string): Receipt {
  const { signature, slot, finality, balance, lamportDeltas, tokenDeltas } = fieldsOf(value, name);
  const movements = (list: unknown, at: string, owned: boolean): Movement[] | null => list === null ? null
    : listOf(list, at).map((entry) => {
      const { account, owner, delta } = fieldsOf(entry, at + " entry");
      return {
        account: plainText(account, at + " account"), delta: deltaOf(delta, at + " delta"),
        owner: !owned || owner === null ? null : plainText(owner, at + " owner"),
      };
    });
  const held = balance === null ? null : fieldsOf(balance, name + ".balance");
  return {
    signature: plainText(signature, name + ".signature"),
    slot: slot === null ? null : slotOf(slot, name + ".slot"),
    finalized: finality === "finalized",
    balance: held === null ? null : { pre: amountOf(held.pre, name + ".balance.pre"), post: amountOf(held.post, name + ".balance.post") },
    lamports: movements(lamportDeltas, name + ".lamportDeltas", false),
    tokens: movements(tokenDeltas, name + ".tokenDeltas", true),
  };
}

/** Each field used below, read once and checked; wrong shapes throw. */
function checkedInput(input: AbsenceEvidenceInput) {
  const { synthetic, profile, order, bank, status, window, payer, destination } = fieldsOf(input, "the input");
  const held = fieldsOf(order, "order");
  const tip = fieldsOf(bank, "bank");
  const history = fieldsOf(window, "window");
  const payerFields = fieldsOf(payer, "payer");
  return {
    admitted: synthetic === true && profile === "test",
    order: {
      signature: plainText(held.signature, "order.signature"),
      payer: addressOf(held.payer, "order.payer"),
      destination: addressOf(held.destination, "order.destination"),
      startSlot: slotOf(held.startSlot, "order.startSlot"),
      lastValidBlockHeight: amountOf(held.lastValidBlockHeight, "order.lastValidBlockHeight"),
    },
    bank: {
      finalized: tip.commitment === "finalized",
      slot: slotOf(tip.slot, "bank.slot"),
      blockHeight: amountOf(tip.blockHeight, "bank.blockHeight"),
    },
    status,
    window: {
      address: plainText(history.address, "window.address"),
      complete: history.coverage === "complete",
      fromSlot: slotOf(history.fromSlot, "window.fromSlot"),
      toSlot: slotOf(history.toSlot, "window.toSlot"),
      entries: listOf(history.entries, "window.entries").map(entryOf),
      run: listOf(history.runSignatures, "window.runSignatures").map(runOf),
    },
    payer: readsOf(payerFields, "payer"),
    receipts: listOf(payerFields.rows, "payer.rows").map((row) => receiptOf(row, "payer row")),
    destination: readsOf(destination, "destination"),
  };
}

type Checked = ReturnType<typeof checkedInput>;

/** Proof A, and the two lookups of the order's own signature. */
function checkOrder({ admitted, order, bank, status, window }: Checked, say: Say): void {
  if (!admitted) say("fenced", "the reads are not synthetic test-profile reads; the N1 fence admits no others");
  if (!bank.finalized) say("unknown", "the block height was not read at finalized commitment");
  if (bank.blockHeight > bank.slot) {
    say("unknown", "block height " + bank.blockHeight + " is past slot " + bank.slot + ", so they are not one bank");
  }
  if (bank.slot < order.startSlot) say("unknown", "the bank at slot " + bank.slot + " is older than the order's start slot " + order.startSlot);
  if (bank.blockHeight <= order.lastValidBlockHeight) {
    say("pending", "block height " + bank.blockHeight + " is not past " + order.lastValidBlockHeight + ", so the transaction can still land");
  }
  if (status === undefined) say("unknown", "the order's signature was never looked up, so nothing says it was not found");
  else if (status !== null) say("match", "the order's signature has a chain status, which decides the outcome", order.signature);

  const own = window.run.filter((run) => run.signature === order.signature);
  if (own.length === 0) say("unknown", "the window was not read with the order's signature");
  if ([...own, ...window.entries].some((listed) => listed.signature === order.signature && listed.slot !== null)) {
    say("match", "the payer's history lists the order's own transaction; its chain status decides the outcome", order.signature);
  }
}

/** The window covers the order's validity window, and the balances are its two ends. */
function checkCoverage({ order, bank, window, payer, destination }: Checked, say: Say): void {
  if (window.address !== order.payer) say("unknown", "the window lists another address, not the payer");
  if (!window.complete) say("unknown", "the payer's history is incomplete, so finding nothing there proves nothing");
  if (window.fromSlot > order.startSlot) {
    say("unknown", "the window starts at slot " + window.fromSlot + ", later than the order's start slot " + order.startSlot);
  }
  if (window.toSlot < bank.slot) say("unknown", "the window ends at slot " + window.toSlot + ", short of the bank at slot " + bank.slot);
  const ends = (name: string, reads: AccountReads, account: string): void => {
    if (reads.account !== account) say("unknown", "the " + name + " balances are another account's");
    if (reads.opening.slot + 1 !== window.fromSlot) {
      say("unknown", "the " + name + "'s opening read is at slot " + reads.opening.slot + ", not just before slot " + window.fromSlot);
    }
    if (reads.closing.slot !== window.toSlot) {
      say("unknown", "the " + name + "'s closing read is at slot " + reads.closing.slot + ", not the window's last slot " + window.toSlot);
    }
  };
  ends("payer", payer, order.payer);
  ends("destination", destination, order.destination);
}

/** Proof B: each listed transaction judged alone, and the balances around them all. */
function checkMovements({ order, window, payer, receipts, destination }: Checked, say: Say): void {
  // A net fall of the payer proves a debit and a net rise of the destination proves a credit, even
  // when no listed transaction made it. The other direction only proves that a movement is missing.
  const payerGap = (gap: bigint, where: string): void => {
    if (gap < 0n) say("match", "the payer lost " + -gap + " lamports " + where + " in no listed transaction");
    if (gap > 0n) say("unknown", "the payer gained " + gap + " lamports " + where + " in no listed transaction");
  };
  const { entries } = window;
  if (receipts.length !== entries.length) {
    say("unknown", receipts.length + " payer rows for " + entries.length + " listed transactions");
    return;
  }
  // Null after a transaction whose balances were not read: nothing compares with it.
  let payerLamports: bigint | null = payer.opening.lamports;
  let destinationLamports: bigint | null = destination.opening.lamports;
  for (const [at, receipt] of receipts.entries()) {
    const entry = entries[entries.length - 1 - at]!;
    const { signature } = entry;
    const { balance, lamports, tokens } = receipt;
    if (receipt.signature !== signature) {
      say("unknown", "payer row " + (at + 1) + " is another transaction's; rows go oldest first", signature);
      return;
    }
    if (!receipt.finalized || balance === null || lamports === null || tokens === null) {
      say("unknown", "the balances of this transaction were not all read", signature);
    } else if (receipt.slot !== entry.slot) {
      say("unknown", "the window and its payer row give this transaction different slots", signature);
    }
    if (balance !== null && payerLamports !== null) payerGap(balance.pre - payerLamports, "ahead of slot " + entry.slot);
    payerLamports = balance === null ? null : balance.post;

    const credited = (lamports ?? []).filter((movement) => movement.account === order.destination);
    if (lamports === null) destinationLamports = null;
    else if (destinationLamports !== null) destinationLamports = credited.reduce((sum, movement) => sum + movement.delta, destinationLamports);

    if (tokens?.some((token) => token.owner === null)) say("unknown", "a token balance changed and its owner was not reported", signature);
    if ((balance !== null && balance.post < balance.pre) || tokens?.some((token) => token.owner === order.payer && token.delta < 0n)) {
      say("match", "this transaction at slot " + entry.slot + " debited the payer", signature);
    }
    if (credited.some((movement) => movement.delta > 0n) || tokens?.some((token) =>
      (token.owner === order.destination || token.account === order.destination) && token.delta > 0n)) {
      say("match", "this transaction at slot " + entry.slot + " credited the destination", signature);
    }
  }
  if (payerLamports !== null) payerGap(payer.closing.lamports - payerLamports, "before the closing read");
  if (destinationLamports !== null) {
    const gap = destination.closing.lamports - destinationLamports;
    if (gap > 0n) say("match", "the destination gained " + gap + " lamports in no listed transaction");
    if (gap < 0n) say("unknown", "the destination lost " + -gap + " lamports in no listed transaction");
  }
}

/**
 * Builds the evidence `reconcileAbsence` reads for a held, signed order, or lists every reason against it.
 *
 * The caller's reads, in this order:
 * 1. Before the quote: the lamports of the payer and of the destination, at finalized, from one bank.
 * 2. Once the outcome is unknown: `bank` and `status`, repeated until the height has passed.
 * 3. The closing lamports of both, with `minContextSlot` set to the slot of `bank`.
 * 4. The payer's window, from the opening slot plus one to the closing slot.
 * 5. One replay row for each window entry, oldest first.
 *
 * Take the opening read just before the quote: older debits inside the window block too. The payer
 * also needs one listed transaction older than the window, or the window is never complete.
 *
 * Throws TypeError only for input of the wrong shape. Reads that prove too little never throw.
 * `reconcileAbsence` repeats its own checks against the order it holds.
 */
export function buildAbsenceEvidence(input: AbsenceEvidenceInput): AbsenceEvidenceResult {
  const checked = checkedInput(input);
  const reasons: AbsenceReason[] = [];
  const say: Say = (kind, text, signature) => {
    reasons.push({ kind, signature: signature ?? null, text });
  };
  checkOrder(checked, say);
  checkCoverage(checked, say);
  checkMovements(checked, say);
  if (reasons.length > 0) return { matchRule: ABSENCE_MATCH_RULE, evidence: null, reasons };
  const { order, bank, window } = checked;
  const evidence: AbsenceEvidence = Object.freeze({
    synthetic: true, profile: "test", signature: order.signature, commitment: "finalized", status: null,
    blockHeight: bank.blockHeight, slot: bank.slot, historyFromSlot: window.fromSlot,
    payer: order.payer, destination: order.destination, matchingDebit: false, matchingCredit: false,
  });
  return { matchRule: ABSENCE_MATCH_RULE, evidence, reasons };
}
