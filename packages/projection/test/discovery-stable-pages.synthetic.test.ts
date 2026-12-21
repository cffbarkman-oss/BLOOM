import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { decodeCursor, encodeCursor, MAX_LIMIT, R1_DISCOVERY_CURSOR_SCOPE } from "@bark/api";
import {
  DISCOVERY_SORTS, FixtureReplaySource, discover, projectEvents,
  type Commitment, type DiscoveryGroup, type DiscoveryPage, type DiscoveryQuery, type DiscoverySortKey,
  type FixtureEvent, type Projection,
} from "../src/index.js";
import { DAMM_PROGRAM, PUMP_SWAP, fixture, time } from "./fixtures/replay.synthetic.js";

// C2: discover() states that the same replay, commitment, filters and sort give
// the same ID-cursor pages, with rows that tie on the sort value in ID order.
// Every fixture here is synthetic. Each sort key ties across different slots,
// and inside every tie the replay (first-event) order differs from ID order, so
// a comparator without the ID tie-break would keep replay order and fail.

const BASE = 1_800_000_000;
const COMMITMENTS: readonly Commitment[] = ["confirmed", "finalized"];
const LIMITS = [1, 3, 200] as const;
const SEED = 20261220;

type Venue = "pumpswap" | "damm";
const VENUES = {
  pumpswap: { source: "pumpswap", programId: PUMP_SWAP },
  damm: { source: "meteora", programId: DAMM_PROGRAM },
} as const;

/** One synthetic project. Times are unix seconds and independent of slots, so a
 * tie can span several slots, as real block times do. At most one of `stage`
 * and `migration` is set, so the stage observation time is unambiguous. */
interface Plan {
  readonly id: string;
  readonly chain: "solana-localnet" | "solana-devnet";
  /** Every event is replayed at finalized too; otherwise the finalized track is empty. */
  readonly finalized: boolean;
  readonly trade?: { readonly slot: number; readonly at: number };
  readonly stage?: {
    readonly slot: number; readonly seen: number;
    readonly stage: "published" | "curve-trading" | "graduation-pending" | "migrating";
  };
  readonly migration?: { readonly slot: number; readonly at: number; readonly seen: number; readonly venue: Venue };
  /** Presence only: a holder snapshot sets no sort key. */
  readonly holders?: { readonly slot: number };
}

function eventsOf(plan: Plan, n: number): FixtureEvent[] {
  const { trade, stage, migration, holders } = plan;
  assert.ok(!(stage && migration), "one stage-setting event per project keeps the oracle exact");
  assert.ok(trade || stage || migration || holders, "every planned project needs an event");
  const commitments: readonly Commitment[] = plan.finalized ? COMMITMENTS : ["confirmed"];
  return commitments.flatMap(commitment => {
    const identity = { projectId: plan.id, chain: plan.chain, mint: "stable-mint-" + n, commitment };
    const events: FixtureEvent[] = [];
    if (trade) {
      events.push(fixture(`stable-${n}-trade`, trade.slot, { type: "trade", baseSize: 1n, quoteSize: 2n },
        { ...identity, blockTime: trade.at, observedAt: time(trade.at + 1) }));
    }
    if (stage) {
      events.push(fixture(`stable-${n}-stage`, stage.slot, { type: "stage", stage: stage.stage },
        { ...identity, blockTime: stage.seen - 1, observedAt: time(stage.seen) }));
    }
    if (migration) {
      events.push(fixture(`stable-${n}-migration`, migration.slot, { type: "migration", fromCurve: "stable-curve-" + n },
        { ...identity, ...VENUES[migration.venue], pool: "stable-pool-" + n,
          blockTime: migration.at, observedAt: time(migration.seen) }));
    }
    if (holders) {
      events.push(fixture(`stable-${n}-holders`, holders.slot,
        { type: "holders", snapshotReference: "stable-top-20", accounts: [] }, identity));
    }
    return events;
  });
}

// Shared unix-second values; each one is used by several projects at different slots.
const ACTIVE = BASE + 1000, ACTIVE_SOLO = BASE + 995, ACTIVE_OLDER = BASE + 990;
const MIGRATED = BASE + 800, MIGRATED_OLDER = BASE + 700;
const STAGED_NEWEST = BASE + 1300, STAGED = BASE + 1200, STAGED_OLDER = BASE + 1100;

