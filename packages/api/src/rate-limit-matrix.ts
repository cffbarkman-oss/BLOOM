/**
 * A pure, deterministic rate-limit and error-header policy matrix.
 *
 * Each scenario gives a route template, its window's admitted count, its reset time and the
 * request time. The evaluator runs the same steps as the server's admission path, using only
 * this package's own helpers:
 *
 * 1. `routePolicyKey` keys the template; a refused method or path is a malformed request.
 * 2. The policy's route table gives the budget. A template with no entry falls back to the
 *    strictest default budget (`strictestDefaultLimit`). The policy is `LIMIT_POLICY_V1`
 *    unless the caller passes a candidate.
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
 * Scenario numbers must be non-negative safe integers, and both numbers of every budget must be
 * positive ones. Anything else is refused before any header is built, so the matrix can never carry
 * `NaN`, `Infinity` or negative `RateLimit-Remaining`.
 * Messages name the scenario position or budget and the field, never the refused value.
 *
 * Every caller field is read once into a private copy, except that a budget which can never change is
 * kept by reference. Caller arrays are never written to.
 * `verdicts` lines up with the input. `ordered` holds the same verdicts in an order that depends
 * only on what the scenarios say, and `duplicates` names each key that more than one scenario used.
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
import { LIMIT_POLICY_V1, routePolicyKey } from "./limit-policy.js";
import { assertDistinctTemplates, ROUTES, type Method, type RateLimit, type RouteDef } from "./routes.js";

function budgetNumber(value: unknown, name: string, field: string): number {
  if (typeof value !== "number") throw new TypeError(`Budget ${field} must be a number: ${name}`);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`Budget ${field} must be a positive safe integer: ${name}`);
  }
  return value;
}

/**
 * True when every read of `limit` gives the same numbers. Frozen is not enough: a frozen object can
 * still hold a getter, or inherit a number from a prototype that is not frozen.
 */
function isConstant(limit: Readonly<RateLimit>): boolean {
  return Object.isFrozen(limit) && (["max", "windowSeconds"] as const)
    .every((field) => Object.hasOwn(Object.getOwnPropertyDescriptor(limit, field) ?? {}, "value"));
}

/** The budget itself when it can never change, else a frozen copy of the numbers that were checked. */
function checkedBudget(limit: Readonly<RateLimit>, name: string): Readonly<RateLimit> {
  if (typeof limit !== "object" || limit === null) throw new TypeError("Budget must be an object: " + name);
  // Decided before the reads, so a getter cannot freeze its object into a different value.
  const constant = isConstant(limit);
  const max = budgetNumber(limit.max, name, "max");
  const windowSeconds = budgetNumber(limit.windowSeconds, name, "windowSeconds");
  return constant ? limit : Object.freeze({ windowSeconds, max });
}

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
 * - a budget number is not a positive safe integer;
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
    const limit = checkedBudget(budgets[key]!, key);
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

/** A key that more than one scenario used. Each scenario is still judged alone on its own `used`. */
export interface RouteLimitDuplicate {
  readonly key: string;
  /** How many scenarios used the key; always at least 2. */
  readonly count: number;
}

export interface RouteLimitMatrix {
  /** The budget every malformed or unknown template is charged against. */
  readonly fallback: Readonly<RateLimit>;
  /** One verdict per scenario, in input order: `verdicts[n]` answers `scenarios[n]`. */
  readonly verdicts: readonly RouteLimitVerdict[];
  /**
   * The same verdicts in canonical order, identical for every permutation of the input: by key with
   * refused templates last, then by the scenario's `now`, `resetAt`, `used` and remaining fields.
   */
  readonly ordered: readonly RouteLimitVerdict[];
  /** Repeated keys, ordered by key. A refused method or path has no key, so it is never listed. */
  readonly duplicates: readonly RouteLimitDuplicate[];
}

/** The budgets one matrix is judged against. `LIMIT_POLICY_V1` is one. */
export interface RouteLimitPolicy {
  readonly global: Readonly<RateLimit>;
  readonly unmatched: Readonly<RateLimit>;
  readonly preflight: Readonly<RateLimit>;
  /** Budgets by `routePolicyKey`. */
  readonly routes: Readonly<Record<string, Readonly<RateLimit>>>;
}

