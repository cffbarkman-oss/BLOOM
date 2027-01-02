import type { Unknown } from "./types.js";

/**
 * Decide the next step of a race for cross-chain quotes: start one provider, wait, or stop.
 *
 * Several providers are asked at once, so one slow provider does not hold up the user. The first
 * answer does not win. The race collects answers until its deadline, or until nobody is left to ask.
 * The caller then scores all of them, for example with `selectEligibleCrossChainRoutes`.
 *
 * QUOTE READS ONLY. A quote read moves no funds. Asking a second provider is harmless. An execution
 * is different. While its outcome is unknown, no second provider may be tried. Both could land, and
 * the user would pay twice. Never plan a signature, a submission or an order here.
 *
 * How to drive it:
 *
 *   start   Charge one request to that provider's budget. Mark it "running", send, and ask again.
 *   wait    Ask again when a read settles, or after `remainingMs`, whichever comes first.
 *   stop    Drop the reads that still run. Score `quotes`, or tell the user that there is no quote.
 *
 * The rules:
 *
 *   - Only a provider that is known to be healthy may start. Its budget must be known as well, and
 *     must allow at least one request.
 *   - A provider starts at most once per race. A failure is never retried.
 *   - At most `maxConcurrent` reads run at once. A failure or an answer frees its slot immediately.
 *   - The provider with the most requests left goes first. This spares the scarce budgets. Ties go
 *     to the lower `providerId`, by UTF-16 code unit. The order of `providers` never matters.
 *   - Nothing starts at the deadline or later, and no answer from then on counts.
 *   - Without a valid answer the outcome is "no_quote". It has no amount, so nobody can read it as 0.
 *
 * Pure: no network, clock, timer or stored state. The result is frozen and depends only on the
 * argument. Each field is read once. An error from the caller's own getter propagates unchanged.
 *
 * Bad health, budget or answer data is evidence and counts against that provider alone. A bad limit,
 * time, id or attempt status is an error of the caller. It throws, so nothing starts on a broken record.
 *
 * Not checked here: whether an answer is true, still fresh, or in the asset the user wants.
 */

/** No field has a default, and none can mean "unlimited". */
export interface QuoteRace {
  /** States that the race repeats a harmless read. Any other value throws. */
  readonly operation: "quote-read";
  /** In any order. Each `providerId` appears once. */
  readonly providers: readonly QuoteRaceProvider[];
  /** The most reads that may run at once. A positive whole number. */
  readonly maxConcurrent: number;
  /** Whole milliseconds since the race began, by a monotonic clock. Round up. */
  readonly elapsedMs: number;
  /** Counted from the start of the race too. It is the first moment that is too late. */
  readonly decisionDeadlineMs: number;
}

export interface QuoteRaceProvider {
  /** Names one provider within the race. It breaks ties, so keep it stable. */
  readonly providerId: string;
  /** Anything but "healthy" keeps the provider from starting. */
  readonly health: "healthy" | "unhealthy" | Unknown;
  /**
   * How many requests its rate limit still allows right now. Subtract every request already sent,
   * including those of other races. Anything but a whole number from 0 up counts as unknown.
   */
  readonly remainingRequests: number | Unknown;
  readonly attempt: QuoteRaceAttempt;
}

/** What became of the one read that this provider may get in this race. */
export type QuoteRaceAttempt =
  | { readonly status: "not-started" | "running" | "failed" }
  | {
    readonly status: "answered";
    /** On the clock of `elapsedMs`. A late call then decides the same as a punctual one. */
    readonly answeredAtMs: number;
    /** The least the recipient is credited, in atomic units. An answer of 0 is no quote. */
    readonly minimumReceiptUnits: bigint;
  };

/** A valid answer. Units of different assets do not compare, so this is not yet a ranking. */
export interface QuoteRaceQuote {
  readonly providerId: string;
  readonly minimumReceiptUnits: bigint;
}

