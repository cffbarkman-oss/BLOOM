/**
 * Development-only audit matrix over the curve property harness. Never import this module in a trading path.
 *
 * Stages run in a fixed order. The first refusal stops a scenario before any engine call.
 * Shape comes first: id, params, engine methods and ordering claims.
 * Then `parseConfigurationA` checks the raw Configuration A planning input.
 * Then `compareRationals` judges the exact ordering claims, led by the built-in
 * `opening-below-terminal` claim: price must rise strictly over the sale.
 * Last, `auditHarness` checks the scenario engine or the fail-closed `StubCurveEngine`.
 *
 * Verdicts stay distinct. A frontier-pending engine is "pending" and an empty list is "empty";
 * neither ever reads as "passed". `auditHarness` in `property-report.ts` decides what is
 * pending, here and in that report alike. A defect that only names a pending error as
 * its cause, or that hides behind a pending call, is "failed".
 * A harness error that names no known property is "unclassified", and it still counts as a failure.
 * The output is a synthetic, same-model test artefact, not an audit, a quote or a provider qualification.
 */
import { isFrontierPending } from "@bark/frontier";
import type { FrontierPendingError } from "@bark/frontier";
import { ConfigurationError, parseConfigurationA } from "./config.js";
import { StubCurveEngine } from "./engine.js";
import { compareRationals, snapshotCurveParams } from "./harness.js";
import type { CurveEngineUnderTest } from "./harness.js";
import { auditHarness } from "./property-report.js";
import type { CurveParams, ExactRational } from "./types.js";

/** The property identifiers that `runCurveProperties` names in its failure messages, sorted. */
export const CURVE_PROPERTY_IDS = Object.freeze([
  "constant-product", "fee-components", "floored-output", "monotonic-price", "quote-contract",
  "recalibration", "round-trip", "sale-inventory", "test-domain",
] as const);

export type CurvePropertyId = typeof CURVE_PROPERTY_IDS[number];
/** `unclassified`: the harness threw something that names no known property (an engine error, say). */
export type CurvePropertyFailureId = CurvePropertyId | "unclassified";

/** How `left` must compare with `right`: less than, at most, equal, at least or greater than. */
export type CurveRationalRelation = "lt" | "le" | "eq" | "ge" | "gt";

const RELATIONS: readonly CurveRationalRelation[] = Object.freeze(["lt", "le", "eq", "ge", "gt"]);

/** Reserved claim id: the scenario's opening price must lie strictly below its terminal price. */
export const OPENING_BELOW_TERMINAL = "opening-below-terminal";

const ENGINE_METHODS = Object.freeze([
  "solve", "priceAt", "quoteBuy", "quoteSell", "graduationThreshold", "recalibrateForDeductions",
] as const);

/** An exact ordering that the auditor expects, compared by cross-multiplication and never through floats. */
export interface CurveRationalOrderingClaim {
  readonly id: string;
  readonly left: ExactRational;
  readonly relation: CurveRationalRelation;
  readonly right: ExactRational;
}

export interface CurvePropertyAuditScenario {
  /** Non-empty and unique within one call. */
  readonly id: string;
  /** Raw Configuration A planning input. Anything `parseConfigurationA` refuses refuses the scenario. */
  readonly configuration: unknown;
  /** Unit-resolved engine parameters, passed to the harness unchanged. */
  readonly params: CurveParams;
  /** Reproducible fast-check seed; the harness requires a safe integer. */
  readonly seed: number;
  /** Omitted: the fail-closed `StubCurveEngine`, which can only ever be pending. */
  readonly engine?: CurveEngineUnderTest;
  /** Further claims, judged after the built-in one, in the given order. */
  readonly orderings?: readonly CurveRationalOrderingClaim[];
}

export interface CurveRationalOrderingVerdict {
  readonly id: string;
  readonly relation: CurveRationalRelation;
  /** `compareRationals(left, right)`, or null when an operand is not an exact non-negative rational. */
  readonly order: -1 | 0 | 1 | null;
  readonly verdict: "holds" | "violated" | "invalid";
}

export type CurvePropertyAuditStatus = "passed" | "failed" | "pending" | "refused";

