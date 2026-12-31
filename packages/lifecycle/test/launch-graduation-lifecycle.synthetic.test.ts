/**
 * A launched token from its creation to trading on its successor pool. Offline and synthetic.
 *
 * Expected answers are written by hand or come from the small model near the end, never from the module.
 * The program ids are Raydium's public devnet deployment. Every other address and signature is made up.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import {
  FileEventLog, InMemoryEventLog, LifecycleLogError, canTransition, createLaunchGraduationLifecycle, explainTransition,
  lifecycleEventId, summarizeLifecycleTimeline,
} from "../src/index.js";
import type {
  AdmittedLaunchVenue, LaunchChainEvent, LaunchChainEventKind, LaunchChainEventOf, LaunchEventResult,
  LaunchGraduationLifecycle, LaunchNetwork, LaunchTradingStatus, LifecycleEvent, LifecycleEventLog, LifecycleEventType,
  LoggedLifecycleEvent,
} from "../src/index.js";
import { SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

const LAUNCH = "synthetic-launch";
const RAYDIUM: AdmittedLaunchVenue = {
  curveVenue: "raydium-launchlab", curveProgramId: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
  successorVenue: "raydium-cpmm", successorProgramId: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
};
const padded = (name: string, length: number) => (name + "1".repeat(length)).slice(0, length);
const account = (name: string) => padded(name, 43);
const signature = (name: string) => padded(name, 87);
/** One signature per slot. Base58 has no zero, and the "x" keeps a slot apart from the padding. */
const signatureAt = (name: string, slot: number) => signature(name + String(slot).replaceAll("0", "z") + "x");

const MINT = account("Mint"), QUOTE = account("Quote"), STRANGER = account("Stranger");
const CURVE = { programId: RAYDIUM.curveProgramId, address: account("Curve") };
const SUCCESSOR = { programId: RAYDIUM.successorProgramId, address: account("Successor") };

const BASE = {
  launchId: LAUNCH, stepId: "synthetic-step", network: "devnet", commitment: "finalized", observedAt: SYNTHETIC_TIME,
  source: "synthetic-devnet", synthetic: true,
} as const;
const EVENTS: { readonly [K in LaunchChainEventKind]: LaunchChainEventOf<K> } = {
  "created": { ...BASE, kind: "created", slot: 100, signature: signature("Create"), succeeded: true, mint: MINT, quoteMint: QUOTE, curve: CURVE },
  "curve-trade": { ...BASE, kind: "curve-trade", slot: 110, signature: signature("Trade"), succeeded: true, mint: MINT, curve: CURVE },
  "curve-completed": { ...BASE, kind: "curve-completed", slot: 200, signature: signature("Compete"), succeeded: true, mint: MINT, curve: CURVE },
  "migration": {
    ...BASE, kind: "migration", slot: 210, signature: signature("Migrate"), succeeded: true, mint: MINT, quoteMint: QUOTE,
    curve: CURVE, successor: SUCCESSOR,
  },
  // Token order is the pool's own: here the quote mint comes first.
  "successor-pool": { ...BASE, kind: "successor-pool", slot: 215, pool: SUCCESSOR, mints: [QUOTE, MINT], swapsEnabled: true },
  "pool-trade": { ...BASE, kind: "pool-trade", slot: 220, signature: signature("Swap"), succeeded: true, mint: MINT, pool: SUCCESSOR },
};
const ROUTE = ["created", "curve-trade", "curve-completed", "migration", "successor-pool"] as const;

function chain<K extends LaunchChainEventKind>(kind: K, patch: object = {}): LaunchChainEvent {
  return { ...EVENTS[kind], ...patch } as unknown as LaunchChainEvent;
}

const memory = (clock = () => SYNTHETIC_TIME) => new InMemoryEventLog(clock);
const follower = (log: LifecycleEventLog, network: LaunchNetwork = "devnet"): LaunchGraduationLifecycle =>
  createLaunchGraduationLifecycle({ log, network, venues: [RAYDIUM] });

/** A follower that has recorded the route up to and including `last`. */
function upTo(last: typeof ROUTE[number] | null, log: LifecycleEventLog = memory()) {
  const lifecycle = follower(log);
  for (const kind of last === null ? [] : ROUTE.slice(0, ROUTE.indexOf(last) + 1)) {
    assert.equal(lifecycle.record(chain(kind)).outcome, "recorded", kind);
  }
  return { log, lifecycle };
}

/** The parts of a status that a trading page decides on. */
function view(status: LaunchTradingStatus | null) {
  assert.ok(status !== null);
  const { state, venue, curveTrading: curve, postGraduationTrading: post } = status;
  return [
    state, venue.status === "observed" ? venue.value.phase + " " + venue.value.address : venue.status,
    curve.status + " " + curve.slot, post.status + " " + post.slot,
  ];
}
const NOTHING = ["unknown", "unavailable", "unknown null", "unknown null"];
const ON_CURVE = "curve " + CURVE.address;
const AT: Readonly<Record<typeof ROUTE[number], readonly string[]>> = {
  "created": ["published", ON_CURVE, "unknown null", "unopened null"],
  "curve-trade": ["curve-trading", ON_CURVE, "seen-open 110", "unopened null"],
  "curve-completed": ["graduation-pending", "unavailable", "closed 200", "unopened null"],
  "migration": ["migrating", "unavailable", "closed 200", "unknown null"],
  "successor-pool": ["graduated", "post-graduation " + SUCCESSOR.address, "closed 200", "seen-open 215"],
};
const codeOf = (result: LaunchEventResult) => result.outcome === "recorded" ? "recorded" : result.outcome + " " + result.code;
const typesOf = (log: LifecycleEventLog) => log.replay().map(entry => entry.event.type);

function sandbox(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bark-launch-graduation-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "nested", "events.jsonl");
}

// ---------------------------------------------------------------------------------------------------------
// The route

/** What packages/venues reports for a LaunchLab graduation, reduced to the fields that a host passes on. */
const LAUNCHLAB = {
  trade: { pool: CURVE.address, direction: "buy", poolStatus: 0 },
  lastTrade: { pool: CURVE.address, direction: "buy", poolStatus: 1 },
  migration: {
    state: "observed", programId: RAYDIUM.curveProgramId, successorProgramId: RAYDIUM.successorProgramId,
    signature: signature("Migrate"), slot: 210, poolId: SUCCESSOR.address,
  },
  successorPool: {
    state: "observed", address: SUCCESSOR.address, programId: RAYDIUM.successorProgramId, slot: 215,
    token0Mint: QUOTE, token1Mint: MINT, statusBits: 0,
  },
} as const;

