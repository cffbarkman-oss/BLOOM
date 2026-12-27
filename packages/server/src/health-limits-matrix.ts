import type { IncomingMessage } from "node:http";
import type { Method } from "@bark/api";
import type { OperationalHealthMetrics } from "@bark/telemetry";
import { healthMetricsSnapshot, healthSnapshot } from "./health.js";
import {
  HTTP_LIMITS, markRequestExpired, requestExpired, resolveHttpLimits, type HttpLimits, type HttpLimitsOptions,
} from "./http-limits.js";
import { resolveHttpMethod, type HttpMethodResolution } from "./http-methods.js";

/**
 * One operator-facing verdict over the server's transport bounds, its request
 * expiry registry, its strict method resolution and its health observations.
 *
 * Every check calls the real server helper; nothing here re-implements what
 * the server does with the answer. It opens no socket and reads no file or
 * environment variable. Injected health adapters are the caller's own.
 *
 * Status "ok" is a local operational observation, exactly as on `/health`.
 * It is not a coverage, chain freshness or safety attestation.
 */

type HealthOptions = Parameters<typeof healthSnapshot>[0];
type HealthReport = ReturnType<typeof healthSnapshot>;
type LimitKey = keyof HttpLimits;

/** Why a limit configuration is refused, in this fixed order. */
export type LimitRefusal =
  | "not-an-object" | "unreadable" | "unknown-key" | "out-of-bounds" | "timeout-ordering" | "unclassified";

export type LimitsVerdict =
  | { readonly outcome: "accepted"; readonly limits: HttpLimits; readonly tightened: readonly LimitKey[] }
  | {
    readonly outcome: "refused"; readonly reasons: readonly LimitRefusal[];
    /** Known keys whose value is not a positive safe integer within the default bound. */
    readonly outOfBounds: readonly LimitKey[];
    /** A count only: unknown key names are arbitrary text and are never repeated. */
    readonly unknownKeys: number;
  };

/** The expiry registry contract the server relies on. Defaults to the server's own registry. */
export interface RequestExpiryHooks {
  mark(req: IncomingMessage): void;
  expired(req: IncomingMessage): boolean;
}

export interface ExpiryVerdict {
  readonly ok: boolean;
  /** A request nobody marked answers exactly false. */
  readonly startsUnexpired: boolean;
  /** One mark makes the request answer exactly true. */
  readonly marks: boolean;
  /** A second mark keeps it expired: marking is not a toggle. */
  readonly idempotent: boolean;
  /** Marking one request never expires another. */
  readonly isolated: boolean;
}

/**
 * - allowed: the exact method matches the most specific route.
 * - invalid-params: as allowed, but a path parameter has broken percent-encoding (400 later).
 * - method-not-allowed: a well-formed method this path does not serve (405 with `allow`).
 * - not-found: no route serves this path with any method (404).
 * - malformed-method: not a string or not an RFC 9110 token; never valid.
 * - malformed-path: the resolver refuses the pathname (not a string, or a raw control or space).
 */
export type MethodOutcome =
  | "allowed" | "invalid-params" | "method-not-allowed" | "not-found" | "malformed-method" | "malformed-path";

export interface MethodProbe {
  readonly method: unknown;
  readonly pathname: unknown;
}

/** One row per probe, in probe order. The probe's own text is never echoed. */
export interface MethodVerdict {
  readonly outcome: MethodOutcome;
  /** Allowed methods of the most specific path match; empty for every other outcome. */
  readonly allow: readonly Method[];
  /** The matched route template (from the route table), or null. */
  readonly route: string | null;
}

export interface HealthVerdict {
  /** Status of the first health sample. */
  readonly status: HealthReport["status"];
  /** The overall status and every component state were equal in both health samples. */
  readonly stable: boolean;
  /** No metric shows a current value for a component the first sample did not observe as current. */
  readonly metricsConsistent: boolean;
  readonly snapshot: HealthReport;
  readonly metrics: OperationalHealthMetrics;
}

/** Reason codes, always reported in this order. */
export type MatrixReason =
  | "limits-refused" | "expiry-broken" | "health-degraded" | "health-unknown" | "health-unstable" | "metrics-inconsistent";

/** Precedence: refused, then degraded, then unknown, then ok. */
export type MatrixStatus = "ok" | "degraded" | "unknown" | "refused";

export interface ServerHealthLimitsInput {
  readonly health: HealthOptions;
  /** Host overrides exactly as they would reach `createServer({ httpLimits })`. */
  readonly httpLimits?: unknown;
  readonly methodProbes?: readonly MethodProbe[];
}

export interface ServerHealthLimitsReport {
  readonly status: MatrixStatus;
  readonly reasons: readonly MatrixReason[];
  readonly limits: LimitsVerdict;
  readonly expiry: ExpiryVerdict;
  readonly health: HealthVerdict;
  readonly methods: readonly MethodVerdict[];
}

