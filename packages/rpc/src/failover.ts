/**
 * Read-only failover over several JSON-RPC endpoints.
 *
 * Each attempt goes through `readRpc`, the package's allow-listed read entrypoint, so a write
 * method can never be forwarded. On a timeout, a transport, HTTP, protocol or JSON-RPC error,
 * or a stale context slot, the next configured endpoint is tried. An optional hedge sends one
 * second request after a delay when the first has not answered; every allowed method is a
 * side-effect-free read, so a duplicate request is harmless.
 *
 * Consistency: an answer whose context slot is lower than the newest slot already accepted for
 * the same commitment is refused, never used. With `crossCheck`, two endpoints must return the
 * same value; a disagreement is reported as `inconsistent`, and no value is picked.
 *
 * With `breaker`, an endpoint that keeps failing moves to the back of the order for a while, so a
 * dead one does not cost every read its timeout. It changes the order only: all are still tried.
 *
 * Endpoints are configured URLs without credentials. Outcomes, failures and errors carry only
 * the endpoint's position in the configuration and its host, never the full URL.
 */

import { safeEndpointHost } from "@bark/solana";
import { createEndpointBreaker, type EndpointBreakerOptions, type EndpointClaim } from "./endpoint-breaker.js";
import { readRpc, RpcError, type FetchLike } from "./fetcher.js";

/** Side-effect-free reads that may be retried on another endpoint or hedged. */
export type FailoverReadMethod = "getAccountInfo" | "getBlock" | "getSignaturesForAddress" | "getSlot" | "getTransaction";

function isFailoverReadMethod(method: unknown): method is FailoverReadMethod {
  return method === "getAccountInfo" || method === "getBlock" || method === "getSignaturesForAddress"
    || method === "getSlot" || method === "getTransaction";
}

export type FailoverFailureKind =
  | "timeout" | "transport failure" | "HTTP failure" | "non-JSON response" | "invalid response" | "RPC error"
  | "stale slot";

/** Why one endpoint's attempt was not used. Never carries the URL or provider text. */
export interface FailoverFailure {
  /** Position of the endpoint in the configured list. */
  endpoint: number;
  host: string | null;
  kind: FailoverFailureKind;
  /** Numeric JSON-RPC or HTTP code; 0 when there was none. */
  code: number;
  status: number | null;
  /** The refused context slot, for `stale slot`. */
  slot?: number;
}

/** One accepted answer: which endpoint, at which context slot (null when the method has none). */
export interface FailoverObservation {
  endpoint: number;
  host: string | null;
  slot: number | null;
}

interface FailoverReadBase {
  method: FailoverReadMethod;
  /** The commitment the request asked for; the Solana node default is `finalized`. */
  commitment: string;
  observations: FailoverObservation[];
  failures: FailoverFailure[];
  /** True when the hedge request was sent. */
  hedged: boolean;
}

export type FailoverRead =
  | (FailoverReadBase & { status: "observed"; value: unknown; slot: number | null })
  | (FailoverReadBase & { status: "inconsistent" })
  | (FailoverReadBase & { status: "unavailable" });