function launchLabEvents(): LaunchChainEvent[] {
  const { trade, lastTrade, migration, successorPool: pool } = LAUNCHLAB;
  const traded = (event: { pool: string; poolStatus: 0 | 1 }, slot: number, name: string) => {
    const facts = { slot, signature: signature(name), curve: { programId: RAYDIUM.curveProgramId, address: event.pool } };
    return [chain("curve-trade", facts), ...(event.poolStatus === 1 ? [chain("curve-completed", facts)] : [])];
  };
  return [
    chain("created"), ...traded(trade, 110, "Trade"), ...traded(lastTrade, 200, "Compete"),
    chain("migration", {
      slot: migration.slot, signature: migration.signature,
      successor: { programId: migration.successorProgramId, address: migration.poolId },
    }),
    chain("successor-pool", {
      slot: pool.slot, pool: { programId: pool.programId, address: pool.address },
      mints: [pool.token0Mint, pool.token1Mint], swapsEnabled: (pool.statusBits & 4) === 0,
    }),
    chain("pool-trade"),
  ];
}

test("a launch moves from creation to trading after graduation, and a restart after each event changes nothing", t => {
  const path = sandbox(t);
  const open = () => new FileEventLog(path, () => SYNTHETIC_TIME);
  assert.deepEqual(view(follower(open()).status(LAUNCH)), NOTHING);

  const seen = launchLabEvents().map(event => {
    const result = follower(open()).record(event);
    assert.deepEqual(follower(open()).status(LAUNCH), result.status, event.kind);
    return [event.kind, codeOf(result), view(result.status)];
  });
  assert.deepEqual(seen, [
    ["created", "recorded", AT.created],
    ["curve-trade", "recorded", AT["curve-trade"]],
    // The trade that completes the curve is a trade like any other. Its second event closes the curve.
    ["curve-trade", "unchanged no-transition", AT["curve-trade"]],
    ["curve-completed", "recorded", AT["curve-completed"]],
    ["migration", "recorded", AT.migration],
    ["successor-pool", "recorded", AT["successor-pool"]],
    ["pool-trade", "unchanged no-transition", AT["successor-pool"]],
  ]);

  // The existing reader of the log agrees, and so does the transition table.
  const timeline = summarizeLifecycleTimeline(LAUNCH, open().replay());
  assert.deepEqual([timeline.status, timeline.currentState, timeline.currentStage.status], ["consistent", "graduated", "observed"]);
  assert.ok(timeline.entries.every(entry => canTransition(entry.from, entry.type) && entry.outcome === "followed"));
  assert.deepEqual(timeline.entries.map(entry => [entry.type, entry.observedStage.status]), [
    ["validation-recorded", "unavailable"], ["funding-started", "unavailable"], ["publication-observed", "observed"],
    ["curve-trading-observed", "observed"], ["graduation-pending-observed", "observed"], ["migration-started", "observed"],
    ["graduation-observed", "observed"],
  ]);
});

test("the status names the venue, its evidence and the reason for each phase", () => {
  const { lifecycle, log } = upTo("successor-pool");
  const pool = "solana:devnet:successor-pool:215:" + SUCCESSOR.programId + "/" + SUCCESSOR.address + ":" + QUOTE + "/" + MINT;
  assert.deepEqual(lifecycle.status(LAUNCH), {
    launchId: LAUNCH, network: "devnet", state: "graduated", mint: MINT, synthetic: true, curve: CURVE, createdSlot: 100,
    migration: { slot: 210, signature: signature("Migrate"), quoteMint: QUOTE, successor: SUCCESSOR },
    venue: {
      status: "observed", value: { phase: "post-graduation", name: "raydium-cpmm", ...SUCCESSOR },
      evidence: { id: pool, source: "synthetic-devnet", observedAt: SYNTHETIC_TIME },
    },
    curveTrading: { status: "closed", reason: "the curve is complete", slot: 200, observedAt: SYNTHETIC_TIME },
    postGraduationTrading: {
      status: "seen-open", reason: "the migration's successor pool was read with swaps enabled", slot: 215, observedAt: SYNTHETIC_TIME,
    },
  });

  // The record claims what was seen and nothing else. An amount or an owner stays unknown.
  const record = log.replay().at(-1)!.event;
  const evidence = { id: pool, source: "synthetic-devnet", observedAt: SYNTHETIC_TIME };
  const unknown = { status: "unknown" };
  assert.deepEqual(record, {
    type: "graduation-observed", launchId: LAUNCH, idempotencyKey: "launch-graduation:graduation-observed", synthetic: true,
    evidenceRefs: [{ ...evidence, purpose: "funded-pool" }],
    step: {
      stepId: "synthetic-step", actualStage: { status: "observed", value: "graduated", evidence },
      confirmation: { status: "observed", value: "confirmed", evidence }, finality: { status: "observed", value: "finalized", evidence },
      ownership: unknown, amountsSpent: unknown, unusedReserves: unknown, permittedNextActions: unknown,
      receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
    },
  });
  // It satisfies no guard: the labels that nobody checked are still reported as missing.
  assert.deepEqual(explainTransition("migrating", record).missing, [
    "net-reserves", "final-fill", "protected-successor-liquidity", "reconciliation", "destination-spendability", "ownership",
  ]);
  assert.equal("synthetic" in follower(memory()).record(chain("created", { synthetic: undefined })).status!, false);
});

test("the status names the curve, the creation slot and the migration from the event that records each", () => {
  const { lifecycle } = upTo(null);
  const facts = () => {
    const { mint, curve, createdSlot, migration } = lifecycle.status(LAUNCH);
    return { mint, curve, createdSlot, migration };
  };
  const nothing = { mint: null, curve: null, createdSlot: null, migration: null };
  const created = { mint: MINT, curve: CURVE, createdSlot: 100, migration: null };
  const migrated = { ...created, migration: { slot: 210, signature: signature("Migrate"), quoteMint: QUOTE, successor: SUCCESSOR } };
  assert.deepEqual(facts(), nothing);
  for (const [kind, expected] of [
    ["created", created], ["curve-trade", created], ["curve-completed", created], ["migration", migrated], ["successor-pool", migrated],
  ] as const) {
    lifecycle.record(chain(kind));
    assert.deepEqual(facts(), expected, kind);
  }
});

