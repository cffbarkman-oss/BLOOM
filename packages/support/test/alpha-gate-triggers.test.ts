import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as triggersModule from "../src/alpha-gate-triggers.js";
import {
  GateTriggerError, MAX_AFFECTED_TARGETS, SIGNAL_GATES, createAlphaGateTriggers,
} from "../src/alpha-gate-triggers.js";
import type { GatePauseSink, GateSignal, OwnerPageRecord, TriggerOutcome } from "../src/alpha-gate-triggers.js";
import { FRESH_REVIEW_LABEL, createAlphaPauses, replayAlphaPauses } from "../src/pause-registry.js";
import type { AlphaPauses, PauseQuery, PauseRecord } from "../src/pause-registry.js";

// Synthetic ids only. Devnet alpha rules; nothing here touches a chain or a network.
function stepClock(): () => string {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 11, 19, 9, 0, tick++)).toISOString();
}
function setup(): { pauses: AlphaPauses; triggers: ReturnType<typeof createAlphaGateTriggers> } {
  const pauses = createAlphaPauses(stepClock());
  return { pauses, triggers: createAlphaGateTriggers(pauses, stepClock()) };
}
function code(expected: GateTriggerError["code"]) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof GateTriggerError);
    assert.equal(error.code, expected);
    assert.equal(error.message, "Alpha gate trigger " + expected);
    return true;
  };
}
function hit(result: PauseRecord | false): PauseRecord {
  assert.notEqual(result, false);
  return result as PauseRecord;
}
function gateOf(result: PauseRecord | false): string | null {
  return result === false ? null : result.gate;
}
function query(action: PauseQuery["action"], participant: string | null = null, token: string | null = null,
  venue: string | null = null): PauseQuery {
  return { action, participant, token, venue };
}
const unknownOutcome: GateSignal = {
  kind: "unknown-outcome", signalId: "sig-g9", actor: "system",
  attemptId: "att-42", participant: "p-ann", token: "tok-a", venue: "venue-demo",
};

interface GateCase {
  readonly signal: GateSignal;
  readonly gate: string;
  readonly scopes: readonly (readonly [string, string])[];
}
const GATE_CASES: readonly GateCase[] = [
  { signal: { kind: "cluster-check-failed", signalId: "sig-g5", actor: "system" }, gate: "G5",
    scopes: [["feature", "claim"], ["feature", "launch"], ["feature", "trade"]] },
  { signal: { kind: "venue-program-changed", signalId: "sig-g6", actor: "agent", venue: "venue-demo" }, gate: "G6",
    scopes: [["venue", "venue-demo"]] },
  { signal: { kind: "secret-may-be-exposed", signalId: "sig-g7", actor: "system", incidentId: "inc-7" }, gate: "G7",
    scopes: [["feature", "claim"], ["feature", "launch"], ["feature", "trade"]] },
  { signal: { kind: "ledger-chain-mismatch", signalId: "sig-g8", actor: "agent", token: "tok-b" }, gate: "G8",
    scopes: [["token", "tok-b"]] },
  { signal: { kind: "phishing-link-verified", signalId: "sig-g10", actor: "agent", linkId: "lnk-1",
    participant: "p-bob", token: "tok-c" }, gate: "G10", scopes: [["participant", "p-bob"]] },
  { signal: { kind: "open-s1", signalId: "sig-g11", actor: "agent", incidentId: "inc-s1",
    affected: [{ scope: "venue", id: "venue-x" }, { scope: "token", id: "tok-d" }] }, gate: "G11",
    scopes: [["token", "tok-d"], ["venue", "venue-x"]] },
];

