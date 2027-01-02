import assert from "node:assert/strict";
import { test } from "node:test";
import { fundingSinceOpen } from "../src/hl-position-funding.js";
import {
  createHyperliquidAccountPortfolio, hyperliquidAccountHistory,
  type HyperliquidAccountHistory, type HyperliquidAccountRequest, type HyperliquidPortfolioPosition, type HyperliquidPortfolioRequest,
} from "../src/index.js";

// Invented trades and payments, shaped like answers of the venue. No network.
const HOUR = 3_600_000, DAY = 24 * HOUR;
const TODAY = 20_817 * DAY, NOW = TODAY + 20 * HOUR;
/** A day whose payments the venue has merged by now. */
const OLD = TODAY - 10 * DAY, NOON = OLD + 12 * HOUR;
const USER = "0x" + "ab".repeat(20);

type Json = Record<string, unknown>;

const fill = (time: number, side: "B" | "A", sz: string, startPosition: string, more: Json = {}): Json => ({
  coin: "ETH", px: "3000.5", sz, side, time, startPosition, closedPnl: "0.0", oid: time, crossed: true, fee: "0.5", tid: time,
  feeToken: "USDC", ...more,
});
const buy = (time: number, sz: string, before: string, more: Json = {}): Json => fill(time, "B", sz, before, more);
const sell = (time: number, sz: string, before: string, more: Json = {}): Json => fill(time, "A", sz, before, more);
const paid = (time: number, usdc: string, more: Json = {}): Json => ({
  time, delta: { type: "funding", coin: "ETH", usdc, szi: "2.0", fundingRate: "0.0000125", nSamples: null, ...more },
});
const merged = (day: number, usdc: string, nSamples: number, more: Json = {}): Json => paid(day, usdc, { nSamples, ...more });

interface Story {
  /** What the venue shows now. */
  readonly szi: string;
  readonly fills: readonly Json[];
  readonly funding?: readonly Json[];
  readonly sinceMs?: number;
  readonly maxPages?: number;
  readonly pageLength?: number;
  readonly failing?: HyperliquidPortfolioRequest["type"];
}

/** Serves pages like the venue does: the oldest records in range, up to the page length. */
const pageOf = (records: readonly Json[], request: { readonly startTime: number; readonly endTime: number }, length = 2_000) =>
  records.filter(({ time }) => (time as number) >= request.startTime && (time as number) <= request.endTime).slice(0, length);

/** The ETH position as the live portfolio shows it. */
async function positionOf(story: Story): Promise<HyperliquidPortfolioPosition> {
  const { szi, fills, funding = [], sinceMs = 0, maxPages = 40, pageLength, failing } = story;
  const answer = (request: HyperliquidPortfolioRequest): unknown => {
    switch (request.type) {
      case "clearinghouseState": return {
        time: NOW,
        assetPositions: [{ position: {
          coin: "ETH", szi, entryPx: "3000.5", unrealizedPnl: "12.5", liquidationPx: "2100.75", marginUsed: "300.05", maxLeverage: 25,
          leverage: { type: "cross", value: 20 },
        } }],
      };
      case "userAbstraction": return "default";
      case "userFillsByTime": return pageOf(fills, request, pageLength);
      case "userFunding": return pageOf(funding, request, pageLength);
      default: return [];
    }
  };
  const session = createHyperliquidAccountPortfolio({
    sinceMs, maxPages, nowMs: () => NOW,
    read: async (request) => {
      if (request.type === failing) throw new Error("status 429");
      return { body: structuredClone(answer(request)) };
    },
  });
  session.open(USER);
  const { problem, portfolio } = await session.refresh();
  assert.equal(problem, null);
  const positions = portfolio!.accounts[0]!.positions;
  assert.equal(positions.length, 1);
  return positions[0]!;
}
const fundingOf = async (story: Story) => (await positionOf(story)).fundingSinceOpen;

const complete = (value: string, openedAtMs: number) => ({ status: "complete", value, openedAtMs });
const incomplete = (knownValue: string, openedAtMs: number, ...problems: string[]) =>
  ({ status: "incomplete", knownValue, problems, openedAtMs });
const unknown = (reason: string) => ({ status: "unknown", reason });

/** Opened, closed, opened again and added to, all today. */
const TWICE = [
  buy(TODAY + HOUR, "2.0", "0.0"), sell(TODAY + 3 * HOUR, "2.0", "2.0"),
  buy(TODAY + 5 * HOUR, "1.5", "0.0"), buy(TODAY + 7 * HOUR, "0.5", "1.5"),
];
const TWICE_PAID = [paid(TODAY + 2 * HOUR, "-9"), paid(TODAY + 6 * HOUR, "-0.25"), paid(TODAY + 8 * HOUR, "0.1")];

