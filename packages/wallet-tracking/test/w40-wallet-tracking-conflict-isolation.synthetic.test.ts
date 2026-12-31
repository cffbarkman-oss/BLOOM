import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createProgramRegistry, decodePipelineEvent, projectEvents, type EventSource, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { encodeBase58, PublicKey } from "@bark/solana";
import {
  PORTFOLIO_FRESHNESS_REASONS, PortfolioStore, WALLET_FEED_FRESHNESS_REASONS, walletActivityFeed,
  walletActivityNotificationAccess, walletActivityNotificationEvent, WalletTrackingInputError, WalletTrackingStore,
  portfolioFreshness, type PortfolioBalanceObservation, type PortfolioPriceObservation, type PortfolioView,
  type TrackedWallet, type WalletActivityFeedOptions,
} from "../src/index.js";
import { summarizeWalletTrackingSnapshot } from "../src/tracking-snapshot.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ALICE = wallet(7), BOB = wallet(8), CAROL = wallet(14);
const M1 = wallet(21), M2 = wallet(22), M3 = wallet(23), QUOTE = wallet(24), CURVE = wallet(31), POOL = wallet(32);
const programs = [...createProgramRegistry().values()];
const PUMP = programs.find(program => program.venue === "pumpfun")!.programId;
const SWAP = programs.find(program => program.venue === "pumpswap")!.programId;
const epoch = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