test("gates G5-G11: one scoped pause set, one page per pause", () => {
  assert.deepEqual(Object.values(SIGNAL_GATES), ["G5", "G6", "G7", "G8", "G9", "G10", "G11"]);
  assert.deepEqual(GATE_CASES.map(({ gate }) => gate), ["G5", "G6", "G7", "G8", "G10", "G11"]);
  for (const { signal, gate, scopes } of GATE_CASES) {
    const { pauses, triggers } = setup();
    const outcome = triggers.trigger(signal);
    assert.equal(outcome.gate, gate);
    assert.deepEqual(outcome.pauses.map(record => [record.scope, record.id]), scopes);
    assert.equal(pauses.history().length, scopes.length, gate);
    assert.equal(outcome.pages.length, scopes.length, gate);
    assert.deepEqual(triggers.pages(), outcome.pages);
    outcome.pauses.forEach((record, i) => {
      const page = outcome.pages[i];
      assert.equal(record.kind, "pause");
      assert.equal(record.gate, gate);
      assert.equal(record.actor, signal.actor);
      assert.ok(record.reason.startsWith(gate + ": "));
      assert.equal(record.incidentId, signal.incidentId ?? null);
      assert.deepEqual(page, {
        kind: "owner-page", to: "owner", delivery: "recorded-only", gate, scope: record.scope, scopeId: record.id,
        pauseId: record.hash, at: record.at, signalId: signal.signalId, incidentId: signal.incidentId ?? null,
      });
      assert.ok(Object.isFrozen(page));
    });
    assert.ok(Object.isFrozen(outcome) && Object.isFrozen(outcome.pauses) && Object.isFrozen(outcome.pages));
    // The chain the triggers wrote replays clean, so every hash and rule holds.
    assert.equal(replayAlphaPauses(pauses.history(), stepClock(), pauses.head()).head(), pauses.head());
  }
});

test("each gate stops exactly the draft target in the registry", () => {
  const { pauses, triggers } = setup();
  // G5: all transaction building, but the participant can still use the alpha.
  triggers.trigger(GATE_CASES[0].signal);
  for (const action of ["launch", "trade", "claim"] as const) assert.notEqual(pauses.isPaused(query(action)), false);
  assert.equal(pauses.isPaused(query("access", "p-ann")), false);

  const venue = setup();
  venue.triggers.trigger(GATE_CASES[1].signal);
  assert.equal(gateOf(venue.pauses.isPaused(query("trade", "p-ann", "tok-a", "venue-demo"))), "G6");
  assert.equal(venue.pauses.isPaused(query("trade", "p-ann", "tok-a", "venue-other")), false);

  const ledger = setup();
  ledger.triggers.trigger(GATE_CASES[3].signal);
  assert.equal(hit(ledger.pauses.isPaused(query("claim", "p-ann", "tok-b"))).gate, "G8");
  assert.equal(ledger.pauses.isPaused(query("claim", "p-ann", "tok-other")), false);

  // G9: execution holds the attempt. The registry stays open, so the user keeps access.
  const attempt = setup();
  const g9 = attempt.triggers.trigger(unknownOutcome);
  assert.deepEqual(g9.pauses, []);
  assert.equal(attempt.pauses.history().length, 0);
  for (const action of ["access", "trade"] as const) {
    assert.equal(attempt.pauses.isPaused(query(action, "p-ann", "tok-a", "venue-demo")), false);
  }
});

test("G9 records one attempt-hold page and no registry pause", () => {
  const { pauses, triggers } = setup();
  const first = triggers.trigger({ ...unknownOutcome, incidentId: "inc-9" });
  assert.deepEqual(first.pages, [{
    kind: "owner-page-attempt-hold", to: "owner", delivery: "recorded-only", gate: "G9",
    at: "2026-12-19T09:00:00.000Z", signalId: "sig-g9", incidentId: "inc-9",
    attemptId: "att-42", participant: "p-ann", token: "tok-a", venue: "venue-demo",
  }]);
  assert.ok(Object.isFrozen(first.pages[0]));
  // A replay of that attempt adds no page. A second attempt is its own page.
  assert.deepEqual(triggers.trigger(unknownOutcome).pages, []);
  const second = triggers.trigger({ ...unknownOutcome, signalId: "sig-g9-b", attemptId: "att-43" });
  assert.equal(second.pages.length, 1);
  assert.equal(triggers.pages().length, 2);
  assert.equal(pauses.history().length, 0);
});