/** Timer port, injectable so tests drive time by hand. Defaults to the global timers. */
export interface FailoverTimers {
  set(callback: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

export interface FailoverReaderOptions {
  /** Endpoint URLs (http or https, no user or password part). Tried in this order. */
  endpoints: readonly string[];
  fetchImpl: FetchLike;
  /** Per-attempt deadline. Default 5000 ms. */
  timeoutMs?: number;
  /** Send one hedge request to the next endpoint after this delay. Unset: no hedge. */
  hedgeDelayMs?: number;
  timers?: FailoverTimers;
  /**
   * Move an endpoint that keeps failing to the back of the order, then try it again after a
   * cooldown. Unset: always the configured order. Counted failures are timeouts, transport and
   * HTTP failures, and the JSON-RPC rate limit. An error the caller caused never counts. Nor does
   * an attempt cut short because another endpoint answered or `signal` aborted: it never got to
   * fail. A hanging endpoint therefore opens only if `timeoutMs` runs out before either of those.
   */
  breaker?: EndpointBreakerOptions;
}

export interface FailoverReadOptions {
  /** Require two endpoints to return the same value; a difference is `inconsistent`. */
  crossCheck?: boolean;
  signal?: AbortSignal;
}

export interface FailoverReader {
  read(method: FailoverReadMethod, params: unknown[], options?: FailoverReadOptions): Promise<FailoverRead>;
  /** Newest context slot accepted for a commitment, or null before the first one. */
  lastSlot(commitment: string): number | null;
}

const MAX_TIMER_DELAY = 2_147_483_647;

const defaultTimers: FailoverTimers = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function commitmentOf(params: unknown[]): string {
  const last = params[params.length - 1];
  return isRecord(last) && typeof last.commitment === "string" ? last.commitment : "finalized";
}

/**
 * The slot an answer was observed at: `context.slot` of a context-wrapped result, or the result
 * of `getSlot`. `undefined` marks an answer that must carry a context slot and does not.
 */
function answerSlot(method: FailoverReadMethod, result: unknown): number | null | undefined {
  if (method === "getSlot") return isSlot(result) ? result : undefined;
  if (isRecord(result) && isRecord(result.context)) return isSlot(result.context.slot) ? result.context.slot : undefined;
  return method === "getAccountInfo" ? undefined : null;
}

/** The part two endpoints must agree on: the value of a context-wrapped result, else the result. */
function comparable(result: unknown): unknown {
  return isRecord(result) && isRecord(result.context) && Object.hasOwn(result, "value") ? result.value : result;
}

/**
 * Structural equality of two parsed JSON values. Iterative with an explicit work list, so an
 * endpoint's deeply nested answer (JSON.parse accepts far more nesting than the call stack) cannot
 * overflow the stack. Results come from JSON.parse, so they have no cycles.
 */
function sameValue(leftRoot: unknown, rightRoot: unknown): boolean {
  const work: Array<[unknown, unknown]> = [[leftRoot, rightRoot]];
  for (let pair = work.pop(); pair !== undefined; pair = work.pop()) {
    const [left, right] = pair;
    if (Object.is(left, right)) continue;
    if (Array.isArray(left)) {
      if (!Array.isArray(right) || left.length !== right.length) return false;
      for (let at = 0; at < left.length; at += 1) work.push([left[at], right[at]]);
      continue;
    }
    if (!isRecord(left) || !isRecord(right)) return false;
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) return false;
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key)) return false;
      work.push([left[key], right[key]]);
    }
  }
  return true;
}

function failureKind(error: unknown): Exclude<FailoverFailureKind, "timeout" | "stale slot"> {
  if (error instanceof RpcError) {
    for (const kind of ["HTTP failure", "non-JSON response", "invalid response", "RPC error"] as const) {
      if (error.message.startsWith(kind + " ")) return kind;
    }
  }
  return "transport failure";
}

const RPC_RATE_LIMITED = -32005;

/**
 * Whether `readRpc` gets as far as sending this request. It does not when JSON cannot encode a
 * parameter, such as a BigInt, and it calls that a transport failure. Nothing is sent here. The
 * stand-in transport only notes the call, which `readRpc` makes before it returns.
 */
function canBeSent(method: FailoverReadMethod, params: unknown[]): boolean {
  let called = false;
  const standIn: FetchLike = () => {
    called = true;
    return Promise.reject(new Error("not sent"));
  };
  readRpc({ url: "", fetchImpl: standIn }, method, params).catch(() => undefined);
  return called;
}

/** Whether a failure is the endpoint's own, and not caused by what the caller asked for. */
function isEndpointFailure({ kind, code }: FailoverFailure, method: FailoverReadMethod, params: unknown[]): boolean {
  switch (kind) {
    case "timeout":
      return true;
    case "transport failure":
      return canBeSent(method, params);
    case "HTTP failure":
      // Bad request, content too large and unprocessable content all refuse this one request.
      return code !== 400 && code !== 413 && code !== 422;
    case "RPC error":
      return code === RPC_RATE_LIMITED;
    default:
      return false;
  }
}

function checkDelay(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_DELAY) {
    throw new RangeError(name + " must be a positive integer timer delay");
  }
}

/**
 * The timer port the reader uses. A supplied port must have callable `set` and `clear`: without
 * them an attempt would throw inside a pending promise or an abort listener, so a read would hang
 * or crash the process instead of failing over. Both methods are read once here and then called
 * with the port as `this`, so the functions in use are the ones that were checked.
 */
