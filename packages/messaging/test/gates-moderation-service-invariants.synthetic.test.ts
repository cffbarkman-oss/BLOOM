import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { encodeCursor } from "@bark/api";
import {
  InMemoryCommunityRepository, SocialBackend,
  type CommunityIdentity, type CommunityRepository, type RoleGrant, type SubscriptionStatus,
} from "@bark/community";
import { CompliancePendingError } from "@bark/compliance";
import { holderDistribution, type HolderDistributionSnapshot, type ProjectionObservation } from "@bark/evidence";
import { MessagingBackend, messagingReleaseStatus, type MessagingBackendOptions } from "../src/backend.js";
import {
  evaluateGate, validateGateConfig,
  type GateConfig, type GatePorts, type HolderSnapshotBinding, type RoomGate,
} from "../src/gates.js";
import { MessageModerationDenied, MessageModerationService, type MessageModerationRecord } from "../src/moderation.js";
import {
  MessagingConflict, MessagingDenied, MessagingInputError, MessagingRateLimited, MessagingService, messagingPageScope,
} from "../src/service.js";
import type { MessageModerationPort, MessageScope, MessagingOptions, MessagingRecord } from "../src/types.js";

// Synthetic only: injected integer clocks, in-memory journals, no real keys or funds.
// The gate functions meet a non-test compliance profile inside a worker with no settings.
const fixture = { synthetic: true, now: 1_700_000_100 } as const;
const iso = () => "2026-01-01T00:00:00.000Z";

const actor = (principalId: string, roles: readonly RoleGrant[] = [], chatProjects: string[] = []): CommunityIdentity =>
  ({ principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, roles, chatProjects });
const alice = actor("fixture-alice"), bob = actor("fixture-bob"), carol = actor("fixture-carol");
const outsider = actor("fixture-outsider");
const staff = actor("fixture-staff", [{ role: "bark-moderator" }]);
const reviewer = actor("fixture-reviewer", [{ role: "independent-reviewer" }]);

const eligible = { eligible: true, reason: "eligible" } as const;
const unknown = { eligible: false, reason: "eligibility-unknown" } as const;
const unavailable = { eligible: false, reason: "unavailable" } as const;

// ---------------------------------------------------------------------------
// Gates

const projectId = "synthetic-project", assetId = "synthetic-asset", heldBy = "synthetic-owner";
const holderGate: RoomGate = { kind: "holder-gated", projectId, assetId };
const tierGate: RoomGate = { kind: "tier-gated", projectId };
const limits: GateConfig = { holderFreshnessSeconds: 30, subscriptionFreshnessSeconds: 60 };
const source = { source: "synthetic-holder-source", commitment: "finalized" } as const;
const stamp = (seconds: number) => new Date(seconds * 1000).toISOString();

/** A complete snapshot where the bound owner holds a positive balance. */
function holding(observedAt: number = fixture.now): HolderSnapshotBinding {
  const supply: ProjectionObservation<bigint> = { ...source, status: "observed", observedAt: stamp(observedAt), value: 5n };
  const value: HolderDistributionSnapshot = {
    snapshotReference: "synthetic-snapshot", truncated: false, coveredAccounts: 1,
    accounts: [{ address: "synthetic-account", owner: heldBy, amount: 5n }], observedSupply: 5n, totalSupply: supply,
  };
  return {
    projectId, assetId, principalId: alice.principalId, ownerIds: [heldBy],
    snapshot: holderDistribution({ ...source, status: "observed", observedAt: stamp(observedAt), value }, { totalAccounts: 1 }),
  };
}

interface Loose {
  ownerIds: unknown;
  snapshot: {
    method: string; source: string | null; coverage: { examined: number; total: number | null };
    value: {
      snapshotReference: string; population: string; truncated: unknown; observedSupply: unknown; totalSupply: unknown;
      accounts: { address: string; owner: unknown; amount: unknown }[];
    };
  };
}

