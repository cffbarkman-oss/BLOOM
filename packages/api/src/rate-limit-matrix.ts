/**
 * A pure, deterministic rate-limit and error-header policy matrix.
 *
 * Each scenario gives a route template, its window's admitted count, its reset time and the
 * request time. The evaluator runs the same steps as the server's admission path, using only
 * this package's own helpers:
 *
 * 1. `routePolicyKey` keys the template; a refused method or path is a malformed request.
 * 2. `routeLimit` resolves the budget; a template with no entry falls back to the strictest
 *    default budget of `LIMIT_POLICY_V1` (see `strictestDefaultLimit`).
 * 3. `consume` spends one request against that window and `isExhausted` decides admission.
 * 4. `rateLimitHeaders` renders the quota headers, with `Retry-After` only on a refusal.
 * 5. A refusal is 429 `rate_limited`; an admitted malformed request is `mapRequestError("bad_request")`;
 *    an admitted unknown template is 404 `not_found`; an admitted scenario that names a boundary
 *    failure is `mapRequestError(failure)`; anything else is 200 with no error body.
 *
 * As on the server, the budget is spent before the route or request is judged, so a malformed or
 * unknown request still counts against the fallback window and can itself be refused with 429.
 *
 * No clock, file, network or environment access: the same scenarios give the same matrix.
 * Scenario numbers must be non-negative safe integers; anything else is refused before any header
 * is built, so the matrix can never carry `NaN`, `Infinity` or negative `RateLimit-Remaining`.
 * Messages name the scenario position and field, never the caller's value.
 *
 * `routeLimitCatalog` is the other half: the matrix judges any template, falling back for unknown
 * ones, while the catalog lists the declared routes and refuses to let any of them fall back.
 */

import { translate } from "@bark/i18n";
import {
  apiError,
  consume,
  isExhausted,
  mapRequestError,
  rateLimitHeaders,
  type ApiError,
  type ErrorCode,
  type RequestFailureCode,
} from "./http.js";
import { LIMIT_POLICY_V1, routeLimit, routePolicyKey } from "./limit-policy.js";
import { assertDistinctTemplates, ROUTES, type Method, type RateLimit, type RouteDef } from "./routes.js";

/** The rate-limit bucket of one declared route. */
export interface RouteLimitBucket {
  /** `routePolicyKey(method, path)`: the bucket name the server charges for this route. */
  readonly key: string;
  readonly method: Method;
  readonly path: string;
  /** The configured budget, never a default. */
  readonly limit: Readonly<RateLimit>;
}

/**
 * The bucket of every route in `routes`, ordered by key, so the list does not depend on declaration
 * order. Throws an `Error` (a `TypeError` or `RangeError` for a malformed method or path) when:
 *
 * - two templates of one method match the same requests;
 * - a route has no budget of its own in `budgets`, so it could only be served on a default one;
 * - a route's `rateLimit` differs from its budget;
 * - `budgets` names a bucket that no route declares.
 */
export function routeLimitCatalog(
  routes: readonly RouteDef[] = ROUTES,
  budgets: Readonly<Record<string, Readonly<RateLimit>>> = LIMIT_POLICY_V1.routes,
): readonly RouteLimitBucket[] {
  assertDistinctTemplates(routes);
  const catalog = routes.map(({ method, path, rateLimit }): RouteLimitBucket => {
    const key = routePolicyKey(method, path);
    if (!Object.hasOwn(budgets, key)) throw new Error("Route has no configured budget: " + key);
    const limit = budgets[key]!;
    if (rateLimit.max !== limit.max || rateLimit.windowSeconds !== limit.windowSeconds) {
      throw new Error("Route budget differs from the policy: " + key);
    }
    return Object.freeze({ key, method, path, limit });
  });
  const declared = catalog.map((bucket) => bucket.key);
  const orphans = Object.keys(budgets).filter((key) => !declared.includes(key));
  if (orphans.length > 0) throw new Error("Budgets without a route: " + orphans.sort().join(", "));
  // Keys are distinct here, so this order is total.
  return Object.freeze(catalog.sort((a, b) => a.key < b.key ? -1 : 1));
}

/** One request against one route template's window. */
export interface RouteLimitScenario {
  /** The HTTP method token as received; a malformed one is judged, not coerced. */
  readonly method: string;
  /** Declared route template (`/tokens/:mint`), not a concrete request target. */
  readonly path: string;
  /** Requests the current window already admitted, before this one. */
  readonly used: number;
  /** Unix seconds when the current window resets. */
  readonly resetAt: number;
  /** Unix seconds of this request. At or after `resetAt` the window restarts at `now`. */
  readonly now: number;
  readonly requestId: string;
  /** A boundary failure the handler reports once the request is admitted (malformed body, cursor). */
  readonly failure?: RequestFailureCode;
}

/** Where a scenario's budget came from. */
export type RouteLimitSource = "route" | "fallback";

/** The outcome of one scenario. Every field is derived from the scenario alone. */
export interface RouteLimitVerdict {
  /** `routePolicyKey(method, path)`, or `null` when the method or path is refused. */
  readonly key: string | null;
  readonly source: RouteLimitSource;
  readonly limit: Readonly<RateLimit>;
  readonly admitted: boolean;
  readonly status: number;
  /** `null` on a 200. */
  readonly code: ErrorCode | null;
  readonly headers: Readonly<Record<string, string>>;
  /** `null` on a 200. */
  readonly body: ApiError | null;
}