test("a closed curve is not named as the venue, and the reason says what is missing", () => {
  const reasons = (["curve-completed", "migration"] as const).map(last => {
    const { venue } = upTo(last).lifecycle.status(LAUNCH);
    return venue.status === "unavailable" ? venue.reason : venue.status;
  });
  assert.deepEqual(reasons, [
    "the curve is complete, and its migration is not recorded",
    "the curve has migrated, but no finalized reading of its successor pool is recorded",
  ]);
});

test("a phase that was seen open or closed says when that was read", () => {
  const { lifecycle } = upTo(null);
  const read = { "created": "00", "curve-trade": "01", "curve-completed": "02", "migration": "03", "successor-pool": "04" };
  const seen = ROUTE.map(kind => {
    const { status } = lifecycle.record(chain(kind, { observedAt: "2026-01-02T00:00:" + read[kind] + "Z" }));
    assert.ok(status !== null);
    return [status.curveTrading, status.postGraduationTrading].map(phase => phase.status + " " + (phase.observedAt?.slice(17, 19) ?? "never"));
  });
  assert.deepEqual(seen, [
    ["unknown never", "unopened never"], ["seen-open 01", "unopened never"], ["closed 02", "unopened never"],
    ["closed 02", "unknown never"], ["closed 02", "seen-open 04"],
  ]);
});

// ---------------------------------------------------------------------------------------------------------
// Duplicates, late events and gaps

test("a repeated event changes nothing, also when another reader delivers it later", () => {
  for (const last of ROUTE) {
    const { log, lifecycle } = upTo(last);
    const before = log.replay(), status = lifecycle.status(LAUNCH);
    for (const kind of ROUTE.slice(0, ROUTE.indexOf(last) + 1)) {
      for (const patch of [{}, { observedAt: "2026-01-05T00:00:00Z", source: "synthetic-other-reader", stepId: "synthetic-other-step" }]) {
        const result = lifecycle.record(chain(kind, patch));
        assert.equal(codeOf(result), "unchanged duplicate", kind + " at " + last);
        assert.deepEqual(result.status, status);
      }
    }
    assert.deepEqual(log.replay(), before);
  }
});

test("later trades and later pool readings leave a launch where it is", () => {
  const { log, lifecycle } = upTo("curve-trade");
  assert.equal(codeOf(lifecycle.record(chain("curve-trade", { slot: 150, signature: signature("Second") }))), "unchanged no-transition");
  assert.deepEqual(view(lifecycle.status(LAUNCH)), AT["curve-trade"]);
  for (const kind of ROUTE.slice(2)) lifecycle.record(chain(kind));
  // A newer and an older reading of the same pool. The recorded slot stays.
  for (const slot of [900, 212]) {
    assert.equal(codeOf(lifecycle.record(chain("successor-pool", { slot }))), "unchanged no-transition");
  }
  // A later pause is reported to the caller. The status says when the pool was seen open, never that it is open.
  const paused = lifecycle.record(chain("successor-pool", { slot: 950, swapsEnabled: false }));
  assert.equal(codeOf(paused), "unproven swaps-not-enabled");
  assert.ok(paused.outcome === "unproven" && paused.reason.startsWith("the pool does not accept swaps at slot 950"));
  assert.deepEqual(view(paused.status), AT["successor-pool"]);
  assert.equal(log.replay().length, 7);
});

test("a migration shows the stages that were missed, and their late events do not move the launch back", () => {
  const { log, lifecycle } = upTo("created");
  const result = lifecycle.record(chain("migration"));
  assert.ok(result.outcome === "recorded");
  assert.deepEqual(result.recorded.map(({ event }) => [event.type, event.step.actualStage.status, event.step.finality.status]), [
    ["curve-trading-observed", "unavailable", "unavailable"], ["graduation-pending-observed", "unavailable", "unavailable"],
    ["migration-started", "observed", "observed"],
  ]);
  const moved = ["migrating", "unavailable", "closed 210", "unknown null"];
  assert.deepEqual(view(result.status), moved);
  const stage = result.recorded[0]!.event.step.actualStage;
  assert.ok(stage.status === "unavailable" && stage.reason.includes("at its migration event"));

  const before = log.replay();
  assert.equal(codeOf(lifecycle.record(chain("curve-trade"))), "unchanged already-passed");
  assert.equal(codeOf(lifecycle.record(chain("curve-completed"))), "unchanged already-passed");
  assert.deepEqual(view(lifecycle.status(LAUNCH)), moved);
  assert.deepEqual(log.replay(), before);
  // The missed stages do not block the graduation.
  assert.deepEqual(view(lifecycle.record(chain("successor-pool")).status), ["graduated", AT["successor-pool"][1], "closed 210", "seen-open 215"]);
  for (const kind of ["migration", "curve-completed", "curve-trade", "created"] as const) lifecycle.record(chain(kind));
  assert.equal(lifecycle.status(LAUNCH).state, "graduated");
});

test("an event before the creation is unproven, not refused, and can be delivered again", () => {
  const { log, lifecycle } = upTo(null);
  for (const kind of ["curve-trade", "curve-completed", "migration", "successor-pool", "pool-trade"] as const) {
    const result = lifecycle.record(chain(kind));
    assert.equal(codeOf(result), "unproven not-created", kind);
    assert.deepEqual(view(result.status), NOTHING);
  }
  assert.deepEqual(log.replay(), []);
  for (const kind of ROUTE) lifecycle.record(chain(kind));
  assert.deepEqual(view(lifecycle.status(LAUNCH)), AT["successor-pool"]);
});

// ---------------------------------------------------------------------------------------------------------
// Failed and unknown graduations

