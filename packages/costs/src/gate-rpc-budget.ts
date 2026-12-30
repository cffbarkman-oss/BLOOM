/**
 * A hard limit on the RPC requests of a live feed. It uses the same published terms as `estimateRpcBudget`.
 *
 * The estimate says what a workload would use. This gate stands in front of the transport and stops the
 * request that would go over. `guard` wraps the `fetchImpl` that a feed or failover reader already takes, so
 * every first try, retry, hedge and failover passes it and shares one budget.
 *
 * How a request is counted:
 * - Capacity is reserved first, in one synchronous step for all limits. Concurrent callers cannot share it.
 * - Sending turns the reservation into usage. That usage stays, whatever the outcome: a provider may count a
 *   request that timed out, so a failed one is never refunded.
 * - A reservation that never became a request is given back.
 * - A per-second limit holds for any span of 1,000 ms, not only within a clock second.
 *
 * What it never does: buy credits, change the plan, or use an endpoint that was not named for the plan. A
 * method without a fixed published cost and known limits is refused, because no hard limit can cover it.
 *
 * Bounds of the promise:
 * - One gate serves one plan for one billing period, in a single process. Processes that share a plan split
 *   it: each gets its own `creditLimit` and `requestsPerSecond`, so that the parts add up to the plan.
 * - Requests count when they are sent. The provider counts them on arrival and can still answer 429.
 * - Only calls are covered. Streaming subscriptions are billed by data and never pass here.
 *
 * It opens no connection, holds no user data and writes nothing. Errors never carry a URL or a request body.
 */

import { readRpcPlan, type RpcProviderTerms } from "./rpc-budget.js";

export type RpcBudgetRefusal =
  /** The request would pass the credit limit of this billing period. */
  | "credits-exhausted"
  /** The request would pass a per-second limit. */
  | "rate-limited"
  /** This plan does not offer the method. The gate does not look for a plan that does. */
  | "method-not-on-plan"
  /** The terms give the method no fixed cost, or leave open which per-second limits it counts against. */
  | "method-unbounded"
  /** The URL is not an endpoint named for this plan. */
  | "endpoint-not-covered"
  /** The body is no JSON-RPC request, so its cost is unknown. */
  | "request-unreadable"
  /** The injected clock gave no finite number. */
  | "clock-invalid";

const REASONS: Readonly<Record<RpcBudgetRefusal, string>> = {
  "credits-exhausted": "the credit limit is reached",
  "rate-limited": "the per-second limit is reached",
  "method-not-on-plan": "this plan does not offer the method",
  "method-unbounded": "the terms do not bound what the method uses",
  "endpoint-not-covered": "the endpoint is not one named for this plan",
  "request-unreadable": "the body is not a JSON-RPC request",
  "clock-invalid": "the clock gave no finite number",
};

/** A request that the gate stopped. Nothing was sent, and nothing was counted. */
export class RpcBudgetError extends Error {
  constructor(
    readonly code: RpcBudgetRefusal,
    /** The limit in the way: "monthly-credits" or a per-second limit id. Null for the other refusals. */
    readonly limit: string | null = null,
    /** When to try again. Null when no wait is known to help. */
    readonly retryAfterMs: number | null = null,
  ) {
    super("RPC request not sent: " + REASONS[code] + (limit === null ? "" : " (" + limit + ")"));
    this.name = "RpcBudgetError";
  }
}

export interface RpcBudgetGateOptions {
  readonly terms: RpcProviderTerms;
  readonly plan: string;
  /**
   * Credits this billing period has used already. Required, because a restarted process would otherwise start
   * from zero. Store `usage().credits.used` and pass it back. Keep a margin for what a crash can lose.
   */
  readonly creditsUsed: number;
  /** Most credits for this period, earlier usage included. Default, and highest value: what the plan includes. */
  readonly creditLimit?: number;
  /** Lower per-second limits, by the plan's limit ids. An id that is not named keeps the plan's own limit. */
  readonly requestsPerSecond?: Readonly<Record<string, number>>;
  /**
   * Most the plan may cost. Default 0: only a free plan is accepted. So a caller that picks its plan by
   * capacity cannot end up on a paid one unnoticed.
   */
  readonly maxUsdPerMonth?: number;
  /** Milliseconds from a clock that never goes back. Default `performance.now()`. */
  readonly now?: () => number;
}

