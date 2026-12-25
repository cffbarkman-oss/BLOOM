/**
 * @bark/solana - zero-dependency Solana primitives.
 *
 * Everything here is intentionally boring and exact: byte codecs, account and
 * message readers, address derivation and integer money math. Product code
 * belongs in higher packages.
 */

export * from "./account-data.js";
export * from "./base58.js";
export * from "./bytes.js";
export * from "./compute-budget.js";
export { isOnCurve } from "./ed25519.js";
export * from "./lookup-table.js";
export * from "./metadata.js";
export * from "./pda.js";
export * from "./public-key.js";
export * from "./program-data.js";
export * from "./tx-version.js";
export * from "./rpc.js";
export * from "./read-transport-error.js";
export * from "./token-account.js";
export * from "./token2022-extensions.js";
export * from "./types.js";
export * from "./units.js";
export * from "./ws.js";

export * from "./denomination.js";

// Devnet rehearsal readers for steps D9 and D11, exported by name.
// New helpers in either module stay internal until listed here.
export { RECEIPT_READ_CONFIG, replayReceipts } from "./receipt-replay.js";
export type {
  BalanceObservation, BarkFeeLegEntry, LamportDelta, ReceiptDisposition, ReceiptReadConfig, ReceiptReason, ReceiptReplay,
  ReceiptReplayInput, ReceiptRow, ReceiptTransactionReader, TokenDelta,
} from "./receipt-replay.js";
export { MAX_WATCHED_ACCOUNTS, OutcomeReadError, observeOutcome, readBalanceSnapshot } from "./outcome-observer.js";
export type {
  BalanceSnapshot, ObservedSignatureStatus, OutcomeAttempt, OutcomeObservation, OutcomeRead, OutcomeReadMethod, WatchedBalance,
} from "./outcome-observer.js";