test("a failed or unknown graduation opens no pool, and a later successful migration still does", () => {
  const { log, lifecycle } = upTo("curve-completed");
  const attempt = { signature: signature("Attempt"), slot: 205 };
  const steps: readonly (readonly [string, LaunchChainEvent, string, readonly string[]])[] = [
    ["failed", chain("migration", { ...attempt, succeeded: false }), "unchanged transaction-failed", AT["curve-completed"]],
    ["unknown outcome", chain("migration", { ...attempt, succeeded: null }), "unproven outcome-unknown", AT["curve-completed"]],
    ["confirmed only", chain("migration", { commitment: "confirmed" }), "unproven not-finalized", AT["curve-completed"]],
    ["processed only", chain("migration", { commitment: "processed" }), "unproven not-finalized", AT["curve-completed"]],
    // A pool with the right mints exists, but nothing says that this curve became it.
    ["pool without a migration", chain("successor-pool"), "unproven migration-not-recorded", AT["curve-completed"]],
    ["swap without a migration", chain("pool-trade"), "unproven migration-not-recorded", AT["curve-completed"]],
    ["migrated", chain("migration"), "recorded", AT.migration],
    ["swap on an unverified pool", chain("pool-trade"), "unproven pool-not-recorded", AT.migration],
    ["pool not finalized", chain("successor-pool", { commitment: "confirmed" }), "unproven not-finalized", AT.migration],
    ["pool without swaps", chain("successor-pool", { swapsEnabled: false }), "unproven swaps-not-enabled", AT.migration],
    ["pool that does not say", chain("successor-pool", { swapsEnabled: null }), "unproven swaps-not-enabled", AT.migration],
    ["verified pool", chain("successor-pool"), "recorded", AT["successor-pool"]],
    ["failed swap", chain("pool-trade", { succeeded: false }), "unchanged transaction-failed", AT["successor-pool"]],
  ];
  for (const [name, event, code, expected] of steps) {
    const before = log.replay().length;
    const result = lifecycle.record(event);
    assert.equal(codeOf(result), code, name);
    assert.deepEqual(view(result.status), expected, name);
    assert.equal(log.replay().length, before + (code === "recorded" ? 1 : 0), name);
  }
});

test("no event below finalized and no failed transaction moves a launch at any stage", () => {
  for (const [at, kind] of ROUTE.entries()) {
    const { log, lifecycle } = upTo(at === 0 ? null : ROUTE[at - 1]!);
    const before = log.replay(), status = lifecycle.status(LAUNCH);
    const weak = [{ commitment: "processed" }, { commitment: "confirmed" }, ...(kind === "successor-pool" ? [] : [{ succeeded: false }, { succeeded: null }])];
    for (const patch of weak) {
      assert.match(codeOf(lifecycle.record(chain(kind, patch))), /^(?:unproven|unchanged) /, kind + JSON.stringify(patch));
    }
    assert.deepEqual(log.replay(), before);
    assert.deepEqual(lifecycle.status(LAUNCH), status);
    assert.equal(lifecycle.record(chain(kind)).outcome, "recorded");
  }
});

// ---------------------------------------------------------------------------------------------------------
// Conflicts and other networks

test("a conflicting event is refused, and neither the log nor the status changes", () => {
  type Case = readonly [last: typeof ROUTE[number], event: LaunchChainEvent, reason: RegExp];
  const other = { signature: signature("Second") };
  const cases: readonly Case[] = [
    ["created", chain("created", other), /another created event/],
    ["created", chain("created", { mint: STRANGER }), /another created event/],
    ["created", chain("created", { slot: 101 }), /another created event/],
    ["created", chain("curve-trade", { mint: STRANGER }), /another mint/],
    ["created", chain("curve-trade", { curve: { ...CURVE, address: STRANGER } }), /another curve/],
    ["created", chain("curve-trade", { curve: { ...CURVE, programId: SUCCESSOR.programId } }), /another curve/],
    ["created", chain("curve-trade", { slot: 99 }), /before the recorded created/],
    ["created", chain("curve-trade", { synthetic: undefined }), /synthetic and observed/],
    ["created", chain("curve-trade", { signature: signature("Create") }), /in another slot/],
    ["created", chain("migration", { quoteMint: STRANGER }), /another quote mint/],
    ["curve-trade", chain("curve-completed", { slot: 109 }), /before the recorded curve-trade/],
    ["curve-completed", chain("curve-trade", { ...other, slot: 201 }), /after the recorded curve-completed/],
    ["curve-completed", chain("curve-completed", other), /another curve-completed/],
    ["curve-completed", chain("migration", { slot: 199 }), /before the recorded curve-completed/],
    ["migration", chain("migration", other), /another migration/],
    ["migration", chain("migration", { successor: { ...SUCCESSOR, address: STRANGER } }), /another migration/],
    ["migration", chain("migration", { succeeded: false }), /recorded as successful/],
    ["migration", chain("curve-trade", { ...other, slot: 211 }), /after the recorded/],
    ["migration", chain("successor-pool", { pool: { ...SUCCESSOR, address: STRANGER } }), /not the successor/],
    ["migration", chain("successor-pool", { pool: { ...SUCCESSOR, programId: STRANGER } }), /not the successor/],
    ["migration", chain("successor-pool", { mints: [QUOTE, STRANGER] }), /mint and quote mint/],
    ["migration", chain("successor-pool", { mints: [STRANGER, MINT] }), /mint and quote mint/],
    ["migration", chain("successor-pool", { mints: [MINT, MINT] }), /mint and quote mint/],
    ["migration", chain("successor-pool", { slot: 209 }), /before the recorded migration/],
    ["migration", chain("pool-trade", { pool: { ...SUCCESSOR, address: STRANGER } }), /not the successor/],
    ["successor-pool", chain("successor-pool", { pool: { ...SUCCESSOR, address: STRANGER } }), /not the successor/],
    ["successor-pool", chain("migration", { slot: 216 }), /another migration/],
    ["successor-pool", chain("pool-trade", { slot: 209 }), /before the recorded migration/],
    ["successor-pool", chain("curve-trade", { ...other, slot: 300 }), /after the recorded/],
  ];
  for (const [index, [last, event, reason]] of cases.entries()) {
    const { log, lifecycle } = upTo(last);
    const before = log.replay();
    const result = lifecycle.record(event);
    const name = "case " + index + ": " + event.kind + " after " + last;
    assert.equal(codeOf(result), "refused conflict", name);
    assert.ok(result.outcome === "refused");
    assert.match(result.reason, reason, name);
    assert.deepEqual(view(result.status), AT[last], name);
    assert.deepEqual(log.replay(), before, name);
    // The refusal leaves the route free.
    for (const kind of ROUTE.slice(ROUTE.indexOf(last) + 1)) lifecycle.record(chain(kind));
    assert.deepEqual(view(lifecycle.status(LAUNCH)), AT["successor-pool"], name);
  }
});