/** A deep copy of the holding snapshot with one field changed. */
function changed(change: (loose: Loose) => void): HolderSnapshotBinding {
  const loose = structuredClone(holding()) as unknown as Loose;
  change(loose);
  return loose as unknown as HolderSnapshotBinding;
}

const holderDecision = (binding: HolderSnapshotBinding, config: GateConfig = limits, now: number = fixture.now) =>
  evaluateGate(holderGate, alice, now, config, { holders: () => binding });

function subscription(observedAt: number, patch: object = {}): SubscriptionStatus {
  return {
    kind: "subscription-status", principalId: alice.principalId,
    observation: { state: "observed", evidenceReference: "synthetic-evidence", observedAt, status: "subscribed", ...patch },
  };
}
const tierDecision = (status: SubscriptionStatus | null, config: GateConfig = limits, now: number = fixture.now) =>
  evaluateGate(tierGate, alice, now, config, { subscription: () => status });

test("every freshness limit is checked on its own", () => {
  const bad: readonly unknown[] = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "30", null, undefined, 30n];
  for (const field of ["holderFreshnessSeconds", "subscriptionFreshnessSeconds"] as const) {
    for (const value of bad) {
      const config = { ...limits, [field]: value } as GateConfig, label = field + " " + String(value);
      const refusal = { name: "Error", message: "Invalid gate freshness limit" };
      assert.throws(() => validateGateConfig(config), refusal, label);
      assert.throws(() => evaluateGate({ kind: "group" }, alice, fixture.now, config, {}), refusal, label);
    }
  }
  validateGateConfig({ holderFreshnessSeconds: 0, subscriptionFreshnessSeconds: 0 });
});

test("each gate applies its own freshness limit to the exact second", () => {
  const config: GateConfig = { holderFreshnessSeconds: 5, subscriptionFreshnessSeconds: 9 };
  const cases = [
    { name: "holder", limit: 5, decide: (age: number, limit: GateConfig) => holderDecision(holding(fixture.now - age), limit) },
    { name: "tier", limit: 9, decide: (age: number, limit: GateConfig) => tierDecision(subscription(fixture.now - age), limit) },
  ];
  for (const { name, limit, decide } of cases) {
    assert.deepEqual(decide(limit, config), eligible, name + " at the limit");
    assert.deepEqual(decide(limit + 1, config), unknown, name + " one second older");
    assert.deepEqual(decide(-1, config), unknown, name + " from the future");
  }
  // A zero limit still admits an observation from this very second.
  const zero: GateConfig = { holderFreshnessSeconds: 0, subscriptionFreshnessSeconds: 0 };
  for (const { name, decide } of cases) {
    assert.deepEqual(decide(0, zero), eligible, name);
    assert.deepEqual(decide(1, zero), unknown, name);
  }
});