interface HarnessFailure {
  readonly failingProperty: CurvePropertyFailureId;
  readonly detail: string;
}

export interface CurvePropertyAuditRow {
  /** Position in the input list. */
  readonly index: number;
  /** Null only when the scenario had no usable id. */
  readonly id: string | null;
  /**
   * refused: not judged, and the engine was never called.
   * failed: a harness property failed, or an ordering claim was violated.
   * pending: an engine call threw the frontier-pending error itself, with no violation found behind it.
   * passed: none of the above.
   */
  readonly status: CurvePropertyAuditStatus;
  /** First failed harness property in stage order. */
  readonly failingProperty: CurvePropertyFailureId | null;
  /** Present only when further independent stages failed. */
  readonly additionalFailures?: readonly HarnessFailure[];
  /** Failure detail, pending boundary or refusal reason; null when passed. */
  readonly detail: string | null;
  /** Empty when the scenario was refused before its claims were compared. */
  readonly orderings: readonly CurveRationalOrderingVerdict[];
}

export interface CurvePropertyAuditRefusal {
  readonly index: number;
  readonly id: string | null;
  readonly reason: string;
}

export interface CurvePropertyAuditSummary {
  /** empty when there are no scenarios; otherwise the worst status: failed, then refused, then pending, then passed. */
  readonly verdict: "empty" | CurvePropertyAuditStatus;
  readonly scenarioCount: number;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly refused: number;
  /** Sorted, without repeats. Ordering violations are counted in `orderingCounts`, not here. */
  readonly failingProperties: readonly CurvePropertyFailureId[];
  readonly orderingCounts: { readonly holds: number; readonly violated: number; readonly invalid: number };
  /** Refused scenarios in input order. */
  readonly refusals: readonly CurvePropertyAuditRefusal[];
  /** One row per input scenario, in input order. */
  readonly scenarios: readonly CurvePropertyAuditRow[];
}

const NO_ORDERINGS: readonly CurveRationalOrderingVerdict[] = Object.freeze([]);
const PROPERTY_MESSAGE = /^curve property \[([a-z-]+)\]: (.*)$/su;

interface OrderingInput {
  readonly id: string;
  readonly left: unknown;
  readonly relation: CurveRationalRelation;
  readonly right: unknown;
}

interface AcceptedScenario {
  readonly id: string;
  readonly configuration: unknown;
  readonly params: CurveParams;
  /** Not checked here: the harness owns the seed rule and reports a test-domain failure. */
  readonly seed: unknown;
  readonly engine: CurveEngineUnderTest;
  readonly claims: readonly OrderingInput[];
}

interface ShapeRefusal {
  readonly id: string | null;
  readonly reason: string;
}