test("an unadmitted program or a launch quoted in its own mint is refused", () => {
  const { log, lifecycle } = upTo(null);
  assert.equal(codeOf(lifecycle.record(chain("created", { curve: { ...CURVE, programId: STRANGER } }))), "refused venue-not-admitted");
  assert.equal(codeOf(lifecycle.record(chain("created", { quoteMint: MINT }))), "refused conflict");
  assert.deepEqual(log.replay(), []);
  lifecycle.record(chain("created"));
  // The curve is admitted, but it does not graduate to this program.
  const result = lifecycle.record(chain("migration", { successor: { ...SUCCESSOR, programId: STRANGER } }));
  assert.equal(codeOf(result), "refused venue-not-admitted");
  assert.deepEqual(view(result.status), AT.created);
  assert.equal(log.replay().length, 3);
});

test("an event of another network is refused at every stage without a write", () => {
  for (const [at, kind] of ROUTE.entries()) {
    const { log, lifecycle } = upTo(at === 0 ? null : ROUTE[at - 1]!);
    const before = log.replay(), status = lifecycle.status(LAUNCH);
    for (const network of ["mainnet", "mainnet-beta", "localnet", "testnet", "Devnet"]) {
      // The network comes first: such an event is not asked for again as soon as it is finalized.
      for (const patch of [{}, { commitment: "confirmed" }, { succeeded: null, swapsEnabled: null }]) {
        const result = lifecycle.record(chain(kind, { network, ...patch }));
        assert.equal(codeOf(result), "refused wrong-network", kind + " on " + network);
        assert.deepEqual(result.status, status);
      }
    }
    assert.deepEqual(log.replay(), before);
  }
});

test("a log from another network is not read as the followed one", () => {
  const { log } = upTo("successor-pool");
  const localnet = follower(log, "localnet");
  assert.deepEqual(view(localnet.status(LAUNCH)), ["graduated", "unavailable", "unknown null", "unknown null"]);
  assert.equal(localnet.status(LAUNCH).mint, null);
  assert.equal(codeOf(localnet.record(chain("pool-trade", { network: "localnet" }))), "refused not-followed");
  assert.equal(log.replay().length, 7);
});

test("one mint and one curve belong to one launch on a network", () => {
  const { log, lifecycle } = upTo("created");
  const second = { launchId: "synthetic-second-launch", signature: signature("Second") };
  const fresh = { mint: account("MintTwo"), curve: { ...CURVE, address: account("CurveTwo") } };
  for (const patch of [{ mint: fresh.mint }, { curve: fresh.curve }]) {
    const result = lifecycle.record(chain("created", { ...second, ...patch }));
    assert.equal(codeOf(result), "refused conflict");
    assert.deepEqual(view(result.status), NOTHING);
  }
  assert.equal(log.replay().length, 3);
  assert.equal(lifecycle.record(chain("created", { ...second, ...fresh })).outcome, "recorded");
  // A localnet can hold a copy of the same accounts.
  assert.equal(follower(log, "localnet").record(chain("created", { launchId: "synthetic-local", network: "localnet" })).outcome, "recorded");
});

// ---------------------------------------------------------------------------------------------------------
// Untrusted input

test("a missing launch or step id is reported at every stage and never skipped", () => {
  const variants: readonly (readonly [object, readonly string[]])[] = [
    [{ launchId: undefined }, ["launchId absent"]], [{ stepId: undefined }, ["stepId absent"]],
    [{ launchId: undefined, stepId: undefined }, ["launchId absent", "stepId absent"]],
    [{ launchId: "" }, ["launchId malformed"]], [{ stepId: "" }, ["stepId malformed"]],
    [{ launchId: null, stepId: 7 }, ["launchId malformed", "stepId malformed"]],
  ];
  for (const kind of Object.keys(EVENTS) as LaunchChainEventKind[]) {
    const { log, lifecycle } = upTo("migration");
    const before = log.replay();
    for (const [patch, gaps] of variants) {
      const result = lifecycle.record(chain(kind, patch));
      assert.ok(result.outcome === "refused" && result.code === "invalid-event", kind);
      assert.deepEqual(result.missing.map(gap => gap.input + " " + gap.status), gaps);
      assert.equal(result.reason, "missing input: " + gaps.map(gap => gap.replace(" ", " (") + ")").join(", "));
      // Without a launch id nobody knows whose status this would be.
      if ("launchId" in patch) assert.equal(result.status, null);
      else assert.deepEqual(view(result.status), AT.migration);
    }
    assert.deepEqual(log.replay(), before);
  }
});

test("each malformed field is named, and its text is never repeated", () => {
  const { log, lifecycle } = upTo(null);
  const bad: readonly (readonly [LaunchChainEventKind, string, readonly unknown[]])[] = [
    ["created", "network", [7, "", "x".repeat(257)]],
    ["created", "slot", [-1, 1.5, Number.NaN, 2 ** 53, "100", 100n]],
    ["created", "commitment", ["Finalized", "final", 1]],
    ["created", "observedAt", ["yesterday", "2026-02-30T00:00:00Z", "2026-01-01", 0]],
    ["created", "source", ["", "https://rpc.invalid/?api-key=synthetic-canary", "x".repeat(257)]],
    ["created", "synthetic", [false, "true", null]],
    ["created", "signature", ["short", signature("Has0"), signature("Create") + "\n", "1".repeat(89), "1".repeat(64), "1".repeat(88)]],
    ["created", "succeeded", ["true", 1]],
    ["created", "mint", ["", MINT + ":", "1".repeat(31), "1".repeat(45)]],
    ["created", "curve", [CURVE.address, null, {}, { programId: CURVE.programId }, { ...CURVE, address: MINT + "/" }]],
    ["migration", "successor", [[SUCCESSOR.programId, SUCCESSOR.address]]],
    ["successor-pool", "mints", [[MINT], [MINT, QUOTE, STRANGER], [MINT, "x"], { 0: MINT, 1: QUOTE, length: 2 }, MINT]],
    ["successor-pool", "swapsEnabled", ["yes", 1]],
  ];
  for (const [kind, name, values] of bad) {
    for (const value of values) {
      const result = lifecycle.record(chain(kind, { [name]: value }));
      assert.ok(result.outcome === "refused" && result.code === "invalid-event", name + " " + String(value));
      assert.deepEqual(result.missing, [{ input: name, status: "malformed" }], name + " " + String(value));
      assert.equal(result.reason, "missing input: " + name + " (malformed)");
    }
  }
  const required = ["launchId", "stepId", "network", "commitment", "observedAt", "source"];
  const cases: readonly (readonly [unknown, readonly string[]])[] = [
    [undefined, ["event absent"]], [null, ["event absent"]], ["created", ["event malformed"]],
    [{}, ["kind absent", ...required.map(name => name + " absent")]],
    [{ ...EVENTS.created, kind: "toString" }, ["kind malformed"]],
    [{ ...EVENTS["successor-pool"], kind: "created", succeeded: true }, ["signature absent", "mint absent", "quoteMint absent", "curve absent"]],
    [Object.create(EVENTS.created), ["kind absent", ...required.map(name => name + " absent")]],
  ];
  for (const [input, expected] of cases) {
    const result = lifecycle.record(input as LaunchChainEvent);
    assert.ok(result.outcome === "refused" && result.code === "invalid-event");
    assert.deepEqual(result.missing.map(gap => gap.input + " " + gap.status), expected);
  }
  assert.deepEqual(log.replay(), []);
});