const LIMIT_KEYS = Object.freeze(Object.keys(HTTP_LIMITS) as LimitKey[]);
const SERVER_EXPIRY: RequestExpiryHooks = Object.freeze({ mark: markRequestExpired, expired: requestExpired });
/** RFC 9110 section 5.6.2 token. Methods are case-sensitive, so "get" is a token but not "GET". */
const METHOD_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const REASON_ORDER: readonly MatrixReason[] = Object.freeze([
  "limits-refused", "expiry-broken", "health-degraded", "health-unknown", "health-unstable", "metrics-inconsistent",
]);

function withinBound(key: LimitKey, value: unknown): boolean {
  return value === undefined ||
    (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= HTTP_LIMITS[key]);
}

function refusedLimits(reasons: readonly LimitRefusal[], outOfBounds: readonly LimitKey[], unknownKeys: number): LimitsVerdict {
  return Object.freeze({
    outcome: "refused", reasons: Object.freeze([...reasons]), outOfBounds: Object.freeze([...outOfBounds]), unknownKeys,
  });
}

/**
 * Same rules as `resolveHttpLimits`, but every problem is named instead of the first.
 * Each known key is read once into a private copy (own or inherited, as the resolver
 * reads it), and that copy is what the resolver sees. A getter thus cannot show
 * the diagnosis one value and the resolver another. Acceptance needs
 * both the diagnosis and the real resolver to agree.
 */
function evaluateLimits(raw: unknown): LimitsVerdict {
  const options = raw === undefined ? {} : raw;
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return refusedLimits(["not-an-object"], [], 0);
  }
  const copy: Record<string, unknown> = {};
  let unknownKeys = 0;
  try {
    for (const key of Object.keys(options)) if (!Object.hasOwn(HTTP_LIMITS, key)) unknownKeys += 1;
    for (const key of LIMIT_KEYS) {
      const value: unknown = (options as Record<string, unknown>)[key];
      if (value !== undefined) copy[key] = value;
    }
  } catch {
    return refusedLimits(["unreadable"], [], 0);
  }
  const outOfBounds = LIMIT_KEYS.filter(key => !withinBound(key, copy[key]));
  const effective = (key: LimitKey): unknown => copy[key] === undefined ? HTTP_LIMITS[key] : copy[key];
  // Ordering is judged once both timeouts are valid on their own. An unrelated
  // out-of-bounds key then cannot hide a misordering.
  const timeoutsValid = !outOfBounds.includes("headersTimeoutMs") && !outOfBounds.includes("requestTimeoutMs");
  const misordered = timeoutsValid &&
    (effective("headersTimeoutMs") as number) > (effective("requestTimeoutMs") as number);
  const reasons: LimitRefusal[] = [];
  if (unknownKeys > 0) reasons.push("unknown-key");
  if (outOfBounds.length > 0) reasons.push("out-of-bounds");
  if (misordered) reasons.push("timeout-ordering");
  let limits: HttpLimits | null = null;
  try {
    limits = resolveHttpLimits(copy as HttpLimitsOptions);
  } catch {
    limits = null;
  }
  if (limits !== null && reasons.length === 0) {
    const resolved = limits;
    return Object.freeze({
      outcome: "accepted", limits: resolved,
      tightened: Object.freeze(LIMIT_KEYS.filter(key => resolved[key] < HTTP_LIMITS[key])),
    });
  }
  // Defence in depth: a refusal this diagnosis cannot name still refuses.
  return refusedLimits(reasons.length > 0 ? reasons : ["unclassified"], outOfBounds, unknownKeys);
}

/**
 * Exercises the registry on two fresh sentinel requests that nothing else can
 * reach. The registry holds requests weakly, so these marks leave no trace
 * anyone can observe. A hook that throws fails every property.
 */
function checkExpiry(hooks: RequestExpiryHooks): ExpiryVerdict {
  const probe = {} as IncomingMessage;
  const bystander = {} as IncomingMessage;
  try {
    const startsUnexpired = hooks.expired(probe) === false && hooks.expired(bystander) === false;
    hooks.mark(probe);
    const marks = hooks.expired(probe) === true;
    hooks.mark(probe);
    const idempotent = marks && hooks.expired(probe) === true;
    const isolated = hooks.expired(bystander) === false;
    return Object.freeze({ ok: startsUnexpired && marks && idempotent && isolated, startsUnexpired, marks, idempotent, isolated });
  } catch {
    return Object.freeze({ ok: false, startsUnexpired: false, marks: false, idempotent: false, isolated: false });
  }
}

function methodRow(outcome: MethodOutcome, allow: readonly Method[], route: string | null): MethodVerdict {
  return Object.freeze({ outcome, allow: Object.freeze([...allow]), route });
}

