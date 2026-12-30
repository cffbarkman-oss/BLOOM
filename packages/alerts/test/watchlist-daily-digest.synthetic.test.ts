import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  DISCORD_MAX, LiquidityWatch, TELEGRAM_MAX, WATCHLIST_DIGEST_RULE_ID, buildWatchlistDailyDigests, createLiveMarketAlerts, discordRequest,
  livePriceUnit, proposeWatchlistRules, renderProposals, stdoutChannel, telegramRequest,
  type LiveGraduationDelivery, type PriceReading, type WatchlistDailyDigest, type WatchlistDigestInput, type WatchlistDigestRun,
  type WatchlistDigestUser, type WatchlistLiquidityReading, type WatchlistTokenDay,
} from "../src/index.js";

// Synthetic fixtures only: made-up tokens, users and prices. No network, and no real clock.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The base58 form of 32 equal bytes. */
function address(byte: number): string {
  let value = BigInt("0x" + byte.toString(16).padStart(2, "0").repeat(32)), text = "";
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)]! + text;
  return text;
}
const signature = (n: number): string => "5".repeat(80) + [...String(n).padStart(8, "0")].map(digit => ALPHABET[Number(digit)]!).join("");

const SOL = "So11111111111111111111111111111111111111112";
const A = address(0x21), B = address(0x22), C = address(0x23);
const UNIT = livePriceUnit(SOL, 1_000_000n);
const HOUR = 3_600, DAY = 24 * HOUR;
/** 2027-01-14 in UTC, and the run at 08:00 a day later. */
const FROM = Date.UTC(2027, 0, 14) / 1000, TO = FROM + DAY, NOW = TO + 8 * HOUR;

const price = (mint: string, at: number, value: bigint | null, over: Partial<PriceReading> = {}): PriceReading =>
  ({ mint, at, state: value === null ? "unavailable" : "valid", price: value, unit: UNIT, source: "synthetic", ...over });
/** One reading every half hour from midnight to midnight, the last one 30 minutes before the end. */
const SLOTS = Array.from({ length: 48 }, (_, slot) => FROM + slot * HOUR / 2);
const prices = (mint: string, first: bigint, last = first): PriceReading[] =>
  SLOTS.map((at, slot) => price(mint, at, slot === SLOTS.length - 1 ? last : first));
const liquid = (mint: string, value: (slot: number) => number | null = () => 1_000): WatchlistLiquidityReading[] =>
  SLOTS.map((observedAt, slot) => ({ mint, observedAt, usd: value(slot) }));
/** A graduation as the live alerts report it, made by the live alerts. */
function graduation(mint: string, at: number, slot = 77): LiveGraduationDelivery {
  const alerts = createLiveMarketAlerts({ network: "devnet",
    graduationRules: [{ id: "graduates", source: { kind: "token", mint }, channels: ["app"] }] });
  const id = [signature(slot), "launchlab", "graduation", "0"].join(":");
  const step = alerts.apply({ network: "devnet", kind: "event", commitment: "finalized", event: {
    id, kind: "graduation", source: "launchlab", slot, index: 0, blockTime: at, signature: signature(slot), mint, payload: {} } }, at + 15);
  return step.deliveries[0] as LiveGraduationDelivery;
}
const user = (userId: string, mints: string[], over: Partial<WatchlistDigestUser> = {}): WatchlistDigestUser =>
  ({ userId, optedIn: true, timeZone: "UTC", quietHours: null, channels: ["app"], watchlists: [{ ownerId: userId, mints }], ...over });
/** Complete data for one token of one user. */
const input = (over: Partial<WatchlistDigestInput> = {}): WatchlistDigestInput => ({
  now: NOW, network: "devnet", users: [user("alice", [A])], prices: prices(A, 1_000n), liquidity: liquid(A),
  graduations: { watched: { fromAt: FROM - DAY, toAt: NOW }, deliveries: [] }, issued: [], ...over,
});
const run = (over: Partial<WatchlistDigestInput> = {}): WatchlistDigestRun => buildWatchlistDailyDigests(input(over));
const statuses = (result: WatchlistDigestRun): string[] => result.outcomes.map(({ status }) => status);
function digestOf(result: WatchlistDigestRun, userId = "alice"): WatchlistDailyDigest {
  const own = result.outcomes.filter(outcome => outcome.userId === userId);
  assert.equal(own.length, 1);
  const [outcome] = own;
  assert.ok(outcome?.status === "produced", JSON.stringify(outcome));
  return outcome.digest;
}
const tokenOf = (result: WatchlistDigestRun, mint = A): WatchlistTokenDay => digestOf(result).tokens.find(token => token.mint === mint)!;
const reasonOf = (result: WatchlistDigestRun): string | null => {
  const [outcome] = result.outcomes;
  return outcome?.status === "refused" ? outcome.reason : null;
};
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** Texts that a reader could take for good news. */
const ALL_CLEAR = /No liquidity fall|(?<!\d)0\.00%|ended where it began|(?<!in)complete\b/u;