test("a distinct detection on an active pause gets one merged page", () => {
  const { pauses, triggers } = setup();
  const link = { kind: "phishing-link-verified", signalId: "sig-l1", actor: "agent", linkId: "lnk-1",
    participant: "p-bob", token: "tok-c" } as const;
  const [created] = triggers.trigger(link).pages;
  assert.equal(created.kind, "owner-page");
  const pauseId = hit(pauses.isPaused(query("trade", "p-bob"))).hash;
  // A second link from the same poster: same pause, but Charlie is told.
  const other = triggers.trigger({ ...link, signalId: "sig-l2", linkId: "lnk-2" });
  assert.equal(other.pauses[0].hash, pauseId);
  assert.deepEqual(other.pages, [{
    kind: "owner-page-merged", to: "owner", delivery: "recorded-only", gate: "G10", scope: "participant",
    scopeId: "p-bob", pauseId, subject: "link lnk-2", at: "2026-12-19T09:00:00.000Z",
    signalId: "sig-l2", incidentId: null,
  }]);
  assert.ok(Object.isFrozen(other.pages[0]));
  // Replays of either link add nothing more.
  assert.deepEqual(triggers.trigger({ ...link, signalId: "sig-l2", linkId: "lnk-2" }).pages, []);
  assert.deepEqual(triggers.trigger(link).pages, []);
  // A second S1 on a token that an earlier S1 paused: merged, with its own incident.
  const s1 = { kind: "open-s1", signalId: "sig-s1", actor: "system", incidentId: "inc-1",
    affected: [{ scope: "token", id: "tok-a" }] } as const;
  const s1Pause = triggers.trigger(s1).pauses[0];
  const s1b = triggers.trigger({ ...s1, signalId: "sig-s1b", incidentId: "inc-2" });
  assert.deepEqual(s1b.pages.map(page => [page.kind, page.incidentId]), [["owner-page-merged", "inc-2"]]);
  assert.equal(s1b.pauses[0], s1Pause);
  assert.deepEqual(triggers.trigger({ ...s1, signalId: "sig-s1c", incidentId: "inc-2" }).pages, []);
  // alpha-05b: the second S1 names another incident (inc-2), so it is recorded as one linked repeat.
  assert.equal(pauses.history().length, 3);
  assert.deepEqual(pauses.repeats(s1Pause.hash).map(r => [r.kind, r.repeatOf === s1Pause.hash, r.actor, r.incidentId]), [["repeat", true, "system", "inc-2"]]);
  assert.deepEqual(triggers.pages().map(page => page.kind),
    ["owner-page", "owner-page-merged", "owner-page", "owner-page-merged"]);
});

test("scope precedence picks the narrowest scope a gate allows", () => {
  // G10: the poster wins over the token page; with no poster, the token page.
  const link = { kind: "phishing-link-verified", signalId: "sig-l", actor: "agent", linkId: "lnk-9" } as const;
  const poster = setup().triggers.trigger({ ...link, participant: "p-eve", token: "tok-e" });
  assert.deepEqual(poster.pauses.map(record => [record.scope, record.id]), [["participant", "p-eve"]]);
  const page = setup().triggers.trigger({ ...link, participant: null, token: "tok-e" });
  assert.deepEqual(page.pauses.map(record => [record.scope, record.id]), [["token", "tok-e"]]);
  const nowhere = setup();
  assert.throws(() => nowhere.triggers.trigger({ ...link, participant: null, token: null }), code("invalid"));
  assert.equal(nowhere.pauses.history().length, 0);
  // G8 pauses the launch's token, never every claim in the alpha.
  const g8 = setup();
  g8.triggers.trigger(GATE_CASES[3].signal);
  assert.equal(g8.pauses.isPaused(query("claim", "p-ann", "tok-other")), false);
  // G11 pauses each named target, narrowest first, duplicates once; unknown pauses the alpha.
  const s1 = { kind: "open-s1", signalId: "sig-s1", actor: "system", incidentId: "inc-s1" } as const;
  const listed = setup().triggers.trigger({ ...s1, affected: [
    { scope: "alpha", id: "alpha" }, { scope: "feature", id: "claim" }, { scope: "venue", id: "v-2" },
    { scope: "token", id: "tok-z" }, { scope: "participant", id: "p-1" }, { scope: "token", id: "tok-z" },
    { scope: "token", id: "tok-m" },
  ] });
  assert.deepEqual(listed.pauses.map(record => [record.scope, record.id]), [
    ["participant", "p-1"], ["token", "tok-m"], ["token", "tok-z"], ["venue", "v-2"], ["feature", "claim"], ["alpha", "alpha"],
  ]);
  assert.equal(listed.pages.length, 6);
  const unknown = setup();
  const whole = unknown.triggers.trigger({ ...s1, affected: "unknown" });
  assert.deepEqual(whole.pauses.map(record => [record.scope, record.id]), [["alpha", "alpha"]]);
  assert.equal(hit(unknown.pauses.isPaused(query("access", "p-any"))).gate, "G11");
});

