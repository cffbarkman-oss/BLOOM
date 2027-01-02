import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { planCrossChainQuoteRace } from "../src/crosschain-quote-race.js";
import type {
  QuoteRace, QuoteRaceAction, QuoteRaceAttempt, QuoteRaceMissReason, QuoteRaceProvider, QuoteRaceStop,
} from "../src/crosschain-quote-race.js";
import { scoreCrossChainRoutes } from "../src/crosschain-route-score.js";
import type { AssetIdentity, FeeAmount } from "../src/types.js";

// Synthetic providers, times and amounts only. Nothing here opens a connection or reads a clock.
const DEADLINE = 100;
/** Odd and larger than 2^53. No float can hold it exactly. */
const RECEIPT = 2n ** 53n + 1n;

const NOT_STARTED: QuoteRaceAttempt = { status: "not-started" };
const RUNNING: QuoteRaceAttempt = { status: "running" };
const FAILED: QuoteRaceAttempt = { status: "failed" };
const answered = (minimumReceiptUnits = RECEIPT, answeredAtMs = 40): QuoteRaceAttempt =>
  ({ status: "answered", answeredAtMs, minimumReceiptUnits });

/** Caller data of any shape. Without overrides the provider is ready and has five requests left. */
function provider(
  providerId: string, attempt: QuoteRaceAttempt = NOT_STARTED,
  overrides: Partial<Record<keyof QuoteRaceProvider, unknown>> = {},
): QuoteRaceProvider {
  return { providerId, health: "healthy", remainingRequests: 5, attempt, ...overrides } as QuoteRaceProvider;
}

function race(
  providers: readonly QuoteRaceProvider[], overrides: Partial<Record<keyof QuoteRace, unknown>> = {},
): QuoteRace {
  return {
    operation: "quote-read", providers, maxConcurrent: 2, elapsedMs: 50, decisionDeadlineMs: DEADLINE, ...overrides,
  } as QuoteRace;
}

const plan = (
  providers: readonly QuoteRaceProvider[], overrides: Partial<Record<keyof QuoteRace, unknown>> = {},
): QuoteRaceAction => planCrossChainQuoteRace(race(providers, overrides));

const start = (providerId: string) => ({ action: "start", providerId });
const wait = (remainingMs: number) => ({ action: "wait", remainingMs });
const missed = (...pairs: readonly (readonly [providerId: string, reason: QuoteRaceMissReason])[]) =>
  pairs.map(([providerId, reason]) => ({ providerId, reason }));

function stopped(action: QuoteRaceAction): QuoteRaceStop {
  assert.equal(action.action, "stop");
  return action as QuoteRaceStop;
}

describe("the first answer does not win", () => {
  test("an answer leaves the race open while another read runs", () => {
    assert.deepEqual(plan([provider("a", answered()), provider("b", RUNNING)]), wait(50));
  });

  test("an answer frees its slot for the next provider", () => {
    assert.deepEqual(plan([provider("a", answered()), provider("b")], { maxConcurrent: 1 }), start("b"));
  });

  test("the race stops before the deadline once every provider has settled", () => {
    assert.deepEqual(plan([provider("b", answered(7n, 10)), provider("c", FAILED), provider("a", answered(3n, 50))]), {
      action: "stop", reason: "settled", outcome: "quotes",
      quotes: [{ providerId: "a", minimumReceiptUnits: 3n }, { providerId: "b", minimumReceiptUnits: 7n }],
      missing: missed(["c", "failed"]),
    });
  });

  test("a slower but better answer reaches the scorer and ranks first", () => {
    const paid: AssetIdentity = { chain: "synthetic-base", assetId: "synthetic-usdc-base", decimals: 6 };
    const wanted: AssetIdentity = { chain: "synthetic-solana", assetId: "synthetic-usdc-solana", decimals: 6 };
    const none: FeeAmount = { amount: { asset: wanted, units: 0n }, exactUnits: { numerator: 0n, denominator: 1n } };
    const input = { asset: paid, units: 1_000n };
    const first = provider("fast", answered(RECEIPT, 5));
    assert.deepEqual(plan([first, provider("slow", RUNNING)], { elapsedMs: 5 }), wait(95));

    const end = stopped(plan([first, provider("slow", answered(RECEIPT + 1n, 99))], { elapsedMs: 99 }));
    assert.ok(end.outcome === "quotes");
    const { ranked } = scoreCrossChainRoutes(end.quotes.map(({ providerId, minimumReceiptUnits }) => ({
      routeId: providerId, request: { input, outputAsset: wanted }, input,
      minimumReceipt: { asset: wanted, units: minimumReceiptUnits },
      waterfall: {
        service: none, creator: none, restrictedSupport: none, venueOrLp: none, provider: none, gas: none,
        bridge: none, spreadOrImpact: none, financing: none,
      },
      integratorFeeBps: 0, additionalDebits: [],
    })));
    assert.deepEqual(ranked.map(({ routeId, minimumReceipt }) => [routeId, minimumReceipt.units]),
      [["slow", RECEIPT + 1n], ["fast", RECEIPT]]);
  });
});

