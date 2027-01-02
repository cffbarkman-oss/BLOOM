/**
 * Acceptance tests for the private-alpha access core, written from the spec text in
 * docs/bark/engineering/alpha/invite-waitlist.md section 8 (T-W1 to T-W7, T-W10 to T-W13, T-W16,
 * T-W21, T-W22), plus the section 2.1 rules those tests lean on. T-W20 is covered for the two budgets
 * this module spends: contact confirmations and redemption attempts.
 *
 * Offline and deterministic: an injected integer clock, a seeded random source, a synthetic
 * eligibility port, a recording delivery fake, a rolling-hour limiter and in-memory stores. No network, wallet or signing.
 * Every account, person and notice value below is fictitious.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  ACCESS_EVENT_KINDS, ACCESS_STATES, ALPHA_CONFIRMATION_PREFIX, ALPHA_INVITE_PREFIX, AlphaAccessStore,
  CONFIRMATION_TTL_SECONDS, CONTACT_CONFIRMATION_BUDGET, DEFAULT_INVITE_SECONDS, MAX_ACCESS_LOG_ENTRIES,
  MAX_CONFIRMATION_FAILURES, MAX_INVITE_SECONDS, REDEEM_INVITE_BUDGET,
  accessTransition, defaultRoleTargets, parseAlphaInviteCode,
  type AccessEventKind, type AccessState, type AlphaAccessEvent, type AlphaAccessOptions, type AlphaBudget,
  type AlphaLimitsPort, type AlphaRole,
} from "../src/alpha-access.js";

const T0 = 1_766_000_000;
const OWNER = Object.freeze({ kind: "account", accountId: "acct-owner" } as const);
const ISSUER = Object.freeze({ kind: "account", accountId: "acct-issuer-1" } as const);
const ROSTER = Object.freeze({
  ownerAccountId: "acct-owner",
  namedIssuers: [{ accountId: "acct-issuer-1", decisionRef: "synthetic DECISIONS.md row naming an issuer" }],
});
/** The shape the compliance evaluator returns for a synthetic permit (packages/compliance/src/evaluate.ts). */
const ALLOW = Object.freeze({ state: "allow", reason: "synthetic-match", synthetic: true });
const NOTICE = "notice-v1";

function seededRandom(seed: string): (size: number) => Uint8Array {
  let counter = 0;
  return size => {
    const out = new Uint8Array(size);
    for (let filled = 0; filled < size;) {
      const block = createHash("sha256").update(seed + ":" + counter++).digest();
      const take = Math.min(block.length, size - filled);
      out.set(block.subarray(0, take), filled);
      filled += take;
    }
    return out;
  };
}

interface LimitCall {
  budget: AlphaBudget;
  subject: string;
  now: number;
}

/** An independent limiter: at most `max` spends in any rolling window, and a refusal spends nothing. */
function rollingLimits(calls: LimitCall[]): AlphaLimitsPort {
  const spent = new Map<string, number[]>();
  return {
    consume(budget, subject, now) {
      calls.push({ budget, subject, now });
      const key = JSON.stringify([budget.name, subject]);
      const recent = (spent.get(key) ?? []).filter(at => now - at < budget.windowSeconds);
      spent.set(key, recent);
      if (recent.length >= budget.max) return { allowed: false, retryAfterSeconds: recent[0]! + budget.windowSeconds - now };
      recent.push(now);
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

/** For tests of other rules that need more attempts on one invitation than a budget gives in an hour. */
const NO_BUDGET: Partial<AlphaAccessOptions> = { limits: { consume: () => ({ allowed: true, retryAfterSeconds: 0 }) } };

interface Harness {
  store: AlphaAccessStore;
  options: AlphaAccessOptions;
  clock: { now: number };
  deliveries: { personId: string; secret: string; expiresAt: number }[];
  eligibility: { verdict: () => unknown; queries: unknown[] };
  notice: { version: () => unknown };
  spends: LimitCall[];
}

function harness(seed = "alpha-01", overrides: Partial<AlphaAccessOptions> = {}): Harness {
  const clock = { now: T0 };
  const deliveries: Harness["deliveries"] = [];
  const eligibility: Harness["eligibility"] = { verdict: () => ALLOW, queries: [] };
  const notice: Harness["notice"] = { version: () => NOTICE };
  const spends: LimitCall[] = [];
  const options: AlphaAccessOptions = {
    roster: ROSTER,
    eligibility: { check: query => { eligibility.queries.push(query); return eligibility.verdict(); } },
    notice: { currentVersion: () => notice.version() },
    delivery: { sendConfirmation: message => { deliveries.push({ ...message }); } },
    limits: rollingLimits(spends),
    now: () => clock.now,
    random: seededRandom(seed),
    ...overrides,
  };
  return { store: new AlphaAccessStore(options), options, clock, deliveries, eligibility, notice, spends };
}

function openWave(h: Harness, waveId = 1, seatTarget = 15): void {
  const opened = h.store.openWave(OWNER, { waveId, seatTarget, reason: "synthetic wave opening" });
  assert.equal(opened.ok, true);
}

function issue(h: Harness, role: AlphaRole, extra: Record<string, unknown> = {}, actor: unknown = ISSUER) {
  const issued = h.store.issue(actor, { role, waveId: 1, source: "direct", ...extra });
  if (!issued.ok) return assert.fail("issue refused: " + issued.reason);
  return issued;
}

let requestCounter = 0;
function requestId(): string {
  return "request-" + String(++requestCounter).padStart(8, "0");
}

function confirm(h: Harness, code: string): string {
  const sent = h.store.requestConfirmation({ code });
  if (!sent.ok) return assert.fail("confirmation refused: " + sent.reason);
  return h.deliveries.at(-1)!.secret;
}

function redeem(h: Harness, code: string, id = requestId()) {
  const secret = confirm(h, code);
  const result = h.store.redeem({ code, requestId: id, confirmation: secret, agreedNoticeVersion: h.notice.version() });
  if (!result.ok) return assert.fail("redeem refused: " + result.reason);
  return { result, secret, requestId: id };
}

function count(h: Harness, kind: string): number {
  return h.store.eventLog().filter(event => event.kind === kind).length;
}

function accessOf(h: Harness, personId: string): AccessState | undefined {
  return h.store.snapshot().people.find(person => person.personId === personId)?.access;
}

/** Runs `action`, checks its answer, then checks that the events and the chain head are unchanged. */
function writesNothing(h: Harness, action: () => unknown, expected: unknown): void {
  const before = h.store.eventLog().length;
  const head = h.store.snapshot().head;
  assert.deepEqual(action(), expected);
  assert.equal(h.store.eventLog().length, before, "a refusal wrote an event");
  assert.equal(h.store.snapshot().head, head);
}

function lastLog(h: Harness) {
  return h.store.accessLog().at(-1);
}

// ------------------------------------------------------------------------------------------
// T-W1: single use, replay versus second redemption (W7, W19, W20)

test("T-W1: one redemption per code; replays and second redemptions differ", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const first = redeem(h, issued.code);
  assert.deepEqual(first.result, { ok: true, inviteId: issued.invitation.inviteId, personId: issued.invitation.personId, state: "active", replay: false });
  const other = issue(h, "beginner");
  const otherSecret = confirm(h, other.code);
  const logBefore = h.store.accessLog().length;

  // (a) a second redemption with a new requestId, with or without a confirmation
  for (const confirmation of [first.secret, undefined]) {
    writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation, agreedNoticeVersion: NOTICE }),
      { ok: false, reason: "not-valid" });
    assert.deepEqual(lastLog(h), { at: T0, operation: "redeem", answer: "not-valid", reason: "already-used", inviteId: issued.invitation.inviteId });
  }
  // (b) the same requestId with another confirmation
  writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: first.requestId, confirmation: otherSecret, agreedNoticeVersion: NOTICE }),
    { ok: false, reason: "not-valid" });
  assert.equal(lastLog(h)?.reason, "already-used");
  assert.equal(h.store.accessLog().length, logBefore + 3);

  // (c) an exact replay returns the first outcome and writes nothing, not even a log line
  writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: first.requestId, confirmation: first.secret, agreedNoticeVersion: NOTICE }),
    { ...first.result, replay: true });
  assert.equal(h.store.accessLog().length, logBefore + 3);

  const redeemedForIssued = h.store.eventLog().filter(event => event.kind === "redeemed" && event.data.inviteId === issued.invitation.inviteId);
  assert.equal(redeemedForIssued.length, 1);
  assert.equal(count(h, "confirmation-failed"), 0, "a second redemption never counts toward W31");
});

test("T-W1: two concurrent redemptions end with exactly one redeemed event", async () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "experienced-trader");
  const secret = confirm(h, issued.code);
  const attempt = (id: string) => Promise.resolve().then(() =>
    h.store.redeem({ code: issued.code, requestId: id, confirmation: secret, agreedNoticeVersion: NOTICE }));
  const results = await Promise.all([attempt(requestId()), attempt(requestId())]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.deepEqual(results.find(result => !result.ok), { ok: false, reason: "not-valid" });
  assert.equal(lastLog(h)?.reason, "already-used");
  assert.equal(count(h, "redeemed"), 1);
  assert.equal(count(h, "confirmation-failed"), 0);
});

// ------------------------------------------------------------------------------------------
// T-W2: the plaintext code exists only in the issuing result (W7)