test("caller code in an event never runs, and a later change to the event has no effect", () => {
  const { log, lifecycle } = upTo(null);
  let runs = 0;
  const trap = { enumerable: true, get: () => { runs++; return MINT; } };
  const curve = Object.defineProperty({ programId: CURVE.programId }, "address", trap);
  for (const [name, input] of [
    ["mint", Object.defineProperty({ ...EVENTS.created }, "mint", trap)], ["curve", { ...EVENTS.created, curve }],
  ] as const) {
    const result = lifecycle.record(input as LaunchChainEvent);
    assert.ok(result.outcome === "refused" && result.code === "invalid-event");
    assert.deepEqual(result.missing, [{ input: name, status: "malformed" }]);
  }
  assert.equal(runs, 0);
  const broken = new Proxy({ ...EVENTS.created }, { getOwnPropertyDescriptor: () => { throw new Error("synthetic-canary"); } });
  const result = lifecycle.record(broken);
  assert.ok(result.outcome === "refused" && !JSON.stringify(result).includes("canary"));
  assert.deepEqual(log.replay(), []);

  const event = structuredClone(EVENTS.created);
  const { status } = lifecycle.record(event);
  Reflect.set(event.curve, "address", STRANGER);
  assert.deepEqual(lifecycle.status(LAUNCH), status);
});

test("only devnet and localnet and only well-formed venues can be configured", () => {
  const log = memory();
  const make = (patch: object) => () =>
    createLaunchGraduationLifecycle({ log, network: "devnet", venues: [RAYDIUM], ...patch } as Parameters<typeof createLaunchGraduationLifecycle>[0]);
  for (const network of ["mainnet", "mainnet-beta", "", undefined]) assert.throws(make({ network }), TypeError);
  for (const venues of [undefined, [], [null], [{ ...RAYDIUM, curveVenue: "" }], [{ ...RAYDIUM, successorProgramId: "x" }], [RAYDIUM, { ...RAYDIUM }]]) {
    assert.throws(make({ venues }), TypeError);
  }
  // The configuration is copied, so a later change cannot admit another program.
  const venue = { ...RAYDIUM };
  const lifecycle = createLaunchGraduationLifecycle({ log, network: "devnet", venues: [venue] });
  venue.curveProgramId = STRANGER;
  assert.equal(lifecycle.record(chain("created")).outcome, "recorded");
});

// ---------------------------------------------------------------------------------------------------------
// The log