/** A policy whose every budget and key was checked. */
interface CheckedPolicy {
  readonly fallback: Readonly<RateLimit>;
  readonly routes: Readonly<Record<string, Readonly<RateLimit>>>;
}

/**
 * True when `a` admits no more requests per second than `b`. Cross-multiplied in integers, so two
 * windows of different lengths compare exactly; a product too large to be exact is refused.
 */
function noLooser(a: Readonly<RateLimit>, b: Readonly<RateLimit>): boolean {
  const left = a.max * b.windowSeconds;
  const right = b.max * a.windowSeconds;
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) {
    throw new RangeError("Default budgets are too large to compare exactly");
  }
  return left <= right;
}

/**
 * The strictest of the policy's default (non-route) budgets: `unmatched`, `preflight` and
 * `global`, by requests per second. A tie keeps the earlier one, so `unmatched` (the server's
 * budget for an unmatched request) beats an equal `preflight`.
 */
function strictestDefaultLimit(policy: RouteLimitPolicy): Readonly<RateLimit> {
  let strictest = checkedBudget(policy.unmatched, "unmatched");
  for (const candidate of [checkedBudget(policy.preflight, "preflight"), checkedBudget(policy.global, "global")]) {
    if (!noLooser(strictest, candidate)) strictest = candidate;
  }
  return strictest;
}

/**
 * Checks every route key and every budget, even one that no scenario uses. Two keys whose
 * templates match the same requests are refused, because only one of the two could ever be charged.
 * Keys are visited in sorted order, so the same faulty policy always reports the same fault.
 */
function checkedPolicy(policy: RouteLimitPolicy): CheckedPolicy {
  if (typeof policy !== "object" || policy === null) throw new TypeError("Route limit policy must be an object");
  const fallback = strictestDefaultLimit(policy);
  const table = policy.routes;
  if (typeof table !== "object" || table === null) throw new TypeError("Route limit policy routes must be an object");
  const keys = Object.keys(table).sort();
  assertDistinctTemplates(keys.map((key) => {
    // With no space the method is blank, which routePolicyKey refuses.
    const space = Math.max(0, key.indexOf(" "));
    const method = key.slice(0, space) as Method;
    const path = key.slice(space + 1);
    routePolicyKey(method, path);
    return { method, path };
  }));
  const routes = Object.freeze(Object.fromEntries(keys.map((key) => [key, checkedBudget(table[key]!, key)])));
  return Object.freeze({ fallback, routes });
}

/** The shipped policy, checked once when this module loads. */
const CHECKED_POLICY_V1 = checkedPolicy(LIMIT_POLICY_V1);