test("T-W2: the code appears only in the issuing result", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "beginner");
  const code = issued.code;
  const body = code.slice(ALPHA_INVITE_PREFIX.length);
  assert.equal(parseAlphaInviteCode(code), code);
  assert.match(body, /^[A-Za-z0-9_-]{32}$/u);
  assert.equal(Buffer.from(body, "base64url").length, 24, "24 random bytes");

  const produced: unknown[] = [issued.invitation];
  produced.push(h.store.requestConfirmation({ code }));
  produced.push(h.store.redeem({ code, requestId: requestId(), confirmation: "bac_wrong", agreedNoticeVersion: NOTICE }));
  produced.push(h.store.redeem({ code, requestId: "short", agreedNoticeVersion: NOTICE }));
  produced.push(redeem(h, code).result);
  produced.push(h.store.redeem({ code, requestId: requestId(), agreedNoticeVersion: NOTICE }));
  produced.push(h.store.status(issued.invitation.personId), h.store.seats(), h.store.snapshot());
  produced.push(h.store.revoke(OWNER, { inviteId: issued.invitation.inviteId, reason: "pasted " + code }));
  const everything = [
    JSON.stringify(h.store.eventLog()), JSON.stringify(h.store.accessLog()), JSON.stringify(produced),
    JSON.stringify(h.deliveries), inspect(h.store, { depth: Infinity, showHidden: true }),
  ];
  for (const text of everything) {
    assert.equal(text.includes(body), false, "the code leaked: " + text.slice(0, 80));
  }
  const event = h.store.eventLog().find(entry => entry.kind === "invite-issued");
  assert.ok(event?.kind === "invite-issued");
  assert.match(event.data.codeHash, /^[0-9a-f]{64}$/u);
  assert.equal(event.data.codeHash, createHash("sha256").update(code, "utf8").digest("hex"));
  assert.equal(event.data.codePrefix, code.slice(0, ALPHA_INVITE_PREFIX.length + 6));
});

test("T-W2: a reason holding a code is refused; nothing is written", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  writesNothing(h, () => h.store.revoke(OWNER, { inviteId: issued.invitation.inviteId, reason: "see " + issued.code }),
    { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.issue(OWNER, { role: "creator", waveId: 1, source: "direct", outOfOrderReason: issued.code }),
    { ok: false, reason: "invalid-input" });
});

test("T-W2: a requestId holding a code or confirmation is refused, live and on replay", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const secret = confirm(h, issued.code);
  assert.ok(secret.startsWith(ALPHA_CONFIRMATION_PREFIX));
  for (const pasted of [issued.code, secret, "request-" + secret, issued.code + "-request"]) {
    writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: pasted, confirmation: secret, agreedNoticeVersion: NOTICE }),
      { ok: false, reason: "invalid-request" });
    assert.equal(lastLog(h)?.reason, "invalid-request");
  }
  // the refusals burned nothing, so a clean requestId still redeems
  const clean = requestId();
  assert.equal(h.store.redeem({ code: issued.code, requestId: clean, confirmation: secret, agreedNoticeVersion: NOTICE }).ok, true);
  const body = issued.code.slice(ALPHA_INVITE_PREFIX.length);
  const log = JSON.stringify(h.store.eventLog());
  assert.equal(log.includes(body) || log.includes(secret), false);

  // a re-hashed redeemed event carrying either secret fails replay
  for (const pasted of [issued.code, secret]) {
    const forged = rechain(h.store.eventLog().map(event => event.kind === "redeemed"
      ? { ...event, data: { ...event.data, requestId: pasted } } as AlphaAccessEvent : structuredClone(event)));
    for (const anchor of [endOf(forged), "unanchored"] as const) {
      const replayed = AlphaAccessStore.fromEvents(forged, h.options, anchor);
      assert.ok(!replayed.ok && replayed.reason === "invalid-event");
    }
  }
  const honest = AlphaAccessStore.fromEvents(rechain(h.store.eventLog()), h.options, h.store.anchor());
  assert.ok(honest.ok);
});

// ------------------------------------------------------------------------------------------
// T-W3: expiry is derived from the clock (W3, W23)

test("T-W3: redeemable one second before expiry", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator", { expiresAt: T0 + 3600 });
  h.clock.now = T0 + 3599;
  assert.equal(redeem(h, issued.code).result.ok, true);
  assert.equal(count(h, "invite-expired"), 0);
});

test("T-W3: expired at and after expiresAt, with one invite-expired event", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator", { expiresAt: T0 + 3600 });
  h.clock.now = T0 + 3590;
  const secret = confirm(h, issued.code);
  for (const at of [T0 + 3600, T0 + 3601]) {
    h.clock.now = at;
    assert.deepEqual(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }),
      { ok: false, reason: "expired" });
    assert.deepEqual(h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "expired" });
    assert.equal(lastLog(h)?.reason, "expired");
  }
  assert.deepEqual(h.store.sweep(), { ok: true, expired: 0 });
  assert.deepEqual(h.store.status(issued.invitation.personId), { line: "not-on-the-list" });
  assert.equal(count(h, "invite-expired"), 1);
  const expired = h.store.eventLog().find(event => event.kind === "invite-expired");
  assert.deepEqual(expired?.actor, { role: "system", id: "expiry" });
  assert.equal(expired?.at, T0 + 3600, "written by the first read after expiry");
  assert.equal(count(h, "redeemed"), 0);
});

test("T-W3: reads derive expiry without a job; sweep writes once", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator", { expiresAt: T0 + 60 });
  h.clock.now = T0 + 60;
  const before = h.store.eventLog().length;
  assert.equal(h.store.snapshot().invitations[0]?.state, "expired");
  const seats = h.store.seats();
  assert.ok("seatsHeld" in seats);
  assert.equal(seats.seatsHeld.creator, 0, "an expired invitation holds no seat");
  assert.equal(h.store.eventLog().length, before, "aggregate reads write nothing");
  assert.deepEqual(h.store.sweep(), { ok: true, expired: 1 });
  assert.deepEqual(h.store.sweep(), { ok: true, expired: 0 });
  assert.deepEqual(h.store.redeem({ code: issued.code, requestId: requestId(), agreedNoticeVersion: NOTICE }), { ok: false, reason: "expired" });
  assert.equal(count(h, "invite-expired"), 1);
});

// ------------------------------------------------------------------------------------------
// T-W4: the issuer's expiry is bounded (W3)

test("T-W4: an out-of-range or non-integer expiresAt is refused", () => {
  const h = harness();
  openWave(h);
  for (const expiresAt of [T0, T0 - 1, T0 + MAX_INVITE_SECONDS + 1, T0 + 0.5, T0 + 3600.5, -1, -T0,
    Number.NaN, Number.POSITIVE_INFINITY, String(T0 + 60), null]) {
    writesNothing(h, () => h.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct", expiresAt: expiresAt as number }),
      { ok: false, reason: "invalid-input" });
  }
  assert.equal(issue(h, "creator", { expiresAt: T0 + MAX_INVITE_SECONDS }).invitation.expiresAt, T0 + MAX_INVITE_SECONDS);
  assert.equal(issue(h, "creator").invitation.expiresAt, T0 + DEFAULT_INVITE_SECONDS);
  assert.equal(DEFAULT_INVITE_SECONDS, 604_800);
  assert.equal(MAX_INVITE_SECONDS, 2_592_000);
});

// ------------------------------------------------------------------------------------------
// T-W5: only allowed actors act; there is no agent actor (W1, A35)

test("T-W5: participant, system and unknown actors cannot issue, unpause or restore", () => {
  const h = harness("alpha-01-actors");
  openWave(h, 1, 60);
  const a = issue(h, "creator");
  const b = issue(h, "beginner");
  redeem(h, a.code);
  redeem(h, b.code);
  assert.equal(h.store.pause(ISSUER, { personId: a.invitation.personId, scope: "alpha", evidenceRefs: ["evidence-1"], reason: "synthetic pause" }).ok, true);
  assert.equal(h.store.remove(ISSUER, { personId: b.invitation.personId, evidenceRefs: ["evidence-1", "evidence-2"], reason: "synthetic removal" }).ok, true);

  const strangers: unknown[] = [
    { kind: "participant", personId: a.invitation.personId },
    { kind: "system", gate: "G5" },
    { kind: "account", accountId: "acct-stranger" },
    { kind: "agent", accountId: "acct-owner" },
    { kind: "account", accountId: "acct-owner", role: "owner" },
    { kind: "account", accountId: "acct owner" },
    null, undefined, "acct-owner", ["account", "acct-owner"],
  ];
  for (const actor of strangers) {
    writesNothing(h, () => h.store.issue(actor, { role: "community-organizer", waveId: 1, source: "direct" }), { ok: false, reason: "not-allowed" });
    writesNothing(h, () => h.store.unpause(actor, { personId: a.invitation.personId, reason: "synthetic fix reviewed" }), { ok: false, reason: "not-allowed" });
    writesNothing(h, () => h.store.restore(actor, { personId: b.invitation.personId, reason: "synthetic appeal upheld" }), { ok: false, reason: "not-allowed" });
  }
  // unpause and restore are the owner's alone (section 2.1)
  writesNothing(h, () => h.store.unpause(ISSUER, { personId: a.invitation.personId, reason: "synthetic fix reviewed" }), { ok: false, reason: "not-allowed" });
  writesNothing(h, () => h.store.restore(ISSUER, { personId: b.invitation.personId, reason: "synthetic appeal upheld" }), { ok: false, reason: "not-allowed" });
  assert.equal(h.store.unpause(OWNER, { personId: a.invitation.personId, reason: "synthetic fix reviewed" }).ok, true);
  assert.equal(h.store.restore(OWNER, { personId: b.invitation.personId, reason: "synthetic appeal upheld" }).ok, true);
});

test("T-W5: a system pause names a gate from G5 to G11", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  redeem(h, issued.code);
  const input = { personId: issued.invitation.personId, scope: "alpha", evidenceRefs: ["gate-evidence-1"], reason: "synthetic gate trip" };
  for (const gate of ["G4", "G12", "g5", ""]) {
    writesNothing(h, () => h.store.pause({ kind: "system", gate }, input), { ok: false, reason: "not-allowed" });
  }
  writesNothing(h, () => h.store.pause({ kind: "participant", personId: issued.invitation.personId }, input), { ok: false, reason: "not-allowed" });
  assert.equal(h.store.pause({ kind: "system", gate: "G7" }, input).ok, true);
  assert.deepEqual(h.store.eventLog().at(-1)?.actor, { role: "system", id: "G7" });
});

