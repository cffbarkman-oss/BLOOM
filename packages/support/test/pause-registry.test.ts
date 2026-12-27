import assert from "node:assert/strict";
import test from "node:test";
import {
  AlphaPauseError, FRESH_REVIEW_LABEL, PAUSE_CHAIN_GENESIS, PAUSE_SCOPE_ORDER,
  createAlphaPauses, pauseRecordHash, replayAlphaPauses,
} from "../src/pause-registry.js";
import type { PauseChainRecord, PauseInput, PauseRecord, PauseQuery, UnpauseInput } from "../src/pause-registry.js";

// Synthetic ids only. Devnet alpha rules; nothing here touches a chain.
function stepClock(): () => string {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 11, 18, 9, 0, tick++)).toISOString();
}
function code(expected: AlphaPauseError["code"], sequence: number | null = null) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof AlphaPauseError);
    assert.equal(error.code, expected);
    assert.equal(error.sequence, sequence);
    return true;
  };
}
const venueHalt: PauseInput = { scope: "venue", id: "venue-demo", gate: "G6", actor: "system", reason: "Venue program changed on read data." };
function review(ref: string) {
  return { ref, label: FRESH_REVIEW_LABEL } as const;
}
function lift(pauseId: string, ref = "rev-fix-1"): UnpauseInput {
  return { pauseId, actor: "owner", reason: "Decoder update reviewed and merged.", freshReviewRef: review(ref) };
}
function hit(result: PauseRecord | false): PauseRecord {
  assert.notEqual(result, false);
  return result as PauseRecord;
}
const tradeQuery: PauseQuery = { action: "trade", participant: "p-ann", token: "tok-a", venue: "venue-demo" };

test("agent and system unpause are refused and the pause stays", () => {
  const pauses = createAlphaPauses(stepClock());
  const record = pauses.pause({ ...venueHalt, actor: "agent", incidentId: "inc-7" });
  const before = pauses.history();
  for (const actor of ["agent", "system"] as const) {
    assert.throws(() => pauses.unpause({ ...lift(record.hash), actor }), code("denied"));
  }
  // An agent is denied even when the rest of its request is also wrong.
  assert.throws(() => pauses.unpause({ pauseId: "nope", actor: "agent", reason: "", freshReviewRef: review("x") }), code("denied"));
  assert.throws(() => pauses.unpause({ ...lift(record.hash), actor: "admin" as "owner" }), code("invalid"));
  assert.deepEqual(pauses.history(), before);
  assert.equal(pauses.isPaused(tradeQuery), record);
  assert.equal(record.incidentId, "inc-7");
});

test("owner unpause needs a reason and a fresh review", () => {
  const pauses = createAlphaPauses(stepClock());
  const record = pauses.pause(venueHalt);
  const good = lift(record.hash);
  for (const reason of ["", "   ", "\n\t"]) {
    assert.throws(() => pauses.unpause({ ...good, reason }), code("reason-required"));
  }
  assert.throws(() => pauses.unpause({ ...good, reason: 7 as unknown as string }), code("reason-required"));
  const { reason: _reason, ...noReason } = good;
  assert.throws(() => pauses.unpause(noReason as UnpauseInput), code("invalid"));
  assert.throws(() => pauses.unpause({ ...good, reason: "x".repeat(501) }), code("invalid"));
  assert.throws(() => pauses.unpause({ ...good, reason: "ok\u0000" }), code("invalid"));
  // The review label must say same-model review, word for word.
  for (const freshReviewRef of [
    { ref: "rev-1", label: "independent approval" },
    { ref: "", label: FRESH_REVIEW_LABEL },
    { ref: "rev-1", label: FRESH_REVIEW_LABEL, approved: true },
    null,
  ]) {
    assert.throws(() => pauses.unpause({ ...good, freshReviewRef } as unknown as UnpauseInput),
      (error: unknown) => error instanceof AlphaPauseError && (error.code === "review-required" || error.code === "invalid"));
  }
  assert.equal(pauses.history().length, 1);
  assert.equal(pauses.isPaused(tradeQuery), record);

  const lifted = pauses.unpause(good);
  assert.equal(lifted.actor, "owner");
  assert.equal(lifted.pauseId, record.hash);
  assert.deepEqual(lifted.freshReviewRef, { ref: "rev-fix-1", label: "same-model review, not independent approval" });
  assert.equal(pauses.isPaused(tradeQuery), false);
  assert.throws(() => pauses.unpause({ ...good, freshReviewRef: review("rev-fix-2") }), code("not-paused"));

  // A review reference checks one fix. Reusing it for another unpause is refused.
  const again = pauses.pause(venueHalt);
  assert.notEqual(again.hash, record.hash);
  assert.throws(() => pauses.unpause(lift(again.hash, "rev-fix-1")), code("review-reused"));
  assert.throws(() => pauses.unpause(lift("f".repeat(64), "rev-fix-3")), code("unknown-pause"));
  assert.throws(() => pauses.unpause(lift(lifted.hash, "rev-fix-3")), code("unknown-pause"));
  assert.equal(pauses.unpause(lift(again.hash, "rev-fix-3")).pauseId, again.hash);
});

