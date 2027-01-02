import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
// Only the public entry, because that is how a marketplace page gets the tape.
import {
  compareEvents,
  createMarketplaceFillTape,
  eventId,
  tradeFactsFromEvent,
  tradesFromEvents,
  type CommittedEvent,
  type EventEnvelope,
  type LiveTapeGaps,
  type LiveTapePolicy,
  type MarketplaceFill,
  type MarketplaceFillTape,
  type StreamCommitment,
  type TradePayload,
} from "../src/index.js";

const T0 = 1_790_000_000;
/** Above 2^53, where a float would lose the last unit. */
const HUGE = 9_007_199_254_740_993n;
const MAX_AGE_MS = 60_000;

interface Spec {
  slot?: number;
  index?: number;
  at?: number;
  payload?: Record<string, unknown>;
  envelope?: Record<string, unknown>;
}

/** The envelope that indexTransactions emits. */
function trade(signature: string, spec: Spec = {}): EventEnvelope {
  const { slot = 100, index = 0, at, payload, envelope } = spec;
  return {
    id: eventId(signature, index, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, index,
    ...(at === undefined ? {} : { transactionIndex: at }),
    blockTime: T0 + slot, signature, mint: "mint-a", pool: undefined,
    payload: { price: 2, baseSize: 10n, quoteSize: 20n, quoteMint: "sol", side: "buy", trader: "wallet-a", ...payload },
    ...envelope,
  };
}

const seen = (event: EventEnvelope, commitment: StreamCommitment = "processed"): CommittedEvent => ({ event, commitment });
const clock = (observedSlot: number) => ({ kind: "clock" as const, observedSlot });
const status = (signature: string, level: StreamCommitment, slot = 100) =>
  ({ kind: "status" as const, signature, level, slot, observedSlot: 110 });

/** A tape on a feed whose clock is at slot 110. Pass the time by hand. */
function open(policy: Partial<LiveTapePolicy> = {}): { tape: MarketplaceFillTape; pass(ms: number): void } {
  let elapsed = 0;
  const tape = createMarketplaceFillTape({
    network: "devnet", maxTrades: 100, maxUnfinalizedSlots: 150, maxSubscribers: 2, maxQueuedUpdates: 10,
    now: () => elapsed, wallNow: () => (T0 + 110) * 1_000 + elapsed, ...policy,
  });
  tape.notice(clock(110));
  return { tape, pass(ms) { elapsed += ms; } };
}

const fillsOf = (tape: MarketplaceFillTape): readonly MarketplaceFill[] => tape.fills(MAX_AGE_MS, []).fills;
/** "signature index side filled status", in the order of the list. */
const shown = (tape: MarketplaceFillTape): string[] =>
  fillsOf(tape).map((fill) => [fill.signature, fill.index, fill.side, fill.filled, fill.status].join(" "));

function onlyFill(tape: MarketplaceFillTape): MarketplaceFill {
  const fills = fillsOf(tape);
  assert.equal(fills.length, 1);
  return fills[0]!;
}

describe("marketplace fills: sides, order and amounts", () => {
  test("buys and sells appear in stream order with exact amounts, however they arrive", () => {
    const { tape } = open();
    const events = [
      trade("sig-d", { slot: 102, at: 0, payload: { side: "sell", baseSize: 1n, quoteSize: 0n } }),
      trade("sig-b", { slot: 101, at: 7, payload: { baseSize: HUGE + 1n, quoteSize: HUGE + 3n } }),
      trade("sig-c", { slot: 101, at: 9, index: 1, payload: { side: "sell", baseSize: 7n, quoteSize: 11n } }),
      trade("sig-c", { slot: 101, at: 9, index: 0, payload: { baseSize: 5n, quoteSize: 9n } }),
      trade("sig-a", { slot: 100, at: 80, payload: { side: "sell", baseSize: HUGE, quoteSize: HUGE + 2n } }),
    ];
    for (const event of events) assert.equal(tape.observe(seen(event)).status, "applied");
    assert.deepEqual(shown(tape), [
      "sig-a 0 sell unknown processed", "sig-b 0 buy unknown processed", "sig-c 0 buy unknown processed",
      "sig-c 1 sell unknown processed", "sig-d 0 sell unknown processed",
    ]);
    const amounts = fillsOf(tape).map(({ baseSize, quoteSize }) => [baseSize, quoteSize]);
    assert.deepEqual(amounts, [[HUGE, HUGE + 2n], [HUGE + 1n, HUGE + 3n], [5n, 9n], [7n, 11n], [1n, 0n]]);
    // The chart reads the same events through tradesFromEvents, so the two can never disagree.
    assert.deepEqual(amounts, tradesFromEvents(events as EventEnvelope<TradePayload>[])
      .map(({ baseSize, quoteSize }) => [baseSize, quoteSize]));
  });

  test("a fill carries the facts of its trade, wallet address excepted", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", {
      at: 4, envelope: { pool: "pool-a" },
      payload: { quoteDecimals: 9, layout: "extended-unknown", remainingBaseSize: HUGE },
    }), "confirmed"));
    const read = tape.fills(MAX_AGE_MS, []);
    assert.deepEqual(read, {
      network: "devnet", revision: 1, freshness: tape.freshness(MAX_AGE_MS, []),
      fills: [{
        id: "sig-a:pumpfun:trade:0", signature: "sig-a", slot: 100, transactionIndex: 4, index: 0, blockTime: T0 + 100,
        source: "pumpfun", mint: "mint-a", pool: "pool-a", side: "buy", filled: "partial", status: "confirmed",
        baseSize: 10n, quoteSize: 20n, quoteMint: "sol", quoteDecimals: 9, remainingBaseSize: HUGE, remainingQuoteSize: null,
        price: 2, disputed: false, layout: "extended-unknown", simulated: false,
      }],
    });
    assert.equal(read.freshness.label, "live");
    assert.ok(Object.isFrozen(read) && Object.isFrozen(read.fills) && Object.isFrozen(read.fills[0]));
  });

  test("a reverted transaction is no fill", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a")));
    tape.observeFailure({ signature: "sig-f", slot: 101, source: "pumpfun", commitment: "confirmed" });
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown processed"]);
    assert.deepEqual(tape.snapshot().rows.map(({ outcome }) => outcome), ["failed", "buy"]);
    // On the fork that won, the same transaction failed. Its fill leaves.
    tape.observeFailure({ signature: "sig-a", slot: 102, source: "pumpfun", commitment: "confirmed" });
    assert.deepEqual(shown(tape), []);
  });
});