describe("watchlist daily digest: one message", () => {
  test("one digest combines several changes for the same user", async () => {
    // The liquidity comes from the package's own watcher, the graduation from its live alerts.
    const watch = new LiquidityWatch();
    const liquidity: WatchlistLiquidityReading[] = [];
    for (const [slot, at] of SLOTS.entries()) {
      const poll = await watch.poll([A, B], async mint => mint === B && slot >= 20 ? 550 : 1_000, at);
      liquidity.push(...poll.readings, ...poll.failed.map(mint => ({ mint, usd: null, observedAt: at })));
    }
    const result = run({ users: [user("alice", [A, B, C], { channels: ["telegram", "app"] })],
      prices: [...prices(A, 1_000n, 1_123n), ...prices(B, 1_000n, 969n), ...prices(C, 500n, 500n)],
      liquidity: [...liquidity, ...liquid(C)],
      graduations: { watched: { fromAt: FROM, toAt: TO }, deliveries: [graduation(C, FROM + 14 * HOUR + 180)] } });
    assert.deepEqual(statuses(result), ["produced"]);
    const digest = digestOf(result);
    assert.equal(digest.delivery.message, [
      "Watchlist digest for 2027-01-14 (UTC, devnet).",
      "3 tokens: 1 graduated, 1 liquidity warning, 0 with incomplete data.",
      "These are observations, not trade signals. A token without a warning can still be risky.",
      "",
      C + ": Graduated at 14:03, finalized in slot 77. No liquidity fall of 30.00% or more in the readings. Last reading 1000.00 USD. Price ended where it began.",
      B + ": Liquidity warning: fell 45.00%, from 1000.00 USD to 550.00 USD at 10:00. Last reading 550.00 USD. Price down 3.10%.",
      A + ": No liquidity fall of 30.00% or more in the readings. Last reading 1000.00 USD. Price up 12.30%.",
    ].join("\n"));
    assert.equal(digest.complete, true);
    assert.equal(digest.notInMessage, 0);
    assert.deepEqual(digest.delivery.channels, ["app", "telegram"]);
    assert.deepEqual([digest.delivery.ruleId, digest.delivery.at], [WATCHLIST_DIGEST_RULE_ID, NOW]);

    // The batch record is the package's own digest: one recipient, one period, one line per token.
    const { recipient, fromAt, toAt, at, lines, total, omitted } = digest.digest;
    assert.deepEqual([recipient, fromAt, toAt, at, total, omitted], ["alice", FROM, TO, NOW, 3, 0]);
    assert.deepEqual(lines.map(line => [line.ruleId, line.message]).sort(), digest.tokens.map(token => ["watchlist-" + token.mint, token.text]).sort());

    // The record goes through the existing channels as it is.
    const written: string[] = [];
    assert.equal((await stdoutChannel("app", line => written.push(line)).send(digest.delivery)).ok, true);
    assert.deepEqual(written, ["[app] " + digest.delivery.message]);
    assert.ok(!telegramRequest("synthetic-chat", digest.delivery).body.text.endsWith("…"));
  });

  test("the records hold the exact evidence and survive JSON", () => {
    const result = run({ prices: prices(A, 3n, 4n).map(reading => ({ ...reading, priceDenominator: 7n })), liquidity: liquid(A, slot => slot === 5 ? 600 : 1_000) });
    const { price: change, liquidity } = tokenOf(result);
    assert.deepEqual(change.change, { direction: "up", bps: "3333", unit: UNIT,
      first: { price: "3", priceDenominator: "7", observedAt: FROM }, last: { price: "4", priceDenominator: "7", observedAt: TO - HOUR / 2 } });
    assert.deepEqual(liquidity.warning, { dropBps: 4_000, fromUsd: 1_000, toUsd: 600, fromAt: FROM + 2 * HOUR, at: FROM + 2.5 * HOUR });
    assert.deepEqual(liquidity.last, { usd: 1_000, at: TO - HOUR / 2 });
    assert.deepEqual(stored(result), result);
  });

  test("a message says how many tokens it leaves out, and no channel has to cut it", () => {
    const mints = Array.from({ length: 60 }, (_, n) => address(0x30 + n));
    const digestFor = (channels: WatchlistDigestUser["channels"]) => digestOf(run({ users: [user("alice", mints, { channels })], prices: mints.flatMap(mint => prices(mint, 100n)), liquidity: [] }));
    const lines = (digest: WatchlistDailyDigest) => digest.delivery.message.split("\n").filter(line => mints.some(mint => line.startsWith(mint))).length;
    const app = digestFor(["app"]), telegram = digestFor(["app", "telegram"]), discord = digestFor(["discord", "telegram"]);
    assert.deepEqual([app.notInMessage, lines(app)], [0, 60]);
    for (const digest of [telegram, discord]) {
      assert.equal(digest.tokens.length, 60, "the record keeps every token");
      assert.ok(digest.notInMessage > 0);
      assert.equal(lines(digest) + digest.notInMessage, 60);
      assert.ok(digest.delivery.message.includes("\n" + String(digest.notInMessage) + " tokens do not fit in this message.\n"));
      assert.ok(!telegramRequest("synthetic-chat", digest.delivery).body.text.endsWith("…"));
    }
    assert.ok(telegramRequest("synthetic-chat", telegram.delivery).body.text.length > TELEGRAM_MAX * 0.9, "the room is used");
    assert.ok(discord.delivery.message.length > DISCORD_MAX * 0.8);
    const { content } = discordRequest("https://discord.com/api/webhooks/1/synthetic", discord.delivery).body;
    assert.equal(content, discord.delivery.message);
  });
});