test("replaying the same signal pauses once and pages once", () => {
  const { pauses, triggers } = setup();
  const first = triggers.trigger(GATE_CASES[0].signal);
  const headAfterFirst = pauses.head();
  for (let i = 0; i < 3; i++) {
    const again = triggers.trigger({ ...GATE_CASES[0].signal } as GateSignal);
    assert.deepEqual(again.pages, []);
    assert.deepEqual(again.pauses, first.pauses);
  }
  assert.equal(pauses.head(), headAfterFirst);
  assert.equal(pauses.history().length, 3);
  assert.equal(triggers.pages().length, 3);
  // The same signal from the other trigger actor is still the same pause.
  assert.deepEqual(triggers.trigger({ kind: "cluster-check-failed", signalId: "sig-g5", actor: "agent" }).pages, []);
  // alpha-05b: the same signal from the other trigger actor is one linked repeat, so the head moves.
  assert.notEqual(pauses.head(), headAfterFirst);
  assert.deepEqual(pauses.repeats(first.pauses[0].hash).map(r => [r.kind, r.actor]), [["repeat", "agent"]]);
  assert.equal(triggers.pages().length, 3);
});

test("a new signal on an active pause adds no pause and no page", () => {
  const { pauses, triggers } = setup();
  const first = triggers.trigger(GATE_CASES[1].signal);
  const second = triggers.trigger({ ...GATE_CASES[1].signal, signalId: "sig-g6-b", actor: "system" } as GateSignal);
  assert.deepEqual(second.pages, []);
  assert.equal(second.pauses[0], first.pauses[0]);
  // alpha-05b: the new signal comes from another actor, so it is recorded as one linked repeat.
  assert.equal(pauses.history().length, 2);
  assert.deepEqual(pauses.repeats(first.pauses[0].hash).map(r => [r.kind, r.actor]), [["repeat", "system"]]);
  // A different gate on the same venue is its own pause and its own page.
  const s1 = triggers.trigger({ kind: "open-s1", signalId: "sig-s1", actor: "agent", incidentId: "inc-1",
    affected: [{ scope: "venue", id: "venue-demo" }] });
  assert.equal(s1.pages.length, 1);
  // alpha-05b: history holds the G6 pause, its linked repeat, and this new G11 pause.
  assert.equal(pauses.history().length, 3);
  assert.equal(triggers.pages().length, 2);
});

test("the page names the pause the owner lifts; the module never lifts it", () => {
  const { pauses, triggers } = setup();
  const [page] = triggers.trigger(GATE_CASES[1].signal).pages;
  assert.ok(page.kind === "owner-page");
  // Only the owner, through the registry, with a reason and a fresh review.
  pauses.unpause({ pauseId: page.pauseId, actor: "owner", reason: "Decoder update reviewed.",
    freshReviewRef: { ref: "rev-1", label: FRESH_REVIEW_LABEL } });
  assert.equal(pauses.isPaused(query("trade", null, null, "venue-demo")), false);
  // The signal sent again after the unpause fails closed: a new pause and a new page.
  const [repaged, ...rest] = triggers.trigger(GATE_CASES[1].signal).pages;
  assert.deepEqual(rest, []);
  assert.ok(repaged.kind === "owner-page");
  assert.notEqual(repaged.pauseId, page.pauseId);
  assert.equal(hit(pauses.isPaused(query("trade", null, null, "venue-demo"))).hash, repaged.pauseId);
  assert.equal(triggers.pages().length, 2);
  assert.deepEqual(pauses.history().map(record => record.kind), ["pause", "unpause", "pause"]);
});