function timerPort(timers: unknown): FailoverTimers {
  if (timers === undefined) return defaultTimers;
  if (timers === null || (typeof timers !== "object" && typeof timers !== "function")) {
    throw new TypeError("timers must provide set and clear functions");
  }
  const { set, clear } = timers as { set?: unknown; clear?: unknown };
  if (typeof set !== "function" || typeof clear !== "function") {
    throw new TypeError("timers must provide set and clear functions");
  }
  return {
    set: (callback, delayMs) => Reflect.apply(set, timers, [callback, delayMs]) as unknown,
    clear: (handle) => { Reflect.apply(clear, timers, [handle]); },
  };
}

// userinfo before the host, as in https://user:secret@host/
const credentialsInUrl = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/iu;

type Attempt = { value: unknown } | { error: unknown } | { timeout: true };

/**
 * Build a read-only multi-endpoint reader. Configuration errors never echo an endpoint URL.
 *
 * A misconfiguration throws here, before any request or timer, and never surfaces later as an
 * endpoint outage. `TypeError`: `options` is not an object, `fetchImpl` is not a function, a
 * supplied `timers` port does not have callable `set` and `clear`, or a supplied `breaker` has no
 * working `now`. `RangeError`: a bad endpoint list, a delay that is not a positive integer timer
 * delay, a `hedgeDelayMs` not shorter than `timeoutMs` (that hedge could only fire after the first
 * attempt had already timed out), or a `breaker` threshold or cooldown that is not a positive integer.
 */
