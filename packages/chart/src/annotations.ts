/**
 * Annotations (CH11-PRIVACY).
 *
 * A chart annotation is anything drawn on top of candles that is not itself price: a market event,
 * a note, or the viewer's own trading activity (a fill, an order, a position). Market events are
 * public by nature. A user's own trading activity is private by nature: a fill drawn on a shared
 * token page would tell everyone what that wallet did.
 *
 * Every annotation therefore carries an audience, and two checks keep private activity out of a
 * public set:
 *
 *   retrieval     - retrieveAnnotations builds the set for one audience from a mixed source. A
 *                   public set gets public annotations only. A private set gets public annotations
 *                   plus the viewer's own private ones, never another account's.
 *   render input  - assertAnnotationRenderInput re-checks a set right before a renderer reads it,
 *                   so a set assembled by any other path cannot smuggle private activity onto a
 *                   public surface.
 *
 * Both checks fail closed. A missing or unknown audience is never read as public; a private
 * activity kind labelled public is a contradiction and refuses the whole set rather than being
 * quietly dropped, because the label bug that produced it would otherwise go unseen. A source that
 * could not be read is "unavailable", which is distinct from an empty set.
 *
 * Pure and deterministic: no clock, no network, no storage. Inputs are not mutated.
 */

export type AnnotationAudience = "public" | "private";

/** Market events, derived from launch configuration (see markers.ts); public by nature. */
export type MarketAnnotationKind = "launch" | "graduation" | "fee-change" | "reserve-release";

/** The viewer's own trading activity; always private. */
export type PrivateActivityKind = "own-fill" | "own-order" | "own-position";

/** A free-text note; its author chooses the audience. */
export type NoteAnnotationKind = "note";

export type AnnotationKind = MarketAnnotationKind | PrivateActivityKind | NoteAnnotationKind;

const MARKET_KINDS: readonly MarketAnnotationKind[] = ["launch", "graduation", "fee-change", "reserve-release"];
const PRIVATE_ACTIVITY_KINDS: readonly PrivateActivityKind[] = ["own-fill", "own-order", "own-position"];

export interface Annotation {
  /** Stable identifier, unique within a set. */
  id: string;
  /** Unix seconds. */
  time: number;
  kind: AnnotationKind;
  audience: AnnotationAudience;
  label: string;
  /**
   * The account a private annotation belongs to. Required when audience is "private"; a private
   * annotation that cannot be attributed is refused rather than shown to anyone.
   */
  ownerId?: string;
  /** Optional value in raw base units (fill or order size) or basis points (fee). */
  amount?: bigint;
}

export type AnnotationRequest =
  | { audience: "public" }
  | { audience: "private"; viewerId: string };

/** A set built for exactly one audience. Renderers accept nothing else. */
export type AnnotationSet =
  | { audience: "public"; annotations: Annotation[] }
  | { audience: "private"; viewerId: string; annotations: Annotation[] };

export type AnnotationUnavailableReason =
  /** The annotation source could not be read. Not the same as "no annotations". */
  | "source-unavailable"
  /** A private set was asked for without a viewer to scope it to. */
  | "viewer-required"
  /** An annotation breaks the contract (time, kind, audience, owner, id or amount). */
  | "invalid-annotation"
  /** A private activity kind is labelled public. */
  | "contradictory-audience";

export type AnnotationRetrieval =
  | { status: "available"; set: AnnotationSet }
  | { status: "unavailable"; reason: AnnotationUnavailableReason; detail: string };

export function isAnnotationAudience(value: unknown): value is AnnotationAudience {
  return value === "public" || value === "private";
}

export function isPrivateActivityKind(value: unknown): value is PrivateActivityKind {
  return PRIVATE_ACTIVITY_KINDS.some((kind) => kind === value);
}