/** Fails on the nth append from now, before anything is stored. */
class FailingLog extends InMemoryEventLog {
  #left = Infinity;
  failAt(append: number): void { this.#left = append; }
  protected override persist(): void {
    if (--this.#left === 0) throw new LifecycleLogError("synthetic write failure");
  }
}

test("a write that stops half-way claims nothing false, and the same event finishes it", () => {
  for (const failAt of [1, 2, 3]) {
    const log = new FailingLog(() => SYNTHETIC_TIME);
    const { lifecycle } = upTo("created", log);
    log.failAt(failAt);
    assert.throws(() => lifecycle.record(chain("migration")), /synthetic write failure/);
    assert.equal(log.replay().length, 3 + failAt - 1);
    // The log stands at an earlier stage, but its evidence already says that the curve has migrated.
    const [, venue, curve, post] = view(follower(log).status(LAUNCH));
    assert.deepEqual([venue, curve, post], failAt === 1 ? AT.created.slice(1) : ["unavailable", "closed 210", "unknown null"]);
    assert.equal(codeOf(lifecycle.record(chain("migration", { signature: signature("Second") }))), failAt === 1 ? "recorded" : "refused conflict");
    if (failAt === 1) continue;

    // The pool is known as the successor already, so its reading also records the interrupted migration.
    const resumed = follower(log).record(chain(failAt === 2 ? "migration" : "successor-pool"));
    assert.equal(resumed.outcome, "recorded");
    lifecycle.record(chain("successor-pool"));
    assert.deepEqual(typesOf(log), [
      "validation-recorded", "funding-started", "publication-observed", "curve-trading-observed",
      "graduation-pending-observed", "migration-started", "graduation-observed",
    ]);
    const migrated = log.replay()[5]!.event;
    assert.deepEqual([migrated.step.actualStage.status, migrated.evidenceRefs[0]!.id.split(":")[2]], ["observed", "migration"]);
    assert.deepEqual(view(lifecycle.status(LAUNCH)), ["graduated", AT["successor-pool"][1], "closed 210", "seen-open 215"]);
  }
});

test("a creation that stopped half-way is completed by the next event", () => {
  const log = new FailingLog(() => SYNTHETIC_TIME);
  const lifecycle = follower(log);
  log.failAt(2);
  assert.throws(() => lifecycle.record(chain("created")), /synthetic write failure/);
  assert.deepEqual(view(lifecycle.status(LAUNCH)), ["validated", ...AT.created.slice(1)]);
  assert.deepEqual(view(lifecycle.record(chain("curve-trade")).status), AT["curve-trade"]);
  const published = log.replay()[2]!.event;
  assert.deepEqual([published.type, published.step.actualStage.status], ["publication-observed", "observed"]);
});

test("an altered or foreign record is never read as a verified graduation", t => {
  const path = sandbox(t);
  upTo("successor-pool", new FileEventLog(path, () => SYNTHETIC_TIME));
  const text = readFileSync(path, "utf8");
  const changes: readonly (readonly [string, string])[] = [
    [":successor-pool:215:" + SUCCESSOR.programId + "/" + SUCCESSOR.address, ":successor-pool:215:" + SUCCESSOR.programId + "/" + STRANGER],
    [":successor-pool:215:", ":successor-pool:209:"], [":successor-pool:215:", ":successor-pool:0215:"],
    [":successor-pool:215:", ":pool-reading:215:"], [":" + QUOTE + "/" + MINT + "\"", ":" + QUOTE + "/" + MINT + ":more\""],
    ["solana:devnet:successor-pool", "solana:mainnet:successor-pool"], ["solana:devnet:migration", "solana:devnet:curve-trade"],
  ];
  for (const [from, to] of changes) {
    assert.ok(text.includes(from), from);
    writeFileSync(path, text.replaceAll(from, to));
    const lifecycle = follower(new FileEventLog(path, () => SYNTHETIC_TIME));
    const status = lifecycle.status(LAUNCH);
    assert.deepEqual(view(status), ["graduated", "unavailable", "unknown null", "unknown null"], to);
    assert.ok(status.venue.status === "unavailable" && status.venue.reason.startsWith("the record "), to);
    assert.equal(codeOf(lifecycle.record(chain("pool-trade"))), "refused not-followed");
  }
  assert.equal(follower(memoryOf(JSON.parse("[]") as LoggedLifecycleEvent[])).status(LAUNCH).state, "unknown");
});

/** A read-only log with exactly these records and no replayLaunch. */
function memoryOf(records: readonly LoggedLifecycleEvent[]): LifecycleEventLog {
  return { replay: () => structuredClone(records), append: () => { throw new Error("this log cannot be written"); } };
}

function hostEvent(type: LifecycleEventType, stage?: string): LifecycleEvent {
  const event = syntheticEvent(type, "synthetic-host-" + type);
  const { evidence } = event.step.actualStage as { evidence: object };
  const actualStage = stage === undefined ? { status: "unknown" } : { status: "observed", value: stage, evidence };
  return { ...event, step: { ...event.step, actualStage } } as LifecycleEvent;
}

test("the host's own validation and funding records are kept, and its other records grant nothing", () => {
  const log = memory();
  log.append(hostEvent("validation-recorded", "validated"));
  log.append(hostEvent("funding-started", "funding"));
  const lifecycle = follower(log);
  assert.deepEqual(view(lifecycle.status(LAUNCH)), ["funding", ...NOTHING.slice(1)]);
  const created = lifecycle.record(chain("created"));
  assert.ok(created.outcome === "recorded");
  assert.deepEqual(created.recorded.map(entry => entry.event.type), ["publication-observed"]);
  for (const kind of ROUTE.slice(1, 4)) lifecycle.record(chain(kind));
  // Somebody writes the graduation by hand. The table allows it, but no pool was verified.
  log.append(hostEvent("graduation-observed", "graduated"));
  assert.deepEqual(view(lifecycle.status(LAUNCH)), ["graduated", "unavailable", "unknown null", "unknown null"]);
  const result = lifecycle.record(chain("successor-pool"));
  assert.equal(codeOf(result), "refused not-followed");
  assert.ok(result.outcome === "refused" && result.reason.includes("graduation-observed has no readable chain facts"));

  // A copied evidence id does not help: a record under the host's own key did not pass the checks here.
  const { log: own } = upTo("successor-pool");
  const { log: copy } = upTo("migration");
  copy.append({ ...own.replay().at(-1)!.event, idempotencyKey: "synthetic-host-key" });
  assert.deepEqual(view(follower(copy).status(LAUNCH)), ["graduated", "unavailable", "unknown null", "unknown null"]);
});

test("a launch that left the curve route is unknown, not open", () => {
  for (const [type, state] of [
    ["creator-departure-recorded", "abandoned"], ["failure-recorded", "failed"], ["incomplete-recorded", "incomplete"],
    ["reconciliation-required", "awaiting-reconciliation"],
  ] as const) {
    const { log, lifecycle } = upTo("curve-trade");
    log.append(hostEvent(type));
    assert.deepEqual(view(lifecycle.status(LAUNCH)), [state, "unavailable", "unknown null", "unknown null"]);
    const before = log.replay();
    const result = lifecycle.record(chain("migration"));
    assert.equal(codeOf(result), "refused not-followed", type);
    assert.equal(result.outcome === "refused" && result.reason, "the launch is " + state + ", and no chain event moves it from there");
    assert.deepEqual(log.replay(), before);
  }
});

test("a disputed or unreadable log gives no trading status", () => {
  const { log } = upTo("successor-pool");
  const records = log.replay();
  const twice = [...records, records[6]!];
  const gap = records.filter(entry => entry.event.type !== "migration-started");
  const damaged = [...records, { ...records[0]!, id: "synthetic-wrong-id" }];
  for (const [name, list] of [["twice", twice], ["gap", gap], ["damaged", damaged]] as const) {
    const status = follower(memoryOf(list)).status(LAUNCH);
    // The records still lead to a stage, but a disputed log proves none.
    assert.notEqual(summarizeLifecycleTimeline(LAUNCH, list).currentState, "unknown", name);
    assert.deepEqual(view(status), NOTHING, name);
    assert.deepEqual([status.mint, status.curve, status.createdSlot, status.migration], [null, null, null, null], name);
    assert.match(status.postGraduationTrading.reason, /^the lifecycle log is disputed for this launch: ./, name);
  }
});

test("a clock that is set back does not reorder a launch", () => {
  let minute = 30;
  const { log, lifecycle } = upTo("successor-pool", memory(() => "2026-01-01T00:" + minute-- + ":00Z"));
  assert.deepEqual(view(lifecycle.status(LAUNCH)), AT["successor-pool"]);
  const read = (order?: "supplied" | "recorded-time") => {
    const { status, reordered } = summarizeLifecycleTimeline(LAUNCH, log.replay(), order);
    return [status, reordered];
  };
  assert.deepEqual(read("supplied"), ["consistent", false]);
  // Unchanged default: sorted by recorded time, which here contradicts the order of the log.
  assert.deepEqual(read(), ["disputed", true]);
  assert.deepEqual(read("recorded-time"), read());
});

test("one launch is read without the others, and each reading is detached", t => {
  const path = sandbox(t);
  const written = new FileEventLog(path, () => SYNTHETIC_TIME);
  for (const launchId of ["synthetic-a", LAUNCH, "synthetic-b"]) {
    for (const key of ["one", "two"]) written.append({ ...syntheticEvent("funding-started", key), launchId });
  }
  for (const log of [written, new FileEventLog(path, () => SYNTHETIC_TIME)]) {
    const own = log.replayLaunch(LAUNCH);
    assert.deepEqual(own.map(entry => [entry.event.launchId, entry.event.idempotencyKey]), [[LAUNCH, "one"], [LAUNCH, "two"]]);
    assert.deepEqual(own, log.replay().filter(entry => entry.event.launchId === LAUNCH));
    Reflect.set(own[0]!.event.step, "stepId", "synthetic-changed");
    (own as LoggedLifecycleEvent[]).pop();
    assert.equal(log.replayLaunch(LAUNCH).length, 2);
    assert.equal(log.replayLaunch(LAUNCH)[0]!.event.step.stepId, "synthetic-step");
    for (const absent of ["synthetic-none", "__proto__", ""]) assert.deepEqual(log.replayLaunch(absent), []);
  }
});

test("a live trade reads the records of its own launch only", () => {
  const { log } = upTo("curve-trade");
  let replays = 0;
  const counted: LifecycleEventLog = {
    append: event => log.append(event),
    replay: () => { replays++; return log.replay(); },
    replayLaunch: launchId => log.replayLaunch!(launchId),
  };
  const lifecycle = follower(counted);
  for (let slot = 111; slot < 160; slot++) {
    assert.equal(lifecycle.record(chain("curve-trade", { slot, signature: signatureAt("Trade", slot) })).outcome, "unchanged");
  }
  for (const kind of ROUTE.slice(2)) lifecycle.record(chain(kind));
  assert.equal(replays, 0);
  assert.equal(lifecycle.status(LAUNCH).state, "graduated");
  // The whole log is read once per launch, to see that nobody else has the mint.
  lifecycle.record(chain("created", { launchId: "synthetic-copy", signature: signature("Copy") }));
  assert.equal(replays, 1);
});

// ---------------------------------------------------------------------------------------------------------
// Any order, with noise

/** Slots that fit together, so every good event is possible at any time of delivery. */
const good: fc.Arbitrary<LaunchChainEvent> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(chain("created")) },
  fc.constantFrom(100, 120, 199, 200).map(slot => chain("curve-trade", { slot, signature: signatureAt("Trade", slot) })),
  fc.constant(chain("curve-completed")),
  fc.constant(chain("migration")),
  fc.constantFrom(210, 215, 240).map(slot => chain("successor-pool", { slot })),
  fc.constantFrom(210, 260).map(slot => chain("pool-trade", { slot, signature: signatureAt("Swap", slot) })),
);
const weak = fc.tuple(good, fc.constantFrom<object>(
  { commitment: "confirmed" }, { commitment: "processed" }, { network: "mainnet" }, { network: "localnet" }, { stepId: undefined },
  { launchId: "" }, { succeeded: false, swapsEnabled: false }, { succeeded: null, swapsEnabled: null },
)).map(([event, patch]) => ({ ...event, ...patch }) as LaunchChainEvent);
const wrong = fc.tuple(good.filter(event => event.kind !== "created"), fc.constantFrom<object>(
  { mint: STRANGER, mints: [STRANGER, QUOTE] }, { curve: { ...CURVE, address: STRANGER }, pool: { ...SUCCESSOR, address: STRANGER } },
  { slot: 99 }, { synthetic: undefined },
)).map(([event, patch]) => ({ ...event, ...patch }) as LaunchChainEvent);
const deliveries = fc.array(fc.oneof(
  { weight: 5, arbitrary: good.map(event => ({ event, counts: true })) },
  { weight: 2, arbitrary: weak.map(event => ({ event, counts: false })) },
  { weight: 1, arbitrary: wrong.map(event => ({ event, counts: false })) },
), { maxLength: 24 });

