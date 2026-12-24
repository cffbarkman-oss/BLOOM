import { contracts, schemas, type ApiError, type Inputs, type Operation, type Outputs } from "./generated.js";
import type { BarkApiClient } from "./index.js";
import { schemaProblems } from "./schema.js";

export type ClientErrorCode = ApiError["error"]["code"] | "invalid-response" | "transport-failure";
export type ApiErrorKind = Exclude<ClientErrorCode, "upstream_unavailable" | "transport-failure"> | "unavailable";

/** The presentation category is separate from the precise API/transport code.
 * Compliance-pending is an explicit refusal, never inferred from a view. */
export function apiErrorKind(code: ClientErrorCode): ApiErrorKind {
  return code === "upstream_unavailable" || code === "transport-failure" ? "unavailable" : code;
}

export type ReadModelOperation = Extract<Operation, `GET /v1/views/${"r1" | "r2"}/${string}`>;
export type ReadModelEnvelope = Outputs[ReadModelOperation];

export type ReadModelErrorKind = "unavailable" | "stale" | "partial";

/** An optional presentation-level issue with the original validated view.
 * Successful HTTP reads are not automatically thrown away on these states;
 * the caller may display their recorded data and evidence as-is. */
export class ReadModelError<T extends ReadModelEnvelope = ReadModelEnvelope> extends Error {
  override readonly name = "ReadModelError";
  constructor(readonly kind: ReadModelErrorKind, readonly view: T) {
    super("Bark read model: " + kind);
  }
}

/** The presentation issue of a view, or null for none.
 * `BarkApiClient` validates every response against the wire schema, but a
 * direct caller can pass any runtime value. So an absent view, absent data or
 * an undeclared freshness or state is "unavailable", never healthy. A stale
 * marker outranks missing evidence, which outranks "partial". */
export function readModelError<T extends ReadModelEnvelope>(view: T): ReadModelError<T> | null {
  if (view === null || view === undefined) return new ReadModelError("unavailable", view);
  if (view.freshness === "stale" || view.state === "stale") return new ReadModelError("stale", view);
  if (view.data === null || view.data === undefined) return new ReadModelError("unavailable", view);
  // The contract's only freshness value besides "stale". A value added later
  // stays unavailable until this helper classifies it.
  if (view.freshness !== "not-established") return new ReadModelError("unavailable", view);
  switch (view.state) {
    case "partial": return new ReadModelError("partial", view);
    case "observed":
    case "empty": return null; // No assertion of freshness, coverage or action eligibility.
    default: return new ReadModelError("unavailable", view);
  }
}

/** Only view routes that actually declare a cursor input can participate.
 * R2 views have no cursor contract. */
export type ReadModelCursorOperation = {
  [K in ReadModelOperation]: "cursor" extends keyof Inputs[K]["query"] ? K : never;
}[ReadModelOperation];
export type ReadModelCursorView = Outputs[ReadModelCursorOperation];

const cursorRoutes = {
  "GET /v1/views/r1/discovery": true,
  "GET /v1/views/r1/activity/:projectId": true,
  "GET /v1/views/r1/claims/:projectId": true,
} satisfies Record<ReadModelCursorOperation, true>;

export type ReadModelContinuation =
  | { readonly kind: "next"; readonly cursor: string }
  | { readonly kind: "end" }
  | { readonly kind: "unavailable" | "stale" | "partial" };

export type ReadModelPageContinuation = ReadModelContinuation
  | { readonly kind: "limit"; readonly cursor: string }
  | { readonly kind: "repeated-cursor" };

/** The cursor belongs to the recorded collection, not the entire view.
 * "end" means the observed collection reported no continuation, not that
 * unrelated panels are complete or fresh. Missing evidence is not an empty
 * collection. Partial coverage may have an observed continuation.
 *
 * A direct caller can pass any runtime value, so this function never throws.
 * Whatever `readModelError` calls "unavailable" is unavailable here too, with
 * one exception: a "frontier-pending" view still reports the continuation of
 * the collection it recorded. That grants no authority over pending fields. */
