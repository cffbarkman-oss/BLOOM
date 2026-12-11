/**
 * What an order record may hold.
 *
 * The file store refuses a row it cannot vouch for, and one refused row marks the whole store
 * incomplete: no order can be read or reconciled until the file is repaired by hand. So nothing may
 * be saved that the loader would refuse. The reconciler asks this function before every save and
 * the loader asks it for every row it reads, on the record as it is held in memory, so there is no
 * second rule to drift.
 *
 * Extra fields are not a defect: a stored row may carry labels this module does not know.
 */

import type { OrderRecord } from "./order-state.js";

/** Names the first field the store could not keep, or null when the record is storable. */
export function orderRecordDefect(record: OrderRecord): string | null {
  if (!record) return "record";
  if (typeof record.requestId !== "string" || !record.requestId) return "requestId";
  if (typeof record.lastValidBlockHeight !== "bigint" || record.lastValidBlockHeight < 0n) {
    return "lastValidBlockHeight";
  }
  if (!Number.isSafeInteger(record.createdAt)) return "createdAt";
  if (!Number.isSafeInteger(record.updatedAt)) return "updatedAt";
  if (!(record.signature === null || typeof record.signature === "string")) return "signature";
  if (!(record.slot === null || (Number.isSafeInteger(record.slot) && record.slot >= 0))) return "slot";
  if (record.replaceable !== undefined && record.replaceable !== false) return "replaceable";
  if (!Array.isArray(record.history) || !record.history.length ||
      !record.history.every(h => h && Number.isSafeInteger(h.at) &&
        (h.note === undefined || typeof h.note === "string")) ||
      record.history.at(-1)?.state !== record.state) return "history";
  return null;
}
