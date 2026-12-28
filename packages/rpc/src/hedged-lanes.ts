/**
 * One read raced over several injected lanes under one deadline.
 *
 * A lane is any function that performs one RPC read, usually one endpoint. The first lane starts
 * at once. Another starts every `hedgeDelayMs` while no answer has come, and immediately when a
 * running one fails, so two hung lanes cost two hedge delays instead of two attempt timeouts. The
 * first acceptable answer wins and the other lanes are aborted.
 *
 * - Reads only: the methods in `hedgedMethods` are cheap and free of side effects, so sending one
 *   twice is harmless. Nothing else reaches a lane, and neither does `getProgramAccounts`, whose
 *   duplicates are expensive.
 * - The read always ends by `totalMs`, even when a lane ignores its abort signal.
 * - No answer is `unavailable`, never an empty value.
 * - Lanes are positions in the caller's list. Provider errors can carry a keyed URL, so no error,
 *   abort reason or refused value ever reaches an outcome or a rejection.
 *
 * Not exported from the package and not wired up yet. It opens no connection itself.
 */

import type { EndpointBreaker, EndpointClaim, EndpointVerdict } from "./endpoint-breaker.js";
import type { FailoverTimers } from "./failover.js";

const hedgedMethods = [
  "getAccountInfo",
  "getMultipleAccounts",
  "getLatestBlockhash",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTransaction",
  "getBlock",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "getTokenSupply",
  "getTokenAccountBalance",
  "isBlockhashValid",
  "getGenesisHash",
] as const;

/** A read that may be sent to several lanes at once. */
export type HedgedReadMethod = (typeof hedgedMethods)[number];

/** One read on one lane. It should stop when `signal` aborts. A later answer is dropped. */
export type LaneRead = (method: string, params: readonly unknown[], signal: AbortSignal) => Promise<unknown>;

/**
 * Why one lane's attempt was not used:
 * - `timeout`: no reply within `attemptMs`.
 * - `failed`: the lane threw or rejected.
 * - `refused`: it answered, and `accept` turned the answer down.
 */
export interface LaneFailure {
  /** Position of the lane in the configured list. */
  lane: number;
  kind: "timeout" | "failed" | "refused";
}

interface Sent {
  /** Lanes started, the first one included. */
  launched: number;
  /** How many of those the hedge timer started, not a failure. */
  hedges: number;
  /** In the order they happened. Lanes still running at the end are not failures. */
  failures: readonly LaneFailure[];
}

export type HedgedRead =
  | (Sent & { status: "observed"; value: unknown; lane: number })
  | (Sent & { status: "unavailable"; reason: "every-lane-failed" | "total-deadline" });

/**
 * Limits timed hedges across all reads of one reader. It keeps a slow provider from receiving
 * many times its normal traffic just when it is struggling.
 */
export interface HedgeBudget {
  /**
   * Timed hedges each read adds to the budget: above 0 and at most `burst`. At 0.1, sustained
   * hedging costs one extra request per ten reads. Counted in whole millionths of a hedge.
   */
  perRead: number;
  /** The most the budget can hold, and what it starts with. An integer from 1 to a million. */
  burst: number;
}

export interface HedgedLanesOptions {
  /** One to eight lanes. They start in this order unless `order` is set. */
  lanes: readonly LaneRead[];
  /** Start another lane after this long without an answer. Below `attemptMs`. */
  hedgeDelayMs: number;
  /**
   * Deadline of one lane. At most `totalMs`, and better below it. When the two are equal the
   * total deadline comes first, so `order` hears of a hung lane as abandoned, not as failed.
   */
  attemptMs: number;
  /** Deadline of the whole read. */
  totalMs: number;
  /**
   * Chooses which untried lane starts next. One choice is a breaker from `createEndpointBreaker`.
   * It is only a hint. When it throws or names a lane that is not on offer, the configured order
   * applies. Every claim is reported once.
   */
  order?: EndpointBreaker;
  /**
   * Whether an error is the lane's own fault. Return `inconclusive` for an error the request
   * caused, and `order` will not hold it against the lane. Default: always `failed`.
   */
  blame?: (error: unknown) => "failed" | "inconclusive";
  /** Unset: unlimited. Lanes started after a failure are never limited. */
  hedgeBudget?: HedgeBudget;
  /** Defaults to the global timers. */
  timers?: FailoverTimers;
}

export interface HedgedReadOptions {
  /** Ends the read with a rejection. Its reason may be private, so it is never passed on. */
  signal?: AbortSignal;
  /**
   * Whether an answer is good enough. Only `true` accepts it. A throw or any other result refuses
   * it and moves on. Unset: every answer wins, including `null`.
   */
  accept?: (value: unknown, lane: number) => boolean;
}