describe("who starts next", () => {
  test("a failed provider triggers the next one at the same moment", () => {
    const others = [provider("b", RUNNING), provider("c")];
    assert.deepEqual(plan([provider("a", RUNNING), ...others]), wait(50));
    assert.deepEqual(plan([provider("a", FAILED), ...others]), start("c"));
  });

  test("an answer without a usable amount triggers the next provider too", () => {
    assert.deepEqual(plan([provider("a", answered(0n)), provider("b", RUNNING), provider("c")]), start("c"));
  });

  test("a failure passes over providers that may not start", () => {
    const next = [
      provider("b", NOT_STARTED, { health: "unknown" }), provider("c", NOT_STARTED, { remainingRequests: "unknown" }),
      provider("d", NOT_STARTED, { remainingRequests: 0 }), provider("e", NOT_STARTED, { remainingRequests: 1 }),
    ];
    assert.deepEqual(plan([provider("a", FAILED), ...next]), start("e"));
  });

  test("a failed provider is never asked again", () => {
    assert.deepEqual(plan([provider("a", FAILED)]), {
      action: "stop", reason: "settled", outcome: "no_quote", missing: missed(["a", "failed"]),
    });
  });

  test("the largest remaining budget goes first and the lower id breaks a tie", () => {
    const left = (providerId: string, remainingRequests: number) =>
      provider(providerId, NOT_STARTED, { remainingRequests });
    // The top budget differs from the next by one unit in the last place that a double can hold.
    const most = Number.MAX_SAFE_INTEGER;
    assert.deepEqual(plan([left("a", 1), left("b", most - 1), left("z", most), left("c", most)]), start("c"));
    // Code units put capitals before small letters. A locale would not.
    assert.deepEqual(plan([left("b", 9), left("a", 9), left("B", 9)]), start("B"));
  });

  test("the concurrency limit counts running reads only", () => {
    const settled = [provider("a", FAILED), provider("b", answered()), provider("c", answered(0n))];
    const waiting = [provider("x"), provider("y")];
    assert.deepEqual(plan([...settled, ...waiting], { maxConcurrent: 1 }), start("x"));
    assert.deepEqual(plan([...settled, ...waiting, provider("d", RUNNING)], { maxConcurrent: 1 }), wait(50));
    assert.deepEqual(plan([...settled, ...waiting, provider("d", RUNNING)], { maxConcurrent: 2 }), start("x"));
    // The caller lowered the limit during the race.
    const three = ["d", "e", "f"].map(id => provider(id, RUNNING));
    assert.deepEqual(plan([...waiting, ...three], { maxConcurrent: 2 }), wait(50));
  });

  test("a running read keeps its slot when its health or budget turns bad", () => {
    for (const turned of [
      { health: "unhealthy" }, { health: "unknown" }, { remainingRequests: 0 }, { remainingRequests: "unknown" },
    ]) assert.deepEqual(plan([provider("a", RUNNING, turned), provider("b")], { maxConcurrent: 1 }), wait(50));
  });
});