describe("marketplace fills: partial and full", () => {
  test("a partial fill stays partial at every level, after a repeat, and after the order completes", () => {
    const { tape, pass } = open();
    const first = trade("sig-a", { payload: { baseSize: 40n, remainingBaseSize: 60n } });
    const last = trade("sig-b", { slot: 101, payload: { baseSize: 60n, remainingBaseSize: 0n } });
    tape.observe(seen(first));
    const partial = (level: string): void => {
      const { filled, status: now, baseSize, remainingBaseSize } = fillsOf(tape)[0]!;
      assert.deepEqual([filled, now, baseSize, remainingBaseSize], ["partial", level, 40n, 60n]);
    };
    partial("processed");
    tape.notice(status("sig-a", "confirmed"));
    partial("confirmed");
    // This copy says nothing about the order. That is no news about it.
    assert.deepEqual(tape.observe(seen(trade("sig-a", { payload: { baseSize: 40n } }), "confirmed")), { status: "unchanged" });
    partial("confirmed");
    tape.observe(seen(last, "confirmed"));
    assert.deepEqual(shown(tape), ["sig-a 0 buy partial confirmed", "sig-b 0 buy full confirmed"]);
    pass(MAX_AGE_MS + 1);
    partial("stale");
    tape.notice(status("sig-a", "finalized"));
    partial("finalized");
  });

  test("the rest of an order counts in base or in quote", () => {
    const { tape } = open();
    const rest = (slot: number, payload: Record<string, unknown>) => tape.observe(seen(trade("sig-" + slot, { slot, payload })));
    rest(100, { remainingQuoteSize: 1n });
    rest(101, { remainingQuoteSize: 0n });
    rest(102, { remainingBaseSize: 0n, remainingQuoteSize: 5n });
    rest(103, { remainingBaseSize: 5n, remainingQuoteSize: 0n });
    rest(104, {});
    assert.deepEqual(fillsOf(tape).map(({ filled }) => filled), ["partial", "full", "partial", "partial", "unknown"]);
    assert.deepEqual(fillsOf(tape).map(({ remainingQuoteSize }) => remainingQuoteSize), [1n, 0n, 5n, 0n, null]);
  });

  test("a later copy can add what the first one lacked", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a")));
    assert.equal(onlyFill(tape).filled, "unknown");
    tape.observe(seen(trade("sig-a", { payload: { remainingBaseSize: 3n } })));
    assert.deepEqual([onlyFill(tape).filled, onlyFill(tape).disputed], ["partial", false]);
  });

  test("copies that disagree never make a full fill", () => {
    for (const [first, second, filled] of [[0n, 5n, "unknown"], [5n, 0n, "partial"]] as const) {
      const { tape } = open();
      tape.observe(seen(trade("sig-a", { payload: { remainingBaseSize: first } })));
      tape.observe(seen(trade("sig-a", { payload: { remainingBaseSize: second } })));
      const fill = onlyFill(tape);
      assert.deepEqual([fill.filled, fill.disputed, fill.remainingBaseSize], [filled, true, first]);
    }
  });

  test("a malformed rest is refused and changes nothing", () => {
    const { tape } = open();
    for (const field of ["remainingBaseSize", "remainingQuoteSize"]) {
      for (const [value, error] of [[-1n, RangeError], [5, TypeError], ["5", TypeError], [null, TypeError]] as const) {
        const event = trade("sig-a", { payload: { [field]: value } });
        assert.throws(() => tradeFactsFromEvent(event), error);
        assert.equal(tape.observe(seen(event)).status, "refused");
      }
    }
    assert.deepEqual([fillsOf(tape), tape.snapshot().revision], [[], 0]);
  });
});