test("only the payments after the second opening count, and each keeps its sign", async () => {
  const position = await positionOf({ szi: "2.0", fills: TWICE, funding: TWICE_PAID });
  assert.deepEqual(position.fundingSinceOpen, complete("-0.15", TODAY + 5 * HOUR));
  // The figure of the venue is passed on as it came. The funding is in a field of its own.
  assert.deepEqual(position.unrealizedPnl, { status: "observed", value: "12.5" });
  assert.deepEqual(position.liquidationPrice, { status: "observed", value: "2100.75" });
});

test("a position that turned to the other side counts from that fill on", async () => {
  const turn = TODAY + 4 * HOUR, funding = [paid(turn - HOUR, "3.5", { szi: "-2.0" }), paid(turn + HOUR, "-0.75", { szi: "1.0" })];
  const toLong = [sell(TODAY + HOUR, "2.0", "0.0"), buy(turn, "3.0", "-2.0")];
  assert.deepEqual(await fundingOf({ szi: "1.0", fills: toLong, funding }), complete("-0.75", turn));
  const toShort = [buy(TODAY + HOUR, "2.0", "0.0"), sell(turn, "3.0", "2.0")];
  assert.deepEqual(await fundingOf({ szi: "-1.0", fills: toShort, funding }), complete("-0.75", turn));
});

test("adding to a position or closing a part of it does not start again", async () => {
  const opened = TODAY + HOUR, fills = [
    sell(opened, "2.0", "0.0"), sell(opened + HOUR, "3.0", "-2.0"), buy(opened + 2 * HOUR, "4.5", "-5.0"), sell(opened + 3 * HOUR, "1.0", "-0.5"),
  ];
  const funding = [1, 2, 3, 4].map((hour) => paid(opened + hour * HOUR - 1, "0.01", { szi: "-2.0" }));
  assert.deepEqual(await fundingOf({ szi: "-1.5", fills, funding }), complete("0.04", opened));
  // An order can fill in parts within one millisecond.
  const parts = [buy(opened, "0.5", "0.0", { tid: 1 }), buy(opened, "1.5", "0.5", { tid: 2 })];
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: parts, funding: [paid(opened + 1, "-0.3")] }), complete("-0.3", opened));
});

test("a position without a payment has a known sum of zero", async () => {
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: TWICE, funding: TWICE_PAID.slice(0, 1) }), complete("0", TODAY + 5 * HOUR));
});

test("a merged record of 24 payments on the opening day is left out and gives the reason", async () => {
  const later = [merged(OLD + DAY, "-2.4", 24), paid(NOW - HOUR, "0.15")];
  const story = { szi: "2.0", fills: [buy(NOON, "2.0", "0.0")], funding: [merged(OLD, "-7.5", 24), ...later] };
  assert.deepEqual(await fundingOf(story), incomplete("-2.25", NOON, "merged-day"));
  // The same when the fills show the earlier position that the record is for.
  const again = [buy(OLD - DAY, "2.0", "0.0"), sell(NOON - 1, "2.0", "2.0"), buy(NOON, "2.0", "0.0")];
  assert.deepEqual(await fundingOf({ ...story, fills: again }), incomplete("-2.25", NOON, "merged-day"));
});

test("a merged record of the opening day counts only when nothing was held earlier that day", async () => {
  const own = (fills: readonly Json[], payments: number, more: Partial<Story> = {}) =>
    fundingOf({ szi: "2.0", fills, funding: [merged(OLD, "-1.2", payments), merged(OLD + DAY, "-2.4", 24)], ...more });
  const opening = buy(NOON, "2.0", "0.0"), whole = complete("-3.6", NOON), open = incomplete("-2.4", NOON, "merged-day");
  // At noon, twelve hourly payments are left.
  assert.deepEqual([await own([opening], 1), await own([opening], 12), await own([opening], 13)], [whole, whole, open]);
  assert.deepEqual(await own([buy(OLD, "2.0", "0.0")], 24), complete("-3.6", OLD));

  // An earlier position, closed at this moment. Even one payment can then be from before.
  const closed = (time: number) => [buy(OLD - DAY, "1.0", "0.0"), sell(time, "1.0", "1.0"), opening];
  assert.deepEqual(await own(closed(OLD - 1), 12), whole);
  for (const time of [OLD, OLD + 1, NOON - 1]) assert.deepEqual(await own(closed(time), 1), open, String(time - OLD));
  // It turned at noon, so it was held all morning.
  assert.deepEqual(await own([sell(OLD - DAY, "1.0", "0.0"), buy(NOON, "3.0", "-1.0")], 12), open);
  // The fill that closed the position before is missing. So nobody knows how long it was held.
  assert.deepEqual(await own([buy(OLD - DAY, "1.0", "0.0"), opening], 12), open);
  // The history begins on that day, and its first fill found no position.
  assert.deepEqual(await own([opening], 12, { sinceMs: OLD }), whole);
  // Here the first fill turned a short that is older than the history.
  assert.deepEqual(await own([buy(NOON, "3.0", "-1.0")], 12, { sinceMs: OLD }), open);
});