/**
 * Why a provider gave no quote. The first reason that applies is given.
 *
 * It was never asked:
 *
 *   health-unknown     nobody knows whether it works
 *   unhealthy          it is known not to work
 *   budget-unknown     nobody knows whether another request is allowed
 *   budget-exhausted   its rate limit allows no more requests
 *   not-reached        it could have started, but the deadline came before a slot was free
 *
 * It was asked:
 *
 *   no-answer          it was still running at the deadline
 *   failed             the read failed
 *   invalid-answer     the receipt is not a positive bigint, or the time is not one up to `elapsedMs`
 *   late-answer        it answered at the deadline or later
 */
export type QuoteRaceMissReason =
  | "health-unknown" | "unhealthy" | "budget-unknown" | "budget-exhausted" | "not-reached"
  | "no-answer" | "failed" | "invalid-answer" | "late-answer";

export interface QuoteRaceMiss {
  readonly providerId: string;
  readonly reason: QuoteRaceMissReason;
}

/** "settled" means that no read runs any more and no other may start. */
interface QuoteRaceEnd {
  readonly action: "stop";
  readonly reason: "deadline" | "settled";
  /** Every provider without a quote, by `providerId`. */
  readonly missing: readonly QuoteRaceMiss[];
}

export type QuoteRaceStop =
  | QuoteRaceEnd & {
    readonly outcome: "quotes";
    /** At least one. By `providerId`, never by amount or by arrival. */
    readonly quotes: readonly QuoteRaceQuote[];
  }
  | QuoteRaceEnd & { readonly outcome: "no_quote" };

export type QuoteRaceAction =
  | { readonly action: "start"; readonly providerId: string }
  /** The time left until the deadline. Always above 0. */
  | { readonly action: "wait"; readonly remainingMs: number }
  | QuoteRaceStop;

/** Where one provider stands at this moment. */
type Standing = { readonly providerId: string } & (
  | { readonly at: "ready"; readonly remainingRequests: number }
  | { readonly at: "running" }
  | { readonly at: "quoted"; readonly minimumReceiptUnits: bigint }
  | { readonly at: "out"; readonly reason: QuoteRaceMissReason });

/** One read of one field. A primitive or missing container gives undefined, which no check accepts. */
function field(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null ? Reflect.get(container, key) : undefined;
}