test("roster and ports are validated when the store is built", () => {
  const h = harness();
  const bad: Partial<AlphaAccessOptions>[] = [
    { roster: { ownerAccountId: "", namedIssuers: [] } },
    { roster: { ownerAccountId: "acct-owner", namedIssuers: [{ accountId: "acct-owner", decisionRef: "row" }] } },
    { roster: { ownerAccountId: "acct-owner", namedIssuers: [{ accountId: "acct-issuer-1", decisionRef: "" }] } },
    { roster: { ownerAccountId: "acct-owner", namedIssuers: [{ accountId: "acct-2", decisionRef: "row" }, { accountId: "acct-2", decisionRef: "row" }] } },
    { eligibility: {} as never },
    { notice: { currentVersion: "v1" } as never },
    { delivery: null as never },
  ];
  for (const override of bad) assert.throws(() => new AlphaAccessStore({ ...h.options, ...override }), TypeError);
});

// ------------------------------------------------------------------------------------------
// T-W6: the wave must be open and the seat cap holds (W4, W5)

test("T-W6: wave-not-open, then seats-full even for the owner", () => {
  const h = harness();
  const withReason = { role: "creator", waveId: 1, source: "direct", outOfOrderReason: "synthetic owner exception" } as const;
  writesNothing(h, () => h.store.issue(OWNER, withReason), { ok: false, reason: "wave-not-open" });
  openWave(h);
  writesNothing(h, () => h.store.issue(OWNER, { ...withReason, waveId: 2 }), { ok: false, reason: "wave-not-open" });
  const mix: [AlphaRole, number][] = [["experienced-trader", 8], ["beginner", 4], ["creator", 2], ["community-organizer", 1]];
  for (const [role, n] of mix) for (let i = 0; i < n; i++) issue(h, role);
  const seats = h.store.seats();
  assert.deepEqual(seats, {
    openWaveId: 1, seatTarget: 15,
    seatsHeld: { "experienced-trader": 8, beginner: 4, creator: 2, "community-organizer": 1 },
    need: { "experienced-trader": 0, beginner: 0, creator: 0, "community-organizer": 0 },
  });
  writesNothing(h, () => h.store.issue(OWNER, withReason), { ok: false, reason: "seats-full" });
  writesNothing(h, () => h.store.issue(ISSUER, withReason), { ok: false, reason: "seats-full" });
  // a revoked invitation frees its seat (QW-1 counts live invitations)
  const live = h.store.snapshot().invitations.find(invitation => invitation.role === "creator")!;
  assert.equal(h.store.revoke(ISSUER, { inviteId: live.inviteId, reason: "synthetic revocation" }).ok, true);
  assert.equal(h.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct" }).ok, true);
  assert.equal(h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }).ok, true);
  writesNothing(h, () => h.store.issue(OWNER, { ...withReason, role: "beginner" }), { ok: false, reason: "wave-not-open" });
});

test("waves open in order, only by the owner, with non-decreasing targets", () => {
  const h = harness();
  writesNothing(h, () => h.store.openWave(ISSUER, { waveId: 1, seatTarget: 15, reason: "synthetic" }), { ok: false, reason: "not-allowed" });
  writesNothing(h, () => h.store.openWave(OWNER, { waveId: 1, seatTarget: 15, reason: "" }), { ok: false, reason: "reason-required" });
  writesNothing(h, () => h.store.openWave(OWNER, { waveId: 2, seatTarget: 15, reason: "synthetic" }), { ok: false, reason: "invalid-transition" });
  writesNothing(h, () => h.store.openWave(OWNER, { waveId: 1, seatTarget: 15, roleTargets: { "experienced-trader": 8, beginner: 4, creator: 2, "community-organizer": 2 }, reason: "synthetic" }),
    { ok: false, reason: "invalid-input" });
  openWave(h);
  assert.deepEqual(h.store.snapshot().waves[0]?.roleTargets, { "experienced-trader": 8, beginner: 4, creator: 2, "community-organizer": 1 });
  writesNothing(h, () => h.store.openWave(OWNER, { waveId: 2, seatTarget: 30, reason: "synthetic" }), { ok: false, reason: "invalid-transition" });
  assert.equal(h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }).ok, true);
  writesNothing(h, () => h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }), { ok: false, reason: "invalid-transition" });
  writesNothing(h, () => h.store.openWave(OWNER, { waveId: 2, seatTarget: 14, roleTargets: { "experienced-trader": 8, beginner: 3, creator: 2, "community-organizer": 1 }, reason: "synthetic" }),
    { ok: false, reason: "invalid-input" });
  openWave(h, 2, 30);
  assert.deepEqual(h.store.snapshot().waves[1]?.roleTargets, { "experienced-trader": 15, beginner: 8, creator: 5, "community-organizer": 2 });
});

test("default role targets follow the largest-remainder table (QW-2)", () => {
  assert.deepEqual(defaultRoleTargets(15), { "experienced-trader": 8, beginner: 4, creator: 2, "community-organizer": 1 });
  assert.deepEqual(defaultRoleTargets(30), { "experienced-trader": 15, beginner: 8, creator: 5, "community-organizer": 2 });
  assert.deepEqual(defaultRoleTargets(60), { "experienced-trader": 30, beginner: 15, creator: 10, "community-organizer": 5 });
  for (let seats = 1; seats <= 240; seats++) {
    const targets = defaultRoleTargets(seats);
    assert.equal(Object.values(targets).reduce((a, b) => a + b, 0), seats);
  }
  for (const seats of [0, -1, 1.5, Number.NaN, 1_000_001]) assert.throws(() => defaultRoleTargets(seats), RangeError);
});

// ------------------------------------------------------------------------------------------
// T-W7: out-of-order issuance needs the owner and a reason (W6, W9, W28)

test("T-W7: a role with no need takes only the owner with a reason", () => {
  const h = harness();
  openWave(h);
  issue(h, "creator");
  issue(h, "creator");
  const input = { role: "creator", waveId: 1, source: "direct" } as const;
  const reason = "synthetic owner exception for a creator";
  writesNothing(h, () => h.store.issue(ISSUER, input), { ok: false, reason: "out-of-order" });
  writesNothing(h, () => h.store.issue(ISSUER, { ...input, outOfOrderReason: reason }), { ok: false, reason: "out-of-order" });
  writesNothing(h, () => h.store.issue(OWNER, input), { ok: false, reason: "out-of-order" });
  const accepted = h.store.issue(OWNER, { ...input, outOfOrderReason: reason });
  assert.ok(accepted.ok);
  assert.equal(accepted.invitation.outOfOrderReason, reason);
  const event = h.store.eventLog().at(-1);
  assert.ok(event?.kind === "invite-issued");
  assert.equal(event.data.outOfOrderReason, reason);
  assert.deepEqual(event.actor, { role: "owner", id: "acct-owner" });
  // an in-order invitation records no exception reason
  const inOrder = issue(h, "beginner", { outOfOrderReason: "not needed" });
  assert.equal(inOrder.invitation.outOfOrderReason, null);
});

test("T-W7: direct invitations after wave 1 are out of order (W9)", () => {
  const h = harness();
  openWave(h);
  assert.equal(h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }).ok, true);
  openWave(h, 2, 30);
  const input = { role: "beginner", waveId: 2, source: "direct" } as const;
  writesNothing(h, () => h.store.issue(ISSUER, input), { ok: false, reason: "out-of-order" });
  writesNothing(h, () => h.store.issue(ISSUER, { ...input, outOfOrderReason: "synthetic" }), { ok: false, reason: "out-of-order" });
  const accepted = h.store.issue(OWNER, { ...input, outOfOrderReason: "synthetic direct invitation in wave 2" });
  assert.ok(accepted.ok);
  writesNothing(h, () => h.store.issue(ISSUER, { ...input, source: "waitlist" as "direct" }), { ok: false, reason: "invalid-input" });
});

// ------------------------------------------------------------------------------------------
// T-W10: every eligibility gate must permit (W16)

test("T-W10: only a permit from the eligibility port redeems", () => {
  const h = harness("alpha-01", NO_BUDGET);
  openWave(h);
  const issued = issue(h, "community-organizer");
  const secret = confirm(h, issued.code);
  const attempt = () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE });
  // a synthetic matrix model of the compliance answers: missing, deny, review-required
  const refusals: [() => unknown, string][] = [
    [() => ({ state: "deny", reason: "matrix-unapproved" }), "not-eligible-yet"],
    [() => ({ state: "deny", reason: "row-refused" }), "not-eligible-yet"],
    [() => ({ state: "deny", reason: "review-required" }), "not-eligible-yet"],
    [() => ({ state: "permit" }), "not-eligible-yet"],
    [() => Object.create(ALLOW), "eligibility-unavailable"],
    [() => Promise.resolve(ALLOW), "eligibility-unavailable"],
    [() => undefined, "eligibility-unavailable"],
    [() => "allow", "eligibility-unavailable"],
    [() => { throw new Error("evaluator offline"); }, "eligibility-unavailable"],
  ];
  for (const [verdict, logged] of refusals) {
    h.eligibility.verdict = verdict;
    writesNothing(h, attempt, { ok: false, reason: "not-eligible-yet" });
    assert.equal(lastLog(h)?.reason, logged);
    assert.equal(accessOf(h, issued.invitation.personId), "invited");
  }
  h.eligibility.verdict = () => ALLOW;
  assert.equal(attempt().ok, true, "the same confirmation still works after the refusals");
  assert.deepEqual(h.eligibility.queries.at(-1), { personId: issued.invitation.personId, role: "community-organizer", waveId: 1, at: T0 });
});

// ------------------------------------------------------------------------------------------
// T-W11: the current notice must be agreed (W16, A21)

test("T-W11: no redemption without the current notice", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "beginner");
  const secret = confirm(h, issued.code);
  for (const agreedNoticeVersion of [undefined, "notice-v0", ""]) {
    writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion }),
      { ok: false, reason: "notice-not-agreed" });
  }
  h.notice.version = () => { throw new Error("notice service down"); };
  writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }),
    { ok: false, reason: "notice-unavailable" });
  h.notice.version = () => NOTICE;
  assert.equal(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }).ok, true);
});