// IDs pin plain UTF-16 code-unit order, as JS `<` and the default sort use:
// "AB" < "Zed" < "a-1" < "a1" < "a_1", and "é-late" sorts after "x-null".
// "🐾paw" (lead unit 0xD83D) precedes "Ａwide" (0xFF21), which is the reverse of code-point order.
// No locale or collation table can change these pages between runtimes.
const TIE_PLANS: readonly Plan[] = [
  { id: "omega", chain: "solana-localnet", finalized: true, trade: { slot: 900, at: ACTIVE },
    migration: { slot: 701, at: MIGRATED, seen: STAGED, venue: "pumpswap" } },
  { id: "b", chain: "solana-localnet", finalized: false, trade: { slot: 901, at: ACTIVE },
    stage: { slot: 600, stage: "published", seen: STAGED } },
  { id: "a1", chain: "solana-devnet", finalized: true, trade: { slot: 902, at: ACTIVE } },
  { id: "Zed", chain: "solana-localnet", finalized: true, trade: { slot: 903, at: ACTIVE },
    migration: { slot: 651, at: MIGRATED_OLDER, seen: STAGED_OLDER, venue: "damm" } },
  { id: "🐾paw", chain: "solana-devnet", finalized: false, trade: { slot: 880, at: ACTIVE_OLDER },
    migration: { slot: 650, at: MIGRATED_OLDER, seen: STAGED_OLDER, venue: "pumpswap" } },
  { id: "Ａwide", chain: "solana-localnet", finalized: false, trade: { slot: 881, at: ACTIVE_OLDER },
    stage: { slot: 601, stage: "curve-trading", seen: STAGED } },
  { id: "é-late", chain: "solana-devnet", finalized: true, trade: { slot: 882, at: ACTIVE_OLDER } },
  { id: "mid", chain: "solana-localnet", finalized: false, trade: { slot: 870, at: ACTIVE_SOLO },
    stage: { slot: 602, stage: "graduation-pending", seen: STAGED } },
  { id: "a_1", chain: "solana-localnet", finalized: true,
    migration: { slot: 700, at: MIGRATED, seen: STAGED, venue: "pumpswap" } },
  { id: "a-1", chain: "solana-devnet", finalized: false,
    migration: { slot: 702, at: MIGRATED, seen: STAGED_OLDER, venue: "damm" } },
  { id: "alpha", chain: "solana-localnet", finalized: true, stage: { slot: 603, stage: "migrating", seen: STAGED_OLDER } },
  { id: "x-null", chain: "solana-devnet", finalized: false, holders: { slot: 860 } },
  { id: "AB", chain: "solana-localnet", finalized: true, stage: { slot: 604, stage: "published", seen: STAGED_NEWEST } },
];
const TIE_EVENTS: readonly FixtureEvent[] = TIE_PLANS.flatMap(eventsOf);

/** 401 projects: 200 on devnet and 201 on localnet. One page meets the 200-row
 * cap exactly, and the full list crosses it twice. 37 and 113 are coprime with
 * the prime 401, so IDs and slots are two unrelated permutations of i. */
function bulkPlans(): Plan[] {
  return Array.from({ length: 401 }, (_, i): Plan => {
    const id = ["Q", "q", "q-", "q_", "é"][i % 5]! + String((i * 37) % 401).padStart(3, "0");
    const slot = 10_000 + ((i * 113) % 401) * 4;
    const trade = i % 4 === 0 ? undefined : { slot, at: BASE + 5000 + (i % 3) };
    const migration = i % 7 === 0 ? { slot: slot + 1, at: BASE + 4000 + (i % 2), seen: BASE + 6000 + (i % 2),
      venue: i % 3 === 0 ? "pumpswap" : "damm" } as const : undefined;
    const stage = !migration && i % 5 === 1
      ? { slot: slot + 2, stage: "published", seen: BASE + 6000 + (i % 2) } as const : undefined;
    return { id, chain: i < 200 ? "solana-devnet" : "solana-localnet", finalized: i % 6 === 0,
      trade, migration, stage, holders: trade || migration || stage ? undefined : { slot: slot + 3 } };
  });
}

const replay = (events: readonly FixtureEvent[]) => projectEvents(new FixtureReplaySource(events));

