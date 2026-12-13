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
 */

import type { OrderRecord } from "./order-state.js";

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
  // Named by the states that need no signature, so a state this rule does not know needs one.
  if (record.signature === null &&
      !record.history.every(h => h.state === "quoted" || h.state === "expired" || h.state === "rejected")) {
    return "signature";
  }
  return null;
}
