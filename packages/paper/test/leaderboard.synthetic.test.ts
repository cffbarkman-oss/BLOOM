import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import {
  PaperRecords, SyntheticPaperLeaderboard, UnassignedLeaderboard,
  type PaperAccount, type PaperLeaderboardPeriod,
} from "../src/index.js";

const fixture = {
  synthetic: true,
  seed: 17,
  dayMs: 86_400_000,
  weekMs: 604_800_000,
  endMs: 1_000_000_000,
  owners: ["synthetic-owner-a", "synthetic-owner-b", "synthetic-owner-c", "synthetic-owner-d"],
} as const;

function setup() {
  const records = new PaperRecords(fixture.seed);
  const board = new SyntheticPaperLeaderboard({ profile: "test", synthetic: true, records });
  const accounts = fixture.owners.map(owner => records.createAccount(owner, 0));
  return { records, board, accounts };
}

function fillAt(records: PaperRecords, account: PaperAccount, filledAtMs: number, requestId: string) {
  const order = records.createOrder({
    accountId: account.id, mode: "paper", simulator: "reference-naive", kind: "market", side: "buy",
    baseUnits: 1n, baseAssetId: "synthetic-base", quoteRequestId: requestId,
    createdAtMs: filledAtMs - account.disclosure.latencyModel.delayMs, limitQuoteUnits: null,
  });
  const filled = records.simulate(account.id, order.id, {
    status: "observed",
    value: {
      mode: "paper", accountId: account.id, orderId: order.id, requestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      allInQuoteUnits: 1n, quotedAtMs: order.createdAtMs,
    },
  });
  assert.equal(filled.status, "filled");
  assert.equal(filled.fill?.filledAtMs, filledAtMs);
}

function trades(records: PaperRecords, account: PaperAccount, times: readonly number[], prefix: string) {
  times.forEach((at, i) => fillAt(records, account, at, prefix + i));
}

test("paper leaderboard is simulated and ranks only opted-in distinct local paper fills by period", () => {
  const { records, board, accounts: [a, b, hidden, single] } = setup();
  const now = fixture.endMs;
  trades(records, a!, [now - fixture.weekMs - 1000, now - fixture.dayMs, now - 5000, now - 4000], "a");
  trades(records, b!, [now - fixture.weekMs, now - fixture.dayMs - 1000, now - fixture.dayMs + 1000, now - 3000, now - 2000], "b");
  trades(records, hidden!, [now - 8000, now - 7000, now - 6000, now - 5000, now - 4000, now - 3000], "hidden");
  trades(records, single!, [now - 1000], "single");

  const empty = board.list("day", now);
  assert.deepEqual(empty.rows, [], "visibility defaults to private");
  for (const account of [a!, b!, single!]) board.setVisibility(account.creatorId, true);
  const daily = board.list("day", now);
  assert.deepEqual(daily, {
    synthetic: true, simulated: true, mode: "paper", simulator: "reference-naive",
    statement: "Simulated results only; not live or verified performance.",
    metric: "distinct-completed-paper-trades", period: "day", startsAtMs: now - fixture.dayMs,
    endsAtMs: now, minimumTrades: 3, rows: daily.rows,
  });
  assert.deepEqual(daily.rows.map(row => [row.completedTrades, row.rank]), [[3, 1], [3, 1]]);
  for (const row of daily.rows) {
    assert.equal(row.synthetic, true);
    assert.equal(row.simulated, true);
    assert.match(row.handle, /^paper-trader-[0-9a-f-]+$/);
    assert.deepEqual(Object.keys(row).sort(), ["completedTrades", "handle", "rank", "simulated", "synthetic"]);
  }
  const weekly = board.list("week", now);
  assert.equal(weekly.startsAtMs, now - fixture.weekMs);
  assert.deepEqual(weekly.rows.map(row => row.completedTrades), [5, 3]);
  const all = board.list("all-time", now);
  assert.equal(all.startsAtMs, 0);
  assert.deepEqual(all.rows.map(row => row.completedTrades), [5, 4]);
  assert.deepEqual(all.rows.map(row => row.rank), [1, 2]);
  for (const row of all.rows) assert.ok(daily.rows.some(d => d.handle === row.handle));
  const wire = JSON.stringify(all);
  for (const account of [a!, b!, hidden!, single!]) {
    assert.ok(!wire.includes(account.id));
    assert.ok(!wire.includes(account.creatorId));
  }
});

test("paper leaderboard ignores unfilled orders and replayed request IDs and excludes the end boundary", () => {
  const { records, board, accounts: [a] } = setup();
  const now = fixture.endMs;
  board.setVisibility(a!.creatorId, true);
  const create = (createdAtMs: number) => records.createOrder({
    accountId: a!.id, mode: "paper", simulator: "reference-naive", kind: "market",
    side: "buy", baseUnits: 1n, baseAssetId: "synthetic-base", quoteRequestId: "unfilled",
    createdAtMs, limitQuoteUnits: null,
  });
  let order = create(now - 12_000);
  records.cancel(a!.id, order.id, now - 11_000);
  order = create(now - 10_000);
  records.simulate(a!.id, order.id, { status: "unknown" }, now - 9_000);
  fillAt(records, a!, now - 8000, "one");
  fillAt(records, a!, now - 7000, "one");
  fillAt(records, a!, now - 6000, "one");
  fillAt(records, a!, now - 5000, "two");
  fillAt(records, a!, now, "three");
  assert.deepEqual(board.list("day", now).rows, []);
  assert.equal(board.list("day", now + 1).rows[0]?.completedTrades, 3);
});