/** Capacity held for one request. Close it with `commit` or `release`. */
export interface RpcReservation {
  readonly credits: number;
  /**
   * Counts the request. Call it directly before sending. If it throws, do not send: the hold is gone and
   * nothing was counted. Each attempt needs its own reservation, so a second call throws.
   */
  commit(): void;
  /** Gives the hold back if the request was never sent. Does nothing after `commit`, so it fits a `finally`. */
  release(): void;
}

/** Timer port, in the shape that the feeds and the failover reader use. */
export interface RpcBudgetTimers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

export interface RpcBudgetGuardOptions {
  /** The URLs that belong to this plan. A failover to another URL is refused before anything is sent. */
  readonly endpoints: readonly string[];
  /**
   * Longest wait for a free place under a per-second limit. Default 0: refuse at once. A feed that reads in
   * bursts needs a wait: `createRpcFetcher` of @bark/rpc spaces its requests only after a provider's 429.
   * Keep it below the reader's own timeout, which goes on during the wait. Spent credits never wait.
   */
  readonly maxWaitMs?: number;
  /** Default: setTimeout and clearTimeout. */
  readonly timers?: RpcBudgetTimers;
}

/** What the guard reads of a request. `FetchLike` of @bark/rpc satisfies it. */
export interface RpcGuardedRequest {
  readonly body: string;
  readonly signal?: AbortSignal;
}

export interface RpcBudgetUsage {
  readonly provider: string;
  readonly plan: string;
  /** Requests sent through this gate, retries included. Each call of a batch counts as one. */
  readonly attempts: number;
  readonly credits: {
    readonly limit: number;
    /** Includes the `creditsUsed` that the gate started from. */
    readonly used: number;
    /** Held for requests that are not sent yet. */
    readonly reserved: number;
    readonly remaining: number;
  };
  /** `used`: sent within the last second. */
  readonly requestsPerSecond: readonly {
    readonly id: string;
    readonly limit: number;
    readonly used: number;
    readonly reserved: number;
  }[];
}

export interface RpcBudgetGate {
  /** Holds capacity for one request, or throws an RpcBudgetError. For clients that do not use a fetch port. */
  reserve(method: string): RpcReservation;
  /**
   * The same transport, but a request that does not fit the budget rejects with an RpcBudgetError. @bark/rpc
   * reports every rejection as a transport failure. `usage` then shows whether the budget is spent.
   */
  guard<Request extends RpcGuardedRequest, Reply>(
    send: (url: string, request: Request) => Promise<Reply>,
    options: RpcBudgetGuardOptions,
  ): (url: string, request: Request) => Promise<Reply>;
  usage(): RpcBudgetUsage;
}

const SECOND_MS = 1_000;

const OPTION_NAMES: readonly string[] = [
  "terms", "plan", "creditsUsed", "creditLimit", "requestsPerSecond", "maxUsdPerMonth", "now",
];

const SYSTEM_TIMERS: RpcBudgetTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** One per-second limit with what counts against it now. */
interface RateLimit {
  readonly id: string;
  readonly limit: number;
  /** When the requests of the last second were sent, oldest first. Never more than `limit` of them. */
  readonly sentAt: number[];
  held: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireCount(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(what + " must be a non-negative safe integer");
  }
  return value;
}

function requireRate(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(what + " must be a finite non-negative number");
  }
  return value;
}

/** The normal form of a URL, or null. A feed may add the final slash that its configuration lacks. */
function normalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { return new URL(value).href; } catch { return null; }
}

/** The method of every call in a JSON-RPC body, batches included. Null when one of them cannot be read. */
function calledMethods(body: unknown): string[] | null {
  if (typeof body !== "string") return null;
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return null; }
  const calls: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const methods: string[] = [];
  for (const call of calls) {
    if (!isRecord(call) || typeof call.method !== "string") return null;
    methods.push(call.method);
  }
  return methods.length === 0 ? null : methods;
}