export interface RouteLimitMatrix {
  /** The budget every malformed or unknown template is charged against. */
  readonly fallback: Readonly<RateLimit>;
  /** One verdict per scenario, in input order. */
  readonly verdicts: readonly RouteLimitVerdict[];
}

/**
 * True when `a` admits no more requests per second than `b`. Cross-multiplied in integers, so two
 * windows of different lengths compare exactly.
 */
function noLooser(a: Readonly<RateLimit>, b: Readonly<RateLimit>): boolean {
  return a.max * b.windowSeconds <= b.max * a.windowSeconds;
}

/**
 * The strictest of the policy's default (non-route) budgets: `unmatched`, `preflight` and
 * `global`, by requests per second. A tie keeps the earlier one, so `unmatched` (the server's
 * budget for an unmatched request) beats an equal `preflight`.
 */
function strictestDefaultLimit(): Readonly<RateLimit> {
  let strictest = LIMIT_POLICY_V1.unmatched;
  for (const candidate of [LIMIT_POLICY_V1.preflight, LIMIT_POLICY_V1.global]) {
    if (!noLooser(strictest, candidate)) strictest = candidate;
  }
  return strictest;
}

function wholeNumber(value: unknown, at: number, field: string): number {
  if (typeof value !== "number") throw new TypeError(`Scenario ${at} ${field} must be a number`);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Scenario ${at} ${field} must be a non-negative safe integer`);
  }
  return value;
}

/** Budget and key for one template; only the "no configured limit" `Error` falls back. */
function resolveLimit(method: string, path: string, fallback: Readonly<RateLimit>):
  { key: string | null; source: RouteLimitSource; limit: Readonly<RateLimit> } {
  let key: string;
  try {
    key = routePolicyKey(method as Method, path);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return { key: null, source: "fallback", limit: fallback };
    throw error;
  }
  try {
    return { key, source: "route", limit: routeLimit(method as Method, path) };
  } catch (error) {
    // routeLimit refuses malformed input with TypeError/RangeError, already ruled out above.
    if (error instanceof Error && error.constructor === Error) return { key, source: "fallback", limit: fallback };
    throw error;
  }
}

function judge(scenario: RouteLimitScenario, at: number, fallback: Readonly<RateLimit>): RouteLimitVerdict {
  if (typeof scenario !== "object" || scenario === null) throw new TypeError(`Scenario ${at} must be an object`);
  if (typeof scenario.method !== "string") throw new TypeError(`Scenario ${at} method must be a string`);
  if (typeof scenario.path !== "string") throw new TypeError(`Scenario ${at} path must be a string`);
  if (typeof scenario.requestId !== "string" || scenario.requestId === "") {
    throw new TypeError(`Scenario ${at} requestId must be a non-empty string`);
  }
  const used = wholeNumber(scenario.used, at, "used");
  const resetAt = wholeNumber(scenario.resetAt, at, "resetAt");
  const now = wholeNumber(scenario.now, at, "now");
  const requestId = scenario.requestId;
  // Checked before admission, so an unknown failure code is refused even when the request gets 429.
  const failure = scenario.failure === undefined ? null : mapRequestError(scenario.failure, requestId);

  const { key, source, limit } = resolveLimit(scenario.method, scenario.path, fallback);
  const spent = consume(limit.max, limit.max - used, resetAt, now, limit.windowSeconds);
  if (!Number.isSafeInteger(spent.resetAt)) throw new RangeError(`Scenario ${at} window end must be a safe integer`);
  const admitted = !isExhausted(spent);
  const headers = Object.freeze(rateLimitHeaders({
    ...spent,
    allowed: admitted,
    ...(admitted ? {} : { retryAfterSeconds: spent.resetAt - now }),
  }));
  const verdict = (status: number, code: ErrorCode | null, body: ApiError | null): RouteLimitVerdict =>
    Object.freeze({ key, source, limit, admitted, status, code, headers, body });

  if (!admitted) {
    return verdict(429, "rate_limited", apiError("rate_limited", translate("error.rate-limit-exceeded-for-this-window"), requestId));
  }
  if (key === null) {
    const mapped = mapRequestError("bad_request", requestId);
    return verdict(mapped.status, mapped.body.error.code, mapped.body);
  }
  if (source === "fallback") {
    return verdict(404, "not_found", apiError("not_found", translate("error.no-route-matches-this-request"), requestId));
  }
  if (failure !== null) return verdict(failure.status, failure.body.error.code, failure.body);
  return verdict(200, null, null);
}

/**
 * Evaluates every scenario against `LIMIT_POLICY_V1`. Throws (`TypeError` or `RangeError`) on the
 * first scenario whose shape or numbers are invalid, rather than returning a partial matrix.
 */
export function evaluateRouteLimitMatrix(scenarios: readonly RouteLimitScenario[]): RouteLimitMatrix {
  if (!Array.isArray(scenarios)) throw new TypeError("Route limit scenarios must be an array");
  const fallback = strictestDefaultLimit();
  const verdicts = Object.freeze(scenarios.map((scenario, at) => judge(scenario, at, fallback)));
  return Object.freeze({ fallback, verdicts });
}