type TimeKey = Exclude<DiscoverySortKey, "projectId">;
interface Expected {
  readonly id: string;
  /** Null when this commitment holds no event for the project: no chain is observed. */
  readonly chain: string | null;
  readonly group: DiscoveryGroup;
  readonly poolProgramId: string | null;
  readonly times: Readonly<Record<TimeKey, number | null>>;
}

function expected(plan: Plan, commitment: Commitment): Expected {
  const seen = commitment === "confirmed" || plan.finalized;
  const trade = seen ? plan.trade : undefined, stage = seen ? plan.stage : undefined;
  const migration = seen ? plan.migration : undefined;
  return {
    id: plan.id, chain: seen ? plan.chain : null,
    group: migration ? "graduated" : !stage ? "unknown"
      : stage.stage === "published" || stage.stage === "curve-trading" ? "new" : "near-graduation",
    poolProgramId: migration ? VENUES[migration.venue].programId : null,
    times: { lastObservedActivity: trade?.at ?? null, migrationTime: migration?.at ?? null,
      stageObservedAt: stage?.seen ?? migration?.seen ?? null },
  };
}

interface Filter {
  readonly name: string;
  readonly query: Pick<DiscoveryQuery, "groups" | "chain" | "programIds">;
  readonly matches: (row: Expected) => boolean;
}
const chainFilter = (chain: Plan["chain"]): Filter =>
  ({ name: chain, query: { chain }, matches: row => row.chain === chain });
const ALL: Filter = { name: "no filter", query: {}, matches: () => true };
const FILTERS: readonly Filter[] = [
  ALL,
  { name: "graduated or unknown", query: { groups: ["graduated", "unknown"] },
    matches: row => row.group === "graduated" || row.group === "unknown" },
  chainFilter("solana-devnet"),
  { name: "PumpSwap pools on localnet", query: { programIds: [PUMP_SWAP], chain: "solana-localnet" },
    matches: row => row.poolProgramId === PUMP_SWAP && row.chain === "solana-localnet" },
  { name: "empty group list", query: { groups: [] }, matches: () => false },
];

/** Independent of discover's comparator: IDs in default (code-unit) order, then a
 * stable sort by time, newest first and unknown last. A stable sort keeps the ID
 * order inside every tie. */
function oracle(plans: readonly Plan[], commitment: Commitment, sort: DiscoverySortKey, filter: Filter): string[] {
  const rows = plans.map(plan => expected(plan, commitment)).filter(filter.matches);
  const ids = rows.map(row => row.id).sort();
  if (sort === "projectId") return ids;
  const ranks: Record<string, number> = Object.fromEntries(
    rows.map(row => [row.id, row.times[sort] ?? Number.NEGATIVE_INFINITY]));
  return ids.sort((a, b) => ranks[a] === ranks[b] ? 0 : ranks[a]! > ranks[b]! ? -1 : 1);
}

interface Case {
  readonly commitment: Commitment;
  readonly sort: DiscoverySortKey;
  readonly filter: Filter;
  readonly limit: number;
}
function cases(limits: readonly number[], filters: readonly Filter[]): Case[] {
  return COMMITMENTS.flatMap(commitment => DISCOVERY_SORTS.flatMap(({ key: sort }) =>
    filters.flatMap(filter => limits.map(limit => ({ commitment, sort, filter, limit })))));
}
const label = (c: Case) => `${c.commitment} / ${c.sort} / ${c.filter.name} / limit ${c.limit}`;
const query = (c: Case, cursor?: string): DiscoveryQuery => ({
  ...c.filter.query, commitment: c.commitment, sort: c.sort, limit: c.limit,
  ...(cursor === undefined ? {} : { cursor }),
});