test("unread pages of funding leave the known part and the reason", async () => {
  const story = { szi: "2.0", fills: TWICE, funding: TWICE_PAID }, openedAtMs = TODAY + 5 * HOUR;
  assert.deepEqual(await fundingOf({ ...story, failing: "userFunding" }), incomplete("0", openedAtMs, "read-failed"));
  // Two pages of two hold the first three payments. No page is left to show that there are only three.
  const paged = { ...story, fills: TWICE.slice(2), pageLength: 2, maxPages: 2 };
  assert.deepEqual(await fundingOf(paged), incomplete("-0.15", openedAtMs, "page-limit"));
  assert.deepEqual(await fundingOf({ ...paged, maxPages: 3 }), complete("-0.15", openedAtMs));
  // Both kinds of reasons together.
  const funding = [merged(OLD, "-7.5", 24), ...["0.5", "0.25", "4"].map((amount, index) => paid(NOW - HOUR + index, amount))];
  const old = { szi: "2.0", fills: [buy(NOON, "2.0", "0.0")], funding, pageLength: 2 };
  assert.deepEqual(await fundingOf({ ...old, maxPages: 2 }), incomplete("0.75", NOON, "page-limit", "merged-day"));
  assert.deepEqual(await fundingOf(old), incomplete("4.75", NOON, "merged-day"));
});

test("a gap in the fills since the opening makes the whole sum unknown", async () => {
  const story = { szi: "2.0", fills: TWICE, funding: TWICE_PAID };
  const lost = (...times: number[]) => TWICE.filter(({ time }) => !times.includes(time as number));
  const cases: readonly (readonly [string, Story])[] = [
    ["the second opening is missing", { ...story, fills: lost(TODAY + 5 * HOUR) }],
    ["the newest fill is missing", { ...story, fills: lost(TODAY + 7 * HOUR) }],
    ["every fill is missing", { ...story, fills: [] }],
    ["the position is on the other side", { ...story, szi: "-2.0" }],
    ["a fill in the middle is missing", { ...story, szi: "3.0", fills: [...TWICE, buy(NOW - 1, "0.5", "2.5")] }],
    ["the request failed", { ...story, failing: "userFillsByTime" }],
    // These pages do lead to the right size, but more fills can follow.
    ["the pages ran out", { ...story, pageLength: 4, maxPages: 1 }],
  ];
  for (const [label, broken] of cases) assert.deepEqual(await fundingOf(broken), unknown("fills-incomplete"), label);
});

test("a gap before the opening does not touch the sum", async () => {
  const [first, , ...second] = TWICE as [Json, Json, Json, Json], end = TODAY + 3 * HOUR;
  // First the sale is missing. Then a purchase before it is, and the sale does not start where the first fill ended.
  for (const fills of [[first, ...second], [first, sell(end, "3.0", "3.0"), ...second]]) {
    assert.deepEqual(await fundingOf({ szi: "2.0", fills, funding: TWICE_PAID }), complete("-0.15", TODAY + 5 * HOUR));
  }
});

test("an opening from before the history is not seen, and no sum is made", async () => {
  const early = buy(TODAY - HOUR, "2.0", "0.0"), funding = [paid(TODAY + HOUR, "-0.25")];
  const story = { szi: "2.0", fills: [early], funding, sinceMs: TODAY };
  assert.deepEqual(await fundingOf(story), unknown("opening-not-seen"));
  const added = { ...story, szi: "3.0", fills: [early, buy(TODAY + 2 * HOUR, "1.0", "2.0")] };
  assert.deepEqual(await fundingOf(added), unknown("opening-not-seen"));
  // A gap in another coin says nothing about this one.
  const others = [buy(TODAY + 3 * HOUR, "1.0", "0.0", { coin: "BTC" }), buy(TODAY + 4 * HOUR, "1.0", "5.0", { coin: "BTC" })];
  assert.deepEqual(await fundingOf({ ...added, fills: [...added.fills, ...others] }), unknown("opening-not-seen"));
  // A day more of history has the opening.
  assert.deepEqual(await fundingOf({ ...added, sinceMs: TODAY - DAY }), complete("-0.25", TODAY - HOUR));
});