describe("marketplace fills: rollbacks", () => {
  test("a rollback marks the fills above its slot and no others", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", { slot: 100 }), "confirmed"));
    tape.observe(seen(trade("sig-b", { slot: 101, payload: { remainingBaseSize: 0n } }), "confirmed"));
    tape.observe(seen(trade("sig-c", { slot: 102, index: 0, payload: { side: "sell", remainingBaseSize: 4n } })));
    tape.observe(seen(trade("sig-c", { slot: 102, index: 1 })));
    tape.observe(seen(trade("sig-d", { slot: 103, payload: { remainingBaseSize: 0n } }), "finalized"));
    assert.deepEqual(tape.rollback({ slot: 100 }), {
      revision: 6, removed: ["sig-b:pumpfun:trade:0", "sig-c:pumpfun:trade:0", "sig-c:pumpfun:trade:1"],
      finalizedAboveSlot: ["sig-d:pumpfun:trade:0"],
    });
    assert.deepEqual(shown(tape), [
      "sig-a 0 buy unknown confirmed", "sig-b 0 buy unknown rolled-back", "sig-c 0 sell partial rolled-back",
      "sig-c 1 buy unknown rolled-back", "sig-d 0 buy full finalized",
    ]);
    assert.deepEqual(tape.snapshot().rows.map(({ signature }) => signature), ["sig-d", "sig-a"]);
    // The same notice again changes nothing.
    const before = tape.fills(MAX_AGE_MS, []);
    assert.deepEqual(tape.rollback({ slot: 100 }).removed, []);
    assert.deepEqual(tape.fills(MAX_AGE_MS, []), before);
  });

  test("a late copy from the dead fork stays rolled-back, and finality brings the fill back once", () => {
    const { tape } = open();
    const event = trade("sig-a", { slot: 105, payload: { remainingBaseSize: 0n } });
    tape.observe(seen(event, "confirmed"));
    tape.rollback({ slot: 104 });
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back"]);
    tape.observe(seen(event, "confirmed"));
    assert.equal(tape.snapshot().rows[0]?.commitment, "confirmed", "the live tape holds the copy");
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back"]);
    tape.observe(seen(event, "finalized"));
    assert.deepEqual(shown(tape), ["sig-a 0 buy full finalized"]);
  });

  test("only a trade that came again replaces its mark", () => {
    const { tape } = open();
    const both = [0, 1].map((index) => trade("sig-a", { slot: 105, index }));
    for (const event of both) tape.observe(seen(event));
    tape.rollback({ slot: 104 });
    tape.observe(seen(both[0]!));
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back", "sig-a 1 buy unknown rolled-back"]);
    tape.rollback({ slot: 104 });
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back", "sig-a 1 buy unknown rolled-back"]);
  });

  test("a fill on the new fork shows its new amounts", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", { slot: 105, payload: { baseSize: 10n } })));
    tape.rollback({ slot: 104 });
    // A status alone does not say what the new block did. The mark stays.
    assert.deepEqual(tape.notice(status("sig-a", "confirmed", 106)), { status: "ignored", reason: "unknown-signature" });
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back"]);
    tape.observe(seen(trade("sig-a", { slot: 106, payload: { baseSize: 9n } }), "confirmed"));
    const { slot, baseSize, status: now } = onlyFill(tape);
    assert.deepEqual([slot, baseSize, now], [106, 9n, "confirmed"]);
  });

  test("a fill whose transaction moved is not shown until its new block is read", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", { slot: 105, payload: { baseSize: 10n } })));
    tape.notice(status("sig-a", "confirmed", 106));
    assert.deepEqual([fillsOf(tape), tape.fills(MAX_AGE_MS, []).freshness.awaiting], [[], ["sig-a"]]);
    tape.observe(seen(trade("sig-a", { slot: 106, payload: { baseSize: 9n } }), "confirmed"));
    assert.deepEqual([onlyFill(tape).baseSize, onlyFill(tape).status], [9n, "confirmed"]);
  });

  test("a mark leaves when its block is too old to matter", () => {
    const { tape } = open({ maxUnfinalizedSlots: 20 });
    tape.observe(seen(trade("sig-a", { slot: 105 })));
    tape.rollback({ slot: 104 });
    tape.notice(clock(125));
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown rolled-back"]);
    tape.notice(clock(126));
    assert.deepEqual(shown(tape), []);
  });

  test("a finalized fill that was evicted does not come back through a rollback", () => {
    const { tape } = open({ maxTrades: 1 });
    tape.observe(seen(trade("sig-a", { slot: 100 }), "finalized"));
    tape.observe(seen(trade("sig-b", { slot: 105 }), "confirmed"));
    tape.rollback({ slot: 99 });
    assert.deepEqual(shown(tape), ["sig-b 0 buy unknown rolled-back"]);
  });

  test("the marks have a bound, and the newest rollbacks stay", () => {
    const { tape } = open({ maxTrades: 2 });
    for (const slot of [101, 102, 103]) {
      tape.observe(seen(trade("sig-" + slot, { slot })));
      tape.rollback({ slot: 100 });
    }
    assert.deepEqual(shown(tape), ["sig-102 0 buy unknown rolled-back", "sig-103 0 buy unknown rolled-back"]);
    // It counts fills, not transactions.
    for (const index of [0, 1]) tape.observe(seen(trade("sig-104", { slot: 104, index })));
    tape.rollback({ slot: 100 });
    assert.deepEqual(shown(tape), ["sig-104 0 buy unknown rolled-back", "sig-104 1 buy unknown rolled-back"]);
  });

  test("a fill that the rollback kept gets no mark", () => {
    const { tape } = open({ maxTrades: 2 });
    tape.observe(seen(trade("sig-c", { slot: 105 })));
    tape.rollback({ slot: 104 });
    tape.observe(seen(trade("sig-a", { slot: 100 })));
    tape.observe(seen(trade("sig-b", { slot: 106 })));
    tape.rollback({ slot: 104 });
    assert.deepEqual(shown(tape), [
      "sig-a 0 buy unknown processed", "sig-c 0 buy unknown rolled-back", "sig-b 0 buy unknown rolled-back",
    ]);
  });

  test("a malformed notice throws and marks nothing", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", { slot: 105 })));
    for (const notice of [{ slot: -1 }, { slot: 1.5 }, {}, null]) {
      assert.throws(() => tape.rollback(notice as never), RangeError);
    }
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown processed"]);
  });
});