describe("the decision deadline", () => {
  test("the last millisecond before it still starts a provider or waits", () => {
    assert.deepEqual(plan([provider("a")], { elapsedMs: DEADLINE - 1 }), start("a"));
    assert.deepEqual(plan([provider("a", RUNNING)], { elapsedMs: DEADLINE - 1 }), wait(1));
    assert.deepEqual(plan([provider("a", RUNNING)], { elapsedMs: 0 }), wait(DEADLINE));
  });

  test("without an answer it yields an explicit no_quote and no amount", () => {
    const providers = [provider("b", FAILED), provider("a", RUNNING), provider("c")];
    const end = stopped(plan(providers, { elapsedMs: DEADLINE }));
    assert.deepEqual(end, {
      action: "stop", reason: "deadline", outcome: "no_quote",
      missing: missed(["a", "no-answer"], ["b", "failed"], ["c", "not-reached"]),
    });
    // No field can be read as an amount of zero.
    assert.deepEqual(Object.keys(end).sort(), ["action", "missing", "outcome", "reason"]);
  });

  test("answers that quote nothing never become a quote", () => {
    for (const nothing of [0n, -1n, 0, 5, "5", null, undefined, Number.NaN, "unknown"]) {
      const attempt = { ...answered(), minimumReceiptUnits: nothing } as QuoteRaceAttempt;
      for (const elapsedMs of [50, DEADLINE]) {
        assert.deepEqual(plan([provider("a", attempt)], { elapsedMs }), {
          action: "stop", reason: elapsedMs === DEADLINE ? "deadline" : "settled", outcome: "no_quote",
          missing: missed(["a", "invalid-answer"]),
        }, String(nothing));
      }
    }
    // The smallest real amount is a quote.
    assert.equal(stopped(plan([provider("a", answered(1n))])).outcome, "quotes");
  });

  test("an answer counts only if it came before the deadline", () => {
    const end = (answeredAtMs: number) =>
      stopped(plan([provider("a", answered(RECEIPT, answeredAtMs))], { elapsedMs: DEADLINE + 30 }));
    assert.deepEqual(end(DEADLINE - 1), {
      action: "stop", reason: "deadline", outcome: "quotes",
      quotes: [{ providerId: "a", minimumReceiptUnits: RECEIPT }], missing: [],
    });
    for (const late of [DEADLINE, DEADLINE + 30]) {
      assert.deepEqual(end(late), {
        action: "stop", reason: "deadline", outcome: "no_quote", missing: missed(["a", "late-answer"]),
      });
    }
  });

  test("an answer without a usable time does not count", () => {
    for (const time of [51, -1, 40.5, Number.NaN, Number.POSITIVE_INFINITY, "40", 40n, null, undefined, "unknown"]) {
      const attempt = { ...answered(), answeredAtMs: time } as QuoteRaceAttempt;
      assert.deepEqual(stopped(plan([provider("a", attempt)])).missing, missed(["a", "invalid-answer"]), String(time));
    }
    // The present moment and the very start of the race are both usable.
    for (const time of [50, 0]) {
      assert.equal(stopped(plan([provider("a", answered(RECEIPT, time))])).outcome, "quotes");
    }
  });
});