/** The history without a portfolio around it. */
const historyOf = (fills: readonly Json[], funding: readonly Json[]): Promise<HyperliquidAccountHistory> => hyperliquidAccountHistory({
  user: USER, nowMs: () => NOW, maxPages: 40,
  read: async (request: HyperliquidAccountRequest) =>
    ({ body: "startTime" in request ? structuredClone(pageOf(request.type === "userFillsByTime" ? fills : funding, request)) : [] }),
});
const LONG = { coin: "ETH", side: "long", size: "2.0" } as const;

test("when the venue has dropped old fills, only an opening among the others counts", async () => {
  const limited = async (fills: readonly Json[], funding: readonly Json[]) => {
    const history = await historyOf(fills, funding);
    return fundingSinceOpen(LONG, NOW, { ...history, fills: { ...history.fills, problems: ["venue-limit", "position-gap"] } });
  };
  assert.deepEqual(await limited(TWICE, TWICE_PAID), complete("-0.15", TODAY + 5 * HOUR));
  assert.deepEqual(await limited(TWICE.slice(3), TWICE_PAID), unknown("opening-not-seen"));
  // An older fill of that day can be gone, so the record can hold payments for an earlier position.
  const opening = buy(NOON, "2.0", "0.0"), funding = [merged(OLD, "-1.2", 12)];
  assert.deepEqual(await limited([opening], funding), incomplete("0", NOON, "merged-day"));
  const before = [buy(OLD - DAY, "1.0", "0.0"), sell(OLD - HOUR, "1.0", "1.0"), opening];
  assert.deepEqual(await limited(before, funding), complete("-1.2", NOON));
});

test("each problem of the two histories has its own effect", async () => {
  const history = await historyOf(TWICE, TWICE_PAID), openedAtMs = TODAY + 5 * HOUR;
  for (const problem of ["read-failed", "page-limit", "crowded-moment", "changed"] as const) {
    assert.deepEqual(fundingSinceOpen(LONG, NOW, { ...history, fills: { ...history.fills, problems: [problem] } }),
      unknown("fills-incomplete"), problem);
    assert.deepEqual(fundingSinceOpen(LONG, NOW, { ...history, funding: { ...history.funding, problems: [problem] } }),
      incomplete("-0.15", openedAtMs, problem), problem);
  }
});

test("a payment at the very time of the opening is counted for neither position", async () => {
  const at = TODAY + 4 * HOUR, later = paid(at + HOUR, "-0.5"), opened = [buy(at, "2.0", "0.0")];
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: opened, funding: [paid(at, "-3"), later] }), incomplete("-0.5", at, "opening-moment"));
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: opened, funding: [paid(at + 1, "-3"), later] }), complete("-3.5", at));
  // This one was for the short, so it came first.
  const turned = [sell(at - HOUR, "1.0", "0.0"), buy(at, "3.0", "-1.0")];
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: turned, funding: [paid(at, "-3", { szi: "-1.0" }), later] }), complete("-0.5", at));
});

test("fills and payments from after the time of the position do not count", async () => {
  // A builder's dex answered later. The ETH was sold and bought again in between.
  const at = NOW - 1_000, history = await historyOf(
    [...TWICE, sell(at + 1, "2.0", "2.0"), buy(at + 2, "2.0", "0.0")], [...TWICE_PAID, paid(at, "-0.05"), paid(at + 3, "-8")],
  );
  assert.deepEqual(fundingSinceOpen(LONG, at, history), complete("-0.2", TODAY + 5 * HOUR));
  assert.deepEqual(fundingSinceOpen(LONG, NOW, history), complete("-8", at + 2));
});

test("the records of another coin never count, also when its name is alike", async () => {
  const others = ["BTC", "eth", "abc:ETH"], at = TODAY + 6 * HOUR;
  const mixed = (records: readonly Json[], more: readonly Json[]) =>
    [...records, ...more].sort((left, right) => (left.time as number) - (right.time as number));
  const history = await historyOf(
    mixed(TWICE, others.map((coin, index) => sell(at + index, "4.0", "0.0", { coin }))),
    mixed(TWICE_PAID, others.map((coin, index) => paid(at + index + 9, "-100", { coin }))),
  );
  assert.deepEqual(fundingSinceOpen(LONG, NOW, history), complete("-0.15", TODAY + 5 * HOUR));
  assert.deepEqual(fundingSinceOpen({ coin: "abc:ETH", side: "short", size: "4.0" }, NOW, history), complete("-100", at + 2));
});