test("isPaused returns the narrowest active pause", () => {
  assert.deepEqual(PAUSE_SCOPE_ORDER, ["participant", "token", "venue", "feature", "alpha"]);
  const pauses = createAlphaPauses(stepClock());
  const alpha = pauses.pause({ scope: "alpha", id: "alpha", gate: "G11", actor: "system", reason: "Open S1 incident." });
  const feature = pauses.pause({ scope: "feature", id: "trade", gate: "G5", actor: "system", reason: "Cluster check failed." });
  const venue = pauses.pause(venueHalt);
  const token = pauses.pause({ scope: "token", id: "tok-a", gate: "G8", actor: "agent", reason: "Ledger and chain disagree." });
  const person = pauses.pause({ scope: "participant", id: "p-ann", gate: "G4", actor: "owner", reason: "Paused pending review." });
  const steps = [[person, "rev-a"], [token, "rev-b"], [venue, "rev-c"], [feature, "rev-d"], [alpha, "rev-e"]] as const;
  for (const [expected, ref] of steps) {
    assert.equal(pauses.isPaused(tradeQuery), expected);
    pauses.unpause(lift(expected.hash, ref));
  }
  assert.equal(pauses.isPaused(tradeQuery), false);
  assert.equal(pauses.active().length, 0);
});

test("scope matching ignores unrelated pauses", () => {
  const pauses = createAlphaPauses(stepClock());
  const first = pauses.pause({ scope: "token", id: "tok-b", gate: "G8", actor: "agent", reason: "First." });
  const second = pauses.pause({ scope: "token", id: "tok-b", gate: "G11", actor: "agent", reason: "Second." });
  pauses.pause({ scope: "participant", id: "p-bob", gate: "G4", actor: "owner", reason: "Other person." });
  pauses.pause({ scope: "feature", id: "claim", gate: "G8", actor: "system", reason: "Claims only." });
  assert.equal(pauses.isPaused(tradeQuery), false);
  assert.equal(hit(pauses.isPaused({ ...tradeQuery, action: "claim" })).gate, "G8");
  assert.equal(pauses.isPaused({ action: "access", participant: "p-ann", token: null, venue: null }), false);
  assert.equal(hit(pauses.isPaused({ action: "access", participant: "p-bob", token: null, venue: null })).id, "p-bob");
  // Two active pauses in one scope: the earlier one is reported, the later one still holds.
  assert.equal(pauses.isPaused({ ...tradeQuery, token: "tok-b" }), first);
  pauses.unpause(lift(first.hash));
  assert.equal(pauses.isPaused({ ...tradeQuery, token: "tok-b" }), second);
  // A null scope never matches a pause on that scope.
  assert.equal(pauses.isPaused({ ...tradeQuery, token: null }), false);
});

test("exit is never paused, even under every scope", () => {
  const pauses = createAlphaPauses(stepClock());
  pauses.pause({ scope: "alpha", id: "alpha", gate: "G11", actor: "system", reason: "Open S1 incident." });
  pauses.pause({ scope: "participant", id: "p-ann", gate: "G4", actor: "owner", reason: "Paused." });
  pauses.pause({ scope: "token", id: "tok-a", gate: "G10", actor: "agent", reason: "Phishing link." });
  pauses.pause(venueHalt);
  for (const feature of ["launch", "trade", "claim"] as const) {
    pauses.pause({ scope: "feature", id: feature, gate: "G5", actor: "system", reason: "Cluster check failed." });
  }
  assert.equal(pauses.active().length, 7);
  assert.equal(pauses.isPaused({ ...tradeQuery, action: "exit" }), false);
  assert.equal(pauses.isPaused({ action: "exit", participant: null, token: null, venue: null }), false);
  // A malformed exit query still answers false. Exit is never blocked.
  assert.equal(pauses.isPaused({ action: "exit" } as PauseQuery), false);
  assert.equal(pauses.isPaused({ action: "exit", participant: 5, extra: 1 } as unknown as PauseQuery), false);
  // Every other action is paused.
  for (const action of ["access", "launch", "trade", "claim"] as const) {
    assert.notEqual(pauses.isPaused({ ...tradeQuery, action }), false);
  }
});