describe("unknown never starts", () => {
  /** Each bad value alone, on a provider that is ready otherwise. */
  const unready: readonly (readonly [
    name: "health" | "remainingRequests", value: unknown, why: QuoteRaceMissReason,
  ])[] = [
    ["health", "unhealthy", "unhealthy"],
    ...["unknown", undefined, null, "", "Healthy", "degraded", true, 1, {}]
      .map(value => ["health", value, "health-unknown"] as const),
    ["remainingRequests", 0, "budget-exhausted"],
    ...["unknown", undefined, null, "5", 5n, -1, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, {}]
      .map(value => ["remainingRequests", value, "budget-unknown"] as const),
  ];

  test("health and budget must both be known to be good", () => {
    for (const [name, value, why] of unready) {
      const bad = provider("a", NOT_STARTED, { [name]: value });
      const label = name + " " + String(value);
      // It stops at once. Waiting cannot help, because nothing runs.
      assert.deepEqual(plan([bad]), {
        action: "stop", reason: "settled", outcome: "no_quote", missing: missed(["a", why]),
      }, label);
      // It does not hold up its neighbour either.
      assert.deepEqual(plan([bad, provider("b")]), start("b"), label);
      assert.deepEqual(plan([bad, provider("b", RUNNING)]), wait(50), label);
    }
  });

  test("health is reported before the budget", () => {
    const reasonOf = (overrides: Partial<Record<keyof QuoteRaceProvider, unknown>>) =>
      stopped(plan([provider("a", NOT_STARTED, overrides)])).missing[0].reason;
    assert.equal(reasonOf({ health: "unhealthy", remainingRequests: "unknown" }), "unhealthy");
    assert.equal(reasonOf({ health: "unknown", remainingRequests: 0 }), "health-unknown");
  });

  test("a race without providers has no quote", () => {
    assert.deepEqual(plan([]), { action: "stop", reason: "settled", outcome: "no_quote", missing: [] });
  });
});

describe("all situations together", () => {
  /** Every situation of one provider at 50 ms, with its label under the rules. */
  const SITUATIONS: readonly (readonly [label: string, provider: (id: string) => QuoteRaceProvider])[] = [
    ["ready 1", id => provider(id, NOT_STARTED, { remainingRequests: 1 })],
    ["ready 5", id => provider(id)],
    ["health-unknown", id => provider(id, NOT_STARTED, { health: "unknown" })],
    ["unhealthy", id => provider(id, NOT_STARTED, { health: "unhealthy" })],
    ["budget-unknown", id => provider(id, NOT_STARTED, { remainingRequests: "unknown" })],
    ["budget-exhausted", id => provider(id, NOT_STARTED, { remainingRequests: 0 })],
    ["running", id => provider(id, RUNNING, { remainingRequests: 0 })],
    ["failed", id => provider(id, FAILED)],
    ["quoted", id => provider(id, answered())],
    ["invalid-answer", id => provider(id, answered(0n))],
  ];

  test("three providers follow the rules in any mix and any input order at once", () => {
    const ids = ["a", "b", "c"];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    const seen = { start: 0, wait: 0, stop: 0 };
    for (const a of SITUATIONS) for (const b of SITUATIONS) for (const c of SITUATIONS) {
      const labels = [a[0], b[0], c[0]];
      const providers = [a, b, c].map(([, build], at) => build(ids[at]));
      const running = labels.filter(label => label === "running").length;
      const ready = ["ready 5", "ready 1"].flatMap(label => ids.filter((_, at) => labels[at] === label));
      for (const maxConcurrent of [1, 2, 3]) for (const elapsedMs of [50, DEADLINE]) {
        const actions = orders.map(order => plan(order.map(at => providers[at]), { maxConcurrent, elapsedMs }));
        const [action] = actions;
        for (const other of actions) assert.deepEqual(other, action);
        seen[action.action] += 1;

        const open = elapsedMs < DEADLINE;
        if (open && ready.length > 0 && running < maxConcurrent) assert.deepEqual(action, start(ready[0]));
        else if (open && running > 0) assert.deepEqual(action, wait(50));
        else {
          const quotes = ids.filter((_, at) => labels[at] === "quoted")
            .map(providerId => ({ providerId, minimumReceiptUnits: RECEIPT }));
          const missing = ids.flatMap((providerId, at) => labels[at] === "quoted" ? [] : [{
            providerId,
            reason: labels[at] === "running" ? "no-answer"
              : labels[at].startsWith("ready") ? "not-reached" : labels[at],
          }]);
          assert.deepEqual(action, {
            action: "stop", reason: open ? "settled" : "deadline", missing,
            ...(quotes.length > 0 ? { outcome: "quotes", quotes } : { outcome: "no_quote" }),
          });
        }
      }
    }
    // 1000 combinations, three limits, two times.
    assert.equal(seen.start + seen.wait + seen.stop, 6_000);
    assert.ok(seen.start > 0 && seen.wait > 0 && seen.stop > 3_000);
  });
});