export interface HedgedLanes {
  read(method: HedgedReadMethod, params: readonly unknown[], options?: HedgedReadOptions): Promise<HedgedRead>;
}

const MAX_LANES = 8;
const MAX_TIMER_DELAY = 2_147_483_647;
const HEDGE_UNITS = 1_000_000;
const MAX_BURST = 1_000_000;
const CANCELLED = "hedged read cancelled by the caller";

const globalTimers: FailoverTimers = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const isHedgedMethod = (method: unknown): boolean => (hedgedMethods as readonly unknown[]).includes(method);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function checkDelay(name: string, value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_DELAY) {
    throw new RangeError(name + " must be a positive integer timer delay");
  }
}

/** Start a timer and return its cancel function. Each timer either fires or is cleared, once. */
type Arm = (callback: () => void, delayMs: number) => () => void;

function timerArm(timers: FailoverTimers): Arm {
  if (!isObject(timers) || typeof timers.set !== "function" || typeof timers.clear !== "function") {
    throw new TypeError("timers must provide set and clear functions");
  }
  return (callback, delayMs) => {
    let live = true;
    const handle = timers.set(() => {
      if (!live) return;
      live = false;
      callback();
    }, delayMs);
    return () => {
      if (!live) return;
      live = false;
      timers.clear(handle);
    };
  };
}

/** Whole units, not fractions. Ten additions of 0.1 as a double stay below 1 and lose a hedge. */
function hedgeAllowance(budget: HedgeBudget | undefined): { refill(): void; take(): boolean } {
  if (budget === undefined) return { refill: () => undefined, take: () => true };
  if (!isObject(budget)) throw new TypeError("hedgeBudget must be an object");
  const { perRead, burst } = budget;
  if (!Number.isSafeInteger(burst) || burst < 1 || burst > MAX_BURST) {
    throw new RangeError("hedgeBudget.burst must be an integer from 1 to " + MAX_BURST);
  }
  const full = burst * HEDGE_UNITS;
  const share = typeof perRead === "number" ? Math.round(perRead * HEDGE_UNITS) : Number.NaN;
  if (!(share >= 1 && share <= full)) throw new RangeError("hedgeBudget.perRead must be above 0 and at most burst");
  let left = full;
  return {
    refill: () => { left = Math.min(full, left + share); },
    take: () => {
      if (left < HEDGE_UNITS) return false;
      left -= HEDGE_UNITS;
      return true;
    },
  };
}

/**
 * Build a hedged reader. A misconfiguration throws here, a `TypeError` for a wrong type and a
 * `RangeError` for a value out of range, so it can never look like an outage later.
 *
 * `read` rejects only for a method outside the list, malformed arguments or an abort by the
 * caller. A provider problem is always an `unavailable` outcome.
 */