test("one defect in holder evidence never admits a holding owner", () => {
  assert.deepEqual(holderDecision(changed(() => {})), eligible);
  const second = (loose: Loose, row: object, supply = 5n) => {
    loose.snapshot.value.accounts.push({ address: "synthetic-second", owner: "synthetic-other", amount: 0n, ...row });
    loose.snapshot.value.observedSupply = supply;
    loose.snapshot.coverage = { examined: 2, total: 2 };
  };
  // The extra row alone is harmless, so each row defect below stands alone.
  assert.deepEqual(holderDecision(changed(loose => second(loose, {}))), eligible);
  const defects: Record<string, (loose: Loose) => void> = {
    "other method": loose => { loose.snapshot.method = "projection.other"; },
    "blank source": loose => { loose.snapshot.source = "  "; },
    "blank snapshot reference": loose => { loose.snapshot.value.snapshotReference = ""; },
    "other population": loose => { loose.snapshot.value.population = "wallets"; },
    "examined disagrees with rows": loose => { loose.snapshot.coverage.examined = 2; },
    "total below rows": loose => { loose.snapshot.coverage.total = 0; },
    "fractional total": loose => { loose.snapshot.coverage.total = 1.5; },
    "truncation not boolean": loose => { loose.snapshot.value.truncated = "false"; },
    "duplicate address": loose => second(loose, { address: "synthetic-account" }),
    "blank address": loose => second(loose, { address: " " }),
    "blank row owner": loose => second(loose, { owner: "" }),
    "negative amount": loose => second(loose, { amount: -1n }, 4n),
    "number amount": loose => second(loose, { amount: 0 }),
    "number supply": loose => { loose.snapshot.value.observedSupply = 5; },
    "no total supply": loose => { loose.snapshot.value.totalSupply = undefined; },
    "unknown supply state": loose => { loose.snapshot.value.totalSupply = { state: "estimated" }; },
    "total supply below observed": loose => { loose.snapshot.value.totalSupply = { state: "observed", value: 4n }; },
    "number total supply": loose => { loose.snapshot.value.totalSupply = { state: "observed", value: 5 }; },
    "owner list is a string": loose => { loose.ownerIds = heldBy; },
    "blank owner id": loose => { loose.ownerIds = [heldBy, ""]; },
    "sparse owner list": loose => { const ids = [heldBy]; ids.length = 2; loose.ownerIds = ids; },
  };
  for (const [label, defect] of Object.entries(defects)) {
    assert.deepEqual(holderDecision(changed(defect)), unknown, label);
  }
});

test("partial coverage can prove holding but never proves absence", () => {
  const partial = (change: (loose: Loose) => void) => [
    holderDecision(changed(change)),
    holderDecision(changed(loose => { change(loose); loose.ownerIds = ["synthetic-stranger"]; })),
  ];
  assert.deepEqual(partial(() => {}), [eligible, { eligible: false, reason: "not-holder" }]);
  assert.deepEqual(partial(loose => { loose.snapshot.coverage.total = null; }), [eligible, unknown]);
  assert.deepEqual(partial(loose => { loose.snapshot.coverage.total = 2; }), [eligible, unknown]);
  assert.deepEqual(partial(loose => { loose.snapshot.value.truncated = true; }), [eligible, unknown]);
  for (const state of ["unknown", "unavailable"]) {
    assert.deepEqual(holderDecision(changed(loose => { loose.snapshot.value.totalSupply = { state }; })), eligible, state);
  }
});

test("tier observations admit only an exact bound and referenced subscription", () => {
  assert.deepEqual(tierDecision(subscription(fixture.now)), eligible);
  const observed = subscription(fixture.now);
  const refused: readonly (readonly [string, SubscriptionStatus | null, object])[] = [
    ["no record", null, unknown],
    ["other record kind", { ...observed, kind: "subscription-claim" } as unknown as SubscriptionStatus, unknown],
    ["blank reference", subscription(fixture.now, { evidenceReference: "  " }), unknown],
    ["missing reference", subscription(fixture.now, { evidenceReference: undefined }), unknown],
    ["unrecognized status", subscription(fixture.now, { status: "trial" }), unknown],
    ["unavailable source", { ...observed, observation: { state: "unavailable" } }, unavailable],
  ];
  for (const [label, status, decision] of refused) assert.deepEqual(tierDecision(status), decision, label);
  assert.deepEqual(evaluateGate(tierGate, alice, fixture.now, limits, {}), unknown);
  assert.deepEqual(evaluateGate(tierGate, alice, fixture.now, limits, {
    subscription: () => { throw new Error("synthetic source fault"); },
  }), unavailable);
});

test("a compliance refusal raised by a source port is rethrown unchanged", () => {
  const refusal = new CompliancePendingError("eligibility-restricted");
  const raise = (): never => { throw refusal; };
  for (const [gate, ports] of [[holderGate, { holders: raise }], [tierGate, { subscription: raise }]] as const) {
    assert.throws(() => evaluateGate(gate, alice, fixture.now, limits, ports), (error: unknown) => error === refusal, gate.kind);
  }
});