test("pause input is checked and fails closed", () => {
  const pauses = createAlphaPauses(stepClock());
  const bad: unknown[] = [
    { ...venueHalt, scope: "wallet" },
    { ...venueHalt, actor: "admin" },
    { ...venueHalt, gate: "G12" },
    { ...venueHalt, gate: "G0" },
    { ...venueHalt, id: "" },
    { ...venueHalt, id: "bad id" },
    { ...venueHalt, id: "x".repeat(129) },
    { ...venueHalt, incidentId: "" },
    { ...venueHalt, incidentId: null },
    { ...venueHalt, extra: true },
    { scope: "alpha", id: "wave-1", gate: "G11", actor: "system", reason: "Whole alpha." },
    { scope: "feature", id: "access", gate: "G5", actor: "system", reason: "Not a feature." },
    { scope: "feature", id: "exit", gate: "G5", actor: "system", reason: "Exit is never paused." },
    new Proxy({ ...venueHalt }, {}),
    Object.assign(Object.create({ inherited: 1 }), venueHalt),
    Object.defineProperty({ ...venueHalt }, "reason", { get: () => "flip", enumerable: true }),
    null,
    [venueHalt],
  ];
  for (const input of bad) assert.throws(() => pauses.pause(input as PauseInput), code("invalid"));
  assert.throws(() => pauses.pause({ ...venueHalt, reason: " " }), code("reason-required"));
  assert.equal(pauses.history().length, 0);
  assert.equal(pauses.head(), PAUSE_CHAIN_GENESIS);

  const broken = createAlphaPauses(() => "2026-12-18 09:00");
  assert.throws(() => broken.pause(venueHalt), code("invalid"));
  assert.equal(broken.history().length, 0);
  assert.throws(() => createAlphaPauses("now" as unknown as () => string), code("invalid"));

  assert.throws(() => pauses.isPaused({ ...tradeQuery, action: "withdraw" as "trade" }), code("invalid"));
  assert.throws(() => pauses.isPaused({ action: "trade", participant: "p-ann", token: "tok-a" } as PauseQuery), code("invalid"));
  assert.throws(() => pauses.isPaused({ ...tradeQuery, venue: "" }), code("invalid"));
});

test("repeat pause appends nothing and records are frozen", () => {
  const pauses = createAlphaPauses(stepClock());
  const record = pauses.pause(venueHalt);
  assert.equal(pauses.pause({ ...venueHalt, actor: "agent", reason: "Seen again." }), record);
  assert.equal(pauses.history().length, 1);
  const other = pauses.pause({ ...venueHalt, gate: "G11" });
  assert.equal(pauses.history().length, 2);
  assert.equal(record.sequence, 0);
  assert.equal(record.previousHash, PAUSE_CHAIN_GENESIS);
  assert.equal(other.previousHash, record.hash);
  assert.equal(pauses.head(), other.hash);
  assert.equal(record.at, "2026-12-18T09:00:00.000Z");
  assert.equal(record.hash, pauseRecordHash(record));
  assert.match(record.hash, /^[0-9a-f]{64}$/u);
  assert.ok(Object.isFrozen(record));
  assert.ok(Object.isFrozen(pauses.history()));
  assert.ok(Object.isFrozen(pauses));
  assert.throws(() => { (record as { reason: string }).reason = "changed"; }, TypeError);
  assert.throws(() => { (pauses.history() as PauseChainRecord[]).pop(); }, TypeError);
  const lifted = pauses.unpause(lift(record.hash));
  assert.ok(Object.isFrozen(lifted.freshReviewRef));
});

function sample(): { chain: PauseChainRecord[]; head: string } {
  const pauses = createAlphaPauses(stepClock());
  const first = pauses.pause({ ...venueHalt, incidentId: "inc-1" });
  pauses.pause({ scope: "participant", id: "p-ann", gate: "G4", actor: "agent", reason: "Reported link." });
  pauses.unpause(lift(first.hash));
  pauses.pause({ scope: "token", id: "tok-a", gate: "G9", actor: "system", reason: "Outcome unknown." });
  return { chain: pauses.history().map(record => ({ ...record })), head: pauses.head() };
}
function relink(chain: PauseChainRecord[]): PauseChainRecord[] {
  // An attacker who recomputes every hash and link after an edit.
  let previousHash = PAUSE_CHAIN_GENESIS;
  return chain.map((record, sequence) => {
    const { hash: _hash, ...rest } = { ...record, sequence, previousHash };
    const hash = pauseRecordHash(rest);
    previousHash = hash;
    return { ...rest, hash } as PauseChainRecord;
  });
}