describe("seeded random schedules", () => {
  const latency = fc.integer({ min: 1, max: 120 });
  const reply = fc.record({ latency, kind: fc.constantFrom("quote", "quote", "quote", "zero", "fail") });
  const supplier = fc.record({
    /** What its rate limit truly allows over the whole schedule. */
    budget: fc.integer({ min: 0, max: 4 }),
    health: fc.constantFrom("healthy", "healthy", "healthy", "healthy", "unhealthy", "unknown"),
    metered: fc.constantFrom(true, true, true, true, false),
    /** One reply for each race. */
    replies: fc.array(reply, { minLength: 4, maxLength: 4 }),
  });
  const contest = fc.record({
    beginsAt: fc.integer({ min: 0, max: 60 }),
    deadline: fc.integer({ min: 20, max: 100 }),
    maxConcurrent: fc.integer({ min: 1, max: 4 }),
    /** How late the caller notices the deadline. */
    lag: fc.integer({ min: 0, max: 15 }),
  });
  /** Every race ends by then: 60 + 100 + 15. */
  const LAST_MS = 175;

  test("races that share budgets never overdraw one and always end with an honest result", () => {
    const reasons: string[] = [];
    const outcomes: string[] = [];
    fc.assert(fc.property(
      fc.array(supplier, { minLength: 1, maxLength: 6 }), fc.array(contest, { minLength: 1, maxLength: 4 }),
      (suppliers, contests) => {
        const budgets = suppliers.map(({ budget }) => budget);
        const races = contests.map(rules => ({
          ...rules, end: undefined as QuoteRaceStop | undefined,
          /** When each provider was asked. */
          askedAt: suppliers.map((): number | undefined => undefined),
          attempts: suppliers.map((): QuoteRaceAttempt => NOT_STARTED),
        }));
        for (let now = 0; now <= LAST_MS; now += 1) races.forEach((contestant, index) => {
          const { beginsAt, deadline, maxConcurrent, lag, askedAt, attempts } = contestant;
          const elapsedMs = now - beginsAt;
          if (elapsedMs < 0 || contestant.end !== undefined) return;
          let settled = false;
          suppliers.forEach(({ replies }, at) => {
            const { latency: takes, kind } = replies[index];
            if (attempts[at] !== RUNNING || askedAt[at]! + takes !== elapsedMs) return;
            attempts[at] = kind === "fail" ? FAILED : answered(kind === "zero" ? 0n : BigInt(at + 1), elapsedMs);
            settled = true;
          });
          // The caller asks at the start, after each settled read and at the deadline.
          const due = elapsedMs === 0 || (settled && elapsedMs < deadline) || elapsedMs === deadline + lag;
          while (due && contestant.end === undefined) {
            const providers = suppliers.map(({ health, metered }, at) => provider(
              "p" + at, attempts[at], { health, remainingRequests: metered ? budgets[at] : "unknown" },
            ));
            const action = plan(providers, { maxConcurrent, elapsedMs, decisionDeadlineMs: deadline });
            assert.deepEqual(plan([...providers].reverse(), { maxConcurrent, elapsedMs, decisionDeadlineMs: deadline }),
              action);
            if (action.action === "stop") contestant.end = action;
            else if (action.action === "wait") {
              assert.equal(action.remainingMs, deadline - elapsedMs);
              break;
            } else {
              const at = Number(action.providerId.slice(1));
              assert.ok(elapsedMs < deadline, "started too late");
              assert.equal(askedAt[at], undefined, "started twice");
              assert.equal(suppliers[at].health, "healthy");
              assert.ok(suppliers[at].metered, "started on an unknown budget");
              budgets[at] -= 1;
              assert.ok(budgets[at] >= 0, "started beyond its budget");
              askedAt[at] = elapsedMs;
              attempts[at] = RUNNING;
              assert.ok(attempts.filter(attempt => attempt === RUNNING).length <= maxConcurrent, "too many reads");
            }
          }
        });

        races.forEach(({ deadline, askedAt, end }, index) => {
          assert.ok(end !== undefined, "the race never ended");
          // Worked out from the schedule alone, without the records that the planner saw.
          const expected = suppliers.flatMap(({ replies }, at) => {
            const asked = askedAt[at];
            return asked !== undefined && replies[index].kind === "quote" && asked + replies[index].latency < deadline
              ? [{ providerId: "p" + at, minimumReceiptUnits: BigInt(at + 1) }] : [];
          });
          assert.deepEqual(end.outcome === "quotes" ? end.quotes : [], expected);
          assert.equal(end.outcome, expected.length > 0 ? "quotes" : "no_quote");
          assert.equal(expected.length + end.missing.length, suppliers.length);
          outcomes.push(end.reason + " " + end.outcome);
          reasons.push(...end.missing.map(({ reason }) => reason));
        });
      },
    ), { seed: 1820, numRuns: 500 });

    // The schedules reach every ending and every reason.
    const distinct = (all: readonly string[]) => all.filter((one, at) => all.indexOf(one) === at).sort();
    assert.deepEqual(distinct(outcomes),
      ["deadline no_quote", "deadline quotes", "settled no_quote", "settled quotes"]);
    assert.deepEqual(distinct(reasons), [
      "budget-exhausted", "budget-unknown", "failed", "health-unknown", "invalid-answer", "late-answer", "no-answer",
      "not-reached", "unhealthy",
    ]);
  });
});