test("T-W11: a new notice version gates sessions; the state stays active", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "beginner");
  redeem(h, issued.code);
  const personId = issued.invitation.personId;
  assert.deepEqual(h.store.session(personId), { ok: true, personId, noticeVersion: NOTICE });
  h.notice.version = () => "notice-v2";
  assert.deepEqual(h.store.session(personId), { ok: false, reason: "notice-not-agreed" });
  assert.equal(accessOf(h, personId), "active");
  assert.deepEqual(h.store.status(personId), { line: "active", noticeAgreed: false });
  const self = { kind: "participant", personId } as const;
  writesNothing(h, () => h.store.agreeNotice(self, { personId, noticeVersion: NOTICE }), { ok: false, reason: "notice-not-current" });
  writesNothing(h, () => h.store.agreeNotice(ISSUER, { personId, noticeVersion: "notice-v2" }), { ok: false, reason: "not-allowed" });
  assert.equal(h.store.agreeNotice(self, { personId, noticeVersion: "notice-v2" }).ok, true);
  assert.deepEqual(h.store.session(personId), { ok: true, personId, noticeVersion: "notice-v2" });
  h.notice.version = () => 42;
  assert.deepEqual(h.store.session(personId), { ok: false, reason: "notice-unavailable" });
  assert.deepEqual(h.store.status(personId), { line: "active", noticeAgreed: "unknown" });
});

// ------------------------------------------------------------------------------------------
// T-W12: proof of contact, and five failures revoke (W17, W31)

test("T-W12: the code alone never redeems; five wrong confirmations revoke", () => {
  const h = harness("alpha-01", NO_BUDGET);
  openWave(h);
  const issued = issue(h, "experienced-trader");
  const id = issued.invitation.inviteId;
  const attempt = (confirmation?: string) => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation, agreedNoticeVersion: NOTICE });
  writesNothing(h, () => attempt(), { ok: false, reason: "confirmation-required" });
  writesNothing(h, () => attempt(ALPHA_CONFIRMATION_PREFIX + "A".repeat(32)), { ok: false, reason: "confirmation-required" });
  const secret = confirm(h, issued.code);
  assert.equal(h.deliveries.length, 1);
  assert.equal(h.deliveries[0]?.personId, issued.invitation.personId);
  assert.equal(h.deliveries[0]?.expiresAt, T0 + CONFIRMATION_TTL_SECONDS);
  writesNothing(h, () => attempt(), { ok: false, reason: "confirmation-required" });
  const wrong = [ALPHA_CONFIRMATION_PREFIX + "B".repeat(32), issued.code, "bac_short", secret + " ", secret.slice(0, -1) + (secret.endsWith("A") ? "B" : "A")];
  for (let i = 0; i < MAX_CONFIRMATION_FAILURES; i++) {
    assert.deepEqual(attempt(wrong[i]), { ok: false, reason: "confirmation-failed" });
    const expected = i + 1 < MAX_CONFIRMATION_FAILURES ? "issued" : "revoked";
    assert.equal(h.store.snapshot().invitations[0]?.state, expected, "after failure " + (i + 1));
  }
  assert.equal(MAX_CONFIRMATION_FAILURES, 5);
  assert.equal(CONFIRMATION_TTL_SECONDS, 300);
  const revoked = h.store.eventLog().at(-1);
  assert.ok(revoked?.kind === "invite-revoked");
  assert.deepEqual(revoked.actor, { role: "system", id: "confirmation-limit" });
  assert.equal(revoked.data.reason, "too-many-confirmation-failures");
  assert.equal(count(h, "confirmation-failed"), MAX_CONFIRMATION_FAILURES);
  assert.equal(accessOf(h, issued.invitation.personId), "none");
  writesNothing(h, () => attempt(secret), { ok: false, reason: "not-valid" });
  assert.deepEqual(lastLog(h), { at: T0, operation: "redeem", answer: "not-valid", reason: "revoked", inviteId: id });
});

test("T-W12: confirmations expire after 300 seconds and a reissue replaces them", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const first = confirm(h, issued.code);
  h.clock.now = T0 + CONFIRMATION_TTL_SECONDS;
  writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: first, agreedNoticeVersion: NOTICE }),
    { ok: false, reason: "confirmation-required" });
  const second = confirm(h, issued.code);
  assert.notEqual(first, second);
  assert.deepEqual(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: first, agreedNoticeVersion: NOTICE }),
    { ok: false, reason: "confirmation-failed" });
  assert.equal(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: second, agreedNoticeVersion: NOTICE }).ok, true);
});

test("a failed delivery or random source writes nothing", () => {
  const h = harness("alpha-01", { delivery: { sendConfirmation: () => { throw new Error("mail relay down"); } } });
  openWave(h);
  const issued = issue(h, "creator");
  writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "delivery-unavailable" });
  assert.equal(lastLog(h)?.reason, "delivery-unavailable");

  let short = false;
  const random = seededRandom("short");
  const flaky = harness("alpha-01", { random: size => short ? new Uint8Array(size - 1) : random(size) });
  openWave(flaky);
  short = true;
  writesNothing(flaky, () => flaky.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct" }), { ok: false, reason: "random-unavailable" });

  const stuck = harness("alpha-01", { random: size => new Uint8Array(size) });
  openWave(stuck);
  assert.equal(stuck.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct" }).ok, true);
  writesNothing(stuck, () => stuck.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct" }), { ok: false, reason: "random-unavailable" });
});

test("a clock that fails or runs backwards refuses every operation", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  for (const now of [T0 - 1, 1.5, Number.NaN, -1]) {
    h.clock.now = now;
    writesNothing(h, () => h.store.issue(ISSUER, { role: "creator", waveId: 1, source: "direct" }), { ok: false, reason: "clock-unavailable" });
    writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId() }), { ok: false, reason: "clock-unavailable" });
    writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "clock-unavailable" });
    writesNothing(h, () => h.store.sweep(), { ok: false, reason: "clock-unavailable" });
  }
});

// ------------------------------------------------------------------------------------------
// T-W13: strict parsing and one answer for unknown, revoked and used codes (W18, W21)

test("T-W13: malformed codes, unknown and revoked codes", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const body = issued.code.slice(ALPHA_INVITE_PREFIX.length);
  const malformed: unknown[] = [
    "bk_" + body, "BAI_" + body, "bai-" + body, body,
    ALPHA_INVITE_PREFIX + body.slice(0, 31) + "=", issued.code + "=", issued.code + "==",
    " " + issued.code, issued.code + " ", issued.code + "\n", ALPHA_INVITE_PREFIX + body.slice(0, 16) + " " + body.slice(17),
    issued.code.slice(0, -1), issued.code + "A", ALPHA_INVITE_PREFIX + "+".repeat(32), ALPHA_INVITE_PREFIX + "/".repeat(32),
    "", undefined, null, 42, {}, Buffer.from(issued.code),
  ];
  for (const code of malformed) {
    writesNothing(h, () => h.store.redeem({ code, requestId: requestId() }), { ok: false, reason: "malformed" });
    writesNothing(h, () => h.store.requestConfirmation({ code }), { ok: false, reason: "malformed" });
    assert.equal(parseAlphaInviteCode(code), null);
  }
  const other = harness("another-store");
  openWave(other);
  const unknown = issue(other, "creator").code;
  const unknownAnswer = h.store.redeem({ code: unknown, requestId: requestId() });
  assert.equal(lastLog(h)?.reason, "unknown");
  assert.equal(lastLog(h)?.inviteId, null);
  assert.equal(h.store.revoke(ISSUER, { inviteId: issued.invitation.inviteId, reason: "synthetic revocation" }).ok, true);
  const revokedAnswer = h.store.redeem({ code: issued.code, requestId: requestId() });
  assert.equal(lastLog(h)?.reason, "revoked");
  assert.deepEqual(unknownAnswer, { ok: false, reason: "not-valid" });
  assert.deepEqual(revokedAnswer, unknownAnswer, "unknown and revoked share one answer shape");
  assert.deepEqual(h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "not-valid" });
});

test("a revocation needs a reason and a live invitation", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const inviteId = issued.invitation.inviteId;
  writesNothing(h, () => h.store.revoke(ISSUER, { inviteId, reason: "" }), { ok: false, reason: "reason-required" });
  writesNothing(h, () => h.store.revoke(ISSUER, { inviteId: "inv_unknown", reason: "synthetic" }), { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.revoke({ kind: "participant", personId: issued.invitation.personId }, { inviteId, reason: "synthetic" }),
    { ok: false, reason: "not-allowed" });
  h.clock.now = issued.invitation.expiresAt;
  writesNothing(h, () => h.store.revoke(ISSUER, { inviteId, reason: "synthetic" }), { ok: false, reason: "invalid-transition" });
});

// ------------------------------------------------------------------------------------------
// T-W16: the section 2.1 table, exhaustively

const ALLOWED_PAIRS: readonly [AccessState, AccessEventKind, AccessState][] = [
  ["none", "invite-issued", "invited"],
  ["invited", "redeemed", "active"],
  ["invited", "invite-expired", "none"],
  ["invited", "invite-revoked", "none"],
  ["active", "paused", "paused"],
  ["paused", "unpaused", "active"],
  ["active", "removed", "removed:issuer-decision"],
  ["paused", "removed", "removed:issuer-decision"],
  ["active", "left", "removed:left"],
  ["paused", "left", "removed:left-while-paused"],
  ["removed:left-while-paused", "unpaused", "removed:left"],
  ["removed:left", "invite-issued", "invited"],
  ["removed:issuer-decision", "restored", "active"],
];