export function readModelContinuation(view: ReadModelCursorView): ReadModelContinuation {
  try {
    if (view === null || view === undefined) return { kind: "unavailable" };
    if (view.freshness === "stale" || view.state === "stale") return { kind: "stale" };
    if (view.data === null || view.data === undefined || view.freshness !== "not-established") return { kind: "unavailable" };
    switch (view.state) {
      case "observed":
      case "empty":
      case "partial":
      case "frontier-pending": break;
      default: return { kind: "unavailable" }; // Includes any state added later.
    }
    let evidence;
    switch (view.screen) {
      case "R1-01": evidence = view.data.projects?.evidence; break;
      case "R1-05":
      case "R1-07": evidence = view.data.receipts?.evidence; break;
      default: return { kind: "unavailable" };
    }
    if (evidence?.state !== "observed") return { kind: "unavailable" };
    const collection = evidence.value;
    // Without its recorded items there is no observed collection to end.
    if (!Array.isArray(collection?.items)) return { kind: "unavailable" };
    const cursor = collection.nextCursor;
    if (cursor === undefined) return evidence.coverage === "observed" ? { kind: "end" } : { kind: "partial" };
    return typeof cursor === "string" && cursor.trim() !== "" ? { kind: "next", cursor } : { kind: "unavailable" };
  } catch {
    // A throwing accessor or a revoked proxy gives no evidence either.
    return { kind: "unavailable" };
  }
}

export interface ReadModelPage<T extends ReadModelCursorView> {
  readonly view: T;
  readonly continuation: ReadModelPageContinuation;
}

/** One bounded, sequential, pull-based traversal. Only the cursor changes
 * between requests. Each full view and its provenance are yielded, without
 * merging pages, ignoring evidence gaps, or retrying an error. A page budget
 * is required; the caller decides whether to resume from a "limit" cursor.
 *
 * R1 activity and claims cursors traverse recorded receipts only. They never
 * enable an action or derive entitlement. Leave "partial" and "unavailable"
 * endings distinct from an observed end. */
export async function* paginateReadModel<K extends ReadModelCursorOperation>(
  client: BarkApiClient, operation: K, input: Inputs[NoInfer<K>], options: { readonly maxPages: number },
): AsyncGenerator<ReadModelPage<Outputs[K]>> {
  const { maxPages } = options;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) throw new TypeError("expected a positive page budget");
  if (!Object.hasOwn(cursorRoutes, operation)) throw new TypeError("operation does not expose a view cursor");
  // Check the original closed shape before copying; a clone alone could strip
  // unsupported input fields/prototypes or change accessor semantics.
  if (schemaProblems(contracts[operation].input, input, schemas).length) throw new TypeError("invalid client input");
  const scope = structuredClone(input);
  const query = scope.query;
  let pageInput = scope;
  const seen = new Set<string>();
  if (query.cursor !== undefined) seen.add(query.cursor);
  for (let count = 0; count < maxPages; count++) {
    const view = await client.request(operation, pageInput);
    if (view.mode !== query.mode ||
        (view.screen === "R1-01" && view.data !== null &&
          (!("commitment" in query) || view.data.commitment !== query.commitment))) {
      // Cross-request provenance is not a property of JSON schema alone.
      throw new TypeError("view pagination scope mismatch");
    }
    const next = readModelContinuation(view);
    const continuation: ReadModelPageContinuation = next.kind !== "next" ? next
      : seen.has(next.cursor) ? { kind: "repeated-cursor" }
      : count + 1 === maxPages ? { kind: "limit", cursor: next.cursor }
      : next;
    // Capture the continuation before yielding to the consumer: the exposed
    // object is readonly in TypeScript, but a JavaScript caller could mutate it.
    const advance = continuation.kind === "next" ? continuation.cursor : undefined;
    yield { view, continuation };
    if (advance === undefined) return;
    seen.add(advance);
    pageInput = { ...scope, query: { ...query, cursor: advance } };
  }
}