test("no unpause path is exported or reachable", () => {
  const names = Object.keys(triggersModule);
  assert.deepEqual(names.sort(), ["GateTriggerError", "MAX_AFFECTED_TARGETS", "SIGNAL_GATES", "createAlphaGateTriggers"]);
  for (const name of names) assert.doesNotMatch(name, /unpause|resume|lift|release|clear|unblock/iu);
  const { triggers } = setup();
  assert.deepEqual(Object.keys(triggers).sort(), ["pages", "trigger"]);
  assert.ok(Object.isFrozen(triggers));
  // A sink that also offers unpause: it is never called, whatever the triggers do.
  const real = createAlphaPauses(stepClock());
  let unpauseCalls = 0;
  const sink = { pause: real.pause, head: real.head, unpause: () => { unpauseCalls++; throw new Error("never"); } };
  const guarded = createAlphaGateTriggers(sink as GatePauseSink, stepClock());
  for (const { signal } of GATE_CASES) guarded.trigger({ ...signal, signalId: signal.signalId + "-u" } as GateSignal);
  assert.equal(unpauseCalls, 0);
  // Changing the sink afterwards cannot redirect the triggers.
  sink.pause = () => { throw new Error("redirected"); };
  assert.equal(guarded.trigger({ kind: "ledger-chain-mismatch", signalId: "sig-after", actor: "system", token: "tok-new" })
    .pauses.length, 1);
  // The source has no unpause call, no network and no environment read.
  const source = readFileSync(new URL("../../src/alpha-gate-triggers.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.unpause\s*\(|\bfetch\s*\(|node:(?:http|https|net|dgram|tls|child_process)|process\.env/u);
});

test("the exit action is never paused by any gate", () => {
  const { pauses, triggers } = setup();
  for (const { signal } of GATE_CASES) triggers.trigger(signal);
  triggers.trigger(unknownOutcome);
  triggers.trigger({ kind: "open-s1", signalId: "sig-all", actor: "system", incidentId: "inc-2", affected: "unknown" });
  for (const participant of ["p-ann", "p-bob", null]) {
    assert.equal(pauses.isPaused(query("exit", participant, "tok-a", "venue-demo")), false);
    assert.notEqual(pauses.isPaused(query("access", participant, "tok-a", "venue-demo")), false);
  }
  assert.ok(pauses.active().every(record => record.scope !== "feature" || ["launch", "trade", "claim"].includes(record.id)));
  // An S1 that names exit or access as a feature is refused before any pause.
  const s1 = { kind: "open-s1", signalId: "sig-x", actor: "system", incidentId: "inc-3" } as const;
  const fresh = setup();
  for (const id of ["exit", "access", "Exit", "everything"]) {
    assert.throws(() => fresh.triggers.trigger({ ...s1, affected: [{ scope: "token", id: "tok-a" }, { scope: "feature", id }] }),
      code("invalid"));
  }
  assert.equal(fresh.pauses.history().length, 0);
});

test("only system or agent may trigger; owner is denied", () => {
  const { pauses, triggers } = setup();
  assert.throws(() => triggers.trigger({ ...unknownOutcome, actor: "owner" } as unknown as GateSignal), code("denied"));
  for (const actor of ["admin", "", null, 1, "System"]) {
    assert.throws(() => triggers.trigger({ ...unknownOutcome, actor } as unknown as GateSignal), code("invalid"));
  }
  assert.equal(pauses.history().length, 0);
  assert.equal(triggers.pages().length, 0);
  assert.equal(triggers.trigger({ ...GATE_CASES[3].signal, actor: "system" } as GateSignal).pauses[0].actor, "system");
});

test("an unknown signal kind is refused and pauses nothing", () => {
  const { pauses, triggers } = setup();
  for (const kind of ["pause-everything", "unpause", "toString", "constructor", "__proto__", "hasOwnProperty", "G5", ""]) {
    assert.throws(() => triggers.trigger({ kind, signalId: "sig-u", actor: "system" } as unknown as GateSignal),
      code("unknown-signal"));
  }
  for (const kind of [undefined, null, 5, {}]) {
    assert.throws(() => triggers.trigger({ kind, signalId: "sig-u", actor: "system" } as unknown as GateSignal), code("invalid"));
  }
  for (const signal of [null, undefined, "cluster-check-failed", [], 7]) {
    assert.throws(() => triggers.trigger(signal as unknown as GateSignal), code("invalid"));
  }
  assert.equal(pauses.history().length, 0);
  assert.equal(triggers.pages().length, 0);
});

test("hostile or malformed signals are refused before any pause", () => {
  const { pauses, triggers } = setup();
  const bad: unknown[] = [
    { ...unknownOutcome, extra: true },
    { ...unknownOutcome, participant: "" },
    { ...unknownOutcome, participant: "p ann" },
    { ...unknownOutcome, token: "x".repeat(129) },
    { ...unknownOutcome, attemptId: null },
    { ...unknownOutcome, signalId: "-lead" },
    { ...unknownOutcome, incidentId: "" },
    { kind: "secret-may-be-exposed", signalId: "sig-k", actor: "system", secretName: "helius" },
    { kind: "venue-program-changed", signalId: "sig-v", actor: "system" },
    { kind: "open-s1", signalId: "sig-s", actor: "system", affected: "unknown" },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: [] },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: "all" },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: [{ scope: "alpha", id: "beta" }] },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: [{ scope: "launch", id: "tok" }] },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: [{ scope: "token", id: "t", x: 1 }] },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc",
      affected: Array.from({ length: MAX_AFFECTED_TARGETS + 1 }, (_, i) => ({ scope: "token", id: "tok-" + i })) },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc", affected: [, { scope: "token", id: "t" }] },
    { kind: "open-s1", signalId: "sig-s", actor: "system", incidentId: "inc",
      affected: new Proxy([{ scope: "token", id: "t" }], {}) },
    new Proxy({ ...unknownOutcome }, {}),
    Object.assign(Object.create({ inherited: 1 }), unknownOutcome),
    Object.defineProperty({ ...unknownOutcome }, "participant", { get: () => "p-ann", enumerable: true }),
    Object.defineProperty({ ...unknownOutcome }, "venue", { value: "venue-demo", enumerable: false }),
    { ...unknownOutcome, [Symbol("x")]: 1 },
  ];
  for (const signal of bad) {
    assert.throws(() => triggers.trigger(signal as GateSignal), (error: unknown) =>
      error instanceof GateTriggerError && error.code === "invalid");
  }
  assert.equal(pauses.history().length, 0);
  assert.equal(triggers.pages().length, 0);
  // A full list at the limit is accepted.
  const full = triggers.trigger({ kind: "open-s1", signalId: "sig-full", actor: "system", incidentId: "inc",
    affected: Array.from({ length: MAX_AFFECTED_TARGETS }, (_, i) => ({ scope: "token" as const, id: "tok-" + i })) });
  assert.equal(full.pages.length, MAX_AFFECTED_TARGETS);
});