type Overrides = Partial<Omit<FixtureEvent, "payload">>;
function fixture(slot: number, payload: FixturePayload, overrides: Overrides = {}): FixtureEvent {
  const migration = payload.type === "migration";
  const kind: FixtureEvent["kind"] = migration ? "graduation" : payload.type === "trade" ? "trade" : "launch";
  const base = {
    synthetic: true as const, signature: "synthetic-w40-" + slot, kind,
    source: migration ? "pumpswap" as const : "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: "solana-localnet", projectId: "project-one", mint: M1, programId: migration ? SWAP : PUMP,
    ...(migration ? { pool: POOL } : {}), ...overrides,
  };
  return { ...base, id: overrides.id ?? `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
const trade = (trader?: string, side: "buy" | "sell" = "buy"): FixturePayload =>
  ({ type: "trade", baseSize: 17n, quoteSize: 23n, side, ...(trader === undefined ? {} : { trader }) });
const launch = (creatorAddress: string): FixturePayload => ({ type: "launch", creatorAddress });
const migration = (actorAddress: string, fromCurve = CURVE): FixturePayload => ({ type: "migration", fromCurve, actorAddress });
/** A project of its own, so that nothing in it touches another project. */
const TWO = { projectId: "project-two", mint: M2 };
const THREE = { projectId: "project-three", mint: M3 };

const raw = (events: unknown): EventSource => ({ synthetic: true, read: () => events as readonly FixtureEvent[] });
const read = (store: WalletTrackingStore, events: readonly FixtureEvent[]) => store.refresh(raw(events));
let requests = 0;
function track(store: WalletTrackingStore, user: string, address: string, now = epoch, label = "Watch"): TrackedWallet {
  const record = store.add(user, { address, label }, now, `request-${requests++}`);
  assert.ok(record);
  return record;
}
/** One store with a different person following each wallet. */
function world(events?: readonly FixtureEvent[]) {
  const store = new WalletTrackingStore({ enabled: true });
  const followed = [["alice", ALICE], ["bob", BOB], ["carol", CAROL]] as const;
  const ids = followed.map(([user, address]) => track(store, user, address, epoch, `${user} private label`).id);
  if (events) read(store, events);
  const pageOf = (user: "alice" | "bob" | "carol") =>
    store.activity(user, ids[followed.findIndex(([name]) => name === user)]!, { limit: 200 })!;
  return { store, ids, pageOf, slots: (user: "alice" | "bob" | "carol") => pageOf(user).items.map(item => item.provenance.slot),
    reasons: (user: "alice" | "bob" | "carol") => pageOf(user).conflicts.map(({ eventId, reason }) => [eventId, reason]) };
}
function permutations<T>(items: readonly T[]): T[][] {
  return items.length < 2 ? [[...items]] : items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map(rest => [item, ...rest]));
}
/** The projection's own hand-built replay file, with decoded accounts and a Pump trade log. */
function replayFixture(): FixtureEvent[] {
  const sizes = (key: string, value: unknown) => key === "baseSize" || key === "quoteSize" ? BigInt(value as string) : value;
  return (JSON.parse(readFileSync("packages/projection/test/fixtures/pipeline-replay.synthetic.json", "utf8"), sizes) as
    { events: FixtureEvent[] }).events;
}
const badRequest = (error: unknown) => error instanceof WalletTrackingInputError && error.code === "bad_request";

describe("a contradicted record is isolated in the tracking store", () => {
  test("copies that disagree cost only their own record", () => {
    const good = fixture(1, trade(ALICE));
    const bad = fixture(2, trade(ALICE));
    const neighbour = fixture(3, trade(BOB), TWO);
    const { store, pageOf, slots } = world();
    const report = read(store, [good, bad, { ...bad, payload: trade(ALICE, "sell") }, neighbour]);
    const conflict = { synthetic: true, eventId: bad.id, kind: "trade", reason: "conflicting-copies" };
    assert.deepEqual(report, { synthetic: true, conflicts: [conflict], conflictsTruncated: false });
    assert.deepEqual(slots("alice"), [1]);
    assert.deepEqual(pageOf("alice").conflicts, [conflict]);
    // The neighbour reads its whole feed and hears nothing about the contradiction itself.
    assert.deepEqual([slots("bob"), pageOf("bob").conflicts, pageOf("bob").conflictsTruncated], [[3], [], false]);
    // The withheld slot was not reliably observed, so everyone sees an explicit gap.
    assert.deepEqual(pageOf("bob").gaps, [{ from: 2, to: 2, status: "unknown" }]);
  });

  test("copies get one verdict in any order and any number", () => {
    const event = fixture(4, trade(ALICE));
    const legacy = { ...event, id: event.signature + ":0", observedAt: iso(epoch + 90) };
    for (const [copies, contradicted] of [
      [[event, legacy, { ...event, transactionIndex: 5 }], false],
      [[event, { ...event, transactionIndex: 5 }, { ...legacy, transactionIndex: 6 }], true],
      [[event, legacy, { ...event, blockTime: epoch }], true],
      [[event, { ...event, commitment: "confirmed", slot: 9 }, { ...event, chain: "solana-devnet", slot: 9 }], false],
    ] as const) {
      const seen = permutations<FixtureEvent>(copies).map(events => {
        const { store, pageOf, reasons } = world();
        const report = read(store, events);
        assert.deepEqual(reasons("alice"), report.conflicts.map(({ eventId, reason }) => [eventId, reason]));
        return JSON.stringify([report, pageOf("alice").items.map(({ id, provenance }) => [id, provenance])]);
      });
      assert.equal(new Set(seen).size, 1);
      assert.deepEqual([(JSON.parse(seen[0]!)[0].conflicts as unknown[]).length, JSON.parse(seen[0]!)[1].length],
        contradicted ? [1, 0] : [0, 1]);
    }
  });

  test("every wallet that a copy names is told, and none learns of another", () => {
    const event = fixture(2, trade(ALICE));
    const { store, ids, pageOf, reasons, slots } = world();
    const report = read(store, [event, { ...event, payload: trade(BOB) }, { ...event, payload: trade(wallet(99)) }, fixture(3, trade(CAROL))]);
    for (const user of ["alice", "bob"] as const) {
      assert.deepEqual([reasons(user), slots(user)], [[[event.id, "conflicting-copies"]], []]);
    }
    assert.deepEqual([reasons("carol"), slots("carol")], [[], [3]]);
    const everyone = [ALICE, BOB, CAROL, wallet(99), ...ids, "private label", "alice", "bob", "carol"];
    for (const [text, own] of [[report, ""], [pageOf("alice"), ""], [pageOf("bob"), ""],
      [walletActivityFeed(store, "alice", raw([])), ALICE + ids[0]], [walletActivityFeed(store, "bob", raw([])), BOB + ids[1]]] as const) {
      for (const secret of everyone) if (!own.includes(secret)) assert.ok(!JSON.stringify(text).includes(secret), secret);
    }
    assert.deepEqual(Object.keys(pageOf("alice").conflicts[0]!).sort(), ["eventId", "kind", "reason", "synthetic"]);
    assert.ok(Object.isFrozen(pageOf("alice").conflicts[0]));
  });

  test("a replay with other facts withholds the record until the source agrees again", () => {
    const event = fixture(2, trade(ALICE));
    const steady = fixture(1, trade(ALICE));
    const { store, pageOf, reasons, slots } = world([steady, event]);
    const first = pageOf("alice");
    const feed = (source: readonly FixtureEvent[]) => {
      const { items, freshness } = walletActivityFeed(store, "alice", raw(source), { freshness: { asOf: epoch + 20, maxAgeSeconds: 60 } });
      return [items.map(item => [item.provenance.slot, item.side]), freshness.level];
    };
    assert.deepEqual(feed([steady, event]), [[[2, "buy"], [1, "buy"]], "current"]);
    for (const changed of [{ payload: trade(BOB) }, { slot: 3 }, { blockTime: epoch + 9 }, { mint: M2, projectId: "project-two" },
      { payload: trade(ALICE, "sell") }, { payload: { ...trade(ALICE), baseSize: 18n } }, { payload: { ...trade(ALICE), quoteSize: 24n } },
      { payload: { ...trade(ALICE), price: 2 } }, { payload: { ...trade(ALICE), quoteMint: QUOTE } }] as Partial<FixtureEvent>[]) {
      const source = [steady, { ...event, ...changed }];
      read(store, source);
      assert.deepEqual([slots("alice"), reasons("alice")], [[1], [[event.id, "conflicting-replay"]]]);
      assert.deepEqual(reasons("bob"), changed.payload?.type === "trade" && changed.payload.trader === BOB ? [[event.id, "conflicting-replay"]] : []);
      assert.deepEqual(feed(source), [[[1, "buy"]], "partial"]);
      // The wallet that the record was accepted for still hears of it after a snapshot without it.
      read(store, [steady]);
      assert.deepEqual(reasons("alice"), []);
      read(store, [steady, { ...event, ...changed }]);
      assert.deepEqual(reasons("alice"), [[event.id, "conflicting-replay"]]);
      read(store, [event, steady]);
      assert.deepEqual(pageOf("alice"), first);
    }
  });

  test("every kind of payload is compared on replay, but the order of its keys is not", () => {
    const events = replayFixture().filter(event => event.commitment === "finalized");
    const reversed = (value: unknown): unknown => Array.isArray(value) ? value.map(reversed) : value === null || typeof value !== "object" ? value :
      Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)]));
    const other = (payload: FixturePayload): FixturePayload => {
      switch (payload.type) {
        case "stage": return { ...payload, stage: "draft" };
        case "migration": return { ...payload, fromCurve: wallet(33) };
        case "trade": return { ...payload, quoteSize: payload.quoteSize + 1n };
        case "holders": return { ...payload, accounts: payload.accounts.map((row, at) => at === 0 ? { ...row, amount: row.amount + "0" } : row) };
        case "account": case "pump-trade": return { ...payload, dataHex: payload.dataHex + "00" };
        default: throw new Error(payload.type);
      }
    };
    const { store } = world(events);
    assert.deepEqual(read(store, events.map(event => ({ ...event, payload: reversed(event.payload) as FixturePayload }))).conflicts, []);
    // A field that is present but undefined states nothing.
    const blank = (payload: FixturePayload) => ({ ...payload, trader: undefined, actorAddress: undefined }) as unknown as FixturePayload;
    assert.deepEqual(read(store, events.map(event => ({ ...event, payload: blank(event.payload) }))).conflicts, []);
    for (const event of events) {
      const report = read(store, events.map(item => item === event ? { ...event, payload: other(event.payload) } : item));
      assert.deepEqual(report.conflicts.map(({ eventId, reason }) => [eventId, reason]), [[event.id, "conflicting-replay"]]);
    }
    assert.deepEqual([...new Set(events.map(event => event.payload.type))].sort(), ["account", "holders", "migration", "pump-trade", "stage", "trade"]);
    assert.deepEqual(read(store, events).conflicts, []);
  });

  test("a contradicted first sight pins nothing, so a correction is accepted", () => {
    const event = fixture(2, trade(ALICE));
    const { store, reasons, slots } = world([event, { ...event, payload: trade(BOB) }]);
    assert.deepEqual([slots("alice"), slots("bob")], [[], []]);
    read(store, [{ ...event, payload: trade(BOB) }]);
    assert.deepEqual([slots("alice"), slots("bob"), reasons("bob")], [[], [2], []]);
  });

  test("a project with two mints, or a mint with two projects, withholds both sides", () => {
    const sides = [fixture(1, trade(ALICE)), fixture(2, trade(BOB), { mint: M2 }), fixture(3, trade(CAROL), THREE)];
    const shared = [fixture(1, trade(ALICE)), fixture(2, trade(BOB), { projectId: "project-two" }), fixture(3, trade(CAROL), THREE)];
    const chained = [fixture(1, trade(ALICE)), fixture(2, trade(ALICE), { mint: M2 }), fixture(4, trade(BOB), TWO), fixture(3, trade(CAROL), THREE)];
    for (const events of [sides, shared, chained]) {
      for (const order of permutations(events)) {
        const { store, reasons, slots } = world();
        const { conflicts } = read(store, order);
        assert.equal(conflicts.length, events.length - 1);
        assert.ok(conflicts.every(conflict => conflict.reason === "projection-conflict"));
        assert.deepEqual([slots("alice"), slots("bob"), slots("carol"), reasons("carol")], [[], [], [3], []]);
        assert.ok(reasons("alice").length > 0 && reasons("bob").length === 1);
      }
    }
  });

  test("launches and migrations that contradict each other leave the project's trades", () => {
    const trades = [fixture(5, trade(ALICE)), fixture(6, trade(CAROL))];
    const launches = [fixture(1, launch(ALICE)), fixture(2, launch(BOB))];
    const curves = [fixture(3, migration(ALICE)), fixture(4, migration(BOB, wallet(33)))];
    const pools = [fixture(3, migration(ALICE)), fixture(4, migration(BOB), { pool: wallet(34) })];
    for (const pair of [launches, curves, pools]) {
      for (const order of permutations([...pair, ...trades])) {
        const { store, reasons, slots } = world();
        assert.deepEqual(read(store, order).conflicts.map(conflict => conflict.eventId), pair.map(event => event.id).sort());
        assert.deepEqual([slots("alice"), slots("bob"), slots("carol")], [[5], [], [6]]);
        assert.deepEqual(["alice", "bob", "carol"].map(user => reasons(user as "alice").length), [1, 1, 0]);
      }
    }
    // Launches and migrations are separate claims. One contradiction does not touch the other kind.
    const { slots } = world([...launches, fixture(3, migration(CAROL)), ...trades]);
    assert.deepEqual([slots("alice"), slots("carol")], [[5], [6, 3]]);
  });

  test("a late contradiction cannot displace accepted records", () => {
    const accepted = [fixture(1, launch(ALICE)), fixture(3, trade(ALICE)), fixture(4, migration(ALICE)), fixture(5, trade(BOB), TWO)];
    for (const late of [fixture(2, launch(BOB)), fixture(2, trade(BOB), { mint: M3 }), fixture(2, trade(BOB), { projectId: "project-three" }),
      fixture(2, migration(BOB, wallet(33)))]) {
      const { store, pageOf, reasons, slots } = world(accepted);
      const { conflicts } = read(store, [late, ...accepted]);
      assert.deepEqual(pageOf("alice").gaps, [{ from: 2, to: 2, status: "unknown" }]);
      assert.deepEqual(conflicts.map(({ eventId, reason }) => [eventId, reason]), [[late.id, "projection-conflict"]]);
      assert.deepEqual([slots("alice"), slots("bob")], [[4, 3, 1], [5]]);
      assert.deepEqual([reasons("alice"), reasons("bob")], [[], [[late.id, "projection-conflict"]]]);
    }
    // A refuted claim on another project's mint does not cast doubt on that project.
    const { store, slots } = world([fixture(1, trade(ALICE))]);
    const { conflicts } = read(store, [fixture(1, trade(ALICE)), fixture(2, trade(BOB), { mint: M2 }), fixture(3, trade(CAROL), TWO)]);
    assert.equal(conflicts.length, 1);
    assert.deepEqual([slots("alice"), slots("bob"), slots("carol")], [[1], [], [3]]);
  });

  test("a new record that agrees with the accepted ones survives a bogus neighbour", () => {
    const curve = replayFixture().find(event => event.slot === 101)!;
    const pump = { projectId: curve.projectId, mint: curve.mint };
    const onCurve = curve.payload.type === "account" ? curve.payload.address : "";
    for (const [accepted, genuine, bogus] of [
      [fixture(1, migration(CAROL)), fixture(3, migration(ALICE)), fixture(2, migration(BOB, wallet(33)))],
      [fixture(1, migration(CAROL)), fixture(2, migration(ALICE)), fixture(3, migration(BOB), { pool: wallet(34) })],
      [fixture(1, launch(ALICE)), fixture(3, launch(ALICE), { blockTime: epoch + 1 }), fixture(2, launch(BOB))],
      // The accepted record is a decoded curve account. It says nothing about a pool.
      [curve, fixture(3, migration(ALICE, onCurve), pump), fixture(2, migration(BOB, wallet(33)), pump)],
    ] as const) {
      for (const order of permutations([accepted, genuine, bogus])) {
        const { store, reasons, slots } = world([accepted]);
        assert.deepEqual(read(store, order).conflicts.map(({ eventId, reason }) => [eventId, reason]), [[bogus.id, "projection-conflict"]]);
        assert.ok(slots("alice").includes(genuine.slot));
        assert.deepEqual([reasons("alice"), slots("bob"), reasons("bob")], [[], [], [[bogus.id, "projection-conflict"]]]);
      }
    }
    // Two new pools fit the accepted curve equally well, so neither is shown. The refuted curve does not matter.
    const pools = [fixture(2, migration(ALICE, onCurve), pump), fixture(3, migration(BOB, onCurve), { ...pump, pool: wallet(34) })];
    const { store, slots } = world([curve]);
    const report = read(store, [curve, ...pools, fixture(4, migration(CAROL, wallet(33)), pump)]);
    assert.equal(report.conflicts.length, 3);
    assert.deepEqual([slots("alice"), slots("bob"), slots("carol")], [[], [], []]);
    read(store, [curve, pools[0]!, fixture(4, migration(CAROL, wallet(33)), pump)]);
    assert.deepEqual([slots("alice"), slots("carol")], [[2], []]);
  });

  test("accepted records that contradict each other are all withheld", () => {
    for (const [a, b] of [
      [fixture(1, trade(ALICE)), fixture(2, trade(BOB), { mint: M2 })], [fixture(1, launch(ALICE)), fixture(2, launch(BOB))],
      [fixture(1, migration(ALICE)), fixture(2, migration(BOB, wallet(33)))],
    ] as const) {
      const { store, slots } = world([a]);
      read(store, [b]);
      assert.deepEqual(slots("bob"), [2]);
      assert.equal(read(store, [a, b]).conflicts.length, 2);
      assert.deepEqual([slots("alice"), slots("bob")], [[], []]);
      read(store, [a]);
      assert.deepEqual(slots("alice"), [1]);
    }
  });

  test("decoded curve and pool accounts are claims, but a global account is not", () => {
    const events = replayFixture().filter(event => event.projectId === "project-pump");
    const kindOf = (event: FixtureEvent) => event.payload.type === "account" ? event.payload.accountKind : event.payload.type;
    const { store } = world();
    assert.deepEqual(read(store, events).conflicts, []);
    const [sample] = events;
    const wrong = fixture(1, migration(ALICE, wallet(33)), { projectId: sample!.projectId, mint: sample!.mint });
    const report = read(new WalletTrackingStore({ enabled: true }), [...events, wrong]);
    const withheld = events.filter(event => report.conflicts.some(conflict => conflict.eventId === event.id));
    assert.ok(report.conflicts.some(conflict => conflict.eventId === wrong.id));
    assert.deepEqual([...new Set(withheld.map(kindOf))].sort(), ["curve", "migration", "pool"]);
    // A store that had accepted the project first withholds only that wrong claim.
    assert.deepEqual(read(store, [...events, wrong]).conflicts.map(conflict => conflict.eventId), [wrong.id]);
  });

  const conflicts = (events: readonly FixtureEvent[]) => {
    try { projectEvents(raw(events)); } catch (error) { return /^Conflicting /.test((error as Error).message); }
    return false;
  };
  const seeded = (state: number) => (limit: number) => (state = (state * 48271) % 2147483647) % limit;

  /** Seeded worlds, checked against the projection on every pair of events. */
  test("random identity contradictions withhold exactly the entangled records", () => {
    const below = seeded(40);
    let contradicted = 0;
    for (let round = 0; round < 60; round++) {
      const events = Array.from({ length: 4 + below(6) }, (_, at) => {
        const own = below(4);
        const project = { projectId: "project-" + own, mint: wallet(40 + (below(9) === 0 ? below(4) : own)) };
        const who = [ALICE, BOB, CAROL][below(3)]!;
        const kind = below(5);
        return fixture(at + 1, kind === 0 ? launch(who) : kind === 1 ? migration(who, wallet(50 + below(2))) : trade(who), project);
      });
      const store = new WalletTrackingStore({ enabled: true });
      const withheld = new Set(read(store, events).conflicts.map(conflict => conflict.eventId));
      const entangled = new Set(events.flatMap(a => events.filter(b => a !== b && conflicts([a, b])).map(() => a.id)));
      if (entangled.size > 0) contradicted++;
      const claim = (event: FixtureEvent) => event.payload.type === "migration" ? event.projectId : event.id;
      const doubted = new Set(events.filter(event => entangled.has(event.id)).map(claim));
      // Migrations of one project are one claim, so one contradiction withholds all of them.
      for (const event of events) assert.equal(withheld.has(event.id), doubted.has(claim(event)), `round ${round}: ${event.id}`);
      assert.equal(conflicts(events.filter(event => !withheld.has(event.id))), false);
    }
    assert.ok(contradicted > 20 && contradicted < 60, String(contradicted));
  });

  /** One project in two snapshots. A decoded account states only its own part of the route. */
  test("random second snapshots lose only what is refuted or stays unsettled", () => {
    const below = seeded(41);
    const accounts = [101, 107].map(slot => replayFixture().find(event => event.slot === slot)!);
    const [curve, pool] = accounts.map(({ payload }) => payload.type === "account" ? payload.address : "") as [string, string];
    // The same pool with another quote mint, at byte 75 of its account.
    const paired = accounts.map(event => event.payload.type !== "account" || event.slot !== 107 ? event : { ...event,
      payload: { ...event.payload, dataHex: event.payload.dataHex.slice(0, 150) + "33".repeat(32) + event.payload.dataHex.slice(214) } })[1]!;
    assert.ok(conflicts([accounts[1]!, { ...paired, signature: "synthetic-w40-paired", id: "synthetic-w40-paired:0" }]));
    const pump = { projectId: accounts[0]!.projectId, mint: accounts[0]!.mint };
    // The same curve address under another program, with this project's mint in the account.
    const meteora = replayFixture().find(event => event.slot === 201)!;
    const hex = (address: string) => Buffer.from(new PublicKey(address).toBytes()).toString("hex");
    const foreign = meteora.payload.type !== "account" ? meteora : { ...meteora, ...pump,
      payload: { ...meteora.payload, address: curve, dataHex: meteora.payload.dataHex.replace(hex(meteora.mint), hex(pump.mint)) } };
    assert.ok(conflicts([accounts[0]!, foreign]));
    const claim = (event: FixtureEvent) => event.payload.type === "launch" ? "launch" : "route";
    let rescued = 0, unsettled = 0;
    for (let round = 0; round < 400; round++) {
      const events = Array.from({ length: 4 + below(5) }, (_, at) => {
        const who = [ALICE, BOB, CAROL][below(3)]!, kind = below(4);
        if (kind === 0) return fixture(at + 1, launch(below(3) === 0 ? who : ALICE), { ...pump, blockTime: epoch });
        if (kind === 1) return { ...[...accounts, paired, foreign][below(4)]!, signature: "synthetic-w40-account-" + at, id: "synthetic-w40-account-" + at + ":0", slot: at + 1 };
        return fixture(at + 1, migration(who, below(4) === 0 ? wallet(33) : curve), { ...pump, pool: below(4) === 0 ? wallet(34) : pool });
      });
      const store = new WalletTrackingStore({ enabled: true });
      const early = events.filter((_, at) => (at + round) % 3 === 0);
      const refused = new Set(read(store, early).conflicts.map(conflict => conflict.eventId.split(":")[0]));
      const known = early.filter(event => !refused.has(event.signature));
      const incoming = events.filter(event => !known.includes(event));
      const refuted = incoming.filter(event => known.some(other => conflicts([other, event])));
      const open = incoming.filter(event => !refuted.includes(event));
      const doubted = new Set(open.filter(a => open.some(b => a !== b && conflicts([a, b]))).map(claim));
      const lost = [...refuted, ...open.filter(event => doubted.has(claim(event)))].map(event => event.signature).sort();
      assert.deepEqual(read(store, events).conflicts.map(conflict => conflict.eventId.split(":")[0]).sort(), lost, `round ${round}`);
      if (open.some(event => !doubted.has(claim(event)) && refuted.some(other => claim(other) === claim(event)))) rescued++;
      if (doubted.size > 0 && refuted.length > 0) unsettled++;
    }
    assert.ok(rescued > 60 && unsettled > 20, `${rescued} ${unsettled}`);
  });

  test("attribution read from one event equals the projection's", () => {
    const events = [...replayFixture(), fixture(900, trade(), THREE), fixture(901, trade("not-a-wallet"), THREE), fixture(902, launch(ALICE), THREE),
      fixture(903, migration(BOB), { ...THREE }), fixture(904, trade(CAROL), { ...THREE, programId: "unqualified-program" })];
    const named: Record<string, string> = {};
    // As before this change: the projection of the finalized events that the registry admits.
    const registry = createProgramRegistry();
    const admitted = events.filter(event => event.commitment === "finalized" && decodePipelineEvent("w40", event, registry).status === "decoded");
    assert.ok(admitted.length < events.length);
    for (const { finalized } of projectEvents(raw(admitted)).projects.values()) {
      for (const { evidence, value } of finalized.tradeHistory.status === "observed" ? finalized.tradeHistory.value : []) {
        if (value.trader !== undefined) named[evidence.id] = value.trader;
      }
      for (const { evidence, value } of finalized.migrationObservations) if ("actorAddress" in value) named[evidence.id] = value.actorAddress!;
    }
    const store = new WalletTrackingStore({ enabled: true });
    const traders = [...new Set(Object.values(named))].filter(address => address !== "not-a-wallet");
    const ids = traders.map(address => track(store, "alice", address).id);
    assert.deepEqual(read(store, events).conflicts, []);
    const shown: Record<string, string> = {};
    for (const id of ids) for (const item of store.activity("alice", id)!.items) {
      if (item.category !== "launch") shown[item.provenance.eventId] = item.address;
    }
    delete named[events.find(event => event.slot === 901)!.id];
    assert.deepEqual(shown, named);
    assert.ok(events.some(event => event.payload.type === "pump-trade" && shown[event.id] !== undefined));
  });

  test("a long list of contradictions is cut and says so", () => {
    const events = Array.from({ length: 201 }, (_, at) => fixture(at + 1, trade(ALICE)))
      .flatMap(event => [event, { ...event, payload: trade(ALICE, "sell") }]);
    const { store, pageOf } = world();
    const report = read(store, events);
    const sorted = [...new Set(events.map(event => event.id))].sort();
    for (const { conflicts, conflictsTruncated } of [report, pageOf("alice"), walletActivityFeed(store, "alice", raw(events)),
      walletActivityFeed(store, "alice", raw([]))]) {
      assert.deepEqual([conflicts.map(conflict => conflict.eventId), conflictsTruncated], [sorted.slice(0, 200), true]);
    }
    assert.equal(read(store, events.slice(2)).conflictsTruncated, false);
  });

  test("malformed input still fails whole and changes no view", () => {
    const event = fixture(2, trade(ALICE));
    const contradiction = [event, { ...event, payload: trade(BOB) }];
    const { store, pageOf } = world([fixture(1, trade(ALICE)), event]);
    const before = pageOf("alice");
    for (const events of [
      null, [null], [...contradiction, { ...event, synthetic: false }], [...contradiction, { ...event, commitment: "confirmed", slot: -1.5 }],
      [...contradiction, { ...event, payload: { type: "trade", baseSize: 1, quoteSize: 1n } }],
    ]) assert.throws(() => store.refresh(raw(events)));
    assert.throws(() => store.refresh({ ...raw(contradiction), synthetic: false } as never));
    const small = new WalletTrackingStore({ enabled: true, maxEntries: 2 });
    assert.throws(() => read(small, [...contradiction, event]), /capacity/);
    assert.deepEqual(pageOf("alice"), before);
  });

  test("the source is not changed, and every report is labelled synthetic", () => {
    const event = fixture(2, trade(ALICE));
    const events = [event, { ...event, payload: trade(BOB) }, fixture(3, launch(ALICE), TWO), fixture(4, launch(BOB), TWO)];
    const copy = structuredClone(events);
    const freeze = (value: object): void => { for (const inner of Object.values(value)) if (inner && typeof inner === "object") freeze(inner); Object.freeze(value); };
    freeze(events);
    const { store, pageOf } = world();
    const report = read(store, events);
    const feed = walletActivityFeed(store, "alice", raw(events));
    assert.deepEqual(events, copy);
    assert.deepEqual([report.conflicts.length, pageOf("alice").conflicts.length, feed.conflicts.length], [3, 2, 1]);
    for (const labelled of [report, ...report.conflicts, pageOf("alice"), ...pageOf("alice").conflicts, feed, ...feed.conflicts]) {
      assert.equal(labelled.synthetic, true);
    }
  });
});

describe("a withheld record raises no activity alert", () => {
  test("a delivered notice closes while its record is contradicted, without a new one", () => {
    const event = fixture(5, trade(ALICE));
    const { store, ids, pageOf } = world([event]);
    const [own, bobs] = ids as [string, string];
    const activityId = pageOf("alice").items[0]!.id;
    const notice = walletActivityNotificationEvent(store, "alice", own, activityId)!;
    const access = walletActivityNotificationAccess(store)!;
    const allowed = () => access.allows("alice", own, notice.observedAt, notice.eventId);
    const held = () => summarizeWalletTrackingSnapshot(store, "alice", raw([event]), { notices: [notice] }).notices;
    assert.deepEqual([allowed(), held().allowed.length, held().withheld], [true, 1, 0]);
    for (const events of [[event, { ...event, payload: trade(BOB) }], [{ ...event, payload: trade(BOB) }],
      [event, { ...event, blockTime: epoch + 6 }], [{ ...event, payload: trade(ALICE, "sell") }],
      [{ ...event, payload: { ...trade(ALICE), baseSize: 18n } as FixturePayload }]]) {
      read(store, events);
      assert.equal(walletActivityNotificationEvent(store, "alice", own, activityId), null);
      assert.equal(walletActivityNotificationEvent(store, "bob", bobs, activityId), null);
      assert.deepEqual([allowed(), held().allowed, held().withheld], [false, [], 1]);
      // Whoever follows the wallet from now on must not get the old record as news later.
      const late = track(store, "dave", ALICE, epoch + 1);
      read(store, [event]);
      assert.equal(walletActivityNotificationEvent(store, "dave", late.id, activityId), null);
      assert.ok(store.remove("dave", late.id));
      assert.deepEqual([allowed(), held().allowed.length], [true, 1]);
    }
  });

  test("an identity contradiction withholds the notice of both sides only", () => {
    const events = [fixture(5, launch(ALICE)), fixture(6, launch(BOB)), fixture(7, trade(CAROL))];
    const { store, ids } = world(events);
    const clean = world([events[0]!]).pageOf("alice").items[0]!.id;
    assert.equal(walletActivityNotificationEvent(store, "alice", ids[0]!, clean), null);
    const [kept] = store.activity("carol", ids[2]!)!.items;
    assert.equal(walletActivityNotificationEvent(store, "carol", ids[2]!, kept!.id)?.subjectId, ids[2]);
  });
});

describe("feed freshness tells stale, partial and current apart", () => {
  const events = [fixture(1, trade(ALICE)), fixture(2, trade(ALICE, "sell")), fixture(3, trade(BOB))];
  const newest = epoch + 2;
  const freshness = (store: WalletTrackingStore, source: readonly FixtureEvent[], asOf = newest + 10, maxAgeSeconds = 10,
    options: WalletActivityFeedOptions = {}) => walletActivityFeed(store, "alice", raw(source), { ...options, freshness: { asOf, maxAgeSeconds } }).freshness;

  test("the age limit is inclusive and a clock behind the feed proves nothing", () => {
    const { store } = world(events);
    assert.deepEqual(freshness(store, events), { level: "current", reasons: [], asOf: newest + 10, maxAgeSeconds: 10,
      newestTradeAt: newest, ageSeconds: 10 });
    for (const [asOf, limit, level, reasons, age] of [
      [newest + 11, 10, "stale", ["stale-feed"], 11], [newest + 1, 0, "stale", ["stale-feed"], 1],
      // The newest trade was first observed one second after its block.
      [newest, 10, "unknown", ["future-trade"], 0], [newest - 1, 10, "unknown", ["future-trade"], -1],
    ] as const) {
      const report = freshness(store, events, asOf, limit);
      assert.deepEqual([report.level, report.reasons, report.ageSeconds], [level, reasons, age], String(asOf));
    }
  });

  test("a gap or a withheld trade is partial, however fresh the newest trade is", () => {
    const gap = [events[0]!, events[1]!, fixture(5, trade(BOB))];
    assert.deepEqual([freshness(world(gap).store, gap).level, freshness(world(gap).store, gap).reasons], ["partial", ["slot-gaps"]]);
    const contested = fixture(3, trade(ALICE), { signature: "synthetic-w40-contested" });
    const withheld = [...events, contested, { ...contested, payload: trade(ALICE, "sell") }];
    const { store } = world(withheld);
    const report = freshness(store, withheld);
    assert.deepEqual([report.level, report.reasons, report.newestTradeAt], ["partial", ["conflicting-activity"], newest]);
    assert.deepEqual(freshness(store, withheld, newest + 99).reasons, ["conflicting-activity", "stale-feed"]);
    // The other person's feed holds the same snapshot and stays current.
    const bobs = walletActivityFeed(store, "bob", raw(withheld), { freshness: { asOf: newest + 10, maxAgeSeconds: 10 } });
    assert.deepEqual([bobs.freshness.level, bobs.conflicts], ["current", []]);
  });

  test("no window, no trade or no clock is unknown, never current", () => {
    const { store } = world();
    assert.deepEqual([freshness(store, []).level, freshness(store, []).reasons], ["unknown", ["coverage-unknown", "no-observed-trade"]]);
    const launches = [fixture(1, launch(ALICE))];
    assert.deepEqual(freshness(world(launches).store, launches).reasons, ["no-observed-trade"]);
    const report = walletActivityFeed(world(events).store, "alice", raw(events)).freshness;
    assert.deepEqual(report, { level: "unknown", reasons: ["clock-missing"], asOf: null, maxAgeSeconds: null, newestTradeAt: newest, ageSeconds: null });
  });

  test("the report is the same on every page and in the tracking snapshot", () => {
    const contested = fixture(3, trade(ALICE), { signature: "synthetic-w40-contested" });
    const source = [...events, contested, { ...contested, payload: trade(BOB) }];
    const { store } = world(source);
    const clock = { freshness: { asOf: newest + 10, maxAgeSeconds: 10 } };
    const first = walletActivityFeed(store, "alice", raw(source), { limit: 1, ...clock });
    const second = walletActivityFeed(store, "alice", raw(source), { limit: 1, cursor: first.nextCursor!, ...clock });
    assert.notDeepEqual(first.items, second.items);
    const snapshot = summarizeWalletTrackingSnapshot(store, "alice", raw(source), clock);
    for (const { freshness: report, conflicts, conflictsTruncated } of [second, snapshot]) {
      assert.deepEqual([report, conflicts, conflictsTruncated], [first.freshness, first.conflicts, false]);
    }
    assert.deepEqual([first.freshness.level, first.conflicts.length], ["partial", 1]);
  });

  test("an unreadable clock is refused before the source is read", () => {
    const { store } = world(events);
    let reads = 0;
    const source: EventSource = { synthetic: true, read: () => { reads++; return events; } };
    for (const clock of [null, 5, [], {}, { asOf: newest }, { maxAgeSeconds: 5 }, { asOf: Number.NaN, maxAgeSeconds: 5 },
      { asOf: newest + 0.5, maxAgeSeconds: 5 }, { asOf: -1, maxAgeSeconds: 5 }, { asOf: newest, maxAgeSeconds: Infinity },
      { asOf: String(newest), maxAgeSeconds: 5 }, { asOf: newest, maxAgeSeconds: 5, extra: 1 }, { asOf: 253402041600, maxAgeSeconds: 5 }]) {
      for (const run of [walletActivityFeed, summarizeWalletTrackingSnapshot]) {
        assert.throws(() => run(store, "alice", source, { freshness: clock as never }), badRequest, JSON.stringify(clock));
      }
    }
    assert.equal(reads, 0);
  });

  test("a source that contradicts a listed trade takes its evidence and its rating", () => {
    const { store, ids } = world(events);
    const other = [...events, { ...events[1]!, payload: trade(ALICE) }];
    const page = walletActivityFeed(store, "alice", raw(other), { freshness: { asOf: newest + 10, maxAgeSeconds: 10 } });
    assert.deepEqual(page.items.map(item => [item.provenance.slot, item.side, item.mint]), [[2, "unknown", "unknown"], [1, "buy", M1]]);
    assert.deepEqual(page.conflicts, [{ synthetic: true, eventId: events[1]!.id, kind: "trade", reason: "conflicting-copies",
      trackingId: ids[0], address: ALICE }]);
    assert.equal(page.freshness.level, "partial");
    // As in the store, an unqualified program names nobody.
    const foreign = fixture(9, trade(ALICE), { programId: "unqualified-program" });
    assert.deepEqual(walletActivityFeed(store, "alice", raw([...events, foreign, { ...foreign, slot: 8 }])).conflicts, []);
  });
});

describe("contradicted data never makes a complete portfolio", () => {
  const local = { synthetic: true, chain: "solana-localnet" } as const;
  const balance = (observedAt: number, amountBaseUnits: bigint | "unknown", extra: Partial<PortfolioBalanceObservation> = {}): PortfolioBalanceObservation =>
    ({ ...local, address: ALICE, mint: M1, decimals: 2, amountBaseUnits, observedAt, source: "balances", ...extra });
  const price = (observedAt: number, numerator: bigint, extra: object = {}): PortfolioPriceObservation =>
    ({ ...local, mint: M1, decimals: 2, quoteMint: QUOTE, quoteDecimals: 6, numerator, denominator: 1n, observedAt,
      source: "candles", candleClosed: true, ...extra }) as PortfolioPriceObservation;
  function setup(events: readonly FixtureEvent[] = [fixture(1, trade(ALICE))]) {
    const { store, ids } = world(events);
    const portfolio = new PortfolioStore({ tracking: store, quoteMint: QUOTE, quoteDecimals: 6, staleSeconds: 60 });
    const at = epoch + 100;
    const view = (now = at) => portfolio.view("alice", ids[0]!, now)!;
    return { store, portfolio, id: ids[0]!, at, view };
  }
  const brief = ({ freshness, conflicts, totalValueBaseUnits }: PortfolioView) =>
    [freshness.level, freshness.reasons, conflicts.map(conflict => conflict.fact), totalValueBaseUnits];
  const refuse = (run: () => void) => assert.throws(run, badRequest);

  test("known amounts at fresh prices are current, old ones are stale", () => {
    const { portfolio, at, view } = setup();
    assert.deepEqual(brief(view()), ["unknown", ["coverage-unknown"], [], "unknown"]);
    portfolio.observeBalance(balance(at, 700n));
    assert.deepEqual(brief(view()), ["partial", ["price-unknown"], [], "unknown"]);
    portfolio.observePrice(price(at, 3n));
    assert.deepEqual(brief(view()), ["current", [], [], "21"]);
    assert.deepEqual([view().coverage, view().freshness.asOf, view().freshness.maxAgeSeconds], ["partial", at, 60]);
    assert.deepEqual(brief(view(at + 60)), ["current", [], [], "21"]);
    assert.deepEqual(brief(view(at + 61)), ["stale", ["stale-amount", "stale-price"], [], "unknown"]);
    portfolio.observePrice(price(at + 61, 4n));
    assert.deepEqual(brief(view(at + 61)), ["stale", ["stale-amount"], [], "unknown"]);
    portfolio.observeBalance(balance(at + 61, "unknown"));
    assert.deepEqual(brief(view(at + 61)), ["partial", ["amount-unknown"], [], "unknown"]);
  });

  test("two amounts for one time show neither, whichever arrived first", () => {
    for (const [first, second] of [[700n, 900n], [900n, 700n], [700n, "unknown"], ["unknown", 700n]] as const) {
      const { portfolio, at, view } = setup();
      portfolio.observePrice(price(at, 3n));
      portfolio.observeBalance(balance(at, first));
      refuse(() => portfolio.observeBalance(balance(at, second)));
      assert.deepEqual(brief(view()), ["partial", ["conflicting-observations", "amount-unknown"], ["amount"], "unknown"]);
      assert.deepEqual(view().holdings.map(({ amountBaseUnits, valueBaseUnits }) => [amountBaseUnits, valueBaseUnits]), [["unknown", "unknown"]]);
      assert.deepEqual(view().conflicts, [{ synthetic: true, mint: M1, fact: "amount" }]);
      // Nothing was contradicted before that time, and a later balance settles the matter.
      assert.equal(view(at - 1).conflicts.length, 0);
      portfolio.observeBalance(balance(at - 5, 600n));
      assert.deepEqual([view(at - 1).conflicts, view(at - 1).holdings[0]!.amountBaseUnits], [[], "600"]);
      portfolio.observeBalance(balance(at + 1, 500n));
      assert.deepEqual(brief(view(at + 1)), ["current", [], [], "15"]);
    }
  });

  test("a transfer cannot extend a contradicted amount", () => {
    const { portfolio, at, view } = setup();
    const { amountBaseUnits: _amount, ...holding } = balance(at + 5, 1n);
    portfolio.observePrice(price(at, 3n));
    portfolio.observeBalance(balance(at, 700n));
    portfolio.observeTransfer({ ...holding, from: at, deltaBaseUnits: 100n, complete: true });
    assert.equal(view(at + 5).totalValueBaseUnits, "24");
    refuse(() => portfolio.observeBalance(balance(at, 900n)));
    assert.deepEqual(brief(view(at + 5)), ["partial", ["conflicting-observations", "amount-unknown"], ["amount"], "unknown"]);
  });

  test("a contradicted price or precision hides the value only", () => {
    const { portfolio, at, view } = setup();
    portfolio.observeBalance(balance(at, 700n));
    portfolio.observePrice(price(at, 3n));
    refuse(() => portfolio.observePrice(price(at, 4n)));
    assert.deepEqual(brief(view()), ["partial", ["conflicting-observations", "price-unknown"], ["price"], "unknown"]);
    assert.equal(view().holdings[0]!.price, "unknown");
    assert.equal(view().holdings[0]!.amountBaseUnits, "700");
    portfolio.observePrice(price(at + 1, 5n));
    assert.deepEqual(brief(view(at + 1)), ["current", [], [], "35"]);
    refuse(() => portfolio.observeBalance(balance(at + 2, 800n, { decimals: 3 })));
    const contested = view(at + 2);
    assert.deepEqual(brief(contested), ["partial", ["conflicting-observations", "price-unknown"], ["decimals"], "unknown"]);
    assert.deepEqual([contested.holdings[0]!.decimals, contested.holdings[0]!.amountBaseUnits], ["unknown", "700"]);
    portfolio.observeBalance(balance(at + 3, 800n));
    assert.deepEqual(brief(view(at + 3)), ["current", [], [], "40"]);
    // A refused precision that also claims another amount for a known time contests both.
    refuse(() => portfolio.observeBalance(balance(at + 3, 900n, { decimals: 3 })));
    assert.deepEqual([view(at + 3).conflicts.map(conflict => conflict.fact), view(at + 3).holdings[0]!.amountBaseUnits],
      [["amount", "decimals"], "unknown"]);
  });

  test("two sources that agree withhold nothing", () => {
    const { portfolio, at, view } = setup();
    portfolio.observeBalance(balance(at, 700n));
    portfolio.observePrice(price(at, 3n));
    refuse(() => portfolio.observeBalance(balance(at, 700n, { source: "second" })));
    refuse(() => portfolio.observePrice(price(at, 3n, { source: "second" })));
    assert.deepEqual(brief(view()), ["current", [], [], "21"]);
  });

  test("one mint's contradiction leaves the other holding, but not the rating", () => {
    const { portfolio, at, view } = setup();
    for (const mint of [M1, M2]) {
      portfolio.observeBalance(balance(at, 700n, { mint }));
      portfolio.observePrice(price(at, 3n, { mint }));
    }
    refuse(() => portfolio.observeBalance(balance(at, 1n)));
    const seen = view();
    assert.deepEqual([seen.totalValueBaseUnits, seen.excludedCount, seen.freshness.level], ["21", 1, "partial"]);
    assert.deepEqual(seen.conflicts.map(conflict => conflict.mint), [M1]);
  });

  test("a withheld activity record lowers the portfolio of each wallet that it names", () => {
    const event = fixture(1, trade(ALICE));
    const { store, portfolio, at, view } = setup([event]);
    portfolio.observeBalance(balance(at, 700n));
    portfolio.observePrice(price(at, 3n));
    read(store, [event, { ...event, payload: trade(BOB) }]);
    assert.deepEqual(brief(view()), ["partial", ["conflicting-activity"], [], "21"]);
    read(store, [event, fixture(2, trade(BOB)), { ...fixture(2, trade(BOB)), payload: trade(CAROL) }]);
    assert.deepEqual(brief(view()), ["current", [], [], "21"]);
  });

  test("a recorded close keeps its shape and withholds the same facts", () => {
    const { portfolio, id, at, view } = setup();
    portfolio.observeBalance(balance(at, 700n));
    refuse(() => portfolio.observeBalance(balance(at, 1n)));
    portfolio.observePrice(price(at, 3n));
    const close = (closedAt: number) => portfolio.recordClose("alice", id, { ...local, mint: M1, source: "candles",
      quoteMint: QUOTE, quoteDecimals: 6, closedAt })!;
    const recorded = close(at);
    const { freshness, conflicts: _conflicts, ...plain } = view();
    assert.deepEqual(recorded, plain);
    assert.deepEqual(portfolio.history("alice", id), [recorded]);
    assert.equal(recorded.totalValueBaseUnits, "unknown");
    assert.equal(portfolioFreshness(recorded, 60).level, "partial");
    assert.deepEqual([freshness.level, freshness.reasons[0]], ["partial", "conflicting-observations"]);
    assert.ok(Object.isFrozen(view()) && Object.isFrozen(freshness) && Object.isFrozen(freshness.reasons));
    for (const limit of [-1, 0.5, Number.NaN, Infinity]) assert.throws(() => portfolioFreshness(recorded, limit), badRequest);
  });

  test("each reason has one level, and only withheld or missing data is partial", () => {
    assert.deepEqual(Object.entries(WALLET_FEED_FRESHNESS_REASONS), [["coverage-unknown", "unknown"], ["conflicting-activity", "partial"],
      ["slot-gaps", "partial"], ["no-observed-trade", "unknown"], ["clock-missing", "unknown"], ["future-trade", "unknown"], ["stale-feed", "stale"]]);
    assert.deepEqual(Object.entries(PORTFOLIO_FRESHNESS_REASONS), [["coverage-unknown", "unknown"], ["conflicting-observations", "partial"],
      ["conflicting-activity", "partial"], ["amount-unknown", "partial"], ["price-unknown", "partial"], ["stale-amount", "stale"], ["stale-price", "stale"]]);
    assert.ok(Object.isFrozen(WALLET_FEED_FRESHNESS_REASONS) && Object.isFrozen(PORTFOLIO_FRESHNESS_REASONS));
  });
});