test("T-W16: the transition table lists exactly the section 2.1 rows", () => {
  let allowed = 0;
  for (const state of ACCESS_STATES) {
    for (const event of ACCESS_EVENT_KINDS) {
      const row = ALLOWED_PAIRS.find(([from, kind]) => from === state && kind === event);
      assert.equal(accessTransition(state, event), row?.[2] ?? null, state + " + " + event);
      if (row) allowed++;
    }
  }
  assert.equal(allowed, ALLOWED_PAIRS.length);
  assert.equal(accessTransition("removed:left", "restored"), null);
  assert.equal(accessTransition("removed:left-while-paused", "restored"), null);
  assert.equal(accessTransition("removed:issuer-decision", "invite-issued"), null);
  assert.equal(accessTransition("removed:left-while-paused", "invite-issued"), null);
  assert.equal(accessTransition("__proto__" as AccessState, "redeemed"), null);
  assert.equal(accessTransition("active", "toString" as AccessEventKind), null);
});

interface Subject {
  personId: string;
  inviteId: string;
  code: string;
}

function personIn(h: Harness, state: AccessState): Subject {
  const issued = issue(h, "experienced-trader");
  const subject = { personId: issued.invitation.personId, inviteId: issued.invitation.inviteId, code: issued.code };
  const owner = (result: { ok: boolean }) => assert.equal(result.ok, true);
  if (state === "invited") return subject;
  if (state === "none") {
    owner(h.store.revoke(OWNER, { inviteId: subject.inviteId, reason: "synthetic setup" }));
    return subject;
  }
  redeem(h, subject.code);
  if (state === "active") return subject;
  if (state === "removed:issuer-decision") {
    owner(h.store.remove(OWNER, { personId: subject.personId, evidenceRefs: ["evidence-1", "evidence-2"], reason: "synthetic setup" }));
    return subject;
  }
  if (state === "removed:left") {
    owner(h.store.leave({ kind: "participant", personId: subject.personId }, { personId: subject.personId }));
    return subject;
  }
  owner(h.store.pause(OWNER, { personId: subject.personId, scope: "alpha", evidenceRefs: ["evidence-1"], reason: "synthetic setup" }));
  if (state === "paused") return subject;
  owner(h.store.leave({ kind: "participant", personId: subject.personId }, { personId: subject.personId }));
  return subject;
}

const OPERATIONS: Partial<Record<AccessEventKind, (h: Harness, s: Subject) => { ok: boolean }>> = {
  "invite-issued": (h, s) => h.store.issue(OWNER, { personId: s.personId, role: "experienced-trader", waveId: 1, source: "direct", outOfOrderReason: "synthetic matrix check" }),
  "invite-revoked": (h, s) => h.store.revoke(OWNER, { inviteId: s.inviteId, reason: "synthetic matrix check" }),
  paused: (h, s) => h.store.pause(OWNER, { personId: s.personId, scope: "alpha", evidenceRefs: ["evidence-9"], reason: "synthetic matrix check" }),
  unpaused: (h, s) => h.store.unpause(OWNER, { personId: s.personId, reason: "synthetic matrix check" }),
  removed: (h, s) => h.store.remove(OWNER, { personId: s.personId, evidenceRefs: ["evidence-8", "evidence-9"], reason: "synthetic matrix check" }),
  left: (h, s) => h.store.leave({ kind: "participant", personId: s.personId }, { personId: s.personId }),
  restored: (h, s) => h.store.restore(OWNER, { personId: s.personId, reason: "synthetic matrix check" }),
};

test("T-W16: every unlisted pair through the API is invalid-transition", () => {
  let refused = 0;
  for (const state of ACCESS_STATES) {
    for (const [event, operation] of Object.entries(OPERATIONS) as [AccessEventKind, (h: Harness, s: Subject) => { ok: boolean }][]) {
      const h = harness("matrix-" + state + "-" + event);
      openWave(h, 1, 60);
      const subject = personIn(h, state);
      assert.equal(accessOf(h, subject.personId), state);
      const next = accessTransition(state, event);
      if (next === null) {
        writesNothing(h, () => operation(h, subject), { ok: false, reason: "invalid-transition" });
        assert.equal(accessOf(h, subject.personId), state);
        refused++;
      } else {
        assert.equal(operation(h, subject).ok, true, state + " + " + event);
        assert.equal(accessOf(h, subject.personId), next);
      }
    }
  }
  assert.equal(refused, 7 * 7 - 11, "11 of the 13 rows are direct operations");
});

test("W42: leaving while paused keeps the pause for every issuer", () => {
  const h = harness();
  openWave(h, 1, 60);
  const subject = personIn(h, "removed:left-while-paused");
  assert.deepEqual(h.store.status(subject.personId), { line: "paused", scope: "alpha" });
  const direct = { personId: subject.personId, role: "experienced-trader", waveId: 1, source: "direct" } as const;
  writesNothing(h, () => h.store.issue(ISSUER, direct), { ok: false, reason: "invalid-transition" });
  writesNothing(h, () => h.store.issue(OWNER, { ...direct, outOfOrderReason: "synthetic exception" }), { ok: false, reason: "invalid-transition" });
  assert.equal(h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }).ok, true);
  writesNothing(h, () => h.store.issue(OWNER, { ...direct, outOfOrderReason: "synthetic exception" }), { ok: false, reason: "invalid-transition" });
  writesNothing(h, () => h.store.unpause(OWNER, { personId: subject.personId, reason: "" }), { ok: false, reason: "reason-required" });
  assert.equal(h.store.unpause(OWNER, { personId: subject.personId, reason: "synthetic fix reviewed" }).ok, true);
  assert.deepEqual(h.store.status(subject.personId), { line: "you-left" });
});

test("W41: a leaver comes back under the same personId", () => {
  const h = harness();
  openWave(h, 1, 60);
  const subject = personIn(h, "removed:left");
  assert.deepEqual(h.store.status(subject.personId), { line: "you-left" });
  assert.deepEqual(h.store.session(subject.personId), { ok: false, reason: "no-access" });
  const again = issue(h, "experienced-trader", { personId: subject.personId });
  assert.equal(again.invitation.personId, subject.personId);
  writesNothing(h, () => h.store.issue(ISSUER, { personId: subject.personId, role: "beginner", waveId: 1, source: "direct" }),
    { ok: false, reason: "invalid-input" });
  redeem(h, again.code);
  assert.equal(accessOf(h, subject.personId), "active");
  assert.equal(h.store.snapshot().people.length, 1);
});

test("removal, pause and leaving check their inputs", () => {
  const h = harness();
  openWave(h, 1, 60);
  const subject = personIn(h, "active");
  const personId = subject.personId;
  writesNothing(h, () => h.store.remove(ISSUER, { personId, evidenceRefs: ["evidence-1"], reason: "synthetic" }), { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.remove(ISSUER, { personId, evidenceRefs: ["evidence-1", "evidence-1"], reason: "synthetic" }), { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.remove(ISSUER, { personId, evidenceRefs: ["evidence-1", "evidence-2"], reason: "" }), { ok: false, reason: "reason-required" });
  writesNothing(h, () => h.store.pause(ISSUER, { personId, scope: "alpha", evidenceRefs: [], reason: "synthetic" }), { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.pause(ISSUER, { personId, scope: "", evidenceRefs: ["evidence-1"], reason: "synthetic" }), { ok: false, reason: "invalid-input" });
  writesNothing(h, () => h.store.leave({ kind: "participant", personId: "per_someone_else" }, { personId }), { ok: false, reason: "not-allowed" });
  writesNothing(h, () => h.store.leave(OWNER, { personId }), { ok: false, reason: "not-allowed" });
  assert.equal(h.store.remove(ISSUER, { personId, evidenceRefs: ["evidence-1", "evidence-2"], reason: "synthetic conduct finding" }).ok, true);
  assert.deepEqual(h.store.status(personId), { line: "removed", reason: "synthetic conduct finding", appealable: true });
  assert.deepEqual(h.store.session(personId), { ok: false, reason: "no-access" });
});

// ------------------------------------------------------------------------------------------
// T-W20: budgets per person and per invitation (W30, W33), and a bounded refusal log

const HOUR = 3_600;

test("T-W20: both budgets hold the section 6 numbers and are frozen", () => {
  assert.deepEqual(CONTACT_CONFIRMATION_BUDGET, { name: "alpha-access:contact-confirmation", max: 3, windowSeconds: HOUR });
  assert.deepEqual(REDEEM_INVITE_BUDGET, { name: "alpha-access:redeem-invite", max: 5, windowSeconds: HOUR });
  assert.ok(Object.isFrozen(CONTACT_CONFIRMATION_BUDGET) && Object.isFrozen(REDEEM_INVITE_BUDGET));
});

test("T-W20: 2,000 confirmation requests in one second send three messages", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const results = Array.from({ length: 2_000 }, () => h.store.requestConfirmation({ code: issued.code }));
  assert.deepEqual(results.slice(0, 3), Array(3).fill({ ok: true, expiresAt: T0 + CONFIRMATION_TTL_SECONDS }));
  assert.deepEqual(results.slice(3), Array(1_997).fill({ ok: false, reason: "rate-limited", retryAfterSeconds: HOUR }));
  assert.equal(h.deliveries.length, 3);
  assert.equal(count(h, "confirmation-issued"), 3);
  assert.equal(h.store.eventLog().length, 5, "one wave, one invitation and three confirmations");
  assert.deepEqual(lastLog(h), { at: T0, operation: "request-confirmation", answer: "rate-limited", reason: "rate-limited", inviteId: issued.invitation.inviteId });
  // the refused requests did not replace the third confirmation, so it still redeems
  const last = h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: h.deliveries[2]!.secret, agreedNoticeVersion: NOTICE });
  assert.equal(last.ok, true);
});

test("T-W20: one hour later one more confirmation is sent", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  for (let i = 0; i < 3; i++) confirm(h, issued.code);
  for (const [later, retryAfterSeconds] of [[0, HOUR], [1, HOUR - 1], [HOUR - 1, 1]] as const) {
    h.clock.now = T0 + later;
    writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "rate-limited", retryAfterSeconds });
  }
  assert.equal(h.deliveries.length, 3);
  h.clock.now = T0 + HOUR;
  assert.deepEqual(h.store.requestConfirmation({ code: issued.code }), { ok: true, expiresAt: T0 + HOUR + CONFIRMATION_TTL_SECONDS });
  assert.equal(h.deliveries.length, 4);
  assert.equal(count(h, "confirmation-issued"), 4);
});

