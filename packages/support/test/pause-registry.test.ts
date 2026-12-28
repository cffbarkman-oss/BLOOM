import assert from "node:assert/strict";
import test from "node:test";
import { createAlphaGateTriggers } from "../src/alpha-gate-triggers.js";
import {
  AlphaPauseError, FRESH_REVIEW_LABEL, PAUSE_CHAIN_GENESIS, PAUSE_SCOPE_ORDER,
  createAlphaPauses, pauseRecordHash, replayAlphaPauses,
} from "../src/pause-registry.js";
import type {
  PauseChainRecord, PauseInput, PauseRecord, PauseRepeatRecord, PauseQuery, UnpauseInput,
} from "../src/pause-registry.js";

// Synthetic ids only. Devnet alpha rules; nothing here touches a chain.
function stepClock(start = 0): () => string {
  let tick = start;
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

test("same actor and incident again appends nothing; records are frozen", () => {
  const pauses = createAlphaPauses(stepClock());
  const record = pauses.pause(venueHalt);
  assert.equal(pauses.pause({ ...venueHalt, reason: "Seen again." }), record);
  assert.equal(pauses.history().length, 1);
  assert.deepEqual(pauses.repeats(record.hash), []);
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
  // The live clock carries on after the stored chain's last time.
  const replayed = replayAlphaPauses(chain, stepClock(10), head);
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

test("a repeat by another actor or incident is a linked record", () => {
  const pauses = createAlphaPauses(stepClock());
  const root = pauses.pause(venueHalt);
  const byAgent = { ...venueHalt, actor: "agent", reason: "Agent saw the change too." } as const;
  assert.equal(pauses.pause(byAgent), root);
  assert.equal(pauses.history().length, 2);
  const first = pauses.history()[1] as PauseRepeatRecord;
  assert.deepEqual({ ...first }, {
    kind: "repeat", repeatOf: root.hash, actor: "agent", incidentId: null,
    reason: "Agent saw the change too.", sequence: 1, at: "2026-12-18T09:00:01.000Z",
    previousHash: root.hash, hash: first.hash,
  });
  assert.equal(first.hash, pauseRecordHash(first));
  assert.ok(Object.isFrozen(first));

  // Same actor as the pause, but another incident: recorded.
  assert.equal(pauses.pause({ ...venueHalt, incidentId: "inc-7", reason: "Second report." }), root);
  // The agent again, with no incident: already on a repeat, so nothing is appended.
  assert.equal(pauses.pause({ ...byAgent, reason: "Agent saw it once more." }), root);
  assert.equal(pauses.history().length, 3);
  // Owner with incident inc-7: that pair is new, so it is recorded.
  assert.equal(pauses.pause({ ...venueHalt, actor: "owner", incidentId: "inc-7", reason: "Owner confirms." }), root);
  const linked = pauses.repeats(root.hash);
  assert.deepEqual(linked.map(record => [record.actor, record.incidentId, record.sequence]),
    [["agent", null, 1], ["system", "inc-7", 2], ["owner", "inc-7", 3]]);
  assert.deepEqual(linked, pauses.history().slice(1));
  assert.ok(Object.isFrozen(linked));

  // Repeats hold nothing of their own: one active pause, reported as before.
  assert.deepEqual(pauses.active(), [root]);
  assert.equal(pauses.isPaused(tradeQuery), root);
  // A repeat is not a pause, so it cannot be lifted on its own.
  assert.throws(() => pauses.unpause(lift(first.hash)), code("unknown-pause"));
  // A bad repeat fails closed like any pause and appends nothing.
  assert.throws(() => pauses.pause({ ...byAgent, actor: "admin" as "agent" }), code("invalid"));
  assert.throws(() => pauses.pause({ ...byAgent, incidentId: "inc 8" }), code("invalid"));
  assert.throws(() => pauses.pause({ ...byAgent, incidentId: "inc-8", reason: "" }), code("reason-required"));
  assert.throws(() => pauses.repeats("nope"), code("invalid"));
  assert.equal(pauses.history().length, 4);

  // Lifting the pause lifts its repeats. The trail stays readable.
  pauses.unpause(lift(root.hash));
  assert.equal(pauses.isPaused(tradeQuery), false);
  assert.equal(pauses.repeats(root.hash).length, 3);
  // After the lift, the agent's report starts a fresh pause, not a repeat.
  const fresh = pauses.pause(byAgent);
  assert.equal(fresh.kind, "pause");
  assert.notEqual(fresh.hash, root.hash);
  assert.deepEqual(pauses.repeats(fresh.hash), []);
  assert.deepEqual(pauses.repeats("f".repeat(64)), []);
});

function withRepeats(): { chain: PauseChainRecord[]; head: string; root: PauseRecord } {
  const pauses = createAlphaPauses(stepClock());
  const root = pauses.pause(venueHalt);
  pauses.pause({ ...venueHalt, actor: "agent", reason: "Agent report." });
  pauses.pause({ ...venueHalt, incidentId: "inc-7", reason: "Incident report." });
  pauses.unpause(lift(root.hash));
  return { chain: pauses.history().map(record => ({ ...record })), head: pauses.head(), root };
}

test("replay checks repeat records and their links", () => {
  const { chain, head, root } = withRepeats();
  const replayed = replayAlphaPauses(chain, stepClock(10), head);
  assert.deepEqual(replayed.history(), chain);
  assert.equal(replayed.repeats(root.hash).length, 2);
  assert.equal(replayed.isPaused(tradeQuery), false);

  const clock = stepClock(10);
  const swap = (index: number, change: Record<string, unknown>): PauseChainRecord[] =>
    chain.map((record, i) => (i === index ? { ...record, ...change } : record) as PauseChainRecord);
  // An edit without new hashes.
  assert.throws(() => replayAlphaPauses(swap(1, { reason: "Edited." }), clock), code("tampered", 1));
  // Forged with recomputed hashes: each still breaks a rule.
  for (const change of [
    { actor: "agent", incidentId: null },
    { incidentId: null },
    { repeatOf: "f".repeat(64) },
    { repeatOf: "F".repeat(64) },
    { actor: "admin" },
    { incidentId: "" },
    { reason: " " },
    { reason: "Lone \ud800 half." },
  ]) {
    const forged = relink(swap(2, change));
    assert.throws(() => replayAlphaPauses(forged, clock), code("tampered", 2));
  }
  // The same actor and incident as the pause it links to.
  assert.throws(() => replayAlphaPauses(relink(swap(1, { actor: "system" })), clock), code("tampered", 1));
  // Linked to a record that is not a pause.
  assert.throws(() => replayAlphaPauses(relink(swap(2, { repeatOf: chain[1].hash })), clock), code("tampered", 2));
  // Linked to a pause that was already lifted. Times stay in order, so only the lift rule fires.
  const late = relink([chain[0], chain[3], { ...chain[1], at: chain[3].at } as PauseChainRecord]);
  assert.throws(() => replayAlphaPauses(late, clock), code("tampered", 2));
  // A repeat stored as a second pause record.
  const asPause = relink([chain[0], { ...root, actor: "agent", reason: "Agent report." }]);
  assert.throws(() => replayAlphaPauses(asPause, clock), code("tampered", 1));
  // Wrong shape.
  const { repeatOf: _repeatOf, ...unlinked } = chain[1] as PauseRepeatRecord;
  assert.throws(() => replayAlphaPauses([chain[0], unlinked], clock), code("tampered", 1));
  assert.throws(() => replayAlphaPauses([chain[0], { ...chain[1], gate: "G6" }], clock), code("tampered", 1));
});

test("a reason must be well-formed Unicode", () => {
  const pauses = createAlphaPauses(stepClock());
  // A lone surrogate hashes like U+FFFD, so two reasons would share one hash.
  const loose = { kind: "pause", sequence: 0, at: "2026-12-18T09:00:00.000Z", previousHash: PAUSE_CHAIN_GENESIS,
    scope: "venue", id: "venue-demo", gate: "G6", actor: "system", incidentId: null } as const;
  assert.equal(pauseRecordHash({ ...loose, reason: "a\ud800" }), pauseRecordHash({ ...loose, reason: "a\ufffd" }));
  for (const reason of ["a\ud800", "\udc00", "x\ud83d", "\udc15\ud83d", "ok \ud800\ud800"]) {
    assert.throws(() => pauses.pause({ ...venueHalt, reason }), code("invalid"));
  }
  assert.equal(pauses.history().length, 0);
  const root = pauses.pause({ ...venueHalt, reason: "Paired \ud83d\udc15 is fine, as is \ufffd." });
  assert.equal(root.reason, "Paired \ud83d\udc15 is fine, as is \ufffd.");
  // The repeat and unpause paths use the same rule.
  assert.throws(() => pauses.pause({ ...venueHalt, actor: "agent", reason: "\udfff" }), code("invalid"));
  assert.throws(() => pauses.unpause({ ...lift(root.hash), reason: "Fixed \udbff" }), code("invalid"));
  assert.equal(pauses.history().length, 1);
  assert.equal(pauses.unpause(lift(root.hash)).pauseId, root.hash);

  const { chain } = sample();
  const forged = relink(chain.map((record, i) => (i === 1 ? { ...record, reason: "Lone \udc00" } : record)));
  assert.throws(() => replayAlphaPauses(forged, stepClock(10)), code("tampered", 1));
});

test("a clock that steps back never blocks a pause", () => {
  const last = "2026-12-18T09:00:05.000Z";
  let reading: unknown = last;
  const pauses = createAlphaPauses(() => reading as string);
  const venue = pauses.pause(venueHalt);
  const halt = { scope: "alpha", id: "alpha", gate: "G11", reason: "Open S1 incident." } as const;
  const access: PauseQuery = { action: "access", participant: "p-ann", token: null, venue: null };
  assert.equal(pauses.isPaused(access), false);

  // One millisecond behind, then years behind: both stop the whole alpha at the last record's time.
  reading = "2026-12-18T09:00:04.999Z";
  const bySystem = pauses.pause({ ...halt, actor: "system" });
  assert.equal(pauses.isPaused(access), bySystem);
  reading = "1970-01-01T00:00:00.000Z";
  const byOwner = pauses.pause({ ...halt, gate: "G1", actor: "owner" });
  assert.deepEqual([bySystem, byOwner].map(record => [record.kind, record.actor, record.at, record.sequence]),
    [["pause", "system", last, 1], ["pause", "owner", last, 2]]);

  // A repeat links at that time too. The same actor and incident again still appends nothing.
  const repeat = { ...halt, actor: "agent", incidentId: "inc-9", reason: "Agent saw it too." } as const;
  assert.equal(pauses.pause(repeat), bySystem);
  assert.equal(pauses.pause(repeat), bySystem);
  assert.deepEqual(pauses.repeats(bySystem.hash).map(record => [record.actor, record.at, record.sequence]), [["agent", last, 3]]);
  assert.deepEqual(pauses.active(), [venue, bySystem, byOwner]);
  assert.equal(pauses.history().length, 4);
  const stored = pauses.history().map(record => ({ ...record }));
  assert.deepEqual(replayAlphaPauses(stored, () => last, pauses.head()).history(), stored);

  // The last record's time stands in for a clock that is behind, never for a broken one.
  const readings = ["", "yesterday", "2026-12-18 09:00", "2026-13-40T00:00:00.000Z", "2026-12-18T09:00:04.999+00:00",
    null, undefined, 0, Number.NaN, new Date(0)];
  for (const broken of readings) {
    reading = broken;
    assert.throws(() => pauses.pause({ ...halt, gate: "G2", actor: "owner" }), code("invalid"));
    assert.throws(() => pauses.pause({ ...halt, actor: "owner" }), code("invalid"));
  }
  assert.deepEqual(pauses.history(), stored);
  let down = false;
  const failing = createAlphaPauses(() => {
    if (down) throw new Error("clock down");
    return last;
  });
  failing.pause(venueHalt);
  down = true;
  assert.throws(() => failing.pause({ ...halt, actor: "system" }), /clock down/u);
  assert.throws(() => failing.pause({ ...venueHalt, actor: "agent" }), /clock down/u);
  assert.equal(failing.history().length, 1);

  // The clock wins again once it catches up, at the same instant or later.
  reading = "2026-12-18T09:00:05Z";
  assert.equal(pauses.pause({ ...halt, gate: "G2", actor: "owner" }).at, "2026-12-18T09:00:05Z");
  reading = "2026-12-18T09:00:05.001Z";
  assert.equal(pauses.pause({ ...halt, gate: "G3", actor: "owner" }).at, "2026-12-18T09:00:05.001Z");
  assert.equal(pauses.pause({ ...halt, actor: "owner" }), bySystem);
  assert.equal(pauses.repeats(bySystem.hash)[1].at, "2026-12-18T09:00:05.001Z");
  assert.equal(replayAlphaPauses(pauses.history(), () => last, pauses.head()).head(), pauses.head());
});

test("a cluster-check trigger pauses and pages while the clock is behind", () => {
  let reading = "2026-12-18T09:00:05Z";
  const pauses = createAlphaPauses(() => reading);
  const triggers = createAlphaGateTriggers(pauses, () => reading);
  pauses.pause(venueHalt);
  reading = "2026-12-18T09:00:04.999Z";
  const signal = { kind: "cluster-check-failed", signalId: "sig-g5", actor: "system" } as const;
  const outcome = triggers.trigger(signal);
  // The last record's time is copied as it was written, here without milliseconds.
  assert.deepEqual(outcome.pauses.map(record => [record.scope, record.id, record.at]),
    ["claim", "launch", "trade"].map(id => ["feature", id, "2026-12-18T09:00:05Z"]));
  assert.deepEqual(outcome.pages.map(page => [page.kind, page.at]),
    outcome.pauses.map(record => ["owner-page", record.at]));
  assert.deepEqual(pauses.isPaused(tradeQuery), pauses.history()[0]);
  assert.equal(pauses.isPaused({ ...tradeQuery, venue: null }), outcome.pauses[2]);

  // Another incident appends linked repeats, which move the head. Those pages are merged, not new.
  const again = triggers.trigger({ ...signal, signalId: "sig-g5-b", incidentId: "inc-5" });
  assert.deepEqual(again.pauses, outcome.pauses);
  assert.deepEqual(again.pages.map(page => page.kind), Array(3).fill("owner-page-merged"));
  assert.deepEqual(pauses.history().map(record => record.kind),
    ["pause", "pause", "pause", "pause", "repeat", "repeat", "repeat"]);
  assert.equal(replayAlphaPauses(pauses.history(), () => reading, pauses.head()).head(), pauses.head());
});

test("record times never go backwards", () => {
  // Live: an unpause is refused while the clock is behind, and nothing is appended.
  const last = "2026-12-18T09:00:05.000Z";
  let reading = last;
  const pauses = createAlphaPauses(() => reading);
  const root = pauses.pause(venueHalt);
  // Equal time is allowed.
  assert.equal(pauses.pause({ ...venueHalt, actor: "agent" }), root);
  assert.equal(pauses.history().length, 2);
  for (const behind of ["2026-12-18T09:00:04.999Z", "2026-12-18T09:00:04Z", "1970-01-01T00:00:00.000Z"]) {
    reading = behind;
    assert.throws(() => pauses.unpause(lift(root.hash)), code("invalid"));
    assert.equal(pauses.history().length, 2);
    assert.equal(pauses.isPaused(tradeQuery), root);
  }
  // A pause made while the clock is behind opens no way around that.
  const other = pauses.pause({ ...venueHalt, gate: "G11" });
  assert.equal(other.at, last);
  assert.throws(() => pauses.unpause(lift(root.hash)), code("invalid"));
  assert.throws(() => pauses.unpause(lift(other.hash)), code("invalid"));
  // The refusals did not use up the review reference.
  reading = last;
  assert.equal(pauses.unpause(lift(root.hash)).at, last);

  // A future-dated record still blocks the owner's unpause until the clock gets there. Pauses go through.
  reading = "2027-12-18T09:00:00.000Z";
  const ahead = pauses.pause({ scope: "token", id: "tok-a", gate: "G8", actor: "system", reason: "Clock ran ahead." });
  reading = "2026-12-18T09:00:06.000Z";
  assert.throws(() => pauses.unpause(lift(ahead.hash, "rev-fix-2")), code("invalid"));
  assert.equal(pauses.pause({ ...venueHalt, gate: "G5" }).at, ahead.at);
  assert.throws(() => pauses.unpause(lift(ahead.hash, "rev-fix-2")), code("invalid"));
  reading = "2027-12-18T09:00:00.001Z";
  assert.equal(pauses.unpause(lift(ahead.hash, "rev-fix-2")).at, reading);

  // Replay: a decreasing time is tampering, even with recomputed hashes, for every kind of record.
  const { chain } = sample();
  const clock = stepClock(10);
  const early = (records: PauseChainRecord[], index: number): PauseChainRecord[] => relink(records.map((record, i) =>
    (i === index ? { ...record, at: new Date(Date.parse(records[index - 1].at) - 1).toISOString() } : record)));
  assert.deepEqual([chain[2].kind, chain[3].kind], ["unpause", "pause"]);
  assert.throws(() => replayAlphaPauses(early(chain, 2), clock), code("tampered", 2));
  assert.throws(() => replayAlphaPauses(early(chain, 3), clock), code("tampered", 3));
  const repeated = withRepeats().chain;
  assert.equal(repeated[2].kind, "repeat");
  assert.throws(() => replayAlphaPauses(early(repeated, 2), clock), code("tampered", 2));
  const same = relink(chain.map((record, i) => (i === 2 ? { ...record, at: chain[1].at } : record)));
  assert.equal(replayAlphaPauses(same, clock).history().length, 4);

  // A replayed chain keeps both rules for live calls after it.
  const replayed = replayAlphaPauses(chain, stepClock(0));
  const token = replayed.active()[1];
  assert.throws(() => replayed.unpause(lift(token.hash, "rev-fix-2")), code("invalid"));
  assert.equal(replayed.history().length, 4);
  assert.equal(replayed.pause({ ...venueHalt, gate: "G11" }).at, chain[3].at);
  assert.equal(replayed.history().length, 5);
});

test("pause and unpause hashes keep the first chain format", () => {
  // Golden values from the first version of this module, before repeat records existed.
  const pauses = createAlphaPauses(() => "2026-12-18T09:00:00.000Z");
  const record = pauses.pause({ ...venueHalt, incidentId: "inc-1" });
  const lifted = pauses.unpause(lift(record.hash));
  assert.equal(record.hash, "593be2b88803a8beae9caf6512ffdc743e1ebc2cffbd16cfdb4ea342c6bdd571");
  assert.equal(lifted.hash, "c28fae68b9d16002d7af0a62dbc73fcacb27ae15b5e9e151a40c534431e25546");
});