describe("watchlist daily digest: who gets one, and when", () => {
  test("opted-out users receive no digest, and their lists are not read", () => {
    const watchlists = [{ ownerId: "alice", get mints(): string[] { throw new Error("read"); } }];
    const result = run({ users: [user("alice", [], { optedIn: false, watchlists }), user("bob", [A])] });
    assert.deepEqual(result.outcomes[0], { userId: "alice", status: "opted-out" });
    assert.deepEqual(result.issued, [{ userId: "bob", day: "2027-01-14" }]);
    for (const optedIn of [undefined, null, "true", 1]) {
      const refused = run({ users: [user("alice", [A], { optedIn: optedIn as unknown as boolean })] });
      assert.deepEqual([reasonOf(refused), refused.issued], ["the opt-in must be true or false", []]);
    }
    // Opting out and in again on one day does not bring a second digest.
    const issued = run().issued;
    assert.deepEqual(run({ issued, users: [user("alice", [A], { optedIn: false })] }).issued, issued);
    assert.deepEqual(statuses(run({ issued })), ["already-produced"]);
  });

  test("repeated runs for the same user and day produce no duplicate", () => {
    const first = run({ users: [user("alice", [A]), user("bob", [A])] });
    assert.deepEqual(statuses(first), ["produced", "produced"]);
    let issued = stored(first.issued), produced = 0;
    for (let now = NOW; now < TO + DAY; now += HOUR) {
      const again = run({ now, issued, users: [user("alice", [A, B])], prices: prices(A, 1n, 9n) });
      produced += statuses(again).filter(status => status === "produced").length;
      issued = stored(again.issued);
    }
    assert.equal(produced, 0);
    assert.deepEqual(issued, first.issued, "bob's mark survives runs without bob");
    const next = run({ now: NOW + DAY, issued });
    assert.equal(digestOf(next).day, "2027-01-15");
    assert.deepEqual(next.issued, [{ userId: "alice", day: "2027-01-15" }, { userId: "bob", day: "2027-01-14" }]);
    // A host clock that is set back does not open an old day again.
    assert.deepEqual(statuses(run({ issued: next.issued })), ["already-produced"]);
  });

  test("the same user and day give the same id, and anything else gives another", () => {
    const id = digestOf(run()).digestId;
    assert.equal(digestOf(run({ now: NOW + HOUR, prices: [] })).digestId, id, "a repeat after a crash can be recognised");
    assert.notEqual(digestOf(run({ now: NOW + DAY })).digestId, id);
    assert.notEqual(digestOf(run({ users: [user("bob", [A])] }), "bob").digestId, id);
    assert.ok(!id.includes("alice"));
  });

  test("a new time zone never gives a second digest for a used date", () => {
    // 11:30 UTC on 15 January: the 15th has ended in Kiritimati, while Pago Pago has only finished the 14th.
    const at = (timeZone: string, now: number, issued: WatchlistDigestInput["issued"]) => run({ now, issued, users: [user("alice", [A], { timeZone })] });
    const east = at("Pacific/Kiritimati", TO + 11.5 * HOUR, []);
    assert.equal(digestOf(east).day, "2027-01-15");
    const west = at("Pacific/Pago_Pago", TO + 11.5 * HOUR, east.issued);
    assert.deepEqual(west.outcomes, [{ userId: "alice", status: "already-produced", day: "2027-01-14" }]);
    assert.deepEqual(statuses(at("Pacific/Pago_Pago", TO + 36 * HOUR, west.issued)), ["already-produced"]);
    assert.equal(digestOf(at("Pacific/Pago_Pago", TO + 60 * HOUR, west.issued)).day, "2027-01-16");
  });

  test("quiet hours hold the digest until they end, without using up the day", () => {
    // 22:00 to 07:00 in Stockholm, which is one hour ahead of UTC in January.
    const quiet = user("alice", [A], { timeZone: "Europe/Stockholm", quietHours: { startMinute: 22 * 60, endMinute: 7 * 60 } });
    const opens = TO + 6 * HOUR;
    for (const now of [TO - HOUR + 300, TO, opens - 1]) {
      const held = run({ now, users: [quiet] });
      assert.deepEqual([held.outcomes, held.issued], [[{ userId: "alice", status: "held", reason: "quiet-hours", nextAt: opens }], []]);
    }
    const released = run({ now: opens, users: [quiet] });
    assert.deepEqual([digestOf(released).day, digestOf(released).delivery.at], ["2027-01-14", opens]);
    assert.deepEqual(statuses(run({ now: TO + 21 * HOUR, users: [quiet], issued: released.issued })), ["already-produced"]);
    assert.deepEqual(statuses(run({ now: TO + 21 * HOUR, users: [quiet] })), ["held"], "the evening is quiet as well");
  });

  test("a lost or broken quiet-hours setting refuses the digest instead of ignoring it", () => {
    for (const quietHours of [undefined, {}, { startMinute: 60, endMinute: 60 }, { startMinute: -1, endMinute: 60 }, "22:00-07:00"]) {
      const result = run({ users: [user("alice", [A], { quietHours: quietHours as unknown as null })] });
      assert.deepEqual([reasonOf(result), result.issued], ["the time zone or the quiet hours cannot be applied", []]);
    }
    assert.equal(reasonOf(run({ users: [user("alice", [A], { timeZone: "Mars/Olympus" })] })), "the time zone or the quiet hours cannot be applied");
    assert.equal(reasonOf(run({ users: [user("alice", [A], { timeZone: "" })] })), "the time zone is missing");
  });

  test("a day that has just ended waits for its last data", () => {
    assert.deepEqual(run({ now: TO + 299 }).outcomes, [{ userId: "alice", status: "held", reason: "day-just-ended", nextAt: TO + 300 }]);
    assert.equal(digestOf(run({ now: TO + 300 })).day, "2027-01-14");
    assert.equal(digestOf(run({ now: TO, settleSeconds: 0 })).day, "2027-01-14");
    assert.equal(digestOf(run({ now: TO - 1 })).day, "2027-01-13", "a day that still runs is not described");
  });

  test("local days follow the clock changes and meet without a gap", () => {
    const window = (now: number) => {
      const { day, digest } = digestOf(run({ now, users: [user("alice", [A], { timeZone: "Europe/Stockholm" })] }));
      return { day, fromAt: digest.fromAt, toAt: digest.toAt, hours: (digest.toAt - digest.fromAt) / HOUR };
    };
    for (const [month, date, hours] of [[2, 28, 23], [9, 31, 25]] as const) {
      const noon = Date.UTC(2027, month, date, 12) / 1000;
      const [before, changed, after] = [window(noon), window(noon + DAY), window(noon + 2 * DAY)];
      assert.deepEqual([before.hours, changed.hours, after.hours], [24, hours, 24]);
      assert.equal(changed.day, new Date(noon * 1000).toISOString().slice(0, 10));
      assert.deepEqual([before.toAt, changed.toAt], [changed.fromAt, after.fromAt]);
    }
  });
});