test("T-W20: a sixth redemption within an hour is rate-limited and changes nothing at all", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "beginner");
  const secret = confirm(h, issued.code);
  const attempt = (confirmation?: string) => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation, agreedNoticeVersion: NOTICE });
  assert.deepEqual(attempt("bac_wrong"), { ok: false, reason: "confirmation-failed" });
  for (let i = 0; i < 4; i++) assert.deepEqual(attempt(), { ok: false, reason: "confirmation-required" });
  const before = h.store.snapshot();
  assert.equal(before.invitations[0]?.state, "issued");
  const asked = h.eligibility.queries.length;
  // the right confirmation, a wrong one and a malformed request are all refused before any check
  const limited = { ok: false, reason: "rate-limited", retryAfterSeconds: HOUR };
  writesNothing(h, () => attempt(secret), limited);
  writesNothing(h, () => attempt("bac_wrong"), limited);
  writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: "short" }), limited);
  assert.deepEqual(lastLog(h), { at: T0, operation: "redeem", answer: "rate-limited", reason: "rate-limited", inviteId: issued.invitation.inviteId });
  assert.equal(h.eligibility.queries.length, asked);
  assert.equal(count(h, "confirmation-failed"), 1, "an attempt over budget is not a confirmation failure");
  assert.deepEqual(h.store.snapshot(), before);
  assert.deepEqual(h.store.status(issued.invitation.personId), { line: "invited", expiresAt: issued.invitation.expiresAt });
  // the budget is the invitation's own, and it comes back after an hour
  assert.equal(redeem(h, issue(h, "creator").code).result.ok, true);
  h.clock.now = T0 + HOUR;
  const fresh = confirm(h, issued.code);
  assert.deepEqual(attempt("bac_wrong"), { ok: false, reason: "confirmation-failed" });
  const failed = h.store.eventLog().at(-1);
  assert.ok(failed?.kind === "confirmation-failed");
  assert.equal(failed.data.failures, 2, "the wrong attempt over budget was never counted");
  assert.equal(attempt(fresh).ok, true);
});

test("T-W20: five wrong confirmations still revoke within the redemption budget", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "beginner");
  confirm(h, issued.code);
  const attempt = () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: "bac_wrong", agreedNoticeVersion: NOTICE });
  for (let i = 0; i < MAX_CONFIRMATION_FAILURES; i++) assert.deepEqual(attempt(), { ok: false, reason: "confirmation-failed" });
  assert.equal(h.store.snapshot().invitations[0]?.state, "revoked");
  writesNothing(h, attempt, { ok: false, reason: "not-valid" });
  assert.equal(h.spends.length, 1 + MAX_CONFIRMATION_FAILURES, "a revoked code spends nothing");
});

test("T-W20: only a live invitation spends budget, and the port never sees a secret", () => {
  const h = harness();
  const other = harness("another-store");
  openWave(h);
  openWave(other);
  const live = issue(h, "creator");
  const revoked = issue(h, "beginner");
  const short = issue(h, "experienced-trader", { expiresAt: T0 + 60 });
  assert.equal(h.store.revoke(ISSUER, { inviteId: revoked.invitation.inviteId, reason: "synthetic revocation" }).ok, true);
  h.clock.now = T0 + 60;
  const unknown = issue(other, "creator").code;
  const dead: [unknown, string][] = [[unknown, "not-valid"], [revoked.code, "not-valid"], [short.code, "expired"], [live.code + " ", "malformed"], [undefined, "malformed"]];
  for (const [code, reason] of dead) {
    for (let i = 0; i < 10; i++) {
      assert.deepEqual(h.store.requestConfirmation({ code }), { ok: false, reason });
      assert.deepEqual(h.store.redeem({ code, requestId: requestId() }), { ok: false, reason });
    }
  }
  assert.deepEqual(h.spends, []);
  assert.equal(h.deliveries.length, 0);

  const done = redeem(h, live.code);
  const expected = [
    { budget: CONTACT_CONFIRMATION_BUDGET, subject: live.invitation.personId, now: T0 + 60 },
    { budget: REDEEM_INVITE_BUDGET, subject: live.invitation.inviteId, now: T0 + 60 },
  ];
  assert.deepEqual(h.spends, expected);
  // a retry of the finished redemption and a second redemption spend nothing either
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(h.store.redeem({ code: live.code, requestId: done.requestId, confirmation: done.secret, agreedNoticeVersion: NOTICE }), { ...done.result, replay: true });
    assert.deepEqual(h.store.redeem({ code: live.code, requestId: requestId(), agreedNoticeVersion: NOTICE }), { ok: false, reason: "not-valid" });
  }
  assert.deepEqual(h.spends, expected);
  const seen = JSON.stringify(h.spends);
  assert.equal(seen.includes(live.code.slice(ALPHA_INVITE_PREFIX.length)) || seen.includes(done.secret), false);
  // rebuilding the store from its events spends nothing
  assert.ok(AlphaAccessStore.fromEvents(h.store.eventLog(), h.options, h.store.anchor()).ok);
  assert.deepEqual(h.spends, expected);
});

test("T-W20: a reissued invitation gives the same person no extra messages", () => {
  const h = harness();
  openWave(h);
  const first = issue(h, "creator");
  const personId = first.invitation.personId;
  for (let i = 0; i < 3; i++) confirm(h, first.code);
  assert.equal(h.store.revoke(ISSUER, { inviteId: first.invitation.inviteId, reason: "synthetic revocation" }).ok, true);
  const second = issue(h, "creator", { personId });
  writesNothing(h, () => h.store.requestConfirmation({ code: second.code }), { ok: false, reason: "rate-limited", retryAfterSeconds: HOUR });
  assert.equal(h.deliveries.length, 3);
  confirm(h, issue(h, "beginner").code);
  assert.equal(h.deliveries.length, 4, "another person has a budget of their own");
});

test("T-W20: a failed send spends the budget, so a broken relay is not hammered", () => {
  let sends = 0;
  const h = harness("alpha-01", { delivery: { sendConfirmation: () => { sends++; throw new Error("mail relay down"); } } });
  openWave(h);
  const issued = issue(h, "creator");
  for (let i = 0; i < 3; i++) writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "delivery-unavailable" });
  writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "rate-limited", retryAfterSeconds: HOUR });
  assert.equal(sends, 3);
});

test("T-W20: a missing limits port throws at construction", () => {
  const h = harness();
  const { limits: _limits, ...without } = h.options;
  for (const options of [without, ...[undefined, null, {}, { consume: "3 per hour" }, () => ({ allowed: true, retryAfterSeconds: 0 })]
    .map(limits => ({ ...h.options, limits }))]) {
    assert.throws(() => new AlphaAccessStore(options as AlphaAccessOptions), { name: "TypeError", message: "the limits port is required" });
    assert.throws(() => AlphaAccessStore.fromEvents([], options as AlphaAccessOptions, h.store.anchor()), { name: "TypeError", message: "the limits port is required" });
  }
});

test("T-W20: a throwing or unclear limits port refuses and sends nothing", () => {
  let consume: () => unknown = () => ({ allowed: true, retryAfterSeconds: 0 });
  const h = harness("alpha-01", { limits: { consume: () => consume() as never } });
  openWave(h);
  const issued = issue(h, "creator");
  const secret = confirm(h, issued.code);
  const before = h.store.snapshot();
  const broken: (() => unknown)[] = [
    () => { throw new Error("limiter down for synthetic-contact"); },
    () => undefined, () => null, () => true, () => "allowed", () => ({}), () => [],
    () => Promise.resolve({ allowed: true, retryAfterSeconds: 0 }),
    () => Object.create({ allowed: true, retryAfterSeconds: 0 }),
    () => ({ allowed: true }), () => ({ allowed: 1, retryAfterSeconds: 0 }), () => ({ allowed: "true", retryAfterSeconds: 0 }),
    () => ({ allowed: true, retryAfterSeconds: 60 }), () => ({ allowed: true, retryAfterSeconds: Number.NaN }),
    () => ({ allowed: false }), () => ({ allowed: false, retryAfterSeconds: 0 }), () => ({ allowed: false, retryAfterSeconds: -1 }),
    () => ({ allowed: false, retryAfterSeconds: 0.5 }), () => ({ allowed: false, retryAfterSeconds: Number.POSITIVE_INFINITY }),
    () => ({ allowed: false, retryAfterSeconds: "60" }),
    () => ({ allowed: true, get retryAfterSeconds(): number { throw new Error("limiter down"); } }),
    () => ({ allowed: true, retryAfterSeconds: 0, get saved(): boolean { throw new Error("limiter down"); } }),
    () => ({ allowed: true, retryAfterSeconds: 0, get [Symbol("saved")](): boolean { throw new Error("limiter down"); } }),
    // a yes has plain values only, so a promise cannot hide deeper in it
    () => ({ allowed: true, retryAfterSeconds: 0, saved: { audit: Promise.resolve() } }),
    () => ({ allowed: true, retryAfterSeconds: 0, [Symbol("saved")]: [Promise.resolve()] }),
    () => ({ allowed: true, retryAfterSeconds: 0, saved: () => 0 }),
    () => Object.assign(() => 0, { allowed: true, retryAfterSeconds: 0 }),
  ];
  for (const answer of broken) {
    consume = answer;
    writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "limits-unavailable" });
    assert.equal(lastLog(h)?.reason, "limits-unavailable");
    writesNothing(h, () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }),
      { ok: false, reason: "limits-unavailable" });
    assert.equal(lastLog(h)?.reason, "limits-unavailable");
  }
  assert.equal(h.deliveries.length, 1, "only the setup message was sent");
  assert.deepEqual(h.store.snapshot(), before);
  assert.equal(JSON.stringify(h.store.accessLog()).includes("synthetic-contact"), false, "the host's error text is not kept");

  // each field is read once: an answer that turns into a yes on a second read stays a refusal
  let reads = 0;
  consume = () => ({ get allowed() { return ++reads > 1; }, retryAfterSeconds: 7 });
  writesNothing(h, () => h.store.requestConfirmation({ code: issued.code }), { ok: false, reason: "rate-limited", retryAfterSeconds: 7 });
  assert.equal(reads, 1);
  consume = () => ({ allowed: true, retryAfterSeconds: 0 });
  assert.equal(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }).ok, true);
});