/** Follows nextCursor to the end; `source` picks the projection that serves each page. */
function walk(source: (page: number) => Projection, c: Case): DiscoveryPage[] {
  const pages: DiscoveryPage[] = [];
  let cursor: string | undefined;
  do {
    assert.ok(pages.length < 500, label(c) + ": pagination must terminate");
    const page = discover(source(pages.length), query(c, cursor));
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return pages;
}

/** Full pages, ID cursors, provenance on every page and row, and the oracle order. */
function assertPages(pages: readonly DiscoveryPage[], c: Case, order: readonly string[]): void {
  const where = label(c);
  assert.equal(pages.length, Math.max(1, Math.ceil(order.length / c.limit)), where);
  pages.forEach((page, index) => {
    assert.equal(page.synthetic, true, where);
    for (const row of page.items) assert.equal(row.synthetic, true, where);
    if (index === pages.length - 1) {
      assert.equal(page.nextCursor, undefined, where);
    } else {
      assert.equal(page.items.length, c.limit, where);
      assert.equal(decodeCursor(page.nextCursor!), page.items.at(-1)!.id, where + ": the cursor is the last row ID");
    }
  });
  const ids = pages.flatMap(page => page.items.map(row => row.id));
  assert.ok(ids.every((id, i) => ids.indexOf(id) === i), where + ": a row appeared on two pages");
  assert.deepEqual(ids, order, where);
}

test("C2 every sort, filter and commitment pages ties in ID order at limits 1, 3 and 200", () => {
  // Hand-written orders anchor the oracle before it judges discover().
  assert.deepEqual(DISCOVERY_SORTS.map(({ key }) => oracle(TIE_PLANS, "confirmed", key, ALL)), [
    ["Zed", "a1", "b", "omega", "mid", "é-late", "🐾paw", "Ａwide", "AB", "a-1", "a_1", "alpha", "x-null"],
    ["a-1", "a_1", "omega", "Zed", "🐾paw", "AB", "a1", "alpha", "b", "mid", "x-null", "é-late", "Ａwide"],
    ["AB", "a_1", "b", "mid", "omega", "Ａwide", "Zed", "a-1", "alpha", "🐾paw", "a1", "x-null", "é-late"],
    ["AB", "Zed", "a-1", "a1", "a_1", "alpha", "b", "mid", "omega", "x-null", "é-late", "🐾paw", "Ａwide"],
  ]);
  assert.deepEqual(oracle(TIE_PLANS, "finalized", "lastObservedActivity", ALL),
    ["Zed", "a1", "omega", "é-late", "AB", "a-1", "a_1", "alpha", "b", "mid", "x-null", "🐾paw", "Ａwide"]);

  const projection = replay(TIE_EVENTS);
  // The replay really holds the planned values, so the ties are real ties.
  for (const commitment of COMMITMENTS) {
    const rows = discover(projection, { commitment, sort: "projectId", limit: 200 }).items;
    assert.deepEqual(rows.map(row => [row.id, row.interpretation.group, row.sortKeys]), TIE_PLANS
      .map(plan => expected(plan, commitment)).sort((a, b) => a.id < b.id ? -1 : 1)
      .map(row => [row.id, row.group, { projectId: row.id,
        lastObservedActivity: row.times.lastObservedActivity === null ? null : time(row.times.lastObservedActivity),
        migrationTime: row.times.migrationTime === null ? null : time(row.times.migrationTime),
        stageObservedAt: row.times.stageObservedAt === null ? null : time(row.times.stageObservedAt) }]));
    if (commitment !== "confirmed") continue;
    for (const key of ["lastObservedActivity", "migrationTime", "stageObservedAt"] as const) {
      const values = rows.map(row => row.sortKeys[key]);
      const repeated = values.filter((value, i) => values.indexOf(value) !== i);
      assert.ok(repeated.some(value => value !== null) && repeated.includes(null), key + " needs tied values and unknowns");
    }
  }

  for (const c of cases(LIMITS, FILTERS)) {
    const pages = walk(() => projection, c);
    assertPages(pages, c, oracle(TIE_PLANS, c.commitment, c.sort, c.filter));
    // A row is the same value whichever page size delivered it.
    const whole = discover(projection, query({ ...c, limit: 200 }));
    assert.equal(whole.nextCursor, undefined, label(c));
    assert.deepEqual(pages.flatMap(page => page.items), whole.items, label(c));
  }
});

test("C2 shuffled replay input and reordered project maps give identical pages and cursors", () => {
  const baseline = replay(TIE_EVENTS);
  const all = cases(LIMITS, FILTERS);
  const expectedPages = all.map(c => walk(() => baseline, c));
  const ids = [...baseline.projects.keys()];
  const permutation = <T>(items: readonly T[]) =>
    fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
  // Replay folds events in canonical order, so any shuffled input rebuilds exactly
  // the same project map. Reordering a copy of that map shows that page order
  // comes from the sort and its ID tie-break, never from iteration order.
  // Equal pages include equal nextCursor values, so a cursor from any of these
  // views continues exactly on the others; the bulk test walks across views.
  fc.assert(fc.property(permutation(TIE_EVENTS), permutation(ids), (events, order) => {
    const shuffled = replay(events);
    const reordered: Projection = { ...baseline, projects: new Map(order.map(id => [id, baseline.projects.get(id)!])) };
    all.forEach((c, i) => {
      assert.deepEqual(walk(() => shuffled, c), expectedPages[i], label(c));
      assert.deepEqual(walk(() => reordered, c), expectedPages[i], label(c));
    });
  }), { seed: SEED, numRuns: 5, examples: [
    [[...TIE_EVENTS].reverse(), [...ids].reverse()],
    [[...TIE_EVENTS].reverse(), [...ids].sort().reverse()],
  ] });
});

test("C2 limit 200 splits 401 tied rows into exact pages, with a 200-row filter on one page", () => {
  assert.equal(MAX_LIMIT, 200);
  const plans = bulkPlans();
  const events = plans.flatMap(eventsOf);
  const projection = replay(events);
  const [shuffledEvents] = fc.sample(
    fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }), { seed: SEED, numRuns: 1 });
  const shuffled = replay(shuffledEvents!);
  const filters = [ALL, chainFilter("solana-devnet"), chainFilter("solana-localnet")];
  assert.deepEqual(filters.map(filter => oracle(plans, "confirmed", "projectId", filter).length), [401, 200, 201]);
  // The tie fixture compares row content across shuffles in full. Here, comparing
  // only the page shape (IDs, cursor, provenance) keeps 401-row checks cheap.
  const shape = (pages: readonly DiscoveryPage[]) => pages.map(page =>
    ({ ids: page.items.map(row => row.id), nextCursor: page.nextCursor, synthetic: page.synthetic }));
  for (const c of cases([200], filters)) {
    const direct = walk(() => projection, c);
    assertPages(direct, c, oracle(plans, c.commitment, c.sort, c.filter));
    const pages = shape(direct);
    assert.deepEqual(shape(walk(() => shuffled, c)), pages, label(c));
    // Pages alternate between the two replays; every cursor continues exactly.
    assert.deepEqual(shape(walk(page => page % 2 === 0 ? shuffled : projection, c)), pages, label(c));
  }
  // Heavy ties: 300 active rows share three activity times, 100 each, and 101 rows have none.
  const rows = walk(() => projection, { commitment: "confirmed", sort: "lastObservedActivity", filter: ALL, limit: 200 })
    .flatMap(page => page.items);
  const tally: Record<string, number> = {};
  for (const row of rows) {
    const key = String(row.sortKeys.lastObservedActivity);
    tally[key] = (tally[key] ?? 0) + 1;
  }
  assert.deepEqual(tally, {
    [time(BASE + 5002)]: 100, [time(BASE + 5001)]: 100, [time(BASE + 5000)]: 100, null: 101,
  });
});

test("C2 past-the-end pages stay synthetic, and every unknown cursor restarts at page one", () => {
  const projection = replay(TIE_EVENTS);
  for (const commitment of COMMITMENTS) {
    for (const { key: sort } of DISCOVERY_SORTS) {
      const base = { commitment, sort, limit: 3 } as const;
      const last = discover(projection, { ...base, limit: 200 }).items.at(-1)!;
      // A cursor naming the final row is a valid position with nothing after it.
      assert.deepEqual(discover(projection, { ...base, cursor: encodeCursor(last.id) }), { items: [], synthetic: true });

      const graduated = { ...base, groups: ["graduated"] } as const;
      const first = discover(projection, graduated);
      assert.equal(first.synthetic, true);
      for (const cursor of [
        encodeCursor("b"), // a real project that this filter excludes
        encodeCursor("ghost"), // a project absent from this replay
        encodeCursor("omega", R1_DISCOVERY_CURSOR_SCOPE), // a listed project, in another transport's scope
        "not a cursor", "",
      ]) {
        assert.deepEqual(discover(projection, { ...graduated, cursor }), first, `${commitment} / ${sort} / ${cursor}`);
      }
    }
  }
});