/** Runs both gate functions in a fresh thread that has no profile and no test runner marker. */
function gatesOutsideTestProfile(): Promise<unknown> {
  const script = `import { parentPort, workerData } from "node:worker_threads";
    const { evaluateGate, requireRoomCompliance } = await import(workerData.moduleUrl);
    const { alice, now, limits, gates } = workerData;
    let lookups = 0;
    const lookup = () => { lookups++; return null; };
    const outcome = call => { try { return { value: call() }; } catch (error) { return { refused: [error.name, error.code] }; } };
    const rows = gates.map(gate => [gate.kind, outcome(() => requireRoomCompliance(gate)),
      outcome(() => evaluateGate(gate, alice, now, limits, { holders: lookup, subscription: lookup }))]);
    parentPort.postMessage({ rows, lookups });`;
  const workerData = { moduleUrl: new URL("../src/gates.js", import.meta.url).href, alice, now: fixture.now, limits,
    gates: [holderGate, tierGate, { kind: "group" }] };
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(script)),
      { env: {}, execArgv: [], workerData });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("worker ended without a reply, code " + code)));
  });
}

test("holder and tier rooms are refused outside the test profile before any lookup", async () => {
  const refused = { refused: ["NotImplementedError", "compliance-pending"] };
  assert.deepEqual(await gatesOutsideTestProfile(), {
    rows: [
      ["holder-gated", refused, refused],
      ["tier-gated", refused, refused],
      ["group", { value: undefined }, { value: eligible }],
    ],
    lookups: 0,
  });
});

test("a holder callback that corrupts the room kind admits nobody", () => {
  const gate = { kind: "holder-gated", projectId, assetId };
  const decision = evaluateGate(gate as RoomGate, alice, fixture.now, limits, {
    holders: () => { gate.kind = "future-gated"; return holding(); },
  });
  assert.deepEqual(decision, unavailable);
});

test("config, identity and clock refusals all precede any source lookup", () => {
  let lookups = 0;
  const ports: GatePorts = {
    holders: () => { lookups++; return holding(); },
    subscription: () => { lookups++; return subscription(fixture.now); },
  };
  const unreadable = { ...alice, credential: { id: "synthetic-credential", scopes: [] } } as CommunityIdentity;
  const badConfig: GateConfig = { ...limits, holderFreshnessSeconds: -1 };
  for (const gate of [holderGate, tierGate]) {
    assert.throws(() => evaluateGate(gate, unreadable, fixture.now, badConfig, ports), /^Error: Invalid gate freshness limit$/);
    assert.throws(() => evaluateGate(gate, unreadable, Number.NaN, limits, ports), /^Error: Community read scope required$/);
    for (const now of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => evaluateGate(gate, alice, now, limits, ports), /^Error: Invalid gate clock$/, String(now));
    }
  }
  assert.equal(lookups, 0);
  assert.deepEqual(evaluateGate(holderGate, alice, fixture.now, limits, ports), eligible);
  assert.equal(lookups, 1);
});

// ---------------------------------------------------------------------------
// Messaging host shared by the moderation and service checks

const group = { kind: "group", title: "Synthetic group" } as const;
const roomA = { kind: "room", id: "room-a" } as const, roomB = { kind: "room", id: "room-b" } as const;

const settings = (overrides: Partial<MessagingOptions> = {}): MessagingOptions => ({
  retentionSeconds: 10_000, windowSeconds: 100, accountMax: 100, roomMax: 100, requestMax: 5, inviteMax: 100,
  relationship: () => "others", eligibility: () => eligible, ...overrides,
});