function isWhole(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 0 is refused, because it is the usual unset value. */
function readLimit(race: unknown, name: "maxConcurrent" | "decisionDeadlineMs"): number {
  const value = field(race, name);
  if (!isWhole(value) || value === 0) throw new RangeError(`quote race ${name} must be a positive integer`);
  return value;
}

/** A provider that has not started. It is ready only if both health and budget are known to be good. */
function readReadiness(provider: unknown): { readonly remainingRequests: number } | QuoteRaceMissReason {
  const health = field(provider, "health");
  const remainingRequests = field(provider, "remainingRequests");
  if (health === "unhealthy") return "unhealthy";
  if (health !== "healthy") return "health-unknown";
  if (!isWhole(remainingRequests)) return "budget-unknown";
  return remainingRequests === 0 ? "budget-exhausted" : { remainingRequests };
}

function readAnswer(
  attempt: unknown, elapsedMs: number, decisionDeadlineMs: number,
): { readonly minimumReceiptUnits: bigint } | QuoteRaceMissReason {
  const answeredAtMs = field(attempt, "answeredAtMs");
  const minimumReceiptUnits = field(attempt, "minimumReceiptUnits");
  if (!isWhole(answeredAtMs) || answeredAtMs > elapsedMs) return "invalid-answer";
  if (typeof minimumReceiptUnits !== "bigint" || minimumReceiptUnits <= 0n) return "invalid-answer";
  return answeredAtMs < decisionDeadlineMs ? { minimumReceiptUnits } : "late-answer";
}

function readStanding(provider: unknown, elapsedMs: number, decisionDeadlineMs: number): Standing {
  const providerId = field(provider, "providerId");
  if (typeof providerId !== "string" || providerId.trim() === "") {
    throw new TypeError("quote race providerId must be non-empty text");
  }
  const attempt = field(provider, "attempt");
  const status = field(attempt, "status");
  if (status === "running") return { providerId, at: "running" };
  if (status === "failed") return { providerId, at: "out", reason: "failed" };
  if (status === "not-started") {
    const readiness = readReadiness(provider);
    return typeof readiness === "string"
      ? { providerId, at: "out", reason: readiness } : { providerId, at: "ready", ...readiness };
  }
  if (status === "answered") {
    const answer = readAnswer(attempt, elapsedMs, decisionDeadlineMs);
    return typeof answer === "string"
      ? { providerId, at: "out", reason: answer } : { providerId, at: "quoted", ...answer };
  }
  // Guessing could start a provider twice, or let one read too many run.
  throw new TypeError("quote race attempt status must be not-started, running, failed or answered");
}

/** The `<` operator compares strings by UTF-16 code unit. `localeCompare` depends on the host. */
function compareIds(a: Standing, b: Standing): number {
  return a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0;
}

function stop(reason: QuoteRaceEnd["reason"], standings: readonly Standing[]): QuoteRaceStop {
  const quotes: QuoteRaceQuote[] = [];
  const missing: QuoteRaceMiss[] = [];
  for (const standing of standings) {
    const { providerId, at } = standing;
    if (at === "quoted") {
      quotes.push(Object.freeze({ providerId, minimumReceiptUnits: standing.minimumReceiptUnits }));
    } else {
      const why = at === "out" ? standing.reason : at === "running" ? "no-answer" : "not-reached";
      missing.push(Object.freeze({ providerId, reason: why }));
    }
  }
  const end = { action: "stop", reason, missing: Object.freeze(missing) } as const;
  return quotes.length > 0
    ? Object.freeze({ ...end, outcome: "quotes", quotes: Object.freeze(quotes) })
    : Object.freeze({ ...end, outcome: "no_quote" });
}

/** The next step of one race. The top of this file has the rules and shows how to drive it. */
export function planCrossChainQuoteRace(race: QuoteRace): QuoteRaceAction {
  if (field(race, "operation") !== "quote-read") {
    throw new TypeError("quote race operation must be quote-read, never an execution");
  }
  const maxConcurrent = readLimit(race, "maxConcurrent");
  const decisionDeadlineMs = readLimit(race, "decisionDeadlineMs");
  const elapsedMs = field(race, "elapsedMs");
  if (!isWhole(elapsedMs)) throw new RangeError("quote race elapsedMs must be a whole number from 0 up");
  const providers = field(race, "providers");
  if (!Array.isArray(providers)) throw new TypeError("quote race providers must be an array");

  // Array.from also visits the holes of a sparse array. No provider can go missing.
  const standings = Array.from(providers, (provider: unknown) =>
    readStanding(provider, elapsedMs, decisionDeadlineMs)).sort(compareIds);
  // Sorted by id, the holders of one id are neighbours. Such a provider could start twice.
  if (standings.some(({ providerId }, at) => standings[at + 1]?.providerId === providerId)) {
    throw new RangeError("quote race providerId must be unique");
  }

  if (elapsedMs >= decisionDeadlineMs) return stop("deadline", standings);
  const running = standings.filter(({ at }) => at === "running").length;
  if (running < maxConcurrent) {
    // The sort is stable, so equal budgets stay in the order of their ids.
    const [next] = standings.filter(standing => standing.at === "ready")
      .sort((a, b) => b.remainingRequests - a.remainingRequests);
    if (next !== undefined) return Object.freeze({ action: "start", providerId: next.providerId });
  }
  return running > 0
    ? Object.freeze({ action: "wait", remainingMs: decisionDeadlineMs - elapsedMs })
    : stop("settled", standings);
}