export function createFailoverReader(options: FailoverReaderOptions): FailoverReader {
  if (!isRecord(options)) throw new TypeError("options must be an object");
  const { fetchImpl } = options;
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const timers = timerPort(options.timers);
  const endpoints = [...options.endpoints];
  if (endpoints.length === 0) throw new RangeError("at least one endpoint is required");
  endpoints.forEach((endpoint, at) => {
    if (typeof endpoint !== "string" || safeEndpointHost(endpoint) === null) {
      throw new RangeError("endpoint " + at + " must be an http or https URL");
    }
    if (credentialsInUrl.test(endpoint)) throw new RangeError("endpoint " + at + " must not carry credentials");
    if (endpoints.indexOf(endpoint) !== at) throw new RangeError("endpoint " + at + " repeats an earlier endpoint");
  });
  const hosts = endpoints.map((endpoint) => safeEndpointHost(endpoint));
  const timeoutMs = options.timeoutMs ?? 5_000;
  checkDelay("timeoutMs", timeoutMs);
  const hedgeDelayMs = options.hedgeDelayMs;
  if (hedgeDelayMs !== undefined) {
    checkDelay("hedgeDelayMs", hedgeDelayMs);
    if (hedgeDelayMs >= timeoutMs) throw new RangeError("hedgeDelayMs must be less than timeoutMs");
  }
  const breaker = options.breaker === undefined ? undefined : createEndpointBreaker(endpoints.length, options.breaker);
  // Newest accepted context slot per commitment; never lowered.
  const newest: Record<string, number> = Object.create(null) as Record<string, number>;

  const read = (method: FailoverReadMethod, params: unknown[], readOptions: FailoverReadOptions = {}): Promise<FailoverRead> => {
    if (!isFailoverReadMethod(method)) return Promise.reject(new Error("RPC method not allowed"));
    if (!Array.isArray(params)) return Promise.reject(new Error("Expected RPC parameter array"));
    const needed = readOptions.crossCheck === true ? 2 : 1;
    if (needed > endpoints.length) return Promise.reject(new RangeError("crossCheck needs at least two endpoints"));
    const { signal } = readOptions;
    // A caller's abort reason may be private; report a plain cancellation instead.
    if (signal?.aborted) return Promise.reject(new RpcError("transport failure", ""));
    const commitment = commitmentOf(params);

    return new Promise<FailoverRead>((resolve, reject) => {
      const failures: FailoverFailure[] = [];
      const answers: Array<FailoverObservation & { result: unknown }> = [];
      const controllers: AbortController[] = [];
      // Positions this read has not tried yet, in configured order.
      const untried = endpoints.map((_endpoint, at) => at);
      const claims: EndpointClaim[] = [];
      let running = 0;
      let hedged = false;
      let done = false;
      let hedgeTimer: unknown;

      const stop = () => {
        done = true;
        // Report now: a fetch that ignores abort never settles, and its trial would never end.
        for (const claim of claims) claim.report("abandoned");
        if (hedgeTimer !== undefined) timers.clear(hedgeTimer);
        signal?.removeEventListener("abort", cancel);
        for (const controller of controllers) controller.abort();
      };
      function cancel() {
        if (done) return;
        stop();
        reject(new RpcError("transport failure", ""));
      }
      const base = (): FailoverReadBase => ({
        method,
        commitment,
        observations: answers.map(({ endpoint, host, slot }) => ({ endpoint, host, slot })),
        failures,
        hedged,
      });
      const settle = () => {
        if (done) return;
        if (answers.length >= needed) {
          stop();
          const [first, second] = answers;
          if (second !== undefined && !sameValue(comparable(first!.result), comparable(second.result))) {
            resolve({ ...base(), status: "inconsistent" });
            return;
          }
          // Keep the newest of the agreeing answers.
          const chosen = second !== undefined && (second.slot ?? -1) > (first!.slot ?? -1) ? second : first!;
          if (chosen.slot !== null) newest[commitment] = Math.max(newest[commitment] ?? 0, chosen.slot);
          resolve({ ...base(), status: "observed", value: chosen.result, slot: chosen.slot });
        } else if (running === 0 && untried.length === 0) {
          stop();
          resolve({ ...base(), status: "unavailable" });
        }
      };
      const fail = (failure: FailoverFailure, claim: EndpointClaim | undefined) => {
        claim?.report(isEndpointFailure(failure, method, params) ? "failed" : "inconclusive");
        failures.push(failure);
        launch();
      };
      const attempt = (endpoint: string, controller: AbortController): Promise<Attempt> => new Promise((finish) => {
        const timer = timers.set(() => {
          controller.abort();
          finish({ timeout: true });
        }, timeoutMs);
        // A cancelled attempt (loser, finished read or caller abort) holds no timer.
        controller.signal.addEventListener("abort", () => timers.clear(timer), { once: true });
        const attemptSignal = signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal]);
        readRpc({ url: endpoint, fetchImpl, signal: attemptSignal }, method, params).then(
          (value) => { timers.clear(timer); finish({ value }); },
          (error: unknown) => { timers.clear(timer); finish({ error }); },
        );
      });
      function launch(): boolean {
        if (done || untried.length === 0) return false;
        const claim = breaker?.claim(untried);
        if (claim !== undefined) claims.push(claim);
        const at = claim?.endpoint ?? untried[0]!;
        untried.splice(untried.indexOf(at), 1);
        running += 1;
        const host = hosts[at] ?? null;
        const controller = new AbortController();
        controllers.push(controller);
        void attempt(endpoints[at]!, controller).then((outcome) => {
          running -= 1;
          try {
            handle(at, host, outcome, claim);
          } catch {
            // Any unexpected throw still ends the read: abort the rest and reject with a plain
            // error (never the thrown value), so the read cannot stay pending or go unhandled.
            done = true;
            try { stop(); } catch { /* the read is already over */ }
            reject(new RpcError("invalid response", ""));
          }
        });
        return true;
      }
      function handle(at: number, host: string | null, outcome: Attempt, claim: EndpointClaim | undefined): void {
        if (done) return;
        if ("timeout" in outcome) {
          fail({ endpoint: at, host, kind: "timeout", code: 0, status: null }, claim);
        } else if ("error" in outcome) {
          const { error } = outcome;
          const code = error instanceof RpcError ? error.code : 0;
          const status = error instanceof RpcError ? error.status : null;
          fail({ endpoint: at, host, kind: failureKind(error), code, status }, claim);
        } else {
          const slot = answerSlot(method, outcome.value);
          const floor = newest[commitment];
          if (slot === undefined) {
            fail({ endpoint: at, host, kind: "invalid response", code: 0, status: null }, claim);
          } else if (slot !== null && floor !== undefined && slot < floor) {
            fail({ endpoint: at, host, kind: "stale slot", code: 0, status: null, slot }, claim);
          } else {
            claim?.report("answered");
            answers.push({ endpoint: at, host, slot, result: outcome.value });
          }
        }
        settle();
      }

      signal?.addEventListener("abort", cancel, { once: true });
      for (let started = 0; started < needed; started += 1) launch();
      if (hedgeDelayMs !== undefined && needed === 1 && endpoints.length > 1) {
        hedgeTimer = timers.set(() => {
          hedgeTimer = undefined;
          if (done || answers.length > 0) return;
          hedged = launch();
        }, hedgeDelayMs);
      }
    });
  };

  return {
    read,
    lastSlot: (commitment) => newest[commitment] ?? null,
  };
}