/** Alice owns two rooms that Bob has joined. */
function host(overrides: Partial<MessagingOptions> = {}, clock: () => number = () => fixture.now) {
  const repo = new InMemoryCommunityRepository<MessagingRecord>(iso);
  const journal = new InMemoryCommunityRepository<MessageModerationRecord>(iso);
  let port: MessageModerationPort | undefined;
  let moderation: MessageModerationService | undefined;
  const service = new MessagingService(repo, clock, settings({
    moderation: id => moderation!.isHidden(id), captureModerationPort: value => { port = value; }, ...overrides,
  }));
  moderation = new MessageModerationService(journal, port!, clock, { isAssigned: () => true });
  for (const scope of [roomA, roomB]) {
    service.createRoom(alice, group, scope.id);
    service.setMembership(alice, scope.id, bob.principalId, true);
    service.setMembership(bob, scope.id, bob.principalId, true);
  }
  return { repo, journal, service, moderation };
}

/** The exact caller-facing class, and nothing appended to the watched journal. */
function refusedCleanly(
  journal: CommunityRepository<{ readonly id: string }>, call: () => unknown,
  type: typeof MessageModerationDenied | typeof MessagingDenied | typeof MessagingInputError | typeof MessagingConflict,
  label: string,
): void {
  const before = journal.all();
  assert.throws(call, (error: unknown) => error instanceof type, label);
  assert.deepEqual(journal.all(), before, label + " wrote to the journal");
}

// ---------------------------------------------------------------------------
// Moderation

test("a wrong expected scope kind stops every moderation entry point", () => {
  const h = host(), m = h.moderation;
  h.service.send(bob, roomA, "Synthetic note", "note");
  const refuse = (call: () => unknown, label: string) => refusedCleanly(h.journal, call, MessageModerationDenied, label);

  refuse(() => m.report(alice, "report", "note", "spam", "Synthetic report", "dm"), "report");
  m.report(alice, "report", "note", "spam", "Synthetic report", "room");
  refuse(() => m.reviewReport(staff, "report", "dm"), "review report");
  refuse(() => m.moderate(alice, "hide", "note", "spam", "Synthetic action", undefined, "hide", "dm"), "creator action");
  refuse(() => m.moderate(staff, "hide", "note", "spam", "Synthetic action", "report", "hide", "dm"), "staff action");
  assert.equal(h.service.messages(alice, roomA).items.length, 1);

  m.moderate(alice, "hide", "note", "spam", "Synthetic action", undefined, "hide", "room");
  assert.equal(h.service.messages(alice, roomA).items.length, 0);
  refuse(() => m.reverse(alice, "lift", "hide", "Synthetic reversal", "dm"), "reverse");
  refuse(() => m.appeal(bob, "appeal", "hide", "Synthetic appeal", "dm"), "appeal");
  m.appeal(bob, "appeal", "hide", "Synthetic appeal", "room");
  refuse(() => m.reviewCase(reviewer, "appeal", "dm"), "review case");
  refuse(() => m.decide(reviewer, "decision", "appeal", "overturned", "Synthetic decision", "dm"), "decide");

  assert.deepEqual(m.ownActions(bob, "dm"), []);
  assert.deepEqual(m.ownAppeals(bob, "dm"), []);
  assert.equal(m.ownActions(bob, "room").length, 1);
  assert.equal(m.ownAppeals(bob, "room").length, 1);
});

test("unknown ids are denied by every moderation entry point", () => {
  const h = host(), m = h.moderation;
  h.service.send(bob, roomA, "Synthetic note", "note");
  m.report(alice, "report", "note", "spam", "Synthetic report");
  m.moderate(alice, "hide", "note", "spam", "Synthetic action");
  m.appeal(bob, "appeal", "hide", "Synthetic appeal");
  const calls: Record<string, () => unknown> = {
    "report message": () => m.report(alice, "x", "missing", "spam", "Synthetic report"),
    "review report": () => m.reviewReport(staff, "missing"),
    "moderate message": () => m.moderate(alice, "x", "missing", "spam", "Synthetic action"),
    "moderate report": () => m.moderate(staff, "x", "note", "spam", "Synthetic action", "missing"),
    "reverse": () => m.reverse(staff, "x", "missing", "Synthetic reversal"),
    "appeal": () => m.appeal(bob, "x", "missing", "Synthetic appeal"),
    "review case": () => m.reviewCase(reviewer, "missing"),
    "decide": () => m.decide(reviewer, "x", "missing", "upheld", "Synthetic decision"),
  };
  for (const [label, call] of Object.entries(calls)) refusedCleanly(h.journal, call, MessageModerationDenied, label);
});