export function createHedgedLanes(options: HedgedLanesOptions): HedgedLanes {
  if (!isObject(options)) throw new TypeError("options must be an object");
  const { hedgeDelayMs, attemptMs, totalMs, order, blame } = options;
  if (!Array.isArray(options.lanes)) throw new TypeError("lanes must be an array");
  const lanes: readonly LaneRead[] = [...options.lanes];
  if (lanes.length < 1 || lanes.length > MAX_LANES) throw new RangeError("lanes must hold 1 to " + MAX_LANES + " reads");
  lanes.forEach((lane, at) => {
    if (typeof lane !== "function") throw new TypeError("lane " + at + " must be a function");
  });
  checkDelay("hedgeDelayMs", hedgeDelayMs);
  checkDelay("attemptMs", attemptMs);
  checkDelay("totalMs", totalMs);
  if (hedgeDelayMs >= attemptMs) throw new RangeError("hedgeDelayMs must be less than attemptMs");
  if (attemptMs > totalMs) throw new RangeError("attemptMs must be at most totalMs");
  if (order !== undefined && (!isObject(order) || typeof order.claim !== "function")) {
    throw new TypeError("order must provide a claim function");
  }
  if (blame !== undefined && typeof blame !== "function") throw new TypeError("blame must be a function");
  const budget = hedgeAllowance(options.hedgeBudget);
  const arm = timerArm(options.timers === undefined ? globalTimers : options.timers);

  const blameOf = (error: unknown): "failed" | "inconclusive" => {
    try {
      return blame?.(error) === "inconclusive" ? "inconclusive" : "failed";
    } catch {
      return "failed";
    }
  };

  /** The lane to start next, and how to report what became of it. */
  const nextLane = (untried: readonly number[]): { lane: number; report(verdict: EndpointVerdict): void } => {
    let claim: EndpointClaim | undefined;
    try {
      claim = order?.claim([...untried]);
    } catch {
      // For example a breaker built for fewer lanes. The configured order still reaches them all.
    }
    const report = (verdict: EndpointVerdict): void => {
      try {
        claim?.report(verdict);
      } catch {
        // Bookkeeping for later reads must not cost this one its answer.
      }
    };
    const lane = claim?.endpoint;
    if (lane !== undefined && untried.includes(lane)) return { lane, report };
    // The claimed lane gets no request, which is what this verdict stands for.
    report("inconclusive");
    return { lane: untried[0]!, report: () => undefined };
  };

  const read: HedgedLanes["read"] = (method, params, { signal, accept } = {}) => {
    if (!isHedgedMethod(method)) return Promise.reject(new Error("RPC method not allowed"));
    if (!Array.isArray(params)) return Promise.reject(new Error("Expected RPC parameter array"));
    if (accept !== undefined && typeof accept !== "function") {
      return Promise.reject(new TypeError("accept must be a function"));
    }
    if (signal?.aborted) return Promise.reject(new Error(CANCELLED));
    // A hedge starts later. It must ask the same question even if the caller reuses its array.
    const asked: readonly unknown[] = [...params];

    const usable = (value: unknown, lane: number): boolean => {
      if (accept === undefined) return true;
      try {
        return accept(value, lane) === true;
      } catch {
        return false;
      }
    };

    return new Promise<HedgedRead>((resolve, reject) => {
      /** Lanes not started yet, in configured order. */
      const untried = lanes.map((_lane, at) => at);
      const failures: LaneFailure[] = [];
      const closers: Array<() => void> = [];
      let running = 0;
      let launched = 0;
      let hedges = 0;
      let done = false;
      let stopHedge = (): void => undefined;

      const finish = (settle: () => void): void => {
        if (done) return;
        done = true;
        settle();
        stopTotal();
        stopHedge();
        signal?.removeEventListener("abort", cancel);
        for (const closeLane of closers) closeLane();
      };
      const cancel = (): void => finish(() => reject(new Error(CANCELLED)));
      const unavailable = (reason: "every-lane-failed" | "total-deadline"): void =>
        finish(() => resolve({ status: "unavailable", reason, launched, hedges, failures }));

      const armHedge = (): void => {
        stopHedge();
        if (untried.length > 0) stopHedge = arm(hedge, hedgeDelayMs);
      };
      const hedge = (): void => {
        if (budget.take()) {
          hedges += 1;
          launch();
        } else {
          // Other reads refill the budget, so ask again after another delay.
          armHedge();
        }
      };

      const launch = (): void => {
        if (done) return;
        const { lane, report } = nextLane(untried);
        untried.splice(untried.indexOf(lane), 1);
        running += 1;
        launched += 1;
        const controller = new AbortController();
        let open = true;
        /** End this attempt once. False when it had already ended. */
        const close = (verdict: EndpointVerdict): boolean => {
          if (!open) return false;
          open = false;
          running -= 1;
          stopAttempt();
          report(verdict);
          return true;
        };
        const lose = (kind: LaneFailure["kind"], verdict: EndpointVerdict): void => {
          if (!close(verdict)) return;
          failures.push({ lane, kind });
          if (kind === "timeout") controller.abort();
          if (untried.length > 0) launch();
          else if (running === 0) unavailable("every-lane-failed");
        };
        const stopAttempt = arm(() => lose("timeout", "failed"), attemptMs);
        closers.push(() => {
          if (close("abandoned")) controller.abort();
        });
        armHedge();

        const send = lanes[lane]!;
        // Called from a promise, so a lane that throws at once fails like one that rejects. A read
        // that ended before this point sends nothing. Late answers and late errors are dropped.
        void Promise.resolve()
          .then(() => (open ? send(method, [...asked], controller.signal) : undefined))
          .then(
            (value) => {
              if (!open) return;
              if (!usable(value, lane)) {
                lose("refused", "inconclusive");
              } else if (close("answered")) {
                finish(() => resolve({ status: "observed", value, lane, launched, hedges, failures }));
              }
            },
            (error: unknown) => {
              if (open) lose("failed", blameOf(error));
            },
          );
      };

      signal?.addEventListener("abort", cancel, { once: true });
      // Armed before any lane. At a tie the deadline therefore wins, and no lane starts any more.
      const stopTotal = arm(() => unavailable("total-deadline"), totalMs);
      budget.refill();
      launch();
    });
  };

  return { read };
}