function classifyProbe(probe: MethodProbe): MethodVerdict {
  const method: unknown = probe.method;
  const pathname: unknown = probe.pathname;
  if (typeof method !== "string" || !METHOD_TOKEN.test(method)) return methodRow("malformed-method", [], null);
  let resolution: HttpMethodResolution;
  try {
    resolution = resolveHttpMethod(method, pathname as string);
  } catch {
    // The method is a string here, so the refusal is about the pathname.
    return methodRow("malformed-path", [], null);
  }
  if (resolution.allow.length === 0) return methodRow("not-found", [], null);
  if (resolution.match === null) return methodRow("method-not-allowed", resolution.allow, null);
  return methodRow(resolution.match.invalidParams === true ? "invalid-params" : "allowed",
    resolution.allow, resolution.match.route.path);
}

function sameObservation(a: HealthReport, b: HealthReport): boolean {
  return a.status === b.status &&
    a.components.store.state === b.components.store.state &&
    a.components.indexer.state === b.components.indexer.state &&
    a.components.pipeline.state === b.components.pipeline.state;
}

/**
 * Samples health, then metrics, then health again. Metrics re-sample on their
 * own, so a flapping component can hand metrics a current value that the first
 * sample did not observe. That is reported as inconsistent, never as current.
 */
function observeHealth(options: HealthOptions) {
  const first = healthSnapshot(options);
  const metrics = healthMetricsSnapshot(options);
  const second = healthSnapshot(options);
  const { store, pipeline } = first.components;
  // Widened on purpose. The inferred return type of healthSnapshot keeps only
  // indexer states assigned outside its closure; "ok" and "stale" still occur.
  const indexerState: string = first.components.indexer.state;
  const ages = metrics.viewAgeSeconds;
  const metricsConsistent =
    (metrics.ingestLagSlots === null || pipeline.state === "ok") &&
    (ages["projection-checkpoint"] === null || pipeline.state === "ok") &&
    (ages["indexer-cycle"] === null || indexerState === "ok" || indexerState === "stale") &&
    (ages["journal-events"] === null || store.state === "ok");
  const verdict: HealthVerdict = Object.freeze({
    status: first.status, stable: sameObservation(first, second), metricsConsistent, snapshot: first, metrics,
  });
  return {
    verdict,
    degraded: first.status === "degraded" || second.status === "degraded",
    unknown: first.status === "unknown" || second.status === "unknown",
  };
}

/**
 * Evaluate the server's health and HTTP-limit matrix.
 *
 * All inputs are checked before anything is sampled. A non-object input or
 * health options, a non-array probe list, a non-object probe or malformed
 * expiry hooks throw a TypeError whose message never echoes the input.
 * Everything else is reported, not thrown: a refused limit configuration, a
 * broken expiry registry, malformed probes and unhealthy components.
 */
export function evaluateServerHealthAndLimits(
  input: ServerHealthLimitsInput,
  expiry: RequestExpiryHooks = SERVER_EXPIRY,
): ServerHealthLimitsReport {
  if (input === null || typeof input !== "object") {
    throw new TypeError("evaluateServerHealthAndLimits: input must be an object");
  }
  const options: unknown = input.health;
  const httpLimits: unknown = input.httpLimits;
  const probes: unknown = input.methodProbes === undefined ? [] : input.methodProbes;
  if (options === null || typeof options !== "object") {
    throw new TypeError("evaluateServerHealthAndLimits: health options must be an object");
  }
  if (!Array.isArray(probes) || probes.some(probe => probe === null || typeof probe !== "object")) {
    throw new TypeError("evaluateServerHealthAndLimits: method probes must be an array of objects");
  }
  if (expiry === null || typeof expiry !== "object" ||
      typeof expiry.mark !== "function" || typeof expiry.expired !== "function") {
    throw new TypeError("evaluateServerHealthAndLimits: expiry hooks must provide mark and expired functions");
  }

  const limits = evaluateLimits(httpLimits);
  const expiryVerdict = checkExpiry(expiry);
  const methods = Object.freeze((probes as readonly MethodProbe[]).map(classifyProbe));
  const health = observeHealth(options as HealthOptions);

  const raised: Record<MatrixReason, boolean> = {
    "limits-refused": limits.outcome === "refused",
    "expiry-broken": !expiryVerdict.ok,
    "health-degraded": health.degraded,
    "health-unknown": health.unknown,
    "health-unstable": !health.verdict.stable,
    "metrics-inconsistent": !health.verdict.metricsConsistent,
  };
  const reasons = Object.freeze(REASON_ORDER.filter(reason => raised[reason]));
  const status: MatrixStatus = raised["limits-refused"] || raised["expiry-broken"] ? "refused"
    : raised["health-degraded"] ? "degraded"
      : reasons.length > 0 ? "unknown" : "ok";
  return Object.freeze({ status, reasons, limits, expiry: expiryVerdict, health: health.verdict, methods });
}