test("caller text never reaches the registry reason", () => {
  const { triggers } = setup();
  const outcome = triggers.trigger({ kind: "phishing-link-verified", signalId: "sig-r", actor: "agent",
    linkId: "lnk-7", participant: null, token: "tok-r" });
  assert.equal(outcome.pauses[0].reason,
    "G10: a reported link is verified as phishing or wallet-draining. The link is hidden at once. (link lnk-7)");
  for (const { signal } of GATE_CASES) {
    const { triggers: fresh } = setup();
    for (const record of fresh.trigger(signal).pauses) assert.ok(record.reason.length <= 500);
  }
});

test("a clock failure partway keeps earlier pages and a resend finishes", () => {
  let calls = 0;
  const clock = stepClock();
  const pauses = createAlphaPauses(() => {
    calls++;
    if (calls === 2) throw new Error("clock down");
    return clock();
  });
  const triggers = createAlphaGateTriggers(pauses, stepClock());
  assert.throws(() => triggers.trigger(GATE_CASES[0].signal), /clock down/u);
  assert.equal(pauses.history().length, 1);
  assert.equal(triggers.pages().length, 1);
  const resent: TriggerOutcome = triggers.trigger(GATE_CASES[0].signal);
  assert.equal(resent.pauses.length, 3);
  assert.equal(resent.pages.length, 2);
  const all: readonly OwnerPageRecord[] = triggers.pages();
  assert.deepEqual(all.map(page => page.kind === "owner-page" ? page.scopeId : null), ["claim", "launch", "trade"]);
  assert.equal(new Set(all.map(page => page.kind === "owner-page" ? page.pauseId : null)).size, 3);
  assert.equal(pauses.history().length, 3);
});

test("a sink without pause or head is refused", () => {
  for (const sink of [null, undefined, {}, { pause: () => undefined }, { head: () => "" }, "pauses"]) {
    assert.throws(() => createAlphaGateTriggers(sink as unknown as GatePauseSink, stepClock()), code("invalid"));
  }
  const real = createAlphaPauses(stepClock());
  assert.throws(() => createAlphaGateTriggers(real, undefined as unknown as () => string), code("invalid"));
  // A bad page time is refused before the page is recorded.
  for (const at of ["2026-12-19", "not a time", "2026-13-40T00:00:00.000Z", 5]) {
    const triggers = createAlphaGateTriggers(real, () => at as string);
    assert.throws(() => triggers.trigger(unknownOutcome), code("invalid"));
    assert.equal(triggers.pages().length, 0);
  }
  assert.ok(Object.isFrozen(SIGNAL_GATES));
});
