import { isDeepStrictEqual } from "node:util";
import { canonicalEventId, type EventOrderKey } from "./events.js";

type Observation = EventOrderKey & { payload: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function mergeValue(first: unknown, incoming: unknown, path: string, conflicts: string[]): unknown {
  if (first === undefined) return incoming;
  if (incoming === undefined || isDeepStrictEqual(first, incoming)) return first;
  if (isRecord(first) && isRecord(incoming)) {
    const keys = new Set([...Object.keys(first), ...Object.keys(incoming)]);
    return Object.fromEntries([...keys].map(key => [
      key,
      mergeValue(Object.hasOwn(first, key) ? first[key] : undefined,
        Object.hasOwn(incoming, key) ? incoming[key] : undefined,
        path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"), conflicts),
    ]));
  }
  conflicts.push(path);
  return first;
}

/**
 * Merge observations of the same occurrence. A conflict rejects the incoming observation
 * entirely, so fields from contradictory observations never create a synthetic hybrid.
 * The first display ID is retained; callers can normalize fresh IDs to their canonical key.
 */
export function mergeReplayOccurrence<T extends Observation>(
  first: T,
  incoming: T,
): { event: T; conflictFields: string[] } {
  const id = canonicalEventId(first);
  if (id !== canonicalEventId(incoming)) return { event: first, conflictFields: ["/id"] };
  const conflictFields: string[] = [];
  const merged = mergeValue({ ...first, id }, { ...incoming, id }, "", conflictFields) as T;
  return {
    event: conflictFields.length > 0 ? first : { ...merged, id: first.id },
    conflictFields: conflictFields.sort(),
  };
}
