import type { Evidence } from "@bark/evidence";

/** Marketplace DTOs must not publish approval badges or unchecked provider fields.
 * This is a field-name backstop, not a semantic or legal judgement (TODO Q05).
 */
export function marketCopy<T>(value: T): T {
  const copy = structuredClone(value);
  const visit = (item: unknown, ancestors: Set<object>): void => {
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "bigint") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item !== "object" || item === null || ancestors.has(item) ||
        (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype))
      throw new TypeError("Marketplace response requires plain finite data");
    ancestors.add(item);
    for (const [key, child] of Object.entries(item)) {
      if (["safe", "verified", "trusted", "paidplacement", "sponsoredrank"].includes(key.normalize("NFKC").toLowerCase().replace(/[-_ ]/g, "")))
        throw new TypeError("Marketplace response contains a disallowed field");
      visit(child, ancestors);
    }
    ancestors.delete(item);
  };
  visit(copy, new Set());
  return copy;
}

/** Evidence arrives already constructed by @bark/evidence; validate its state
 * and scoped coverage before using observed values as rank inputs.
 */
export function assertEvidence<T>(entry: Evidence<T>, valid: (value: T) => boolean): void {
  const { examined, total } = entry.coverage;
  for (const count of [examined, total])
    if (count !== null && (!Number.isSafeInteger(count) || count < 0)) throw new TypeError("Invalid coverage");
  if (examined !== null && total !== null && examined > total) throw new TypeError("Invalid coverage");
  if (entry.kind === "prediction") throw new TypeError("Marketplace accepts observations only");
  if (entry.kind !== "fact" && entry.kind !== "interpretation" && entry.kind !== "risk")
    throw new TypeError("Invalid observation kind");
  if (entry.state === "observed") {
    if (!valid(entry.value)) throw new TypeError("Invalid observed value");
  } else if ((entry.state !== "unknown" && entry.state !== "unavailable") || entry.value !== null) {
    throw new TypeError("Invalid missing evidence state");
  }
}