test("in any order and with any noise, the launch follows a simple model and never moves back", () => {
  const states = ["unknown", "published", "curve-trading", "graduation-pending", "migrating", "graduated"];
  const reached = states.map(() => 0);
  fc.assert(fc.property(deliveries, sequence => {
    const log = memory();
    const lifecycle = follower(log);
    let rank = 0; // The model: a creation first, then the furthest stage, and the pool only after the migration.
    for (const { event, counts } of sequence) {
      const before = log.replay();
      const from = rank;
      const stage = ["created", "curve-trade", "curve-completed", "migration", "successor-pool"].indexOf(event.kind) + 1;
      if (counts && stage > rank && (stage === 1 || rank > 0) && (stage !== 5 || rank === 4)) rank = stage;

      const result = lifecycle.record(event);
      const { outcome, status } = result;
      assert.equal(outcome === "recorded", rank > from, event.kind + ": " + outcome);
      if (counts) assert.notEqual(outcome, "refused", "a good event can be delivered at any time");
      const after = log.replay();
      assert.deepEqual(after.slice(0, before.length), before);
      assert.equal(after.length > before.length, rank > from);
      const now = lifecycle.status(LAUNCH);
      if (status !== null) assert.deepEqual(status, now);
      assert.deepEqual([now.state, now.curveTrading.status, now.postGraduationTrading.status], [
        states[rank], ["unknown", "unknown", "seen-open", "closed", "closed", "closed"][rank],
        ["unknown", "unopened", "unopened", "unopened", "unknown", "seen-open"][rank],
      ]);
      assert.equal(now.venue.status === "observed" ? now.venue.value.phase : null, [null, "curve", "curve", null, null, "post-graduation"][rank]);
      assert.deepEqual([now.createdSlot, now.migration?.slot ?? null], [rank > 0 ? 100 : null, rank > 3 ? 210 : null]);
      // A new follower on a copy of the log, which it can only read as a whole, gives the same answer.
      assert.deepEqual(follower(memoryOf(after)).status(LAUNCH), now);
    }
    reached[rank]!++;
    assert.notEqual(summarizeLifecycleTimeline(LAUNCH, log.replay()).status, "disputed");
    const ids = log.replay().map(entry => entry.id);
    assert.deepEqual(ids, log.replay().map(entry => lifecycleEventId(entry.event)));
    assert.equal(ids.length, rank === 0 ? 0 : rank + 2);
  }), { seed: 20261230, numRuns: 400 });
  assert.ok(reached.every(count => count > 5), "every stage is reached: " + reached.join(", "));
});