test("replay round-trips an intact chain", () => {
  const { chain, head } = sample();
  const replayed = replayAlphaPauses(chain, stepClock(), head);
  assert.equal(replayed.head(), head);
  assert.deepEqual(replayed.history(), chain);
  assert.equal(hit(replayed.isPaused(tradeQuery)).scope, "participant");
  assert.equal(replayed.active().length, 2);
  // The replayed chain keeps the rules. A used review ref stays used.
  const token = replayed.active()[1];
  assert.throws(() => replayed.unpause(lift(token.hash, "rev-fix-1")), code("review-reused"));
  assert.equal(replayed.unpause(lift(token.hash, "rev-fix-9")).sequence, 4);
  assert.equal(replayAlphaPauses([], stepClock(), PAUSE_CHAIN_GENESIS).head(), PAUSE_CHAIN_GENESIS);
  assert.deepEqual(relink(chain), chain);
});

test("replay detects tampering", () => {
  const { chain, head } = sample();
  const clock = stepClock();
  const edited = chain.map(record => ({ ...record }));
  (edited[1] as { reason: string }).reason = "Nothing happened.";
  assert.throws(() => replayAlphaPauses(edited, clock), code("tampered", 1));

  assert.throws(() => replayAlphaPauses([chain[0], chain[2], chain[3]], clock), code("tampered", 1));
  assert.throws(() => replayAlphaPauses([chain[1], chain[0], chain[2], chain[3]], clock), code("tampered", 0));
  assert.throws(() => replayAlphaPauses([...chain, chain[3]], clock), code("tampered", 4));
  assert.throws(() => replayAlphaPauses(chain.slice(0, 3), clock, head), code("tampered", 3));
  assert.throws(() => replayAlphaPauses(chain, clock, "0".repeat(63) + "1"), code("tampered", 4));
  assert.throws(() => replayAlphaPauses([{ ...chain[0], extra: 1 }], clock), code("tampered", 0));
  assert.throws(() => replayAlphaPauses([{ ...chain[0], kind: "resume" }], clock), code("tampered", 0));
  assert.throws(() => replayAlphaPauses([{ ...chain[0], sequence: 1 }], clock), code("tampered", 0));
  assert.throws(() => replayAlphaPauses([{ ...chain[0], hash: "A".repeat(64) }], clock), code("tampered", 0));
  assert.throws(() => replayAlphaPauses([{ ...chain[0], at: "yesterday" }], clock), code("tampered", 0));
  const holey: unknown[] = [];
  holey.length = 1;
  assert.throws(() => replayAlphaPauses(holey, clock), code("tampered", 0));

  // Recomputed hashes do not help. Replay checks every rule again.
  const agentLift = relink(chain.map((record, i) => (i === 2 ? { ...record, actor: "agent" } : record) as PauseChainRecord));
  assert.throws(() => replayAlphaPauses(agentLift, clock), code("tampered", 2));
  const noReason = relink(chain.map((record, i) => (i === 2 ? { ...record, reason: " " } : record)));
  assert.throws(() => replayAlphaPauses(noReason, clock), code("tampered", 2));
  const wrongLabel = relink(chain.map((record, i) =>
    (i === 2 ? { ...record, freshReviewRef: { ref: "rev-fix-1", label: "independent approval" } } : record) as PauseChainRecord));
  assert.throws(() => replayAlphaPauses(wrongLabel, clock), code("tampered", 2));
  const early = relink([chain[2], chain[0], chain[1], chain[3]]);
  assert.throws(() => replayAlphaPauses(early, clock), code("tampered", 0));
  const duplicate = relink([chain[0], chain[0]]);
  assert.throws(() => replayAlphaPauses(duplicate, clock), code("tampered", 1));
  // A relinked chain cut short passes its own links, not the trusted head.
  const cut = relink(chain.slice(0, 3));
  assert.equal(replayAlphaPauses(cut, clock).head(), chain[2].hash);
  assert.throws(() => replayAlphaPauses(cut, clock, head), code("tampered", 3));

  assert.throws(() => replayAlphaPauses("[]" as unknown as unknown[], clock), code("invalid"));
});