/** Milliseconds until `count` more requests fit: 0 when they fit now, null when they never will. */
function waitFor(rate: RateLimit, count: number, now: number): number | null {
  const excess = Math.ceil(rate.sentAt.length + rate.held + count - rate.limit);
  if (excess <= 0) return 0;
  if (count > rate.limit) return null;
  const leaving = rate.sentAt[excess - 1];
  // Undefined: reservations are in the way. Nobody knows when they close, so look again in a second.
  return leaving === undefined ? SECOND_MS : Math.max(1, Math.ceil(leaving + SECOND_MS - now));
}

/** Resolves after `ms`, or rejects with the signal's reason and leaves no timer behind. */
function pause(timers: RpcBudgetTimers, ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: unknown;
    const stop = () => {
      timers.clear(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
    timer = timers.set(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
  });
}

/**
 * Build the gate for one plan and one billing period. A configuration that cannot be enforced throws here, so
 * there is no gate to send through. That includes a limit above the plan's own: going past it is billed.
 */
export function createRpcBudgetGate(options: RpcBudgetGateOptions): RpcBudgetGate {
  if (!isRecord(options)) throw new TypeError("RPC budget gate options must be an object");
  // A misspelt limit would otherwise leave the whole plan open.
  for (const name of Object.keys(options)) {
    if (!OPTION_NAMES.includes(name)) throw new TypeError("RPC budget gate has no option " + JSON.stringify(name));
  }
  const { requestsPerSecond: lower = {}, maxUsdPerMonth = 0, now = () => performance.now() } = options;
  if (typeof now !== "function") throw new TypeError("now must be a function");
  if (!isRecord(lower)) throw new TypeError("requestsPerSecond must be an object");
  // A private copy: a later edit of the terms cannot widen the budget.
  const plan = readRpcPlan(options.terms, options.plan);
  const label = plan.provider + " plan " + plan.plan;
  if (plan.usdPerMonth > requireRate(maxUsdPerMonth, "maxUsdPerMonth")) {
    throw new RangeError(label + " costs more per month than maxUsdPerMonth allows");
  }
  const { creditLimit: givenLimit = plan.monthlyCredits } = options;
  const creditLimit = requireCount(givenLimit, "creditLimit");
  if (creditLimit > plan.monthlyCredits) throw new RangeError("creditLimit is above what " + label + " includes");
  let creditsUsed = requireCount(options.creditsUsed, "creditsUsed");
  let creditsHeld = 0;
  let attempts = 0;

  const rates = plan.requestsPerSecond.map(([id, published]): RateLimit => {
    const limit = Object.hasOwn(lower, id) ? requireRate(lower[id], "requestsPerSecond " + id) : published;
    if (limit > published) throw new RangeError("requestsPerSecond " + id + " is above the limit of " + label);
    return { id, limit, sentAt: [], held: 0 };
  });
  for (const id of Object.keys(lower)) {
    if (!rates.some((rate) => rate.id === id)) throw new RangeError(label + " has no per-second limit " + JSON.stringify(id));
  }

  let latest = -Infinity;
  /** Reads the clock and drops what is older than a second. False when the reading is unusable. */
  const tick = (): boolean => {
    const reading: unknown = now();
    if (typeof reading !== "number" || !Number.isFinite(reading)) return false;
    // A clock that steps back must not make old requests look new, or free their places early.
    latest = Math.max(latest, reading);
    for (const { sentAt } of rates) {
      while (sentAt.length > 0 && latest - sentAt[0]! >= SECOND_MS) sentAt.shift();
    }
    return true;
  };

  /** What one call costs and which limits it counts against. Throws when either is not known exactly. */
  const priceOf = (method: string): { credits: number; limits: readonly string[] } => {
    // Object.hasOwn would read the array ["getSlot"] as a method name.
    const terms = typeof method === "string" && Object.hasOwn(plan.methods, method) ? plan.methods[method] : undefined;
    if (terms?.availableOn !== undefined && !terms.availableOn.includes(plan.plan)) throw new RpcBudgetError("method-not-on-plan");
    if (terms === undefined || terms.weight.kind !== "fixed" || !Number.isSafeInteger(terms.weight.credits)
        || terms.rateLimits === null || !terms.rateLimits.every((id) => rates.some((rate) => rate.id === id))) {
      throw new RpcBudgetError("method-unbounded");
    }
    return { credits: terms.weight.credits, limits: terms.rateLimits };
  };

  /** Holds capacity for all of `methods` or for none. Nothing in here awaits, so no other request gets between. */
  const hold = (methods: readonly string[]): RpcReservation => {
    const usable = tick();
    const prices = methods.map(priceOf);
    if (!usable) throw new RpcBudgetError("clock-invalid");
    const credits = prices.reduce((sum, price) => sum + price.credits, 0);
    // Subtracting keeps this exact. A sum past the safe integers still exceeds any remainder.
    if (credits > creditLimit - creditsUsed - creditsHeld) throw new RpcBudgetError("credits-exhausted", "monthly-credits");
    const counts = rates.map((rate) => prices.filter((price) => price.limits.includes(rate.id)).length);
    let longest = 0;
    let inTheWay = "";
    for (const [at, rate] of rates.entries()) {
      const wait = waitFor(rate, counts[at]!, latest);
      if (wait === null) throw new RpcBudgetError("rate-limited", rate.id);
      if (wait > longest) [longest, inTheWay] = [wait, rate.id];
    }
    if (longest > 0) throw new RpcBudgetError("rate-limited", inTheWay, longest);

    creditsHeld += credits;
    rates.forEach((rate, at) => { rate.held += counts[at]!; });
    let open = true;
    const close = () => {
      open = false;
      creditsHeld -= credits;
      rates.forEach((rate, at) => { rate.held -= counts[at]!; });
    };
    return Object.freeze({
      credits,
      commit() {
        const timed = tick();
        if (!open) throw new Error("RPC reservation is closed: each attempt needs its own");
        close();
        // Without a time, the request could not be counted against the next second.
        if (!timed) throw new RpcBudgetError("clock-invalid");
        creditsUsed += credits;
        attempts += methods.length;
        rates.forEach((rate, at) => {
          for (let sent = 0; sent < counts[at]!; sent += 1) rate.sentAt.push(latest);
        });
      },
      release() {
        if (open) close();
      },
    });
  };

  const gate: RpcBudgetGate = {
    reserve: (method) => hold([method]),
    guard(send, guardOptions) {
      if (typeof send !== "function") throw new TypeError("send must be a function");
      if (!isRecord(guardOptions)) throw new TypeError("guard options must be an object");
      const { endpoints, maxWaitMs = 0, timers = SYSTEM_TIMERS } = guardOptions as RpcBudgetGuardOptions;
      if (!Array.isArray(endpoints) || endpoints.length === 0) throw new TypeError("endpoints must be a nonempty array");
      const covered = Array.from(endpoints as unknown[], (endpoint, at) => {
        const url = normalUrl(endpoint);
        // The position only: a URL can hold an API key.
        if (url === null) throw new TypeError("endpoint " + at + " must be a URL");
        return url;
      });
      requireCount(maxWaitMs, "maxWaitMs");
      if (typeof timers?.set !== "function" || typeof timers.clear !== "function") {
        throw new TypeError("timers must have set and clear");
      }
      return async (url, request) => {
        const target = normalUrl(url);
        if (target === null || !covered.includes(target)) throw new RpcBudgetError("endpoint-not-covered");
        for (let waited = 0; ;) {
          request.signal?.throwIfAborted();
          // Read again after a wait: the body priced here is the body sent.
          const methods = calledMethods(request.body);
          if (methods === null) throw new RpcBudgetError("request-unreadable");
          try {
            hold(methods).commit();
          } catch (error) {
            const wait = error instanceof RpcBudgetError ? error.retryAfterMs : null;
            // Planned waits are added up, so a stopped clock cannot keep a request here for ever.
            if (wait === null || waited + wait > maxWaitMs) throw error;
            waited += wait;
            await pause(timers, wait, request.signal);
            continue;
          }
          return send(url, request);
        }
      };
    },
    usage() {
      tick();
      return Object.freeze({
        provider: plan.provider,
        plan: plan.plan,
        attempts,
        credits: Object.freeze({
          limit: creditLimit,
          used: creditsUsed,
          reserved: creditsHeld,
          remaining: Math.max(0, creditLimit - creditsUsed - creditsHeld),
        }),
        requestsPerSecond: Object.freeze(rates.map(({ id, limit, sentAt, held }) =>
          Object.freeze({ id, limit, used: sentAt.length, reserved: held }))),
      });
    },
  };
  return Object.freeze(gate);
}