export function isAnnotationKind(value: unknown): value is AnnotationKind {
  return value === "note" || isPrivateActivityKind(value) || MARKET_KINDS.some((kind) => kind === value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

interface Problem {
  reason: "invalid-annotation" | "contradictory-audience";
  detail: string;
}

/** The first contract break in one annotation, or null. Checks only what holds for every set. */
function annotationProblem(annotation: Annotation, position: number): Problem | null {
  if (typeof annotation !== "object" || annotation === null) {
    return { reason: "invalid-annotation", detail: "annotation at position " + position + " is not an object" };
  }
  const where = nonEmptyString(annotation.id) ? "annotation " + annotation.id : "annotation at position " + position;
  if (!nonEmptyString(annotation.id)) {
    return { reason: "invalid-annotation", detail: where + " has no id" };
  }
  if (typeof annotation.time !== "number" || !Number.isFinite(annotation.time) || annotation.time < 0) {
    return { reason: "invalid-annotation", detail: where + " time must be a finite nonnegative number" };
  }
  if (!isAnnotationKind(annotation.kind)) {
    return { reason: "invalid-annotation", detail: where + " has an unknown kind" };
  }
  if (!isAnnotationAudience(annotation.audience)) {
    return { reason: "invalid-annotation", detail: where + " has no known audience" };
  }
  if (typeof annotation.label !== "string") {
    return { reason: "invalid-annotation", detail: where + " label must be a string" };
  }
  if (annotation.amount !== undefined && (typeof annotation.amount !== "bigint" || annotation.amount < 0n)) {
    return { reason: "invalid-annotation", detail: where + " amount must be a nonnegative bigint" };
  }
  if (annotation.audience === "public" && isPrivateActivityKind(annotation.kind)) {
    return { reason: "contradictory-audience", detail: where + " is private trading activity labelled public" };
  }
  if (annotation.audience === "private" && !nonEmptyString(annotation.ownerId)) {
    return { reason: "invalid-annotation", detail: where + " is private but has no owner" };
  }
  return null;
}

/** The first duplicated id, or null. Sorted neighbours, so no lookup table is kept. */
function duplicateId(annotations: readonly Annotation[]): string | null {
  const ids = annotations.map((annotation) => annotation.id).sort();
  for (let i = 1; i < ids.length; i += 1) {
    if (ids[i] === ids[i - 1]) return ids[i] ?? null;
  }
  return null;
}

/** Ascending by time; equal times keep source order. */
function byTime(annotations: readonly Annotation[]): Annotation[] {
  return annotations
    .map((annotation, position) => ({ annotation, position }))
    .sort((a, b) => a.annotation.time - b.annotation.time || a.position - b.position)
    .map(({ annotation }) => ({ ...annotation }));
}

/** Whether one well-formed annotation may appear in a set for this audience. */
function visibleTo(annotation: Annotation, audience: AnnotationAudience, viewerId: string | null): boolean {
  if (annotation.audience === "public") return true;
  return audience === "private" && annotation.ownerId === viewerId;
}

/**
 * Builds the annotation set for one audience from a source that may mix audiences and owners.
 *
 * `source` is null or undefined when the store could not be read; that gives "source-unavailable",
 * never an empty set. Every annotation in the source is checked, including ones the requested
 * audience would not see: a contradictory or malformed row refuses the whole set.
 */
export function retrieveAnnotations(
  source: readonly Annotation[] | null | undefined,
  request: AnnotationRequest,
): AnnotationRetrieval {
  if (source === null || source === undefined) {
    return { status: "unavailable", reason: "source-unavailable", detail: "annotation source could not be read" };
  }
  if (!Array.isArray(source)) {
    return { status: "unavailable", reason: "invalid-annotation", detail: "annotation source is not a list" };
  }
  const audience: unknown = request?.audience;
  if (!isAnnotationAudience(audience)) {
    return { status: "unavailable", reason: "viewer-required", detail: "request has no known audience" };
  }
  const viewerId = audience === "private" ? (request as { viewerId?: unknown }).viewerId : null;
  if (audience === "private" && !nonEmptyString(viewerId)) {
    return { status: "unavailable", reason: "viewer-required", detail: "a private annotation set needs a viewer" };
  }
  for (let position = 0; position < source.length; position += 1) {
    const problem = annotationProblem(source[position] as Annotation, position);
    if (problem !== null) return { status: "unavailable", ...problem };
  }
  const duplicate = duplicateId(source);
  if (duplicate !== null) {
    return { status: "unavailable", reason: "invalid-annotation", detail: "annotation id " + duplicate + " appears twice" };
  }
  const visible = byTime(source.filter((annotation) => visibleTo(annotation, audience, viewerId as string | null)));
  const set: AnnotationSet = audience === "public"
    ? { audience: "public", annotations: visible }
    : { audience: "private", viewerId: viewerId as string, annotations: visible };
  return { status: "available", set };
}

/**
 * Throws if a set must not reach a renderer: an unknown set audience, a malformed annotation, a
 * duplicate id, times out of order, any non-public annotation in a public set, or another
 * account's private annotation in a private set.
 */
export function assertAnnotationRenderInput(set: AnnotationSet): void {
  if (typeof set !== "object" || set === null || !isAnnotationAudience(set.audience)) {
    throw new Error("annotation set has no known audience");
  }
  if (!Array.isArray(set.annotations)) {
    throw new Error("annotation set has no annotation list");
  }
  const viewerId = set.audience === "private" ? set.viewerId : null;
  if (set.audience === "private" && !nonEmptyString(viewerId)) {
    throw new Error("private annotation set has no viewer");
  }
  let previous = -1;
  for (let position = 0; position < set.annotations.length; position += 1) {
    const annotation = set.annotations[position] as Annotation;
    const problem = annotationProblem(annotation, position);
    if (problem !== null) throw new Error(problem.detail);
    if (!visibleTo(annotation, set.audience, viewerId)) {
      throw new Error(set.audience === "public"
        ? "annotation " + annotation.id + " is not public and cannot render in a public set"
        : "annotation " + annotation.id + " belongs to another account");
    }
    if (annotation.time < previous) {
      throw new Error("annotations must be in time order");
    }
    previous = annotation.time;
  }
  const duplicate = duplicateId(set.annotations);
  if (duplicate !== null) throw new Error("annotation id " + duplicate + " appears twice");
}