test("reporting follows live room access through the real messaging port", () => {
  let admitted = true, fault = false;
  const h = host({ eligibility: () => {
    if (fault) throw new Error("synthetic gate fault");
    return admitted ? eligible : unknown;
  } });
  h.service.send(bob, roomA, "Synthetic note", "note");
  h.service.send(bob, roomA, "Synthetic withdrawn note", "withdrawn");
  h.service.setDeleted(bob, roomA, "withdrawn", true);
  const report = (who: CommunityIdentity, id: string, messageId = "note") =>
    () => h.moderation.report(who, id, messageId, "spam", "Synthetic report");
  const refuse = (call: () => unknown, label: string) => refusedCleanly(h.journal, call, MessageModerationDenied, label);

  refuse(report(outsider, "x"), "outsider");
  refuse(report(staff, "x"), "staff without membership");
  refuse(report(alice, "x", "withdrawn"), "deleted message");
  admitted = false;
  refuse(report(alice, "x"), "gate now refuses");
  admitted = true;
  fault = true;
  // A host fault is not converted into a denial that looks like a decision.
  assert.throws(report(alice, "x"), { name: "Error", message: "synthetic gate fault" });
  fault = false;
  assert.deepEqual(h.journal.all(), []);
  assert.equal(report(alice, "kept")().messageId, "note");
  h.service.setMembership(alice, "room-a", bob.principalId, false);
  refuse(report(bob, "x"), "departed member");
});

// ---------------------------------------------------------------------------
// Page scopes

test("a page cursor works only for its viewer, room and list", () => {
  const h = host({ relationship: () => "friends" }), s = h.service;
  // A room and a DM may share one id, so only the scope kind tells them apart.
  const room = { kind: "room", id: "shared-id" } as const, dm = { kind: "dm", id: "shared-id" } as const;
  s.createRoom(alice, group, room.id);
  s.setMembership(alice, room.id, bob.principalId, true);
  s.setMembership(bob, room.id, bob.principalId, true);
  s.openConversation(alice, bob.principalId, dm.id);
  // A second room of the same kind, so only the scope id tells the two rooms apart.
  const other = { kind: "room", id: "other-id" } as const;
  s.createRoom(alice, group, other.id);
  s.setMembership(alice, other.id, bob.principalId, true);
  s.setMembership(bob, other.id, bob.principalId, true);
  for (const [prefix, scope] of [["room", room], ["dm", dm], ["other", other]] as const) {
    for (const n of [1, 2]) s.send(alice, scope, "Synthetic note", prefix + "-" + n);
  }
  const feeds = [alice, bob].flatMap(viewer => [room, dm, other].flatMap(scope => (["messages", "events"] as const).map(list =>
    ({ viewer, scope: scope as MessageScope, list, label: [viewer.principalId, scope.kind, scope.id, list].join(" ") }))));
  for (const issuer of feeds) {
    const cursor = s[issuer.list](issuer.viewer, issuer.scope, { limit: 1 }).nextCursor;
    assert.ok(cursor, issuer.label);
    for (const user of feeds) {
      const use = (): { readonly items: readonly unknown[] } => s[user.list](user.viewer, user.scope, { limit: 1, after: cursor });
      if (user === issuer) assert.equal(use().items.length, 1);
      else assert.throws(use, MessagingInputError, issuer.label + " used by " + user.label);
    }
  }
});