describe("marketplace fills: repeats and unknowns", () => {
  test("a repeated event adds no second fill, in either id format", () => {
    const { tape } = open();
    const event = trade("sig-a", { payload: { remainingBaseSize: 1n } });
    tape.observe(seen(event));
    const before = tape.fills(MAX_AGE_MS, []);
    for (const again of [event, structuredClone(event), { ...event, id: "sig-a:0" }]) {
      assert.deepEqual(tape.observe(seen(again)), { status: "unchanged" });
    }
    assert.deepEqual(tape.fills(MAX_AGE_MS, []), before);
    assert.equal(before.fills.length, 1);
    tape.observe(seen(event, "finalized"));
    tape.observe(seen(event));
    assert.deepEqual(shown(tape), ["sig-a 0 buy partial finalized"], "a weaker repeat lowers nothing");
  });

  test("an unknown side or amount stays unknown and never becomes zero", () => {
    const { tape } = open();
    tape.observe(seen(trade("sig-a", {
      envelope: { mint: undefined }, payload: { side: undefined, price: null, quoteSize: undefined, quoteMint: undefined },
    })));
    const { side, filled, baseSize, quoteSize, price, quoteMint, quoteDecimals, mint, pool, transactionIndex } = onlyFill(tape);
    assert.deepEqual([side, filled, baseSize], ["unknown", "unknown", 10n]);
    assert.deepEqual([quoteSize, price, quoteMint, quoteDecimals, mint, pool, transactionIndex], Array(7).fill(null));
    // An observed zero is not an unknown amount.
    tape.observe(seen(trade("sig-b", { slot: 101, payload: { quoteSize: 0n } })));
    assert.equal(fillsOf(tape)[1]?.quoteSize, 0n);
    // The indexer writes this word for a quote token that it cannot name.
    tape.observe(seen(trade("sig-c", { slot: 102, payload: { price: null, quoteSize: undefined, quoteMint: "unknown" } })));
    assert.deepEqual([fillsOf(tape)[2]?.quoteMint, fillsOf(tape)[2]?.quoteSize], [null, null]);
  });

  test("a trade with an unreadable base amount or side is refused by name", () => {
    const { tape } = open();
    const step = (payload: Record<string, unknown>) => tape.observe(seen(trade("sig-a", { payload })));
    for (const baseSize of [undefined, null, 0n, 10]) {
      const result = step({ baseSize });
      assert.ok(result.status === "refused" && /base size/.test(result.message), String(baseSize));
    }
    const result = step({ side: "hold" });
    assert.ok(result.status === "refused" && /side/.test(result.message));
    assert.deepEqual(fillsOf(tape), []);
  });
});