test("T-W20: a limits port that answers later refuses at once, and its rejection never ends the process", async t => {
  const unhandled: unknown[] = [];
  const keep = (error: unknown): void => { unhandled.push(error); };
  process.on("unhandledRejection", keep);
  t.after(() => { process.off("unhandledRejection", keep); });
  const down = () => new Error("limiter down for synthetic-contact");
  const yes = { allowed: true, retryAfterSeconds: 0 };
  class OtherPromise<T> extends Promise<T> {}
  /** Takes no executor, so the language's own `then` cannot make its result with it. */
  class SelfMadePromise extends Promise<never> { constructor() { super((_resolve, reject) => { reject(down()); }); } }
  const pending: (() => void)[] = [];
  let consume: () => unknown = () => yes;
  const h = harness("alpha-01", { limits: { consume: () => consume() as never } });
  openWave(h);
  const issued = issue(h, "creator");
  const secret = confirm(h, issued.code);
  const before = h.store.snapshot();
  const late: (() => unknown)[] = [
    () => Promise.reject(down()),
    async () => { throw down(); },
    () => new Promise((_resolve, reject) => { pending.push(() => reject(down())); }),
    () => OtherPromise.reject(down()),
    () => ({ then: (_resolve: unknown, reject: (error: Error) => void) => { reject(down()); } }),
    // the fields of a yes on a promise, or a promise in a field, are not an answer either
    () => Object.assign(Promise.reject(down()), yes),
    () => Object.assign(Promise.resolve(yes), yes),
    () => ({ allowed: Promise.reject(down()), retryAfterSeconds: 0 }),
    () => ({ allowed: true, retryAfterSeconds: Promise.reject(down()) }),
    () => ({ allowed: Promise.reject(down()), retryAfterSeconds: Promise.reject(down()) }),
    // the other field is missing or throws, and the promise is still dropped
    () => ({ allowed: Promise.reject(down()) }),
    () => ({ retryAfterSeconds: Promise.reject(down()) }),
    () => ({ allowed: Promise.reject(down()), get retryAfterSeconds() { throw down(); } }),
    () => ({ get allowed() { throw down(); }, retryAfterSeconds: Promise.reject(down()) }),
    () => ({ allowed: { get then() { throw down(); } }, retryAfterSeconds: Promise.reject(down()) }),
    // so is one beside a clear yes, in a list, or in a field of a promise
    () => ({ ...yes, saved: Promise.reject(down()) }),
    () => [Promise.reject(down())],
    () => Object.assign(Promise.reject(down()), { allowed: Promise.reject(down()), retryAfterSeconds: 0 }),
    () => ({ get then() { throw down(); }, allowed: Promise.reject(down()), retryAfterSeconds: 0 }),
    // a symbol key hides nothing, and neither does a field that is not enumerable
    () => ({ ...yes, [Symbol("saved")]: Promise.reject(down()) }),
    () => Object.defineProperty({ ...yes }, Symbol("saved"), { value: Promise.reject(down()) }),
    () => Object.defineProperty({ ...yes }, "saved", { value: Promise.reject(down()) }),
    // a `then` getter with a new rejected promise on every read: own, inherited, and in a field
    () => ({ ...yes, get then() { return Promise.reject(down()); } }),
    () => Object.assign(Object.create({ get then() { return Promise.reject(down()); } }) as object, yes),
    () => ({ ...yes, saved: { get then() { return Promise.reject(down()); } } }),
    // a promise that hides its `then`, or whose class or `constructor` breaks it
    () => Object.assign(Promise.reject(down()), yes, { then: undefined }),
    () => Object.defineProperty(Promise.reject(down()), "then", { get() { throw down(); } }),
    () => ({ ...yes, saved: Object.defineProperty(Promise.reject(down()), "then", { get() { throw down(); } }) }),
    () => new SelfMadePromise(),
    () => Object.assign(Promise.reject(down()), yes, { then: undefined, constructor: 1 }),
    () => ({ ...yes, saved: Object.defineProperty(Promise.reject(down()), "constructor", { configurable: true, get() { return Promise.reject(down()); } }) }),
    // another library's `then` that is async, inherited, or passes a rejected promise on
    () => ({ ...yes, then: async () => { throw down(); } }),
    () => Object.assign(Object.create({ then: async () => { throw down(); } }) as object, yes),
    () => ({ then: (resolve: (value: unknown) => void) => { resolve(Promise.reject(down())); } }),
    () => ({ then: (_resolve: unknown, reject: (reason: unknown) => void) => { reject(Promise.reject(down())); } }),
    // a rejected promise on a function, or one thrown by the port, a field or a `then`
    () => Object.assign(() => 0, { ...yes, saved: Promise.reject(down()) }),
    () => { throw Promise.reject(down()); },
    () => ({ ...yes, get saved() { throw Promise.reject(down()); } }),
    () => ({ then: () => { throw Promise.reject(down()); } }),
  ];
  const operations: readonly [string, () => unknown][] = [
    ["confirmation", () => h.store.requestConfirmation({ code: issued.code })],
    ["redemption", () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE })],
  ];
  for (const answer of late) {
    consume = answer;
    for (const [operation, run] of operations) {
      writesNothing(h, run, { ok: false, reason: "limits-unavailable" });
      for (const reject of pending.splice(0)) reject();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(unhandled, [], operation + " left a rejection unhandled: " + answer.toString());
    }
  }
  assert.equal(h.deliveries.length, 1, "only the setup message was sent");
  assert.deepEqual(h.store.snapshot(), before);
  assert.equal(JSON.stringify(h.store.accessLog()).includes("synthetic-contact"), false, "the host's error text is not kept");
  // plain extra fields are fine, also under a symbol
  consume = () => ({ ...yes, limit: 5, remaining: 4, note: null, [Symbol("trace")]: "synthetic-trace" });
  assert.equal(h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }).ok, true);
});

test("T-W20: a limits answer is read once, its `then` runs once and later, and its promise stays as it was", async () => {
  const yes = { allowed: true, retryAfterSeconds: 0 };
  let consume: () => unknown = () => yes;
  const h = harness("alpha-01", { limits: { consume: () => consume() as never } });
  openWave(h);
  const issued = issue(h, "creator");
  const secret = confirm(h, issued.code);
  const operations: readonly (() => unknown)[] = [
    () => h.store.requestConfirmation({ code: issued.code }),
    () => h.store.redeem({ code: issued.code, requestId: requestId(), confirmation: secret, agreedNoticeVersion: NOTICE }),
  ];
  let reads = 0;
  const calls: { self: unknown; handlers: string[] }[] = [];
  /** Passes itself on. That would never end if the store followed it. */
  const then = function (this: unknown, ...handlers: ((value: unknown) => void)[]): void {
    calls.push({ self: this, handlers: handlers.map(handler => typeof handler) });
    if (calls.length < 10) handlers[0]!(this);
  };
  const counted = { get then() { reads++; return then; } };
  const own = Object.defineProperties({ ...yes }, Object.getOwnPropertyDescriptors(counted));
  const inherited = Object.assign(Object.create(counted) as object, yes);
  const foreign: [unknown, unknown][] = [[own, own], [inherited, inherited], [{ ...yes, saved: counted }, counted], [{ ...yes, [Symbol("saved")]: counted }, counted]];
  for (const [answer, self] of foreign) {
    consume = () => answer;
    for (const run of operations) {
      reads = 0;
      calls.length = 0;
      writesNothing(h, run, { ok: false, reason: "limits-unavailable" });
      assert.equal(calls.length, 0, "the host's `then` never runs inside the operation");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads, 1);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.self, self);
      assert.deepEqual(calls[0]!.handlers, ["function", "function"]);
    }
  }

  class OtherPromise<T> extends Promise<T> {}
  const shared = OtherPromise.resolve(yes);
  const marked = Object.defineProperty(Promise.resolve(yes), "constructor", { value: OtherPromise, configurable: true });
  const before = Object.getOwnPropertyDescriptor(marked, "constructor");
  for (const promise of [shared, marked]) {
    for (const answer of [promise, { ...yes, saved: promise }]) {
      consume = () => answer;
      for (const run of operations) writesNothing(h, run, { ok: false, reason: "limits-unavailable" });
    }
  }
  assert.equal(Object.hasOwn(shared, "constructor"), false);
  assert.ok(shared.then() instanceof OtherPromise, "the host can still use its promise");
  assert.deepEqual(Object.getOwnPropertyDescriptor(marked, "constructor"), before);
  assert.equal(h.deliveries.length, 1, "only the setup message was sent");
});

test("T-W20: the refusal log is bounded and counts dropped entries", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  assert.equal(h.store.droppedRefusals(), 0);
  for (let i = 0; i < MAX_ACCESS_LOG_ENTRIES; i++) h.store.redeem({ code: "junk", requestId: requestId() });
  assert.equal(h.store.accessLog().length, MAX_ACCESS_LOG_ENTRIES);
  assert.equal(h.store.droppedRefusals(), 0, "a full log has lost nothing yet");
  h.clock.now = T0 + 1;
  for (let i = 0; i < 3 + 250; i++) h.store.requestConfirmation({ code: issued.code });
  const log = h.store.accessLog();
  assert.equal(log.length, MAX_ACCESS_LOG_ENTRIES);
  assert.equal(h.store.droppedRefusals(), 250);
  assert.deepEqual(log.map(entry => entry.reason), [...Array(MAX_ACCESS_LOG_ENTRIES - 250).fill("malformed"), ...Array(250).fill("rate-limited")]);
  assert.equal(MAX_ACCESS_LOG_ENTRIES, 1_000);
});