function wholeNumber(value: unknown, at: number, field: string): number {
  if (typeof value !== "number") throw new TypeError(`Scenario ${at} ${field} must be a number`);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Scenario ${at} ${field} must be a non-negative safe integer`);
  }
  return value;
}

/** Budget and key for one template. Only a malformed method or path or a missing entry makes it fall back. */
function resolveLimit(method: string, path: string, policy: CheckedPolicy):
  { key: string | null; source: RouteLimitSource; limit: Readonly<RateLimit> } {
  let key: string;
  try {
    key = routePolicyKey(method as Method, path);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return { key: null, source: "fallback", limit: policy.fallback };
    }
    throw error;
  }
  // An own entry only: a prototype name is an unknown template, as in routeLimit.
  if (!Object.hasOwn(policy.routes, key)) return { key, source: "fallback", limit: policy.fallback };
  return { key, source: "route", limit: policy.routes[key]! };
}

/** Reads each field of a scenario exactly once, so what was checked is what gets judged. */
function checkedScenario(scenario: RouteLimitScenario | undefined, at: number): RouteLimitScenario {
  if (typeof scenario !== "object" || scenario === null) throw new TypeError(`Scenario ${at} must be an object`);
  const { method, path, requestId, used, resetAt, now, failure } = scenario;
  if (typeof method !== "string") throw new TypeError(`Scenario ${at} method must be a string`);
  if (typeof path !== "string") throw new TypeError(`Scenario ${at} path must be a string`);
  if (typeof requestId !== "string" || requestId === "") {
    throw new TypeError(`Scenario ${at} requestId must be a non-empty string`);
  }
  return {
    method, path, requestId,
    used: wholeNumber(used, at, "used"),
    resetAt: wholeNumber(resetAt, at, "resetAt"),
    now: wholeNumber(now, at, "now"),
    ...(failure === undefined ? {} : { failure }),
  };
}

function judge(scenario: RouteLimitScenario, at: number, policy: CheckedPolicy): RouteLimitVerdict {
  const { method, path, requestId, used, resetAt, now } = scenario;
  // Checked before admission, so an unknown failure code is refused even when the request gets 429.
  const failure = scenario.failure === undefined ? null : mapRequestError(scenario.failure, requestId);

  const { key, source, limit } = resolveLimit(method, path, policy);
  const spent = consume(limit.max, limit.max - used, resetAt, now, limit.windowSeconds);
  if (!Number.isSafeInteger(spent.resetAt)) throw new RangeError(`Scenario ${at} window end must be a safe integer`);
  const admitted = !isExhausted(spent);
  const headers = Object.freeze(rateLimitHeaders({
    ...spent,
    allowed: admitted,
    ...(admitted ? {} : { retryAfterSeconds: spent.resetAt - now }),
  }));
  const verdict = (status: number, code: ErrorCode | null, body: ApiError | null): RouteLimitVerdict => {
    if (body !== null) {
      Object.freeze(body.error);
      Object.freeze(body);
    }
    return Object.freeze({ key, source, limit, admitted, status, code, headers, body });
  };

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

/** One judged scenario, kept with the fields that order it. */
interface JudgedScenario {
  readonly scenario: RouteLimitScenario;
  readonly verdict: RouteLimitVerdict;
}

/** Numbers by value and strings by code unit, never by locale. */
function compare<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Keyed rows first, by key; then time, usage and the rest of the scenario. Two rows tie only when
 * their verdicts are equal: a key fixes the method and path, and a refused one leaves no trace of them.
 */
function canonicalOrder(a: JudgedScenario, b: JudgedScenario): number {
  const left = a.scenario;
  const right = b.scenario;
  return compare(a.verdict.key === null ? 1 : 0, b.verdict.key === null ? 1 : 0)
    || compare(a.verdict.key ?? "", b.verdict.key ?? "")
    || compare(left.now, right.now)
    || compare(left.resetAt, right.resetAt)
    || compare(left.used, right.used)
    || compare(left.requestId, right.requestId)
    || compare(left.failure ?? "", right.failure ?? "");
}

/** Repeated keys of verdicts already in canonical order, where equal keys are neighbours. */
function repeatedKeys(ordered: readonly RouteLimitVerdict[]): readonly RouteLimitDuplicate[] {
  const duplicates: RouteLimitDuplicate[] = [];
  let start = 0;
  ordered.forEach(({ key }, at) => {
    if (at + 1 < ordered.length && ordered[at + 1]!.key === key) return;
    const count = at + 1 - start;
    if (key !== null && count > 1) duplicates.push(Object.freeze({ key, count }));
    start = at + 1;
  });
  return Object.freeze(duplicates);
}

/**
 * Evaluates every scenario against `policy`. Throws (`TypeError` or `RangeError`) on the first
 * scenario whose shape or numbers are invalid, rather than returning a partial matrix. A hole in the
 * array is an invalid scenario. A faulty policy is refused even when there is no scenario.
 */
export function evaluateRouteLimitMatrix(
  scenarios: readonly RouteLimitScenario[],
  policy: RouteLimitPolicy = LIMIT_POLICY_V1,
): RouteLimitMatrix {
  if (!Array.isArray(scenarios)) throw new TypeError("Route limit scenarios must be an array");
  const checked = policy === LIMIT_POLICY_V1 ? CHECKED_POLICY_V1 : checkedPolicy(policy);
  const judged: JudgedScenario[] = [];
  // By position, not `map`: `map` skips holes and would leave them out of the matrix unjudged.
  for (let at = 0; at < scenarios.length; at += 1) {
    const scenario = checkedScenario(scenarios[at], at);
    judged.push({ scenario, verdict: judge(scenario, at, checked) });
  }
  const verdicts = Object.freeze(judged.map((row) => row.verdict));
  const ordered = Object.freeze(judged.sort(canonicalOrder).map((row) => row.verdict));
  return Object.freeze({ fallback: checked.fallback, verdicts, ordered, duplicates: repeatedKeys(ordered) });
}