test("a forged position naming another room never imports its entries", () => {
  const h = host(), s = h.service;
  s.send(alice, roomA, "Synthetic first", "a-1");
  s.send(alice, roomA, "Synthetic second", "a-2");
  for (const id of ["b-1", "b-2", "b-3"]) s.send(alice, roomB, "Synthetic other", id);
  const foreignEvent = s.events(alice, roomB).items[1]!.id;
  for (const [list, position] of [["messages", "b-2"], ["events", foreignEvent]] as const) {
    const forged = encodeCursor(position, messagingPageScope(alice.principalId, roomA, list));
    assert.deepEqual(s[list](alice, roomA, { after: forged }), s[list](alice, roomA), list);
  }
  assert.deepEqual(s.messages(alice, roomA).items.map(message => message.id), ["a-2", "a-1"]);
});

// ---------------------------------------------------------------------------
// Service error contracts

test("the four caller errors are distinct classes with fixed public text", () => {
  const limited = new MessagingRateLimited(7, fixture.now);
  const rows = [
    [MessagingDenied, new MessagingDenied(), "MessagingDenied", "Messaging access denied"],
    [MessagingInputError, new MessagingInputError(), "MessagingInputError", "Invalid messaging input"],
    [MessagingConflict, new MessagingConflict(), "MessagingConflict", "Messaging state conflicts with request"],
    [MessagingRateLimited, limited, "MessagingRateLimited", "Messaging rate limit exceeded"],
  ] as const;
  for (const [type, error, name, message] of rows) {
    assert.deepEqual([error.name, error.message], [name, message]);
    assert.deepEqual(rows.map(row => error instanceof row[0]), rows.map(row => row[0] === type), name);
    assert.ok(error instanceof Error && !(error instanceof MessageModerationDenied), name);
  }
  assert.deepEqual([limited.retryAfterSeconds, limited.observedAt], [7, fixture.now]);
});

test("overlapping faults are reported in a fixed order of precedence", () => {
  let relation: "friends" | "others" = "friends";
  const h = host({ relationship: () => relation }), s = h.service;
  const refuse = (call: () => unknown, type: Parameters<typeof refusedCleanly>[2], label: string) =>
    refusedCleanly(h.repo, call, type, label);
  const unreadable = { ...alice, credential: { id: "synthetic-credential", scopes: [] } } as CommunityIdentity;
  refuse(() => s.send(unreadable, roomA, "", "bad id"), MessagingDenied, "identity before id");

  const project = { kind: "project", title: "Synthetic project", projectId } as const;
  refuse(() => s.createRoom(alice, project, roomA.id), MessagingDenied, "creator grant before taken id");
  refuse(() => s.createRoom(actor(alice.principalId, [{ role: "creator", projectId }]), project, roomA.id),
    MessagingConflict, "taken id with grant");

  s.openConversation(alice, carol.principalId, "dm-carol");
  refuse(() => s.openConversation(alice, carol.principalId), MessagingConflict, "existing conversation");
  relation = "others";
  refuse(() => s.openConversation(alice, carol.principalId), MessagingDenied, "relationship before existing conversation");
  s.request(bob, carol.principalId, "request-1");
  refuse(() => s.request(bob, carol.principalId), MessagingConflict, "repeated request");
  relation = "friends";
  refuse(() => s.request(bob, carol.principalId), MessagingDenied, "relationship before repeated request");

  refuse(() => s.decideRequest(carol, "missing", "pending" as "accepted"), MessagingInputError, "decision before lookup");
  refuse(() => s.decideRequest(carol, "missing", "accepted"), MessagingDenied, "unknown request");
});

test("an exhausted send budget is refused as a rate limit with its wait", () => {
  let now: number = fixture.now;
  const h = host({ roomMax: 1 }, () => now);
  h.service.send(alice, roomA, "Synthetic first", "first");
  now += 40;
  const before = h.repo.all();
  assert.throws(() => h.service.send(alice, roomA, "Synthetic second", "second"), (error: unknown) => {
    assert.ok(error instanceof MessagingRateLimited);
    assert.deepEqual([error.retryAfterSeconds, error.observedAt], [60, fixture.now + 40]);
    return true;
  });
  assert.deepEqual(h.repo.all(), before);
});