describe("a broken record throws, so nothing starts", () => {
  const good = provider("a");
  const refuses = (broken: unknown, expected: { name: string; message: RegExp }) =>
    assert.throws(() => planCrossChainQuoteRace(broken as QuoteRace), expected);

  test("only a quote read may be raced", () => {
    for (const operation of ["execution", "submit", "Quote-Read", "", undefined, null, true]) {
      refuses(race([good], { operation }), { name: "TypeError", message: /operation must be quote-read/ });
    }
    for (const broken of [undefined, null, "quote-read", 1, []]) {
      refuses(broken, { name: "TypeError", message: /operation must be quote-read/ });
    }
  });

  test("limits and times must be whole numbers in range", () => {
    const never = [-1, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "2", 2n, null, undefined, "unknown"];
    for (const value of [0, ...never]) {
      refuses(race([good], { maxConcurrent: value }),
        { name: "RangeError", message: /maxConcurrent must be a positive/ });
      refuses(race([good], { decisionDeadlineMs: value }),
        { name: "RangeError", message: /decisionDeadlineMs must be a positive/ });
    }
    for (const value of never) {
      refuses(race([good], { elapsedMs: value }), { name: "RangeError", message: /elapsedMs must be a whole number/ });
    }
    assert.deepEqual(plan([good], { elapsedMs: 0, maxConcurrent: 1, decisionDeadlineMs: 1 }), start("a"));
  });

  test("providers must be a list of records with usable ids", () => {
    for (const providers of [undefined, null, {}, "a", { length: 1, 0: good }]) {
      refuses(race([], { providers }), { name: "TypeError", message: /providers must be an array/ });
    }
    const hole = [good];
    hole.length = 2;
    const unnamed = ["", " \t", 1, null].map(id => [provider(id as string)]);
    for (const providers of [hole, [null], ["a"], [good, {}], ...unnamed]) {
      refuses(race([], { providers }), { name: "TypeError", message: /providerId must be non-empty text/ });
    }
  });

  test("a repeated id is refused anywhere, even at the deadline", () => {
    for (const twin of [NOT_STARTED, RUNNING, FAILED, answered()]) for (const elapsedMs of [0, DEADLINE]) {
      refuses(race([good, provider("b"), provider("a", twin)], { elapsedMs }),
        { name: "RangeError", message: /providerId must be unique/ });
    }
    // Ids are compared exactly. These three are different.
    assert.deepEqual(plan([provider("a "), provider("A"), good]), start("A"));
  });

  test("an unreadable attempt could hide a running read", () => {
    for (const attempt of [undefined, null, "running", {}, { status: "unknown" }, { status: "Running" }]) {
      refuses(race([good, { ...provider("b"), attempt: attempt as QuoteRaceAttempt }]),
        { name: "TypeError", message: /attempt status must be/ });
    }
  });
});