// ------------------------------------------------------------------------------------------
// T-W21: room invitations and alpha invitations never cross (W34)

test("T-W21: a messaging room invitation is never an alpha code", () => {
  const h = harness();
  openWave(h);
  const issued = issue(h, "creator");
  const roomShaped: unknown[] = [
    "room-fixture-1",
    { roomId: "room-fixture-1", principalId: "principal-1", state: "invited", updatedAt: T0 },
    JSON.stringify({ roomId: "room-fixture-1", principalId: "principal-1", state: "invited" }),
    "invited",
  ];
  for (const code of roomShaped) {
    writesNothing(h, () => h.store.redeem({ code, requestId: requestId() }), { ok: false, reason: "malformed" });
    writesNothing(h, () => h.store.requestConfirmation({ code }), { ok: false, reason: "malformed" });
  }
  // a room member with no alpha invitation has no alpha access
  assert.deepEqual(h.store.status("principal-1"), { line: "not-on-the-list" });
  assert.deepEqual(h.store.session("principal-1"), { ok: false, reason: "no-access" });
  // and the alpha invitation, the other way round, carries nothing a room could read
  writesNothing(h, () => h.store.redeem({ code: issued.invitation.inviteId, requestId: requestId() }), { ok: false, reason: "malformed" });
  const redeemed = redeem(h, issued.code).result;
  assert.deepEqual(Object.keys(redeemed).sort(), ["inviteId", "ok", "personId", "replay", "state"]);
  for (const event of h.store.eventLog()) {
    assert.equal(/room|member/iu.test(JSON.stringify(event)), false, "an alpha event names a room: " + event.kind);
  }
  const source = readFileSync(new URL("../../src/alpha-access.ts", import.meta.url), "utf8");
  assert.equal(/from\s+"@bark\/(?:messaging|community)"/u.test(source), false, "separate types and stores");
  assert.equal(/^import /mu.test(source.replace(/^import \{[^}]*\} from "node:crypto";$/mu, "")), false, "only node:crypto is imported");
});

// ------------------------------------------------------------------------------------------
// T-W22: the event log replays, and a gap fails the chain

/** Independent re-statement of the chain digest, written here from the module's documented rule. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
function rechain(events: readonly AlphaAccessEvent[]): AlphaAccessEvent[] {
  let prevHash = "0".repeat(64);
  return events.map((event, index) => {
    const body = { seq: index + 1, at: event.at, kind: event.kind, actor: event.actor, data: event.data, prevHash };
    const hash = createHash("sha256").update("bark-alpha-access-v1\n").update(canonical(body)).digest("hex");
    prevHash = hash;
    return { ...body, hash } as AlphaAccessEvent;
  });
}

/** The end of a log, worked out here from its events. */
function endOf(events: readonly AlphaAccessEvent[]): { seq: number; head: string } {
  return { seq: events.length, head: events.at(-1)?.hash ?? "0".repeat(64) };
}

function fullRun(): Harness {
  const h = harness("replay");
  openWave(h);
  const people: Subject[] = [];
  for (const role of ["experienced-trader", "beginner", "creator", "community-organizer"] as const) {
    const issued = issue(h, role);
    people.push({ personId: issued.invitation.personId, inviteId: issued.invitation.inviteId, code: issued.code });
  }
  const [a, b, c, d] = people as [Subject, Subject, Subject, Subject];
  redeem(h, a.code);
  redeem(h, b.code);
  const wrong = confirm(h, c.code);
  h.store.redeem({ code: c.code, requestId: requestId(), confirmation: wrong + "x", agreedNoticeVersion: NOTICE });
  h.clock.now += 10;
  assert.equal(h.store.pause({ kind: "system", gate: "G9" }, { personId: a.personId, scope: "alpha", evidenceRefs: ["gate-evidence"], reason: "synthetic gate" }).ok, true);
  assert.equal(h.store.unpause(OWNER, { personId: a.personId, reason: "synthetic fix reviewed" }).ok, true);
  assert.equal(h.store.leave({ kind: "participant", personId: b.personId }, { personId: b.personId }).ok, true);
  assert.equal(h.store.issue(OWNER, { role: "community-organizer", waveId: 1, source: "direct", outOfOrderReason: "synthetic owner exception" }).ok, true);
  assert.equal(h.store.revoke(OWNER, { inviteId: d.inviteId, reason: "synthetic revocation" }).ok, true);
  h.notice.version = () => "notice-v2";
  assert.equal(h.store.agreeNotice({ kind: "participant", personId: a.personId }, { personId: a.personId, noticeVersion: "notice-v2" }).ok, true);
  assert.equal(h.store.issue(OWNER, { personId: b.personId, role: "beginner", waveId: 1, source: "direct", expiresAt: h.clock.now + 30 }).ok, true);
  h.clock.now += 30;
  assert.deepEqual(h.store.sweep(), { ok: true, expired: 1 });
  assert.equal(h.store.remove(OWNER, { personId: a.personId, evidenceRefs: ["evidence-1", "evidence-2"], reason: "synthetic finding" }).ok, true);
  assert.equal(h.store.restore(OWNER, { personId: a.personId, reason: "synthetic appeal upheld" }).ok, true);
  assert.equal(h.store.closeWave(OWNER, { waveId: 1, reason: "synthetic close" }).ok, true);
  return h;
}

test("T-W22: a replay into a fresh store gives the same states", () => {
  const h = fullRun();
  const events = h.store.eventLog();
  assert.deepEqual(rechain(events), events, "the documented digest rule reproduces every hash");
  const replayed = AlphaAccessStore.fromEvents(JSON.parse(JSON.stringify(events)) as unknown[], h.options, h.store.anchor());
  assert.ok(replayed.ok && replayed.history === "anchored");
  assert.deepEqual(replayed.store.snapshot(), h.store.snapshot());
  assert.deepEqual(replayed.store.eventLog(), events);
  for (const person of h.store.snapshot().people) {
    assert.deepEqual(replayed.store.status(person.personId), h.store.status(person.personId));
    assert.deepEqual(replayed.store.session(person.personId), h.store.session(person.personId));
  }
  assert.ok(new Set(events.map(event => event.kind)).size >= 13, "the run covers most event kinds");
});

test("T-W22: removing, reordering or editing an event fails the chain", () => {
  const h = fullRun();
  const events = h.store.eventLog();
  const end = h.store.anchor();
  assert.deepEqual(end, endOf(events));
  const middle = Math.floor(events.length / 2);
  const gap = [...events.slice(0, middle), ...events.slice(middle + 1)];
  assert.deepEqual(AlphaAccessStore.fromEvents(gap, h.options, end), { ok: false, reason: "chain-broken", seq: middle + 1 });
  const swapped = [...events];
  [swapped[middle], swapped[middle + 1]] = [swapped[middle + 1]!, swapped[middle]!];
  assert.deepEqual(AlphaAccessStore.fromEvents(swapped, h.options, end), { ok: false, reason: "chain-broken", seq: middle + 1 });
  const edited = events.map(event => structuredClone(event)) as AlphaAccessEvent[];
  (edited[1]!.data as { reason?: string }).reason = "edited";
  assert.deepEqual(AlphaAccessStore.fromEvents(edited, h.options, end), { ok: false, reason: "chain-broken", seq: 2 });
  assert.deepEqual(AlphaAccessStore.fromEvents([{ ...events[0]!, extra: true }], h.options, end), { ok: false, reason: "chain-broken", seq: 1 });
  // the links of a cut-off log hold, so only the anchor shows that its end is missing
  const truncated = events.slice(0, -1);
  assert.deepEqual(AlphaAccessStore.fromEvents(truncated, h.options, end), { ok: false, reason: "chain-broken", seq: events.length });
  const unconfirmed = AlphaAccessStore.fromEvents(truncated, h.options, "unanchored");
  assert.ok(unconfirmed.ok && unconfirmed.history === "unanchored");
  assert.notEqual(unconfirmed.snapshot.head, h.store.snapshot().head);
});

test("T-W22: a re-hashed event that breaks a rule fails replay", () => {
  const h = fullRun();
  const events = h.store.eventLog().map(event => structuredClone(event)) as AlphaAccessEvent[];
  // the forger also gives the end of the forged log as the anchor, so only the rules can refuse it
  const forge = (mutate: (copy: AlphaAccessEvent[]) => AlphaAccessEvent[]) => {
    const forged = rechain(mutate(events.map(e => structuredClone(e))));
    return AlphaAccessStore.fromEvents(forged, h.options, endOf(forged));
  };
  const restoreLeaver = forge(copy => {
    const left = copy.findIndex(event => event.kind === "left");
    const personId = (copy[left]!.data as { personId: string }).personId;
    return [...copy.slice(0, left + 1), { ...copy[left]!, kind: "restored", actor: { role: "owner", id: "acct-owner" }, data: { personId, reason: "forged" } } as AlphaAccessEvent];
  });
  assert.equal(restoreLeaver.ok, false);
  assert.ok(!restoreLeaver.ok && restoreLeaver.reason === "invalid-event");
  const agentIssue = forge(copy => copy.map(event => event.kind === "invite-issued" ? { ...event, actor: { role: "named-issuer", id: "acct-agent" } } as AlphaAccessEvent : event));
  assert.ok(!agentIssue.ok && agentIssue.reason === "invalid-event");
  const quietException = forge(copy => copy.map(event => event.kind === "invite-issued" && event.data.outOfOrderReason !== null
    ? { ...event, data: { ...event.data, outOfOrderReason: null } } as AlphaAccessEvent : event));
  assert.ok(!quietException.ok && quietException.reason === "invalid-event", "an owner exception cannot lose its reason");
  const earlyRevoke = forge(copy => copy.map(event => event.kind === "invite-revoked" ? { ...event, actor: { role: "system", id: "confirmation-limit" } } as AlphaAccessEvent : event));
  assert.ok(!earlyRevoke.ok && earlyRevoke.reason === "invalid-event", "W31 revocation needs five failures");
  const sameAsOriginal = forge(copy => copy);
  assert.ok(sameAsOriginal.ok);
});
