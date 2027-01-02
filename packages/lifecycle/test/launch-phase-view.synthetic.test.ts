/**
 * One phase and one market for a launch. Offline and synthetic.
 *
 * Every status comes from the lifecycle itself, so both modules are tested as a host uses them. The expected
 * answers are written by hand or come from the small model near the end, never from the view.
 * The program ids are Raydium's public devnet deployment. Every other address and signature is made up.
 */
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { InMemoryEventLog, LAUNCH_READING_MAX_AGE_MS, createLaunchGraduationLifecycle, viewLaunchPhase } from "../src/index.js";
import type {
  AdmittedLaunchVenue, LaunchChainEvent, LaunchChainEventKind, LaunchChainEventOf, LaunchCurveReading, LaunchNetwork, LaunchPhaseView,
  LaunchPoolReading, LaunchReadingVerdict, LaunchTradingStatus, LifecycleEventLog, LifecycleEventType, LoggedLifecycleEvent,
} from "../src/index.js";
import { SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

const LAUNCH = "synthetic-launch";
const RAYDIUM: AdmittedLaunchVenue = {
  curveVenue: "raydium-launchlab", curveProgramId: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
  successorVenue: "raydium-cpmm", successorProgramId: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
};
const padded = (name: string, length: number) => (name + "1".repeat(length)).slice(0, length);
const MINT = padded("Mint", 43), QUOTE = padded("Quote", 43), STRANGER = padded("Stranger", 43);
const CURVE = { programId: RAYDIUM.curveProgramId, address: padded("Curve", 43) };
const SUCCESSOR = { programId: RAYDIUM.successorProgramId, address: padded("Successor", 43) };

// The events were read ten minutes before the view. What they recorded does not expire.
const NOW = Date.parse(SYNTHETIC_TIME) + 600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const DAY = 86_400_000;

const BASE = {
  launchId: LAUNCH, stepId: "synthetic-step", network: "devnet", commitment: "finalized", observedAt: SYNTHETIC_TIME,
  source: "synthetic-devnet", synthetic: true,
} as const;
const sent = (name: string) => ({ signature: padded(name, 87), succeeded: true, mint: MINT });
const EVENTS: { readonly [K in Exclude<LaunchChainEventKind, "pool-trade">]: LaunchChainEventOf<K> } = {
  "created": { ...BASE, kind: "created", slot: 100, ...sent("Create"), quoteMint: QUOTE, curve: CURVE },
  "curve-trade": { ...BASE, kind: "curve-trade", slot: 110, ...sent("Trade"), curve: CURVE },
  "curve-completed": { ...BASE, kind: "curve-completed", slot: 200, ...sent("Compete"), curve: CURVE },
  "migration": { ...BASE, kind: "migration", slot: 210, ...sent("Migrate"), quoteMint: QUOTE, curve: CURVE, successor: SUCCESSOR },
  "successor-pool": { ...BASE, kind: "successor-pool", slot: 215, pool: SUCCESSOR, mints: [QUOTE, MINT], swapsEnabled: true },
};
type Kind = keyof typeof EVENTS;
const ROUTE = ["created", "curve-trade", "curve-completed", "migration", "successor-pool"] as const satisfies readonly Kind[];

/** The status after these events, each of which must be recorded. `patch` is set on every event. */
function statusAfter(kinds: readonly Kind[], patch: object = {}, log: LifecycleEventLog = new InMemoryEventLog(() => SYNTHETIC_TIME)) {
  const lifecycle = createLaunchGraduationLifecycle({ log, network: "devnet", venues: [RAYDIUM] });
  for (const kind of kinds) {
    assert.equal(lifecycle.record({ ...EVENTS[kind], ...patch } as LaunchChainEvent).outcome, "recorded", kind);
  }
  return lifecycle.status(LAUNCH);
}
const upTo = (last: Kind) => statusAfter(ROUTE.slice(0, ROUTE.indexOf(last) + 1));

/** A current reading of an open curve at half its target. */
const OPEN_CURVE: LaunchCurveReading = {
  network: "devnet", mint: MINT, curve: CURVE, slot: 300, commitment: "finalized", observedAt: ago(10_000), synthetic: true,
  raised: 40n, target: 80n, open: true,
};
/** A current reading of the pool with swaps on. It is the lifecycle's own event, passed on as it is. */
const OPEN_POOL: LaunchPoolReading = { ...EVENTS["successor-pool"], slot: 320, observedAt: ago(5_000) };
const curveOf = (patch: object) => ({ ...OPEN_CURVE, ...patch }) as LaunchCurveReading;
const poolOf = (patch: object) => ({ ...OPEN_POOL, ...patch }) as LaunchPoolReading;

function view(status: LaunchTradingStatus, readings: { curve?: LaunchCurveReading | null; pool?: LaunchPoolReading | null } = {}, atMs = NOW) {
  return viewLaunchPhase({ status, curve: null, pool: null, ...readings, atMs });
}
/** What a page decides on. */
const brief = ({ phase, market, slot }: LaunchPhaseView) =>
  phase + ", " + (market === null ? "no market" : market.kind + " " + market.address + " at " + market.slot) + ", " + slot;
const ON_CURVE = "on-curve, curve " + CURVE.address + " at 300, 300";
const IN_POOL = "graduated, pool " + SUCCESSOR.address + " at 320, 215";

function hostEvent(type: LifecycleEventType, stage?: string) {
  const event = syntheticEvent(type, "synthetic-host-" + type);
  const { evidence } = event.step.actualStage as { evidence: object };
  const actualStage = stage === undefined ? { status: "unknown" } : { status: "observed", value: stage, evidence };
  return { ...event, step: { ...event.step, actualStage } } as typeof event;
}
/** The status of a launch that got as far as `kinds` before the host recorded `type`. */
function hostStatus(kinds: readonly Kind[], type: LifecycleEventType, stage?: string) {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  statusAfter(kinds, {}, log);
  log.append(hostEvent(type, stage));
  return statusAfter([], {}, log);
}
/** The status that a follower reads from exactly these records. */
function statusOf(records: readonly LoggedLifecycleEvent[], network: LaunchNetwork = "devnet") {
  const log: LifecycleEventLog = { replay: () => structuredClone(records), append: () => assert.fail("the view writes nothing") };
  return createLaunchGraduationLifecycle({ log, network, venues: [RAYDIUM] }).status(LAUNCH);
}
function recordsAfter(kinds: readonly Kind[]) {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  statusAfter(kinds, {}, log);
  return log.replay();
}

// ---------------------------------------------------------------------------------------------------------
// The phases

test("each lifecycle scenario gives one phase, with and without current readings", () => {
  const graduated = recordsAfter(ROUTE);
  const failed = [...recordsAfter(["created", "curve-trade"])];
  failed.push({ ...failed[0]!, id: "synthetic-wrong-id" });
  type Scenario = readonly [name: string, status: LaunchTradingStatus, without: string, withReadings: string];
  const nothing = "unknown, no market, null", review = "review, no market, null";
  const scenarios: readonly Scenario[] = [
    ["no record", statusAfter([]), nothing, nothing],
    ["validated by the host", hostStatus([], "validation-recorded", "validated"), nothing, nothing],
    ["created", upTo("created"), nothing, ON_CURVE],
    ["traded", upTo("curve-trade"), nothing, ON_CURVE],
    ["completed", upTo("curve-completed"), "curve-complete, no market, 200", "curve-complete, no market, 200"],
    ["migrated", upTo("migration"), "migrating, no market, 210", "migrating, no market, 210"],
    ["migrated without a seen completion", statusAfter(["created", "migration"]), "migrating, no market, 210", "migrating, no market, 210"],
    // The log stands at "graduation-pending", and its evidence names the migration already, in full.
    ["migration half written", statusOf(recordsAfter(["created", "migration"]).slice(0, 5)), "migrating, no market, 210", "migrating, no market, 210"],
    ["graduated", upTo("successor-pool"), "graduated, no market, 215", IN_POOL],
    ["incomplete", hostStatus(["created", "curve-trade"], "incomplete-recorded"), review, review],
    ["awaiting reconciliation", hostStatus(["created", "curve-trade"], "reconciliation-required"), review, review],
    ["failed", hostStatus(["created", "curve-trade"], "failure-recorded"), review, review],
    ["abandoned", hostStatus(["created", "curve-trade"], "creator-departure-recorded"), review, review],
    ["failed while it migrated", hostStatus(ROUTE.slice(0, 4), "failure-recorded"), review, review],
    ["disputed after the graduation", statusOf([...graduated, graduated[6]!]), nothing, nothing],
    ["a damaged record", statusOf(failed), nothing, nothing],
    ["the log of another network", statusOf(graduated, "localnet"), nothing, nothing],
    ["a graduation without chain facts", hostStatus(ROUTE.slice(0, 4), "graduation-observed", "graduated"), nothing, nothing],
  ];
  for (const [name, status, without, withReadings] of scenarios) {
    assert.equal(brief(view(status)), without, name);
    assert.equal(brief(view(status, { curve: OPEN_CURVE, pool: OPEN_POOL })), withReadings, name);
  }
});

test("a disputed log that also reports a failure is unknown, not a review", () => {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  statusAfter(["created", "curve-trade"], {}, log);
  log.append(hostEvent("failure-recorded"));
  const records = log.replay();
  assert.equal(view(statusOf(records)).phase, "review");
  const disputed = view(statusOf([...records, records[0]!]), { curve: OPEN_CURVE });
  assert.deepEqual([disputed.phase, disputed.market], ["unknown", null]);
  assert.match(disputed.reason, /^the lifecycle log is disputed for this launch: ./);
});

test("the view names the launch, the evidence of its market and what became of each reading", () => {
  const facts = { launchId: LAUNCH, network: "devnet", mint: MINT, synthetic: true };
  assert.deepEqual(view(upTo("curve-trade"), { curve: OPEN_CURVE, pool: OPEN_POOL }), {
    ...facts, phase: "on-curve", slot: 300, reason: "the curve is open below its target at slot 300",
    market: { kind: "curve", ...CURVE, slot: 300, observedAt: ago(10_000) },
    // No migration is recorded, so nothing says that this pool belongs to the launch.
    readings: { curve: "current", pool: "unrecorded" },
  });
  assert.deepEqual(view(upTo("successor-pool"), { pool: OPEN_POOL }), {
    ...facts, phase: "graduated", slot: 215, reason: "the pool accepts swaps at slot 320",
    market: { kind: "pool", ...SUCCESSOR, slot: 320, observedAt: ago(5_000) },
    readings: { curve: "absent", pool: "current" },
  });
  assert.deepEqual(view(upTo("migration"), { pool: OPEN_POOL }), {
    ...facts, phase: "migrating", slot: 210, reason: "the curve has migrated, and its pool is not recorded",
    // An open pool is not enough. The lifecycle has to record it first.
    market: null, readings: { curve: "absent", pool: "current" },
  });
  assert.deepEqual(view(statusAfter([])), {
    launchId: LAUNCH, network: "devnet", mint: null, phase: "unknown", market: null, slot: null,
    reason: "no finalized creation of this launch is recorded", readings: { curve: "absent", pool: "absent" },
  });
});

// ---------------------------------------------------------------------------------------------------------
// The pool after the graduation

test("a pool paused after graduation keeps graduated and has no market", () => {
  const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
  const lifecycle = createLaunchGraduationLifecycle({ log, network: "devnet", venues: [RAYDIUM] });
  for (const kind of ROUTE) lifecycle.record(EVENTS[kind]);
  const paused = { ...EVENTS["successor-pool"], slot: 330, observedAt: ago(1_000), swapsEnabled: false };
  // The same reading goes to both. The lifecycle cannot record a pause, and its status never calls the pool open.
  const { status } = lifecycle.record(paused);
  assert.ok(status !== null);
  assert.equal(status.postGraduationTrading.status, "seen-open");
  const closed = view(status, { pool: paused });
  assert.equal(brief(closed), "graduated, no market, 215");
  assert.deepEqual([closed.reason, closed.readings.pool], ["the pool does not accept swaps at slot 330", "current"]);

  const silent = view(status, { pool: poolOf({ swapsEnabled: null }) });
  assert.equal(brief(silent), "graduated, no market, 215");
  assert.equal(silent.reason, "whether the pool accepts swaps is not known at slot 320");
  // Once the venue lifts the pause, the pool is a market again, as before.
  assert.equal(brief(view(status, { pool: OPEN_POOL })), IN_POOL);
});

test("an older, late or unfinalized pool reading opens nothing", () => {
  const status = upTo("successor-pool");
  const cases: readonly (readonly [patch: object, verdict: LaunchReadingVerdict])[] = [
    [{ slot: 215 }, "current"], [{ slot: 214 }, "before-record"], [{ slot: 210 }, "before-record"], [{ slot: 0 }, "before-record"],
    [{ observedAt: ago(0) }, "current"], [{ observedAt: ago(60_000) }, "current"], [{ observedAt: ago(60_001) }, "stale"],
    [{ observedAt: ago(DAY) }, "stale"], [{ observedAt: ago(-1) }, "age-unknown"], [{ observedAt: ago(-DAY) }, "age-unknown"],
    // The same instant as ago(60_000), written with an offset.
    [{ observedAt: "2026-01-01T02:09:00+02:00" }, "current"],
    [{ observedAt: "yesterday" }, "age-unknown"], [{ observedAt: undefined }, "age-unknown"], [{ observedAt: NOW }, "age-unknown"],
    [{ commitment: "confirmed" }, "not-finalized"], [{ commitment: "processed" }, "not-finalized"], [{ commitment: undefined }, "not-finalized"],
  ];
  assert.equal(LAUNCH_READING_MAX_AGE_MS, 60_000);
  for (const [patch, verdict] of cases) {
    const answer = view(status, { pool: poolOf(patch) });
    assert.equal(answer.readings.pool, verdict, JSON.stringify(patch));
    assert.equal(answer.phase, "graduated");
    assert.equal(answer.market !== null, verdict === "current", JSON.stringify(patch));
  }
  // The event that recorded the graduation is ten minutes old by now, so it opens nothing either.
  assert.equal(view(status, { pool: EVENTS["successor-pool"] }).readings.pool, "stale");
});

test("without a usable clock the recorded phases stand and nothing opens", () => {
  for (const atMs of [Number.NaN, Infinity, -Infinity, 0, String(NOW), BigInt(NOW), null, undefined]) {
    const answers = (["curve-trade", "curve-completed", "migration", "successor-pool"] as const).map(last => {
      const { phase, market } = viewLaunchPhase({ status: upTo(last), curve: OPEN_CURVE, pool: OPEN_POOL, atMs: atMs as number });
      return [phase, market];
    });
    assert.deepEqual(answers, [["unknown", null], ["curve-complete", null], ["migrating", null], ["graduated", null]], String(atMs));
  }
});

// ---------------------------------------------------------------------------------------------------------
// The curve

test("the curve completes at its target to the last unit", () => {
  const created = upTo("created");
  const top = 18_446_744_073_709_551_615n;
  const complete = "curve-complete, no market, 300", nothing = "unknown, no market, null";
  const cases: readonly (readonly [raised: bigint, target: bigint, open: boolean | null, expected: string])[] = [
    [0n, 1n, true, ON_CURVE], [79n, 80n, true, ON_CURVE], [80n, 80n, true, complete], [81n, 80n, true, complete],
    [top - 1n, top, true, ON_CURVE], [top, top, true, complete],
    // The venue's own flag cannot undo a reached target. Below the target only an open curve is a market.
    [80n, 80n, false, complete], [80n, 80n, null, complete], [79n, 80n, false, nothing], [0n, 80n, false, nothing], [79n, 80n, null, nothing],
  ];
  for (const [raised, target, open, expected] of cases) {
    assert.equal(brief(view(created, { curve: curveOf({ raised, target, open }) })), expected, [raised, target, open].join(" "));
  }
  assert.match(view(created, { curve: curveOf({ open: false }) }).reason, /closed below its target/);
  assert.match(view(created, { curve: curveOf({ open: null }) }).reason, /does not say whether the curve takes trades/);
});

test("a day-old curve reading is unknown, not on-curve", () => {
  const cases: readonly (readonly [patch: object, verdict: LaunchReadingVerdict])[] = [
    [{ observedAt: ago(DAY) }, "stale"], [{ observedAt: ago(DAY), raised: 80n }, "stale"], [{ observedAt: ago(60_001) }, "stale"],
    [{ observedAt: ago(-1) }, "age-unknown"], [{ commitment: "confirmed" }, "not-finalized"],
    [{ commitment: "processed", raised: 80n }, "not-finalized"],
    // Read just now from a node that lags behind slot 110.
    [{ slot: 109 }, "before-record"], [{ slot: 109, raised: 80n }, "before-record"],
  ];
  for (const [patch, verdict] of cases) {
    const answer = view(upTo("curve-trade"), { curve: curveOf(patch) });
    assert.deepEqual([answer.phase, answer.market, answer.slot, answer.readings.curve], ["unknown", null, null, verdict], Object.entries(patch).join(" "));
  }
  // A recorded trade neither keeps the curve open nor closes it.
  assert.equal(view(upTo("curve-trade"), { curve: curveOf({ observedAt: ago(DAY) }) }).reason,
    "the curve is not known to be open now: the reading is more than 60 seconds old");
  const oldest = curveOf({ observedAt: ago(60_000), slot: 110 });
  assert.equal(brief(view(upTo("curve-trade"), { curve: oldest })), "on-curve, curve " + CURVE.address + " at 110, 110");
  // Before the first trade, no slot below the creation counts.
  assert.deepEqual([99, 100].map(slot => view(upTo("created"), { curve: curveOf({ slot }) }).phase), ["unknown", "on-curve"]);
});

test("a curve reading that contradicts a recorded migration does not move the launch back", () => {
  const expected = {
    "curve-completed": "curve-complete, no market, 200", "migration": "migrating, no market, 210", "successor-pool": IN_POOL,
  } as const;
  for (const last of ["curve-completed", "migration", "successor-pool"] as const) {
    const status = upTo(last);
    const cases: readonly (readonly [patch: object, verdict: LaunchReadingVerdict])[] = [
      [{}, "contradicts-record"], [{ slot: 210 }, "contradicts-record"], [{ raised: 0n }, "contradicts-record"],
      [{ raised: 80n }, "contradicts-record"], [{ slot: 199 }, "before-record"],
      // What a venue leaves behind after the migration fits the record.
      [{ raised: 0n, open: false }, "current"], [{ raised: 80n, open: false }, "current"], [{ raised: 0n, open: null }, "current"],
    ];
    for (const [patch, verdict] of cases) {
      const answer = view(status, { curve: curveOf(patch), pool: OPEN_POOL });
      assert.equal(answer.readings.curve, verdict, last + " " + verdict);
      assert.equal(brief(answer), expected[last], last + " " + verdict);
    }
  }
  // The completion is recorded in slot 200 and the migration in slot 210.
  assert.equal(view(upTo("curve-completed"), { curve: curveOf({ slot: 205 }) }).readings.curve, "contradicts-record");
  assert.equal(view(upTo("migration"), { curve: curveOf({ slot: 205 }) }).readings.curve, "before-record");
});

// ---------------------------------------------------------------------------------------------------------
// Readings of something else

test("a reading of another network, mint or account is refused", () => {
  const curveCases: readonly (readonly [patch: object, verdict: LaunchReadingVerdict])[] = [
    [{ network: "localnet" }, "wrong-network"], [{ network: "mainnet" }, "wrong-network"], [{ network: undefined }, "wrong-network"],
    [{ mint: STRANGER }, "wrong-mint"], [{ mint: QUOTE }, "wrong-mint"], [{ mint: undefined }, "wrong-mint"],
    [{ curve: { ...CURVE, address: STRANGER } }, "wrong-account"], [{ curve: { ...CURVE, programId: STRANGER } }, "wrong-account"],
    [{ curve: SUCCESSOR }, "wrong-account"], [{ curve: {} }, "wrong-account"], [{ curve: null }, "wrong-account"],
    [{ curve: CURVE.address }, "wrong-account"],
    [{ synthetic: undefined }, "wrong-origin"],
    // The identity is named first, whatever else is wrong.
    [{ network: "mainnet", mint: STRANGER, observedAt: ago(DAY) }, "wrong-network"], [{ mint: STRANGER, commitment: "processed" }, "wrong-mint"],
  ];
  for (const [patch, verdict] of curveCases) {
    // At its target or below it: neither a phase nor a market comes from a refused reading.
    for (const raised of [40n, 80n]) {
      const answer = view(upTo("curve-trade"), { curve: curveOf({ ...patch, raised }) });
      assert.deepEqual([answer.readings.curve, answer.phase, answer.market], [verdict, "unknown", null], JSON.stringify(patch));
    }
  }
  const poolCases: readonly (readonly [patch: object, verdict: LaunchReadingVerdict])[] = [
    [{ network: "localnet" }, "wrong-network"], [{ network: "mainnet-beta" }, "wrong-network"],
    [{ mints: [QUOTE, STRANGER] }, "wrong-mint"], [{ mints: [STRANGER, MINT] }, "wrong-mint"], [{ mints: [MINT, MINT] }, "wrong-mint"],
    [{ mints: [MINT] }, "wrong-mint"], [{ mints: [MINT, QUOTE, STRANGER] }, "wrong-mint"],
    [{ mints: { 0: MINT, 1: QUOTE, length: 2 } }, "wrong-mint"], [{ mints: undefined }, "wrong-mint"],
    [{ pool: { ...SUCCESSOR, address: STRANGER } }, "wrong-account"], [{ pool: { ...SUCCESSOR, programId: STRANGER } }, "wrong-account"],
    [{ pool: CURVE }, "wrong-account"], [{ pool: undefined }, "wrong-account"], [{ synthetic: undefined }, "wrong-origin"],
  ];
  for (const [patch, verdict] of poolCases) {
    const answer = view(upTo("successor-pool"), { pool: poolOf(patch) });
    assert.deepEqual([answer.readings.pool, answer.phase, answer.market], [verdict, "graduated", null], JSON.stringify(patch));
  }
  // The order of the two mints is the pool's own.
  assert.equal(view(upTo("successor-pool"), { pool: poolOf({ mints: [MINT, QUOTE] }) }).market?.address, SUCCESSOR.address);
});

test("a synthetic reading never opens an observed launch", () => {
  const observed = statusAfter(ROUTE, { synthetic: undefined });
  const mixed = view(observed, { pool: OPEN_POOL });
  assert.deepEqual([mixed.readings.pool, mixed.market, "synthetic" in mixed], ["wrong-origin", null, false]);
  const clean = view(observed, { pool: poolOf({ synthetic: undefined }) });
  assert.deepEqual([clean.market?.kind, "synthetic" in clean], ["pool", false]);
});

// ---------------------------------------------------------------------------------------------------------
// Untrusted input

test("a malformed reading is named and decides nothing", () => {
  const u64 = 1n << 64n;
  const curves: readonly object[] = [
    { raised: -1n }, { raised: u64 }, { raised: 40 }, { raised: "40" }, { raised: undefined }, { raised: null },
    { target: 0n }, { target: -80n }, { target: u64 }, { target: 80 }, { target: undefined },
    { open: undefined }, { open: "true" }, { open: 1 }, { slot: -1 }, { slot: 1.5 }, { slot: 2 ** 53 }, { slot: "300" }, { slot: undefined },
  ];
  for (const patch of curves) {
    const answer = view(upTo("curve-trade"), { curve: curveOf(patch) });
    assert.deepEqual([answer.readings.curve, answer.phase, answer.market], ["malformed", "unknown", null], Object.entries(patch).join(" "));
  }
  for (const patch of [{ swapsEnabled: undefined }, { swapsEnabled: "true" }, { swapsEnabled: 1 }, { slot: "320" }, { slot: Number.NaN }]) {
    const answer = view(upTo("successor-pool"), { pool: poolOf(patch) });
    assert.deepEqual([answer.readings.pool, answer.phase, answer.market], ["malformed", "graduated", null], JSON.stringify(patch));
  }
  for (const reading of ["reading", 7, true, () => OPEN_POOL] as unknown[]) {
    const { readings } = view(upTo("successor-pool"), { curve: reading as LaunchCurveReading, pool: reading as LaunchPoolReading });
    assert.deepEqual(readings, { curve: "malformed", pool: "malformed" });
  }
  const { readings } = viewLaunchPhase({ status: upTo("migration"), atMs: NOW } as Parameters<typeof viewLaunchPhase>[0]);
  assert.deepEqual(readings, { curve: "absent", pool: "absent" });
});

test("each field is read once, and a reading that throws is not used", () => {
  const reads: string[] = [];
  /** Answers truthfully the first time only. A second read would see another value. */
  const shifting = <T extends object>(name: string, value: T): T => {
    const shifty = {};
    for (const [key, first] of Object.entries(value)) {
      let asked = 0;
      const get = () => { reads.push(name + "." + key); return asked++ === 0 ? first : STRANGER; };
      Object.defineProperty(shifty, key, { enumerable: true, get });
    }
    return shifty as T;
  };
  const answer = view(shifting("status", upTo("successor-pool")), {
    curve: shifting("curve", curveOf({ open: false })), pool: shifting("pool", OPEN_POOL),
  });
  assert.equal(brief(answer), IN_POOL);
  assert.deepEqual(answer.readings, { curve: "current", pool: "current" });
  assert.equal(new Set(reads).size, reads.length, "no field is read twice");
  assert.ok(reads.includes("pool.swapsEnabled") && reads.includes("status.migration") && reads.includes("curve.open"));

  const throwing = Object.defineProperty({ ...OPEN_POOL }, "slot", { enumerable: true, get: () => { throw new Error("synthetic-canary"); } });
  for (const pool of [throwing, new Proxy({ ...OPEN_POOL }, {}), Object.create(OPEN_POOL) as LaunchPoolReading]) {
    const refused = view(upTo("successor-pool"), { pool });
    assert.equal(brief(refused), "graduated, no market, 215");
    assert.ok(!JSON.stringify(refused).includes("canary"));
  }

  // The answer holds copies, and no field that the caller added.
  const status = structuredClone(upTo("successor-pool"));
  Object.assign(status.migration!.successor, { kind: "curve", note: "synthetic-canary" });
  const answered = view(status, { pool: poolOf({ pool: { ...SUCCESSOR, kind: "curve", note: "synthetic-canary" } }) });
  Object.assign(status.migration!.successor, { address: STRANGER });
  assert.deepEqual(answered.market, { kind: "pool", ...SUCCESSOR, slot: 320, observedAt: ago(5_000) });
});

test("a status that lacks a fact is unknown, not a launch without that fact", () => {
  const status = upTo("successor-pool");
  const readings = { curve: OPEN_CURVE, pool: OPEN_POOL };
  assert.deepEqual(view(JSON.parse(JSON.stringify(status)) as LaunchTradingStatus, readings), view(status, readings));

  const open = { ...status.postGraduationTrading, status: "open" }; // The word before this view existed.
  const patches: readonly object[] = [
    { migration: undefined }, { migration: null }, { migration: {} }, { migration: { ...status.migration, slot: "210" } },
    { migration: { ...status.migration, successor: { programId: SUCCESSOR.programId } } }, { migration: { ...status.migration, quoteMint: "" } },
    { mint: undefined }, { mint: 7 }, { curve: null }, { curve: { address: CURVE.address } }, { createdSlot: null }, { createdSlot: -1 },
    { curveTrading: undefined }, { curveTrading: { ...status.curveTrading, slot: null } }, { postGraduationTrading: open },
    { postGraduationTrading: { ...status.postGraduationTrading, status: "unknown", slot: null } },
    { state: "migrating" }, { state: "unknown" }, { state: undefined }, { state: "Graduated" },
    { network: "mainnet" }, { network: undefined }, { launchId: "" }, { launchId: undefined },
  ];
  for (const patch of patches) {
    const answer = view({ ...status, ...patch } as LaunchTradingStatus, readings);
    assert.deepEqual([answer.phase, answer.market, answer.reason], ["unknown", null, "the status of the launch is malformed"], JSON.stringify(patch));
    assert.deepEqual(answer.readings, { curve: "unrecorded", pool: "unrecorded" });
  }
  // On its curve a launch has the most to lose: each of these would otherwise still give it a market.
  const traded = upTo("curve-trade");
  assert.equal(view(traded, readings).phase, "on-curve");
  for (const patch of [
    { migration: undefined }, { state: undefined }, { state: "unknown" }, { state: "Failed" }, { state: "graduated" },
    { curveTrading: { ...traded.curveTrading, status: "unknown", slot: "110" } }, { postGraduationTrading: { ...traded.postGraduationTrading, slot: 215 } },
  ]) {
    assert.equal(brief(view({ ...traded, ...patch } as unknown as LaunchTradingStatus, readings)), "unknown, no market, null", JSON.stringify(patch));
  }
  for (const input of [null, undefined, "graduated", [], () => status]) {
    const answer = view(input as unknown as LaunchTradingStatus, readings);
    assert.deepEqual([answer.launchId, answer.network, answer.mint, answer.phase, answer.market], [null, null, null, "unknown", null]);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Any order, with noise

/** A reading and what it can decide by hand: an open pool or curve, a reached target, or nothing. */
const curveNoise = fc.constantFrom<readonly [LaunchCurveReading | null, "open" | "target" | null]>(
  [null, null], [OPEN_CURVE, "open"], [curveOf({ raised: 80n }), "target"], [curveOf({ raised: 80n, open: false }), "target"],
  [curveOf({ observedAt: ago(DAY) }), null], [curveOf({ slot: 99 }), null], [curveOf({ mint: STRANGER }), null],
  [curveOf({ network: "localnet" }), null], [curveOf({ commitment: "confirmed", raised: 80n }), null], [curveOf({ open: false }), null],
);
const poolNoise = fc.constantFrom<readonly [LaunchPoolReading | null, boolean]>(
  [null, false], [OPEN_POOL, true], [poolOf({ swapsEnabled: false }), false], [poolOf({ observedAt: ago(DAY) }), false],
  [poolOf({ slot: 209 }), false], [poolOf({ pool: { ...SUCCESSOR, address: STRANGER } }), false], [poolOf({ commitment: "processed" }), false],
);
/** Good events in any order, and others that must not count: unfinalized, failed or foreign ones. */
const delivery = fc.tuple(fc.constantFrom(...ROUTE), fc.constantFrom<object | null>(
  null, null, null, null, { commitment: "confirmed" }, { network: "mainnet" }, { succeeded: false, swapsEnabled: false },
), curveNoise, poolNoise);

test("over shuffled events and readings, graduated never reverts and phases follow a simple model", () => {
  const seen: Record<string, number> = {};
  fc.assert(fc.property(fc.array(delivery, { minLength: 5, maxLength: 24 }), deliveries => {
    const log = new InMemoryEventLog(() => SYNTHETIC_TIME);
    const lifecycle = createLaunchGraduationLifecycle({ log, network: "devnet", venues: [RAYDIUM] });
    let rank = 0; // The model: a creation first, then the furthest stage, and the pool only after the migration.
    let graduated = false;
    for (const [kind, spoiled, [curve, shows], [pool, swaps]] of deliveries) {
      const stage = ROUTE.indexOf(kind) + 1;
      if (spoiled === null && stage > rank && (stage === 1 || rank > 0) && (stage !== 5 || rank === 4)) rank = stage;
      const { status } = lifecycle.record({ ...EVENTS[kind], ...spoiled } as LaunchChainEvent);
      assert.ok(status !== null);

      const { phase, market } = view(status, { curve, pool });
      const byReading = shows === "open" ? "on-curve" : shows === "target" ? "curve-complete" : "unknown";
      assert.equal(phase, ["unknown", byReading, byReading, "curve-complete", "migrating", "graduated"][rank]);
      assert.equal(market?.kind ?? null, rank === 5 && swaps ? "pool" : phase === "on-curve" ? "curve" : null);
      if (graduated) assert.equal(phase, "graduated");
      graduated = phase === "graduated";
      const name = phase + (market === null ? "" : " with a market");
      seen[name] = (seen[name] ?? 0) + 1;
    }
  }), { seed: 20261231, numRuns: 200 });
  assert.deepEqual(Object.keys(seen).sort(), [
    "curve-complete", "graduated", "graduated with a market", "migrating", "on-curve with a market", "unknown",
  ]);
  assert.ok(Object.values(seen).every(count => count > 20), JSON.stringify(seen));
});
