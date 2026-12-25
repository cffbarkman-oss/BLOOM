import type { Evidence } from "@bark/evidence";

/** Marketplace DTOs must not publish approval badges or unchecked provider fields.
 * This is a field-name backstop, not a semantic or legal judgement (TODO Q05).
 *
 * The input is checked before it is cloned. structuredClone flattens class
 * instances into plain objects and runs accessors; the clone shows neither.
 * A record without a prototype is plain data.
 */
export function marketCopy<T>(value: T): T {
  checkMarketData(value);
  return structuredClone(value);
}

/** The check `marketCopy` makes, for data that is checked once and copied often. */
export function checkMarketData(value: unknown): void {
  const visit = (item: unknown, ancestors: Set<object>): void => {
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "bigint") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item !== "object" || ancestors.has(item) || !plain(item))
      throw new TypeError("Marketplace response requires plain finite data");
    ancestors.add(item);
    for (const key of Object.keys(item)) {
      if (["safe", "verified", "trusted", "paidplacement", "sponsoredrank"].includes(key.normalize("NFKC").toLowerCase().replace(/[-_ ]/g, "")))
        throw new TypeError("Marketplace response contains a disallowed field");
      // An accessor has no `value`, so it is refused as undefined and never run.
      visit(Object.getOwnPropertyDescriptor(item, key)?.value, ancestors);
    }
    ancestors.delete(item);
  };
  visit(value, new Set());
}

/** Detached copy of a plain tree that passed `checkMarketData`. Equals
 * structuredClone there, several times faster. */
export function plainCopy<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  const copy = (Array.isArray(value) ? new Array(value.length) : {}) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    const item = plainCopy((value as Record<string, unknown>)[key]);
    // Assigning "__proto__" would set the prototype instead of a field.
    if (key === "__proto__") Object.defineProperty(copy, key, { value: item, enumerable: true, configurable: true, writable: true });
    else copy[key] = item;
  }
  return copy as T;
}

function plain(item: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(item);
  return Array.isArray(item) ? prototype === Array.prototype : prototype === Object.prototype || prototype === null;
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