describe("marketplace fills: what the feed can vouch for", () => {
  test("without news a level reads stale and nothing is full, but finalized stays", () => {
    const { tape, pass } = open();
    const full = { remainingBaseSize: 0n };
    tape.observe(seen(trade("sig-a", { slot: 100, payload: full }), "finalized"));
    tape.observe(seen(trade("sig-b", { slot: 101, payload: full }), "confirmed"));
    pass(MAX_AGE_MS - 9_000);
    assert.deepEqual(shown(tape), ["sig-a 0 buy full finalized", "sig-b 0 buy full confirmed"]);
    pass(1);
    assert.deepEqual(shown(tape), ["sig-a 0 buy full finalized", "sig-b 0 buy unknown stale"]);
    assert.equal(tape.fills(MAX_AGE_MS, []).freshness.label, "stale");
  });

  test("a feed without a slot clock never shows a live level", () => {
    const tape = createMarketplaceFillTape({
      network: "devnet", maxTrades: 9, maxUnfinalizedSlots: 150, maxSubscribers: 1, maxQueuedUpdates: 1,
      now: () => 0, wallNow: () => (T0 + 110) * 1_000,
    });
    tape.observe(seen(trade("sig-a"), "confirmed"));
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown stale"]);
    tape.notice(clock(110));
    assert.deepEqual(shown(tape), ["sig-a 0 buy unknown confirmed"]);
  });

  test("a gap leaves the fills up to its end in doubt until a backfill closes it", () => {
    const { tape } = open();
    const full = { remainingBaseSize: 0n };
    tape.observe(seen(trade("sig-a", { slot: 100, payload: full }), "finalized"));
    tape.observe(seen(trade("sig-b", { slot: 101, payload: full }), "confirmed"));
    tape.observe(seen(trade("sig-c", { slot: 104, payload: full }), "confirmed"));
    const read = (gaps: LiveTapeGaps): [string, string[]] => {
      const { freshness, fills } = tape.fills(MAX_AGE_MS, gaps);
      return [freshness.label, fills.map(({ filled, status: level }) => filled + " " + level)];
    };
    assert.deepEqual(read([{ from: 101, to: 103 }]), ["partial", ["full finalized", "unknown stale", "full confirmed"]]);
    for (const gaps of ["unknown", [{ from: 103, to: null }]] as const) {
      assert.deepEqual(read(gaps), ["partial", ["full finalized", "unknown stale", "unknown stale"]]);
    }
    assert.deepEqual(read([]), ["live", ["full finalized", "full confirmed", "full confirmed"]]);
  });

  test("a list without fills is empty only when the feed can vouch for it", () => {
    const { tape, pass } = open();
    const label = (gaps: LiveTapeGaps): string => {
      const { freshness, fills } = tape.fills(MAX_AGE_MS, gaps);
      assert.deepEqual(fills, []);
      return freshness.label;
    };
    assert.deepEqual([label([]), label("unknown"), label([{ from: 5, to: 5 }])], ["empty", "unknown", "unknown"]);
    pass(MAX_AGE_MS + 1);
    assert.equal(label([]), "unknown");
  });

  test("a made-up trade says so on every network", () => {
    for (const [network, synthetic, simulated] of [
      ["synthetic", undefined, true], ["devnet", true, true], ["devnet", "yes", true], ["devnet", null, true],
      ["devnet", false, false], ["localnet", undefined, false],
    ] as const) {
      const { tape } = open({ network });
      tape.observe(seen(trade("sig-a", { payload: { synthetic } })));
      assert.equal(onlyFill(tape).simulated, simulated, network + " " + String(synthetic));
      assert.equal(tape.fills(MAX_AGE_MS, []).network, network);
    }
    // One marked copy is enough. A copy without the marker does not undo it.
    const { tape } = open();
    for (const payload of [{}, { synthetic: true }, {}]) tape.observe(seen(trade("sig-a", { payload })));
    assert.equal(onlyFill(tape).simulated, true);
  });

  test("mainnet and a bad age limit are refused", () => {
    assert.throws(() => open({ network: "mainnet" as never }), /devnet, localnet or synthetic/);
    for (const maxAgeMs of [0, -1, 1.5, Number.NaN]) assert.throws(() => open().tape.fills(maxAgeMs, []), RangeError);
    assert.throws(() => open().tape.fills(MAX_AGE_MS, undefined as never), TypeError);
  });
});