describe("a pure function of its argument", () => {
  /** One for each action. The last two stop. */
  const examples: readonly (readonly [string, QuoteRace])[] = [
    ["start", race([provider("a", FAILED), provider("b")])],
    ["wait", race([provider("a", answered()), provider("b", RUNNING)])],
    ["quotes", race([provider("a", answered()), provider("b", FAILED)])],
    ["no_quote", race([provider("a", RUNNING), provider("b")], { elapsedMs: DEADLINE })],
  ];

  function assertFrozen(value: unknown): void {
    if (typeof value !== "object" || value === null) return;
    assert.ok(Object.isFrozen(value));
    for (const part of Object.values(value)) assertFrozen(part);
  }

  /** Counts the reads of each field by its path. */
  function counted<T>(value: T, reads: Record<string, number>, path = ""): T {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map((item, at) => counted(item, reads, path + at)) as T;
    const copy = {};
    for (const [key, part] of Object.entries(value)) {
      const name = path + "." + key;
      const inner: unknown = counted(part, reads, name);
      const get = () => {
        reads[name] = (reads[name] ?? 0) + 1;
        return inner;
      };
      Object.defineProperty(copy, key, { enumerable: true, get });
    }
    return copy as T;
  }

  test("the result is frozen, repeatable and leaves the input alone", () => {
    for (const [name, example] of examples) {
      const before = structuredClone(example);
      const action = planCrossChainQuoteRace(example);
      assert.equal(action.action === "stop" ? action.outcome : action.action, name);
      assertFrozen(action);
      assert.deepEqual(planCrossChainQuoteRace(example), action);
      assert.deepEqual(example, before);
    }
  });

  test("each field is read once, so no getter can change its answer later", () => {
    for (const [name, example] of examples) {
      const reads: Record<string, number> = {};
      assert.deepEqual(planCrossChainQuoteRace(counted(example, reads)), planCrossChainQuoteRace(example), name);
      assert.ok(Object.keys(reads).length >= 9, name);
      assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), [], name);
    }
  });

  test("an error from the caller's own getter comes through unchanged", () => {
    const own = new Error("synthetic getter failure");
    const broken = { ...provider("a"), get health(): "healthy" { throw own; } };
    assert.throws(() => plan([broken]), error => error === own);
  });

  test("it asks no clock, timer, random source or network", t => {
    const expected = examples.map(([, example]) => planCrossChainQuoteRace(example));
    const calls: string[] = [];
    const forbid = (target: object, name: string) =>
      t.mock.method(target as Record<string, () => void>, name, () => { calls.push(name); });
    forbid(Date, "now");
    forbid(performance, "now");
    forbid(Math, "random");
    for (const name of ["setTimeout", "setInterval", "setImmediate", "queueMicrotask", "fetch"]) {
      forbid(globalThis, name);
    }
    const actions = examples.map(([, example]) => planCrossChainQuoteRace(example));
    // The spies do work.
    Date.now();
    t.mock.restoreAll();
    assert.deepEqual(calls, ["now"]);
    assert.deepEqual(actions, expected);
  });
});
