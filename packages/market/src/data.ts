import { types } from "node:util";
import type { Evidence } from "@bark/evidence";

const DISALLOWED_NAMES = ["safe", "verified", "trusted", "paidplacement", "sponsoredrank"];
/** A list answer has about 50 different field names. The bound is for data that uses names as keys. */
const MAX_ALLOWED_NAMES = 1_000;

/** True for a field name that shows an approval badge or a paid place, in every spelling of it.
 * This is a field-name backstop, not a semantic or legal judgement (TODO Q05).
 */
export function disallowedName(name: string): boolean {
  return DISALLOWED_NAMES.includes(name.normalize("NFKC").toLowerCase().replace(/[-_ ]/g, ""));
}

/** Returns `disallowedName` with a memory, for one answer that repeats its field names in every row.
 * It remembers at most 1,000 names, and only names that passed. So a refused name is refused every time. A full
 * memory costs time, but it never changes an answer. Make a new one for each answer: nothing is kept after it.
 * `marketCopy` has its own memory, because it must see each inherited name every time.
 */
export function createFieldNameCheck(): (name: string) => boolean {
  const allowed = new Set<string>();
  return name => {
    if (allowed.has(name)) return false;
    if (disallowedName(name)) return true;
    if (allowed.size < MAX_ALLOWED_NAMES) allowed.add(name);
    return false;
  };
}

/** Marketplace DTOs must not publish approval badges or unchecked provider fields.
 *
 * One walk checks the input and copies it. The check reads the input, never a
 * clone. structuredClone flattens class instances into plain objects and runs
 * accessors; the clone shows neither. A record without a prototype is plain data.
 *
 * The copy is what structuredClone returns, and it shares nothing with the input.
 * The one difference: an object that the input holds twice becomes two copies.
 */
export function marketCopy<T>(value: T): T {
  // The objects around the current one. Answers are shallow, so a list is faster than a set.
  const ancestors: object[] = [];
  /** Returns the copy of `item`. Undefined means that it passed, but that structuredClone must copy it. The
   * walk still checks everything after that, so the refusals never depend on who makes the copy.
   * `allowed` holds the names that passed in this answer. The next answer starts without them. */
  const visit = (item: unknown, allowed: Set<string>): unknown => {
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "bigint") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (typeof item !== "object" || ancestors.includes(item) || !plain(item))
      throw new TypeError("Marketplace response requires plain finite data");
    ancestors.push(item);
    const names = Object.keys(item);
    let copied = !needsClone(item, names);
    const list = copied && Array.isArray(item);
    const copy = (list ? [] : {}) as Record<string, unknown>;
    for (const name of names) {
      // The names of a list without holes are 0, 1, 2 and so on.
      if (!list && !allowed.has(name)) {
        if (disallowedName(name)) throw new TypeError("Marketplace response contains a disallowed field");
        // An assignment to an inherited name, such as `__proto__`, may not add a field.
        if (name in Object.prototype) copied = false;
        else if (allowed.size < MAX_ALLOWED_NAMES) allowed.add(name);
      }
      // An accessor has no `value`, so it is refused as undefined and never run.
      const child = visit(Object.getOwnPropertyDescriptor(item, name)?.value, allowed);
      if (child === undefined) copied = false;
      else if (copied) copy[name] = child;
    }
    ancestors.pop();
    return copied ? copy : undefined;
  };
  // A null answer is its own copy, and structuredClone agrees.
  return (visit(value, new Set()) ?? structuredClone(value)) as T;
}

/** True when a copy made field by field could be wrong. */
function needsClone(item: object, names: readonly string[]): boolean {
  // Each of these can have a plain prototype and fields. structuredClone refuses it or keeps its type.
  if (types.isProxy(item) || types.isArgumentsObject(item) || types.isModuleNamespaceObject(item) || ArrayBuffer.isView(item)) return true;
  // Index names come first and ascend. So a list with holes or extra names fails one of the two tests.
  if (Array.isArray(item)) return names.length !== item.length || names.length > 0 && names.at(-1) !== String(names.length - 1);
  // A Map or Date that lost its prototype shows no field. Real answers hold no empty record.
  return names.length === 0;
}

export function plain(item: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(item);
  return Array.isArray(item) ? prototype === Array.prototype : prototype === Object.prototype || prototype === null;
}

/** True when no part of the value can ever change. An accessor can answer
 * differently on every read, even on a frozen object, so it never qualifies. */
export function immutable(value: unknown): boolean {
  return typeof value !== "object" || value === null || Object.isFrozen(value) &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every(property => "value" in property && immutable(property.value));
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
