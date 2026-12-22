/**
 * What an order record may hold.
 *
 * The file store refuses a row it cannot vouch for, and one refused row marks the whole store
 * incomplete: no order can be read or reconciled until the file is repaired by hand. So nothing may
 * be saved that the loader would refuse. The reconciler asks this function before every save and
 * for every record a persister hands it, and the loader asks it for every row it reads, on the
 * record as it is held in memory, so there is no second rule to drift.
 *
 * Extra fields are not a defect: a stored row may carry labels this module does not know.
 *
 * Two fields tie a record to something outside it, and each has its own rule.
 *
 * **principal** is the id of the API key that created the order, or null. Only that key may read
 * the order through the API (CLAUDE-server-api-008, owner pick P11 of 9 Dec 2026). null binds the
 * order to no key, so no key can read it. A record has to say which: a missing, empty or non-text
 * principal is a defect. Nothing here chooses a principal for a record that has none.
 *
 * **signature** is null or a non-empty string. Chain status is evidence about a signature, so every
 * state other than quoted, expired and rejected is reached only by signing, and a record whose
 * history holds any other state must carry the signature. A record that says landed, pending or
 * held with no signature names no transaction: it is a defect, not an order to look up.
 *
 * One exception, and only for the held state: an order handed to a wallet that never answered
 * (owner pick B2, 8 Dec 2026). The wallet may have signed, so such an order is held, not closed,
 * and Bark has no signature for it yet. Its history shows the hand-off (a quoted step with the
 * hand-off note) directly before the hold. Only the hold follows the hold, or, as the last step,
 * the absence release of owner pick B2: a rejected step on a record with an absence receipt.
 * An order handed to a wallet is never expired, because the wallet may have signed it. A stored
 * history with an expired step after the hand-off is a defect, never a terminal order.
 *
 * **handoff** keeps the SHA-256 of the message bytes that were handed to the wallet, in lowercase hex,
 * if the hand-off recorded them. With no signature, the absence proofs look for that exact message.
 * A record with it must show the hand-off in its history.
 */

import type { OrderRecord } from "./order-state.js";

/** The note of the quoted step that records a hand-off to a wallet (OrderReconciler.markHandedToWallet).
 * Stored vocabulary: saved rows carry this exact text and isHandoff matches it, so it must never change. */
export const WALLET_HANDOFF_NOTE = "handed to a wallet; awaiting its answer";

/** A SHA-256 digest as lowercase hex, the form markHandedToWallet records. */
const SHA256_HEX = /^[0-9a-f]{64}$/u;

function isHandoff(step: OrderRecord["history"][number] | undefined): boolean {
  return step?.state === "quoted" && step.note === WALLET_HANDOFF_NOTE;
}

/** True when the record's history shows that its transaction was handed to a wallet. */
export function handedToWallet(record: OrderRecord): boolean {
  return record.history.some(isHandoff);
}

/**
 * True when a record with no signature may hold the states in its history: quoted, expired and
 * rejected; and the hold, only directly after a hand-off to a wallet. After the hold comes only the
 * hold, or as the last step the absence release, which needs an absence receipt. An expired step
 * never follows a hand-off, since the wallet may have signed it (#161 review).
 */
function unsignedHistory(record: OrderRecord): boolean {
  return record.history.every((h, index) => {
    const before = record.history.slice(0, index);
    if (h.state === "unknown-pending-reconciliation") {
      return before.at(-1)?.state === "unknown-pending-reconciliation" || isHandoff(before.at(-1));
    }
    if (before.some(step => step.state === "unknown-pending-reconciliation")) {
      return h.state === "rejected" && index === record.history.length - 1 && record.absence !== undefined;
    }
    if (h.state === "expired") return !before.some(isHandoff);
    return h.state === "quoted" || h.state === "rejected";
  });
}

/** Names the first field the store could not keep, or null when the record is storable. */
export function orderRecordDefect(record: OrderRecord): string | null {
  if (!record) return "record";
  if (typeof record.requestId !== "string" || !record.requestId) return "requestId";
  if (!(record.principal === null || (typeof record.principal === "string" && record.principal))) return "principal";
  if (typeof record.lastValidBlockHeight !== "bigint" || record.lastValidBlockHeight < 0n) {
    return "lastValidBlockHeight";
  }
  if (!Number.isSafeInteger(record.createdAt)) return "createdAt";
  if (!Number.isSafeInteger(record.updatedAt)) return "updatedAt";
  if (!(record.signature === null || (typeof record.signature === "string" && record.signature))) return "signature";
  if (!(record.slot === null || (Number.isSafeInteger(record.slot) && record.slot >= 0))) return "slot";
  if (record.replaceable !== undefined && record.replaceable !== false) return "replaceable";
  if (!Array.isArray(record.history) || !record.history.length ||
      !record.history.every(h => h && Number.isSafeInteger(h.at) &&
        (h.note === undefined || typeof h.note === "string")) ||
      record.history.at(-1)?.state !== record.state) return "history";
  const handoff = record.handoff;
  if (handoff !== undefined && (!handoff || typeof handoff.messageSha256 !== "string" ||
      !SHA256_HEX.test(handoff.messageSha256) || !handedToWallet(record))) return "handoff";
  // Named by the states that need no signature, so a state this rule does not know needs one.
  if (record.signature === null && !unsignedHistory(record)) return "signature";
  return null;
}