/** Small deterministic generator (mulberry32). */
function generator(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}

test("random feeds: every label follows a simple model of what was delivered and rolled back", () => {
  const LEVELS: readonly StreamCommitment[] = ["processed", "confirmed", "finalized"];
  const tally = { live: 0, finalized: 0, rolledBack: 0, partial: 0, full: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    const next = generator(seed);
    const { tape } = open();
    // Each signature has one block and one amount. So a record of levels is a full model here. Rank -1: rolled back.
    const model: Record<string, { event: EventEnvelope; rank: number; needs: number }> = {};
    const abandoned: { signature: string; slot: number; above: number; needs: number }[] = [];
    for (let step = 0; step < 40; step += 1) {
      if (next(6) === 0) {
        const above = 98 + next(10);
        tape.rollback({ slot: above });
        for (const [signature, known] of Object.entries(model)) {
          const { rank, event: { slot } } = known;
          if (rank < 0 || rank === 2 || slot <= above) continue;
          abandoned.push({ signature, slot, above, needs: rank + 1 });
          known.rank = -1;
        }
        continue;
      }
      const number = next(9);
      const signature = "sig-" + number;
      const rest = [undefined, 0n, 7n][number % 3];
      const event = trade(signature, {
        slot: 99 + number, payload: { baseSize: HUGE + BigInt(number), side: number % 2 === 0 ? "buy" : "sell", remainingBaseSize: rest },
      });
      const rank = next(3);
      tape.observe(seen(event, LEVELS[rank]!));
      const known = (model[signature] ??= { event, rank: -1, needs: 0 });
      if (known.rank < 0) {
        // The trade enters. An abandoned block at or above its own asks for a stronger level than it had.
        known.needs = Math.max(0, ...abandoned
          .filter((each) => event.slot <= each.slot && (event.slot > each.above || each.signature === signature))
          .map(({ needs }) => needs));
      }
      known.rank = Math.max(known.rank, rank);
      if (known.rank >= known.needs) known.needs = 0;
    }
    const fills = fillsOf(tape);
    assert.deepEqual(fills.map(({ id }) => id), Object.values(model).map(({ event }) => event).sort(compareEvents).map(({ id }) => id));
    for (const { signature, status: now, filled, baseSize, side } of fills) {
      const { event, rank, needs } = model[signature]!;
      const payload = event.payload as TradePayload;
      assert.deepEqual([baseSize, side], [payload.baseSize, payload.side]);
      if (rank === 2) { assert.equal(now, "finalized"); tally.finalized += 1; }
      else if (rank < 0 || needs > 0) { assert.equal(now, "rolled-back"); tally.rolledBack += 1; }
      else { assert.equal(now, LEVELS[rank]); tally.live += 1; }
      const rest = payload.remainingBaseSize;
      const expected = rest === undefined ? "unknown" : rest > 0n ? "partial" : now === "rolled-back" ? "unknown" : "full";
      assert.equal(filled, expected);
      if (filled === "partial") tally.partial += 1;
      if (filled === "full") tally.full += 1;
    }
  }
  for (const [name, count] of Object.entries(tally)) assert.ok(count > 20, name + " was hardly tested: " + count);
});

// The marks are public trade data in process memory. Run from the repo root.
test("the fill tape allocates nothing that the privacy data map gate counts as storage", async () => {
  const gate = await import(pathToFileURL(join(process.cwd(), "scripts/privacy-data-map.mjs")).href) as {
    storageSignals: (path: string, source: string) => string[];
  };
  const path = "packages/stream/src/marketplace-fill-tape.ts";
  assert.deepEqual(gate.storageSignals(path, readFileSync(join(process.cwd(), path), "utf8")), []);
});