describe("watchlist daily digest: one user's list stays with that user", () => {
  test("each digest names only the tokens of its own user", () => {
    const result = run({ users: [user("alice", [A]), user("bob", [B]), user("carol", [A, B])],
      prices: [...prices(A, 1n, 2n), ...prices(B, 2n, 1n), ...prices(C, 1n)], liquidity: [...liquid(A), ...liquid(B), ...liquid(C)],
      graduations: { watched: { fromAt: FROM, toAt: TO }, deliveries: [graduation(B, FROM), graduation(C, FROM)] } });
    const names = (userId: string) => [A, B, C].filter(mint => JSON.stringify(digestOf(result, userId)).includes(mint));
    assert.deepEqual([names("alice"), names("bob"), names("carol")], [[A], [B], [A, B]]);
    for (const userId of ["alice", "bob", "carol"]) {
      const text = JSON.stringify(digestOf(result, userId));
      assert.deepEqual(["alice", "bob", "carol"].filter(other => text.includes(other)), [userId]);
    }
    // Digests share no object, so changing one cannot reach another.
    digestOf(result, "alice").tokens[0]!.price.reasons.push("changed");
    assert.deepEqual(digestOf(result, "carol").tokens.find(token => token.mint === A)!.price.reasons, []);
  });

  test("a list of another user refuses the digest and leaks nothing", () => {
    const mixed = [{ ownerId: "alice", mints: [A] }, { ownerId: "bob", mints: [B] }];
    const result = run({ users: [user("alice", [], { watchlists: mixed }), user("bob", [B])] });
    assert.deepEqual(result.outcomes[0], { userId: "alice", status: "refused", reason: "a watchlist belongs to another user" });
    assert.equal(digestOf(result, "bob").tokens.length, 1);
    assert.deepEqual(result.issued, [{ userId: "bob", day: "2027-01-14" }]);
  });

  test("a user who is given twice gets nothing, because the records can disagree", () => {
    const result = run({ users: [user("alice", [A]), user("bob", [A]), user("alice", [A], { optedIn: false })] });
    assert.deepEqual(statuses(result), ["refused", "produced", "refused"]);
    assert.deepEqual(result.issued, [{ userId: "bob", day: "2027-01-14" }]);
  });

  test("one broken user record does not stop the others", () => {
    const thrower = { get userId(): string { throw new Error("broken"); } };
    const badList = Object.defineProperty([A], 0, { get() { throw new Error("broken"); } });
    const users = [null, thrower, { ...user("x", [A]), userId: " " }, user("dave", badList), user("erin", [A], { watchlists: null as unknown as [] }),
      user("fred", [A], { channels: [] }), user("gina", [A], { channels: ["sms"] as unknown as ["app"] }), user("hugo", ["not-a-token"]), user("alice", [A])];
    const result = run({ users: users as WatchlistDigestUser[] });
    assert.deepEqual(result.outcomes.map(outcome => outcome.status === "refused" ? [outcome.userId, outcome.reason] : outcome.status), [
      [null, "the user has no readable id"], [null, "the user has no readable id"], [null, "the user has no readable id"],
      ["dave", "the watchlists cannot be read"], ["erin", "the watchlists cannot be read"], ["fred", "no delivery channel configured"],
      ["gina", "unknown channel"], ["hugo", "no watchlist entry is a token address"], "produced",
    ]);
    assert.deepEqual(result.issued, [{ userId: "alice", day: "2027-01-14" }]);
  });

  test("an empty watchlist gives no message and does not use up the day", () => {
    const empty = run({ users: [user("alice", [])] });
    assert.deepEqual([empty.outcomes, empty.issued], [[{ userId: "alice", status: "empty-watchlist", day: "2027-01-14" }], []]);
    assert.deepEqual(statuses(run({ issued: empty.issued })), ["produced"]);
  });

  test("an entry that is no token address is reported, and repeats across lists are one token", () => {
    const watchlists = [{ ownerId: "alice", mints: [A, "typo"] }, { ownerId: "alice", mints: [A] }];
    const digest = digestOf(run({ users: [user("alice", [], { watchlists })] }));
    assert.deepEqual(digest.tokens.map(({ mint }) => mint), [A]);
    assert.deepEqual([digest.complete, digest.skipped], [false, [{ subject: "typo", reason: "not a token address" }]]);
    assert.match(digest.delivery.message, /^1 watchlist entry was left out: not a token address\.$/mu);
    const rules = proposeWatchlistRules({ mints: [B, A, B, 7 as unknown as string], channels: ["discord"] });
    assert.deepEqual(rules.proposals.map(({ rule }) => [rule.id, rule.source, rule.channels]), [B, A].map(mint => ["watchlist-" + mint, { kind: "token", mint }, ["discord"]]));
    assert.deepEqual(rules.skipped, [{ subject: "unreadable entry", reason: "not a token address" }]);
    assert.match(renderProposals(rules, "alice"), /from: on the user's watchlist/u);
  });
});

describe("watchlist daily digest: unknown, stale and partial data", () => {
  test("a token without data is unknown, and the message says so", () => {
    const result = run({ prices: [], liquidity: [], graduations: { watched: null, deliveries: [] } });
    const token = tokenOf(result);
    assert.deepEqual([token.price.label, token.liquidity.label, token.graduation.label], ["unknown", "unknown", "unknown"]);
    assert.deepEqual([token.price.change, token.liquidity.warning, token.liquidity.last, token.graduation.verified], [null, null, null, null]);
    assert.equal(token.text, A + ": Liquidity change unknown: no usable reading. Price change unknown: no usable reading.");
    const { complete, delivery } = digestOf(result);
    assert.equal(complete, false);
    assert.match(delivery.message, /1 with incomplete data\.\nGraduation data is unknown, so a graduation may be missing/u);
    assert.doesNotMatch(delivery.message, ALL_CLEAR);
  });

  test("stale data is labelled stale and dated", () => {
    const early = <T extends { at?: number; observedAt?: number }>(list: T[]) => list.filter(({ at, observedAt }) => (at ?? observedAt)! <= FROM + 14 * HOUR);
    const token = tokenOf(run({ prices: early(prices(A, 100n)).map((reading, n) => n === 0 ? { ...reading, price: 50n } : reading), liquidity: early(liquid(A)) }));
    assert.deepEqual([token.price.label, token.liquidity.label], ["stale", "stale"]);
    assert.equal(token.text, A + ": Liquidity data is stale: a fall may be missing (no usable reading after 14:00). Last reading 1000.00 USD at 14:00."
      + " Price up 100.00% from 00:00 to 14:00 (stale: no usable reading after 14:00).");
    assert.doesNotMatch(token.text, ALL_CLEAR);
    // Readings that the host calls stale are never used as prices.
    const hosted = tokenOf(run({ prices: prices(A, 100n, 200n).map(reading => ({ ...reading, state: "stale" })) }));
    assert.deepEqual([hosted.price.label, hosted.price.change, hosted.price.reasons], ["stale", null, ["only stale readings", "48 readings were not usable"]]);
    // A price from before the day says nothing about the day.
    const before = tokenOf(run({ prices: [price(A, FROM - 60, 100n)] }));
    assert.deepEqual([before.price.label, before.price.change], ["stale", null]);
    assert.match(before.text, /Price change unknown \(stale: only one usable reading; no usable reading after 2027-01-13 23:59\)/u);
  });

  test("a failed last read makes the end of the day stale, not complete", () => {
    const token = tokenOf(run({ prices: [...prices(A, 100n), price(A, TO - 1, null)], liquidity: [...liquid(A), { mint: A, usd: null, observedAt: TO - 1 }] }));
    assert.deepEqual([token.price.label, token.liquidity.label], ["stale", "stale"]);
    assert.deepEqual(token.liquidity.reasons, ["no usable reading after 23:30", "1 reading was not usable"]);
  });

  test("a gap or a failed read makes the day partial", () => {
    const hole = (at: number) => at > FROM + 2 * HOUR && at < FROM + 6 * HOUR;
    const token = tokenOf(run({ prices: prices(A, 100n, 90n).filter(({ at }) => !hole(at)), liquidity: liquid(A, slot => slot === 9 ? null : 1_000) }));
    assert.deepEqual([token.price.label, token.liquidity.label], ["partial", "partial"]);
    assert.equal(token.text, A + ": Liquidity data is partial: a fall may be missing (1 reading was not usable). Last reading 1000.00 USD at 23:30."
      + " Price down 10.00% from 00:00 to 23:30 (partial: no usable reading between 02:00 and 06:00).");
    assert.equal(digestOf(run({ liquidity: liquid(A, slot => slot === 9 ? null : 1_000) })).complete, false);
    // A token that starts in the middle of the day is dated from its first price.
    const late = tokenOf(run({ prices: prices(A, 100n, 200n).filter(({ at }) => at >= FROM + 12 * HOUR) }));
    assert.match(late.text, /Price up 100\.00% from 12:00 to 23:30 \(partial: no usable reading between 00:00 and 12:00\)/u);
  });

  test("the longest accepted gap is complete, one second more is partial", () => {
    const at = (seconds: number[]) => tokenOf(run({ maxAgeSeconds: DAY / 2, prices: seconds.map(second => price(A, FROM + second, 5n)) })).price.label;
    assert.equal(at([0, DAY / 2]), "complete");
    assert.equal(at([0, DAY / 2 + 1]), "partial");
    assert.equal(at([1, DAY / 2]), "complete");
    assert.equal(at([0, DAY / 2 - 1]), "stale");
  });

  test("only complete data gets the label, whatever the readings are and in any order", () => {
    const reading = fc.record({ minute: fc.integer({ min: -1_500, max: 1_500 }), value: fc.option(fc.integer({ min: 1, max: 9 }), { nil: null, freq: 12 }) });
    fc.assert(fc.property(fc.uniqueArray(reading, { selector: ({ minute }) => minute, minLength: 2, maxLength: 40 }), fc.integer({ min: 60, max: 720 }), (made, maxAge) => {
      const feed = made.map(({ minute, value }) => price(A, FROM + minute * 60, value === null ? null : BigInt(value)));
      const build = (list: PriceReading[]) => run({ prices: list, maxAgeSeconds: maxAge * 60 });
      const { price: told } = tokenOf(build(feed));
      // Written apart from the module: walk the day minute by minute and ask how old the newest price is.
      const inOrder = [...made].sort((a, b) => a.minute - b.minute).filter(({ minute }) => minute >= -1_440 && minute < 1_440);
      const good = inOrder.filter(({ value }) => value !== null), opening = good.filter(({ minute }) => minute < 0).at(-1);
      let newest = opening?.minute ?? 0, whole = inOrder.every(({ minute, value }) => minute < 0 || value !== null);
      for (const { minute } of good.filter(({ minute }) => minute > newest)) { whole &&= minute - newest <= maxAge; newest = minute; }
      whole &&= 1_440 - newest <= maxAge && good.length > 0 && inOrder.at(-1)?.value !== null;
      const used = opening === undefined ? good : [opening, ...good.filter(({ minute }) => minute >= 0)];
      assert.equal(told.label === "complete", whole && used.length >= 2);
      const first = used[0]?.value, last = used.at(-1)?.value;
      assert.equal(told.change === null, used.length < 2);
      if (told.change !== null) assert.equal(told.change.bps, String(Math.trunc((last! - first!) * 10_000 / first!)));
      assert.equal(told.label === "complete", told.reasons.length === 0);
      assert.deepEqual(build([...feed].reverse()), build(feed));
    }), { numRuns: 300, seed: 20_270_114 });
  });
});

describe("watchlist daily digest: graduations", () => {
  const withFeed = (deliveries: unknown[], watched: { fromAt: number; toAt: number } | null = { fromAt: FROM, toAt: TO }) =>
    run({ graduations: { watched, deliveries: deliveries as LiveGraduationDelivery[] } });

  test("only a finalized graduation of this network and day counts", () => {
    const real = graduation(A, FROM + HOUR);
    assert.deepEqual(tokenOf(withFeed([real, real])).graduation.verified, { at: FROM + HOUR, slot: 77, eventId: real.origin.eventId });
    const changed = (origin: Record<string, unknown>, over = {}) => ({ ...real, ...over, origin: { ...real.origin, ...origin } });
    for (const [forged, reason] of [
      [changed({ commitment: "confirmed" }), "the graduation is not finalized, so it is not verified"],
      [changed({ network: "mainnet" }), "the graduation is not from devnet"],
      [changed({ network: "localnet" }), "the graduation is not from devnet"],
      [changed({ blockTime: FROM }), "the graduation's event is malformed"],
      [changed({ eventId: "" }), "the graduation's event is malformed"],
      [changed({}, { kind: "price-cross" }), "not a graduation with its origin"],
      [{ ...real, origin: undefined }, "not a graduation with its origin"],
    ] as const) {
      const result = withFeed([forged]);
      assert.deepEqual(result.refused, [{ feed: "graduation", position: 0, reason }]);
      const { graduation: told, text } = tokenOf(result);
      assert.deepEqual([told.label, told.verified], ["partial", null]);
      assert.match(text, /: A graduation report could not be verified\./u);
      assert.equal(digestOf(result).complete, false);
    }
    assert.notEqual(tokenOf(withFeed([changed({ commitment: "confirmed" }), real])).graduation.verified, null, "a bad copy does not hide the real one");
  });

  test("a graduation belongs to the day of its block time", () => {
    const seen = (at: number) => tokenOf(withFeed([graduation(A, at)])).graduation.verified?.at ?? null;
    assert.deepEqual([seen(FROM - 1), seen(FROM), seen(TO - 1), seen(TO)], [null, FROM, TO - 1, null]);
  });

  test("a feed that missed a part of the day never says that nothing graduated", () => {
    for (const [watched, label, text] of [
      [null, "unknown", "it is not known what the feed has seen"],
      [{ fromAt: FROM, toAt: TO - 1 }, "partial", "the feed has only seen 00:00 to 23:59"],
      [{ fromAt: FROM + 6 * HOUR, toAt: NOW }, "partial", "the feed has only seen 06:00 to 2027-01-15 00:00"],
      [{ fromAt: TO, toAt: NOW }, "unknown", "the feed has seen nothing of this day"],
    ] as const) {
      const result = withFeed([], watched);
      assert.equal(tokenOf(result).graduation.label, label);
      assert.ok(digestOf(result).delivery.message.includes("\nGraduation data is " + label + ", so a graduation may be missing (" + text + ").\n"));
      assert.equal(digestOf(result).complete, false);
    }
    assert.equal(tokenOf(withFeed([graduation(A, FROM)], null)).graduation.label, "complete", "a verified event needs no full feed");
    // A report without a readable token could be about any token.
    for (const unread of [null, { ...graduation(A, FROM), mint: "" }]) assert.equal(tokenOf(withFeed([unread])).graduation.label, "partial");
  });
});

describe("watchlist daily digest: price and liquidity", () => {
  const change = (first: bigint, last: bigint) => {
    const { price: { change: told }, text } = tokenOf(run({ prices: prices(A, first, last) }));
    return [told?.direction, told?.bps, text.slice(text.indexOf(" Price ") + 1)];
  };

  test("a price change is exact, cut to a hundredth of a percent and never shown as zero", () => {
    assert.deepEqual(change(3n, 4n), ["up", "3333", "Price up 33.33%."]);
    assert.deepEqual(change(3n, 1n), ["down", "-6666", "Price down 66.66%."]);
    assert.deepEqual(change(10n ** 30n, 10n ** 30n + 1n), ["up", "0", "Price up less than 0.01%."]);
    assert.deepEqual(change(10n ** 30n + 1n, 10n ** 30n), ["down", "0", "Price down less than 0.01%."]);
    assert.deepEqual(change(10n ** 30n, 1n), ["down", "-9999", "Price down 99.99%."], "a price that is left is not a fall to zero");
    assert.deepEqual(change(1n, 0n), ["down", "-10000", "Price down 100.00%."]);
    assert.deepEqual(change(1n, 10n ** 40n), ["up", String(10n ** 44n - 10_000n), "Price up " + String(10n ** 42n - 100n) + ".00%."]);
  });

  test("prices that cannot be compared give no change", () => {
    const zero = tokenOf(run({ prices: prices(A, 0n, 5n) }));
    assert.deepEqual([zero.price.label, zero.price.change, zero.price.reasons], ["unknown", null, ["the first price was zero"]]);
    const mixed = tokenOf(run({ prices: prices(A, 5n).map((reading, n) => n === 7 ? { ...reading, unit: livePriceUnit(B, 1n) } : reading) }));
    assert.deepEqual([mixed.price.label, mixed.price.change, mixed.price.reasons], ["unknown", null, ["the readings use more than one unit"]]);
  });

  test("trades of one second are taken in chain order", () => {
    const at = TO - 60, trade = (value: bigint, slot: number, transactionIndex: number) =>
      price(A, at, value, { position: { slot, transactionIndex, signature: signature(slot), source: "synthetic", index: 0 } });
    const last = [trade(400n, 9, 2), trade(300n, 9, 1), trade(200n, 8, 5)];
    for (const order of [last, [...last].reverse()]) {
      assert.equal(tokenOf(run({ prices: [...prices(A, 100n), ...order] })).price.change?.last.price, "400");
    }
  });

  test("the deepest fall of the day is the warning, also when liquidity comes back", () => {
    const { liquidity, text } = tokenOf(run({ liquidity: liquid(A, slot => slot === 10 ? 1_200 : slot === 20 ? 600 : slot === 30 ? 120 : 1_000) }));
    assert.deepEqual(liquidity.warning, { dropBps: 9_000, fromUsd: 1_200, toUsd: 120, fromAt: FROM + 5 * HOUR, at: FROM + 15 * HOUR });
    assert.match(text, /Liquidity warning: fell 90\.00%, from 1200\.00 USD to 120\.00 USD at 15:00\. Last reading 1000\.00 USD\./u);
  });

  test("a fall over midnight is warned about on the day it was seen", () => {
    const liquidity = [{ mint: A, usd: 2_000, observedAt: FROM - 60 }, ...liquid(A).slice(1)];
    assert.deepEqual(tokenOf(run({ liquidity })).liquidity.warning, { dropBps: 5_000, fromUsd: 2_000, toUsd: 1_000, fromAt: FROM - 60, at: FROM + HOUR / 2 });
    const old = [{ mint: A, usd: 2_000, observedAt: FROM - DAY - 1 }, ...liquid(A).slice(1)];
    assert.equal(tokenOf(run({ liquidity: old })).liquidity.warning, null, "a reading older than a day before is not a start");
  });

  test("a fall next to midnight is in exactly one of the two digests", () => {
    const before = SLOTS.map(at => at - DAY);
    // The fall is first seen by the last reading of the 13th, by the one at midnight, or by the next one.
    for (const [seenAt, day] of [[FROM - HOUR / 2, "2027-01-13"], [FROM, "2027-01-14"], [FROM + HOUR / 2, "2027-01-14"]] as const) {
      const times = [...before, ...SLOTS], value = (at: number) => at < seenAt ? 1_000 : 50;
      const feeds = { prices: times.map(at => price(A, at, BigInt(value(at)))), liquidity: times.map(at => ({ mint: A, usd: value(at), observedAt: at })) };
      const told = [NOW - DAY, NOW].map(now => digestOf(run({ now, ...feeds })));
      assert.deepEqual(told.map(digest => [digest.day, digest.complete]), [["2027-01-13", true], ["2027-01-14", true]]);
      for (const digest of told) {
        const { price: { change: moved }, liquidity, text } = digest.tokens[0]!;
        if (digest.day === day) {
          assert.deepEqual(liquidity.warning, { dropBps: 9_500, fromUsd: 1_000, toUsd: 50, fromAt: seenAt - HOUR / 2, at: seenAt });
          assert.deepEqual([moved?.direction, moved?.bps], ["down", "-9500"]);
          assert.doesNotMatch(text, ALL_CLEAR);
        } else {
          assert.deepEqual([liquidity.warning, moved?.direction], [null, "flat"]);
        }
      }
      assert.deepEqual(told[1]!.tokens[0]!.price.change?.first, told[0]!.tokens[0]!.price.change?.last, "the second day starts where the first one ended");
    }
  });

  test("the warning share is inclusive, and a missing read is no fall to zero", () => {
    const end = (usd: number | null, minLiquidityDropBps?: number) =>
      tokenOf(run({ liquidity: liquid(A, slot => slot === 30 ? usd : 1_000), ...(minLiquidityDropBps === undefined ? {} : { minLiquidityDropBps }) })).liquidity.warning?.dropBps ?? null;
    assert.deepEqual([end(700), end(700.01), end(null), end(0)], [3_000, null, null, 10_000]);
    assert.deepEqual([end(990, 100), end(990.01, 100)], [100, null]);
  });

  test("a small rest is not shown as nothing", () => {
    const { text } = tokenOf(run({ liquidity: liquid(A, slot => slot < 40 ? 1_000 : 0.001) }));
    assert.match(text, /fell over 99\.99%, from 1000\.00 USD to under 0\.01 USD at 20:00\. Last reading under 0\.01 USD\./u);
    const empty = tokenOf(run({ liquidity: liquid(A, () => 0) }));
    assert.match(empty.text, /Last reading 0\.00 USD\./u, "an empty pool is still named");
  });

  test("one liquidity reading shows its value but no verdict", () => {
    const { liquidity, text } = tokenOf(run({ liquidity: [{ mint: A, usd: 5, observedAt: TO - 60 }] }));
    assert.deepEqual([liquidity.label, liquidity.warning, liquidity.last], ["unknown", null, { usd: 5, at: TO - 60 }]);
    assert.match(text, /Liquidity change unknown: only one usable reading; .*\. Last reading 5\.00 USD at 23:59\./u);
  });

  test("one reading that is given twice is still one reading", async () => {
    const noon = FROM + DAY / 2;
    // A host that joins several lists can ask for a token more than once.
    const { readings } = await new LiquidityWatch().poll([A, A], async () => 1_000, noon);
    assert.equal(readings.length, 2);
    for (const [maxAgeSeconds, label] of [[undefined, "stale"], [DAY / 2, "unknown"]] as const) {
      const result = run({ prices: [price(A, noon, 5n), price(A, noon, 5n)], liquidity: readings, ...(maxAgeSeconds === undefined ? {} : { maxAgeSeconds }) });
      const { price: told, liquidity, text } = tokenOf(result);
      assert.deepEqual([told.label, told.change, told.reasons[0]], [label, null, "only one usable reading"]);
      assert.deepEqual([liquidity.label, liquidity.warning, liquidity.reasons[0]], [label, null, "only one usable reading"]);
      assert.deepEqual(liquidity.last, { usd: 1_000, at: noon });
      assert.equal(digestOf(result).complete, false);
      assert.doesNotMatch(text, ALL_CLEAR);
    }
  });
});

describe("watchlist daily digest: malformed input", () => {
  test("a malformed reading is reported and weakens the label of its token only", () => {
    const users = [user("alice", [A, B])];
    const good = { users, prices: [...prices(A, 1n), ...prices(B, 1n)], liquidity: [...liquid(A), ...liquid(B)] };
    assert.equal(digestOf(run(good)).complete, true);
    const badPrices = [price(A, FROM * 1000, 5n), price(A, TO - 1, -5n), { ...price(A, TO - 1, 5n), price: 5 }, price("nobody", FROM, 1n), null];
    const badLiquidity = [{ mint: B, usd: -1, observedAt: TO - 1 }, { mint: B, usd: Number.NaN, observedAt: TO - 1 }, { mint: B, usd: 1, observedAt: TO * 1000 }];
    const result = run({ ...good, prices: [...badPrices as PriceReading[], ...good.prices], liquidity: [...badLiquidity, ...good.liquidity] });
    assert.deepEqual(result.refused.map(({ feed, position }) => feed + position), ["price0", "price1", "price2", "price3", "price4", "liquidity0", "liquidity1", "liquidity2"]);
    const [a, b] = [tokenOf(result, A), tokenOf(result, B)];
    assert.deepEqual([a.price.label, a.liquidity.label, b.price.label, b.liquidity.label], ["partial", "complete", "complete", "partial"]);
    assert.deepEqual(a.price.reasons, ["3 readings were not usable"]);
    assert.equal(b.liquidity.warning, null, "a negative amount is not a fall");
  });

  test("each field of a reading is read once", () => {
    let reads = 0;
    const shifty = { ...price(A, TO - 60, 1_000n), get price() { reads += 1; return reads === 1 ? 2_000n : -1n; } };
    assert.equal(tokenOf(run({ prices: [...prices(A, 1_000n), shifty] })).price.change?.last.price, "2000");
    assert.equal(reads, 1);
  });

  test("marks that cannot be read stop the run, because nobody knows who already has a digest", () => {
    const day = "2027-01-14";
    for (const issued of [undefined, null, {}, [null], [{ userId: "alice" }], [{ userId: "", day }], [{ userId: "alice", day: "2027-02-30" }],
      [{ userId: "alice", day: day + "\n" }], [{ userId: "alice", day }, { userId: "alice", day: "2027-01-13" }]]) {
      assert.throws(() => run({ issued: issued as [] }), TypeError);
    }
    const odd = ["__proto__", "constructor", "7"].map(userId => user(userId, [A]));
    const marks = run({ users: odd });
    assert.deepEqual(statuses(marks), ["produced", "produced", "produced"]);
    assert.deepEqual(statuses(run({ users: odd, issued: stored(marks.issued) })), ["already-produced", "already-produced", "already-produced"]);
  });

  test("options and feeds outside their limits throw", () => {
    for (const over of [{ now: NOW * 1000 }, { now: NOW + 0.5 }, { now: -1 }, { network: "mainnet" as "devnet" }, { maxAgeSeconds: 0 }, { maxAgeSeconds: DAY + 1 },
      { settleSeconds: -1 }, { settleSeconds: 3_601 }, { minLiquidityDropBps: 0 }, { minLiquidityDropBps: Number.NaN }]) {
      assert.throws(() => run(over), RangeError, JSON.stringify(over));
    }
    for (const over of [{ users: null }, { prices: {} }, { liquidity: "x" }, { graduations: null }, { graduations: { watched: null } },
      { graduations: { deliveries: [] } }, { graduations: { watched: { fromAt: TO, toAt: FROM }, deliveries: [] } }]) {
      assert.throws(() => run(over as unknown as Partial<WatchlistDigestInput>), TypeError, JSON.stringify(over));
    }
  });

  test("the input is not changed", () => {
    const freeze = (value: unknown): void => {
      if (typeof value === "object" && value !== null && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze); }
    };
    const given = input({ issued: [{ userId: "bob", day: "2027-01-13" }], graduations: { watched: { fromAt: FROM, toAt: TO }, deliveries: [graduation(A, FROM)] } });
    freeze(given);
    assert.deepEqual(statuses(buildWatchlistDailyDigests(given)), ["produced"]);
  });
});