test("current visibility revocation removes rows across periods and opt-in is pseudonymous", () => {
  const { records, board, accounts: [a] } = setup();
  const now = fixture.endMs;
  trades(records, a!, [now - 5000, now - 4000, now - 3000], "a");
  board.setVisibility(a!.creatorId, true);
  const handle = board.list("day", now).rows[0]!.handle;
  board.setVisibility(a!.creatorId, true);
  assert.equal(board.list("day", now).rows[0]!.handle, handle);
  board.setVisibility(a!.creatorId, false);
  for (const period of ["day", "week", "all-time"] as const) assert.deepEqual(board.list(period, now).rows, []);
  board.setVisibility(a!.creatorId, true);
  assert.notEqual(board.list("all-time", now).rows[0]!.handle, handle);
  assert.throws(() => board.setVisibility("unbound-synthetic-owner", true), TypeError);
  assert.throws(() => board.setVisibility(a!.creatorId, undefined as unknown as boolean), TypeError);
});

test("paper leaderboard cannot reset into a better ranking or concatenate a reset history", () => {
  const { records, board, accounts: [a] } = setup();
  const now = fixture.endMs;
  trades(records, a!, [now - 9000, now - 8000, now - 7000], "before");
  board.setVisibility(a!.creatorId, true);
  assert.equal(board.list("day", now - 6500).rows.length, 1);
  const retiredAt = now - 6000;
  const successor = records.reset(a!.id, retiredAt).account;
  trades(records, successor, [now - 5000, now - 4000, now - 3000], "after");
  for (const period of ["day", "week", "all-time"] as const) assert.deepEqual(board.list(period, now).rows, []);
  const next = now + fixture.dayMs + 1000;
  trades(records, successor, [next - 800, next - 400, next - 200], "next");
  assert.equal(board.list("day", next).rows[0]?.completedTrades, 3);
  assert.deepEqual(board.list("week", next).rows, []);
  assert.deepEqual(board.list("all-time", next).rows, []);
});

test("overlap produces private paper moderation hints, never public flags", () => {
  const { records, board, accounts: [a, b, c] } = setup();
  const now = fixture.endMs;
  const times = [now - 5000, now - 4000, now - 3000];
  trades(records, a!, times, "same");
  trades(records, b!, times, "same");
  trades(records, c!, times, "unrelated");
  board.setVisibility(a!.creatorId, true);
  board.setVisibility(c!.creatorId, true);
  const flags = board.moderationFlags(now);
  assert.equal(flags.length, 1);
  assert.deepEqual(flags[0], {
    synthetic: true, simulated: true, status: "review-suggested",
    reason: "overlapping-paper-quote-requests", creatorIds: [a!.creatorId, b!.creatorId],
    overlappingRequestCount: 3,
  });
  const publicResult = board.list("day", now);
  assert.equal(publicResult.rows.length, 1);
  assert.ok(!JSON.stringify(publicResult).includes("review-suggested"));
  assert.ok(!JSON.stringify(publicResult).includes(a!.creatorId));
  assert.ok(!JSON.stringify(publicResult).includes(b!.creatorId));
  assert.ok(!JSON.stringify(flags).includes("same0"), "private review hints need no raw quote references");
});

test("paper moderation hints and rankings ignore future completed activity", () => {
  const { records, board, accounts: [a, b] } = setup();
  const now = fixture.endMs;
  trades(records, a!, [now - 5000, now - 4000, now - 3000], "overlap");
  trades(records, b!, [now + 1000, now + 2000, now + 3000], "overlap");
  board.setVisibility(a!.creatorId, true);
  assert.equal(board.list("day", now).rows.length, 1);
  assert.deepEqual(board.moderationFlags(now), []);
  assert.equal(board.moderationFlags(now + 3000).length, 0);
  assert.equal(board.moderationFlags(now + 3001).length, 1);
  assert.deepEqual(board.list("day", now + 3001).rows, []);
});

test("paper leaderboard refuses an oversized whole local inventory rather than ranking a subset", () => {
  const { records, board, accounts: [a] } = setup();
  const now = fixture.endMs;
  trades(records, a!, [now - 5000, now - 4000, now - 3000], "a");
  board.setVisibility(a!.creatorId, true);
  for (let i = fixture.owners.length; i < 128; i++) records.createAccount("synthetic-cap-" + i, 0);
  assert.equal(board.list("day", now).rows.length, 1);
  records.createAccount("synthetic-cap-overflow", 0);
  assert.throws(() => board.list("day", now), RangeError);
  assert.throws(() => board.moderationFlags(now), RangeError);
});

test("paper leaderboard rejects invalid windows and non-test profile even for configured synthetic records", () => {
  const { records, board, accounts: [a] } = setup();
  for (const period of [undefined, "month", "live"]) assert.throws(() => board.list(period as PaperLeaderboardPeriod, fixture.endMs), TypeError);
  for (const now of [NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => board.list("day", now), TypeError);
  assert.throws(() => new SyntheticPaperLeaderboard({ profile: "production", synthetic: true, records } as never), FrontierPendingError);
  assert.throws(() => new SyntheticPaperLeaderboard({ profile: "test", synthetic: false, records } as never), FrontierPendingError);
  const original = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["production", "devnet", "localnet", "unknown", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => board.list("day", fixture.endMs), FrontierPendingError);
      assert.throws(() => board.setVisibility(a!.creatorId, true), FrontierPendingError);
      assert.throws(() => board.moderationFlags(fixture.endMs), FrontierPendingError);
      assert.throws(() => new SyntheticPaperLeaderboard({ profile: "test", synthetic: true, records }), FrontierPendingError);
    }
  } finally {
    if (original === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = original;
  }
  assert.equal(new UnassignedLeaderboard().list(a!).status, "unassigned");
});
test.todo("TODO(frontier: F14) public paper leaderboard publication and duplicate-account moderation authority remain unapproved");