test("the sum is exact where floats would round", async () => {
  const at = TODAY + 5 * HOUR, amounts = ["9007199254740993.0000000001", "0.1", "0.2", "-0.0000000003"];
  const funding = amounts.map((amount, index) => paid(at + index + 1, amount));
  assert.deepEqual(await fundingOf({ szi: "2.0", fills: TWICE.slice(2), funding }), complete("9007199254740993.2999999998", at));
});

test("the inputs are only read, and the same ones give the same answer", async () => {
  const history = await historyOf(TWICE, TWICE_PAID);
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const first = fundingSinceOpen(LONG, NOW, freeze(history));
  assert.deepEqual([first, fundingSinceOpen(LONG, NOW, history)], [complete("-0.15", TODAY + 5 * HOUR), first]);
});

test("in random histories, the answer always equals a model that knows the position of each payment", async () => {
  const tally = { complete: 0, "merged-day": 0, unknown: 0 };
  for (let seed = 1; seed <= 400; seed += 1) {
    let random = seed;
    /** A whole number from 0 up to `count` - 1. */
    const pick = (count: number): number => (random = (random * 48_271) % 2_147_483_647) % count;
    const fills: Json[] = [], truth: { time: number; tenths: number; turn: number; size: number }[] = [];
    let size = 0, turn = 0, openedAtMs = 0;
    const heldOn: Record<number, number> = {};
    for (let hour = 0; hour < 14 * 24; hour += 1) {
      const at = TODAY - 14 * DAY + hour * HOUR, day = at - at % DAY;
      if (size !== 0) {
        // The first position that was held on this day.
        heldOn[day] ??= turn;
        truth.push({ time: at + 1 + pick(90), tenths: pick(41) - 20, turn, size });
      }
      if (pick(16) > 0) continue;
      const change = (1 + pick(3)) * (pick(2) === 0 ? 1 : -1), time = at + 1_000 + pick(HOUR - 2_000), after = size + change;
      fills.push(fill(time, change > 0 ? "B" : "A", Math.abs(change) + ".0", size + ".0"));
      if (after !== 0 && Math.sign(after) !== Math.sign(size)) [turn, openedAtMs] = [turn + 1, time];
      size = after;
      if (size !== 0) heldOn[day] ??= turn;
    }
    if (size === 0) continue;

    // The venue merges everything that is older than a week.
    const isMerged = ({ time }: { time: number }) => time < TODAY - 7 * DAY;
    const days = [...new Set(truth.filter(isMerged).map(({ time }) => time - time % DAY))];
    const funding = [
      ...days.map((day) => {
        const own = truth.filter(({ time }) => time - time % DAY === day);
        return merged(day, (own.reduce((sum, { tenths }) => sum + tenths, 0) / 10).toFixed(1), own.length);
      }),
      ...truth.filter((payment) => !isMerged(payment))
        .map(({ time, tenths, size: szi }) => paid(time, (tenths / 10).toFixed(1), { szi: szi + ".0" })),
    ];
    const sumOf = (payments: typeof truth) => String(payments.reduce((sum, { tenths }) => sum + tenths, 0) / 10);
    const own = truth.filter((payment) => payment.turn === turn), openingDay = openedAtMs - openedAtMs % DAY;
    const isMixed = heldOn[openingDay] !== turn && days.includes(openingDay);
    const expected = isMixed
      ? incomplete(sumOf(own.filter(({ time }) => time >= openingDay + DAY)), openedAtMs, "merged-day") : complete(sumOf(own), openedAtMs);
    const position = { coin: "ETH", side: size > 0 ? "long" : "short", size: Math.abs(size) + ".0" } as const;
    const label = "seed " + seed;
    assert.deepEqual(fundingSinceOpen(position, NOW, await historyOf(fills, funding)), expected, label);
    tally[isMixed ? "merged-day" : "complete"] += 1;

    // One fill is missing. The sum is still right then, or it is not called complete at all.
    const lost = pick(fills.length), answer = fundingSinceOpen(position, NOW, await historyOf(fills.filter((_, at) => at !== lost), funding));
    if (answer.status === "complete") assert.deepEqual(answer, complete(sumOf(own), openedAtMs), label);
    if (answer.status === "unknown") tally.unknown += 1;
    if ((fills[lost]!.time as number) >= openedAtMs) assert.equal(answer.status, "unknown", label);
  }
  // Every kind of answer came up many times.
  assert.ok(Object.values(tally).every((count) => count > 40), JSON.stringify(tally));
});