interface HarnessOutcome {
  readonly status: "passed" | "failed" | "pending";
  readonly failingProperty: CurvePropertyFailureId | null;
  readonly additionalFailures?: readonly HarnessFailure[];
  readonly detail: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function refusedRow(index: number, id: string | null, reason: string,
  orderings: readonly CurveRationalOrderingVerdict[] = NO_ORDERINGS): CurvePropertyAuditRow {
  return Object.freeze({ index, id, status: "refused", failingProperty: null, detail: reason, orderings });
}

function relationHolds(relation: CurveRationalRelation, order: -1 | 0 | 1): boolean {
  switch (relation) {
    case "lt": return order < 0;
    case "le": return order <= 0;
    case "eq": return order === 0;
    case "ge": return order >= 0;
    case "gt": return order > 0;
  }
}

function judgeOrdering(claim: OrderingInput): CurveRationalOrderingVerdict {
  let order: -1 | 0 | 1;
  try {
    order = compareRationals(claim.left as ExactRational, claim.right as ExactRational);
  } catch {
    // compareRationals throws RangeError on a malformed operand; a throwing getter is just as unusable.
    return Object.freeze({ id: claim.id, relation: claim.relation, order: null, verdict: "invalid" });
  }
  return Object.freeze({
    id: claim.id, relation: claim.relation, order, verdict: relationHolds(claim.relation, order) ? "holds" : "violated",
  });
}

/** The claim list, or why the first malformed claim was refused. Each field is read once. */
function orderingClaims(params: CurveParams, extra: unknown): readonly OrderingInput[] | string {
  const claims: OrderingInput[] = [{
    id: OPENING_BELOW_TERMINAL, left: params.openingPrice, relation: "lt", right: params.terminalPrice,
  }];
  if (extra === undefined) return claims;
  if (!Array.isArray(extra)) return "scenario: orderings must be an array";
  for (let k = 0; k < extra.length; k++) {
    const claim: unknown = extra[k];
    if (!isRecord(claim)) return "ordering #" + k + ": expected an object";
    const { id, left, relation, right } = claim;
    if (!nonEmptyText(id)) return "ordering #" + k + ": id must be a non-empty string";
    if (claims.some(seen => seen.id === id)) return "ordering #" + k + ": duplicate or reserved id " + id;
    const known = RELATIONS.find(candidate => candidate === relation);
    if (known === undefined) return "ordering " + id + ": relation must be lt, le, eq, ge or gt";
    claims.push({ id, left, relation: known, right });
  }
  return claims;
}

function pendingDetail(error: FrontierPendingError): string {
  return error.item === undefined
    ? "owner decision " + String(error.question) + " pending at " + error.site
    : "frontier " + error.item + " pending at " + error.site +
      (error.question === undefined ? "" : " (" + error.question + ")");
}

function namedFailure(value: unknown): { readonly property: CurvePropertyId; readonly detail: string } | null {
  if (!(value instanceof Error)) return null;
  const match = PROPERTY_MESSAGE.exec(value.message);
  const property = match === null ? undefined : CURVE_PROPERTY_IDS.find(candidate => candidate === match[1]);
  return match === null || property === undefined ? null : { property, detail: match[2] };
}

/** The harness throws its own message directly, or fast-check wraps it and keeps it as `cause`. */
function failedOutcome(error: unknown, note: string): HarnessFailure {
  const cause = error instanceof Error ? error.cause : undefined;
  for (const candidate of [error, cause]) {
    const failure = namedFailure(candidate);
    if (failure !== null) return { failingProperty: failure.property, detail: failure.detail + note };
  }
  // A pending cause is only background here. Naming it would make the failed row read as pending.
  const reported = isFrontierPending(cause) ? error : cause ?? error;
  return {
    failingProperty: "unclassified",
    detail: (reported instanceof Error ? reported.name + ": " + reported.message : "non-Error value thrown") + note,
  };
}

function runHarness(engine: CurveEngineUnderTest, params: CurveParams, seed: number): HarnessOutcome {
  const { failures, firstPending } = auditHarness(engine, params, seed);
  const unreadable = { failingProperty: "unclassified", detail: "unreadable error thrown" } as const;
  if (failures.length) {
    const [first, ...others] = failures.map(({ error, behindPending }) => {
      try {
        return Object.freeze(failedOutcome(error, behindPending ? " (found with frontier-pending runs skipped)" : ""));
      } catch {
        return Object.freeze(unreadable);
      }
    });
    return { status: "failed", ...first, ...(others.length ? { additionalFailures: Object.freeze(others) } : {}) };
  }
  if (!firstPending) return { status: "passed", failingProperty: null, detail: null };
  try {
    return { status: "pending", failingProperty: null, detail: pendingDetail(firstPending) };
  } catch {
    return { status: "failed", ...unreadable };
  }
}

/** The shape stage. Each scenario, params and claim field is read once, here. */
function scenarioShape(value: unknown, seenIds: string[]): AcceptedScenario | ShapeRefusal {
  if (!isRecord(value)) return { id: null, reason: "scenario: expected an object" };
  const { id, configuration, params, seed, engine, orderings } = value;
  if (!nonEmptyText(id)) return { id: null, reason: "scenario: id must be a non-empty string" };
  if (seenIds.includes(id)) return { id, reason: "scenario: duplicate id" };
  seenIds.push(id);
  if (!isRecord(params)) return { id, reason: "scenario: params must be an object" };
  const resolved = snapshotCurveParams(params as unknown as CurveParams);
  let underTest: CurveEngineUnderTest;
  if (engine === undefined) {
    underTest = new StubCurveEngine();
  } else if (engine !== null && typeof engine === "object" &&
      ENGINE_METHODS.every(name => typeof (engine as Record<string, unknown>)[name] === "function")) {
    underTest = engine as CurveEngineUnderTest;
  } else {
    return { id, reason: "scenario: engine must implement " + ENGINE_METHODS.join(", ") };
  }
  const claims = orderingClaims(resolved, orderings);
  if (typeof claims === "string") return { id, reason: claims };
  return { id, configuration, params: resolved, seed, engine: underTest, claims };
}

function auditScenario(value: unknown, index: number, seenIds: string[]): CurvePropertyAuditRow {
  let shape: AcceptedScenario | ShapeRefusal;
  try {
    shape = scenarioShape(value, seenIds);
  } catch {
    // A getter or proxy trap that throws leaves the scenario unjudged, never passed.
    return refusedRow(index, null, "scenario: unreadable input");
  }
  if ("reason" in shape) return refusedRow(index, shape.id, shape.reason);
  const { id, configuration, params, seed, engine, claims } = shape;

  try {
    parseConfigurationA(configuration);
  } catch (error) {
    return refusedRow(index, id, error instanceof ConfigurationError
      ? "configuration: " + error.message : "configuration: unreadable input");
  }

  const verdicts = Object.freeze(claims.map(judgeOrdering));
  const invalid = verdicts.find(verdict => verdict.verdict === "invalid");
  if (invalid !== undefined) {
    return refusedRow(index, id, "ordering " + invalid.id + ": operands must be exact non-negative rationals", verdicts);
  }

  const outcome = runHarness(engine, params, seed as number);
  const violated = verdicts.find(verdict => verdict.verdict === "violated");
  if (outcome.status !== "failed" && violated !== undefined) {
    return Object.freeze({
      index, id, status: "failed", failingProperty: null, orderings: verdicts,
      detail: "ordering " + violated.id + ": expected " + violated.relation + ", compared " + String(violated.order),
    });
  }
  return Object.freeze({ index, id, ...outcome, orderings: verdicts });
}

/**
 * Judge each scenario (see the module comment) and total the results. Deterministic for
 * deterministic engines and fixed seeds; the result and every nested list are frozen.
 * Throws RangeError when `scenarios` is not an array.
 */
export function summarizeCurvePropertyAudit(scenarios: readonly CurvePropertyAuditScenario[]): CurvePropertyAuditSummary {
  if (!Array.isArray(scenarios)) throw new RangeError("expected an array of curve property audit scenarios");
  const length = scenarios.length;
  const seenIds: string[] = [];
  const audited: CurvePropertyAuditRow[] = [];
  for (let index = 0; index < length; index++) audited.push(auditScenario(scenarios[index], index, seenIds));

  let passed = 0, failed = 0, pending = 0, refused = 0, holds = 0, violated = 0, invalid = 0;
  const found: CurvePropertyFailureId[] = [];
  const refusals: CurvePropertyAuditRefusal[] = [];
  for (const row of audited) {
    if (row.status === "passed") passed++;
    else if (row.status === "failed") failed++;
    else if (row.status === "pending") pending++;
    else {
      refused++;
      refusals.push(Object.freeze({ index: row.index, id: row.id, reason: row.detail ?? "" }));
    }
    if (row.failingProperty !== null && !found.includes(row.failingProperty)) found.push(row.failingProperty);
    for (const { failingProperty } of row.additionalFailures ?? []) {
      if (!found.includes(failingProperty)) found.push(failingProperty);
    }
    for (const ordering of row.orderings) {
      if (ordering.verdict === "holds") holds++;
      else if (ordering.verdict === "violated") violated++;
      else invalid++;
    }
  }
  return Object.freeze({
    verdict: length === 0 ? "empty" : failed > 0 ? "failed" : refused > 0 ? "refused" : pending > 0 ? "pending" : "passed",
    scenarioCount: length,
    passed,
    failed,
    pending,
    refused,
    failingProperties: Object.freeze(found.sort()),
    orderingCounts: Object.freeze({ holds, violated, invalid }),
    refusals: Object.freeze(refusals),
    scenarios: Object.freeze(audited),
  });
}