test("journal faults surface as host errors and not caller errors", () => {
  const hostFault = (message: string) => (error: unknown) => {
    assert.ok(error instanceof Error);
    for (const type of [MessagingDenied, MessagingInputError, MessagingConflict, MessagingRateLimited]) {
      assert.ok(!(error instanceof type), type.name);
    }
    return error.message === message;
  };
  const corrupt = new InMemoryCommunityRepository<MessagingRecord>(iso);
  corrupt.append({ id: "record", at: 1, actorId: alice.principalId, kind: "purge" } as unknown as MessagingRecord);
  assert.throws(() => new MessagingService(corrupt, () => fixture.now, settings()), hostFault("Invalid messaging journal"));

  // Even a caller-class error thrown by storage must not pass through as one.
  const failing: CommunityRepository<MessagingRecord> = {
    all: () => [], get: () => undefined, append: () => { throw new MessagingDenied(); },
  };
  const s = new MessagingService(failing, () => fixture.now, settings());
  const lost = hostFault("Messaging journal outcome unknown; reopen and validate");
  assert.throws(() => s.createRoom(alice, group), lost);
  assert.throws(() => s.rooms(alice), hostFault("Messaging journal outcome unknown; reopen and validate"));
});

test("a retention overflow is refused at construction and never at send", () => {
  // The host learns about its own bad setting. No sender is blamed for it.
  for (const retentionSeconds of [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - fixture.now]) {
    assert.throws(() => host({ retentionSeconds }), MessagingInputError, String(retentionSeconds));
  }
  const h = host({ retentionSeconds: 4_000_000_000 });
  assert.equal(h.service.send(alice, roomA, "Synthetic note").expiresAt, fixture.now + 4_000_000_000);
});

// ---------------------------------------------------------------------------
// Composed backend

const backendOptions: MessagingBackendOptions = {
  retentionSeconds: 120, windowSeconds: 60, accountMax: 20, roomMax: 20, requestMax: 2, inviteMax: 20,
  holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 20,
};

test("the backend refuses unusable trust inputs at construction", () => {
  const clock = () => fixture.now;
  assert.throws(() => MessagingBackend.memory(SocialBackend.memory(clock), clock,
    { ...backendOptions, subscriptionFreshnessSeconds: -1 }), /^Error: Invalid gate freshness limit$/);
  assert.throws(() => MessagingBackend.memory({} as SocialBackend, clock, backendOptions),
    /^Error: Trusted social backend required$/);
});

test("the backend keeps its own copy of gate limits and ports", () => {
  const clock = () => fixture.now;
  const owner = actor(alice.principalId, [{ role: "creator", projectId }]);
  const age = backendOptions.subscriptionFreshnessSeconds + 1;
  const ports = { subscription: (): SubscriptionStatus => subscription(fixture.now - age) };
  const options = { ...backendOptions, ports };
  const { service } = MessagingBackend.memory(SocialBackend.memory(clock), clock, options);
  const room = service.createRoom(owner, { kind: "tier-gated", title: "Synthetic tier", projectId });
  assert.deepEqual(service.eligibility(owner, room.id), unknown);
  options.subscriptionFreshnessSeconds = 10_000;
  assert.deepEqual(service.eligibility(owner, room.id), unknown, "a widened limit is ignored");
  options.subscriptionFreshnessSeconds = backendOptions.subscriptionFreshnessSeconds;
  ports.subscription = () => subscription(fixture.now);
  assert.deepEqual(service.eligibility(owner, room.id), unknown, "a swapped port is ignored");
});

test("release status stays unavailable and cannot be edited by a reader", () => {
  const expected = { state: "unavailable", reason: "frontier-pending" };
  const first = messagingReleaseStatus() as { state: string; reason: string };
  assert.deepEqual(first, expected);
  first.state = "available";
  first.reason = "tampered";
  assert.deepEqual(messagingReleaseStatus(), expected);
});
