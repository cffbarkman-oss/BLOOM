import assert from "node:assert/strict";
import test from "node:test";
import type { AbusePolicy, CommunityIdentity } from "@bark/community";
import { MessagingInputError, MessagingRateLimited, MessagingService } from "../src/service.js";
import type { MessageScope, MessagingOptions } from "../src/types.js";

// Synthetic only: an injected integer clock and the in-memory journal. No network, no env.
const fixture = { synthetic: true, start: 1_000 } as const;
const actor = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: "fixture-read", scopes: ["read"] }, roles: [], chatProjects: [] });
const alice = actor("fixture-alice"), bob = actor("fixture-bob"), carol = actor("fixture-carol");
const dave = actor("fixture-dave"), erin = actor("fixture-erin");
const policy = (overrides: Partial<AbusePolicy>): AbusePolicy => ({
  synthetic: true, windowSeconds: 20, duplicateWindowSeconds: 20, massMentionMin: 3, addressEdgeLength: 4,
  shortenerHosts: [], protectedHosts: [], roomMax: 10, newAccountSeconds: 10, newAccountMax: 10, slowModeSeconds: 1,
  ...overrides,
});

function setup(overrides: Partial<MessagingOptions> = {}) {
  let at: number = fixture.start;
  let reading: (() => unknown) | undefined;
  const options: MessagingOptions = {
    retentionSeconds: 100, windowSeconds: 10, accountMax: 10, roomMax: 10, requestMax: 2, inviteMax: 10,
    relationship: () => "others",
    eligibility: () => ({ eligible: true, reason: "eligible" }),
    ...overrides,
  };
  const service = MessagingService.memory(() => (reading === undefined ? at : reading()) as number, options);
  return {
    service, options,
    /** Set the clock to `fixture.start + offset` seconds. */
    at: (offset: number) => { at = fixture.start + offset; },
    /** Replace every clock reading until `fault(undefined)` restores the integer clock. */
    fault: (value: (() => unknown) | undefined) => { reading = value; },
  };
}
function room(s: MessagingService, members: readonly CommunityIdentity[], roomId?: string): MessageScope {
  const id = s.createRoom(alice, { kind: "group", title: "Fixture room" }, roomId).id;
  for (const member of members) {
    s.setMembership(alice, id, member.principalId, true);
    s.setMembership(member, id, member.principalId, true);
  }
  return { kind: "room", id };
}
/** The action is refused with exactly this wait, observed at `fixture.start + offset`. */
function refused(action: () => unknown, retryAfterSeconds: number, offset: number): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof MessagingRateLimited, "expected a rate refusal, got " + String(error));
    assert.deepEqual({ retryAfterSeconds: error.retryAfterSeconds, observedAt: error.observedAt },
      { retryAfterSeconds, observedAt: fixture.start + offset });
    return true;
  });
}
const backwards = { name: "Error", message: "Messaging clock moved backwards" } as const;
const unavailable = { name: "Error", message: "Messaging clock unavailable" } as const;

test("account window: a charge exactly windowSeconds old is outside and one second younger is still inside", () => {
  const f = setup({ accountMax: 2, requestMax: 1 }), s = f.service, scope = room(s, []);
  s.send(alice, scope, "Fixture first charge");
  s.send(alice, scope, "Fixture second charge");
  f.at(9);
  refused(() => s.send(alice, scope, "Fixture early charge"), 1, 9);
  f.at(10);
  // At the edge both same-second charges leave together, so two slots open again.
  s.send(alice, scope, "Fixture edge charge");
  s.send(alice, scope, "Fixture second edge charge");
  refused(() => s.send(alice, scope, "Fixture over charge"), 10, 10);
});

test("accountMax retry is exact: the oldest live charge leaves at that very second, across rooms and DMs", () => {
  const f = setup({ accountMax: 3, requestMax: 1, relationship: () => "friends" }), s = f.service;
  const first = room(s, []), second = room(s, []);
  const dm: MessageScope = { kind: "dm", id: s.openConversation(alice, bob.principalId).id };
  s.send(alice, first, "Fixture room one charge");
  f.at(2);
  s.send(alice, second, "Fixture room two charge");
  f.at(5);
  s.send(alice, dm, "Fixture direct charge");
  f.at(6);
  refused(() => s.send(alice, first, "Fixture refused room"), 4, 6);
  refused(() => s.send(alice, dm, "Fixture refused direct"), 4, 6);
  f.at(9);
  refused(() => s.send(alice, second, "Fixture last refusal"), 1, 9);
  f.at(10);
  s.send(alice, second, "Fixture released at ten");
  refused(() => s.send(alice, first, "Fixture next oldest"), 2, 10);
  f.at(12);
  s.send(alice, first, "Fixture released at twelve");
  refused(() => s.send(alice, dm, "Fixture then the DM"), 3, 12);
  // Another account is never charged for these refusals.
  s.send(bob, dm, "Fixture independent account");
});

test("roomMax retry is exact and a full room leaves every other room open", () => {
  const f = setup({ roomMax: 2 }), s = f.service;
  const first = room(s, [bob, carol, dave]), second = room(s, [bob, carol, dave]);
  s.send(alice, first, "Fixture first room charge");
  f.at(3);
  s.send(bob, first, "Fixture second room charge");
  f.at(4);
  refused(() => s.send(carol, first, "Fixture refused in full room"), 6, 4);
  s.send(carol, second, "Fixture other room stays open");
  s.send(dave, second, "Fixture other room now full");
  refused(() => s.send(alice, second, "Fixture second room refusal"), 10, 4);
  // The second room's charges never count against the first room.
  refused(() => s.send(dave, first, "Fixture first room unchanged"), 6, 4);
  f.at(10);
  s.send(carol, first, "Fixture oldest left at ten");
  refused(() => s.send(dave, first, "Fixture next oldest room"), 3, 10);
});

test("requestMax retry is exact while room sends stay open under the larger account budget", () => {
  const f = setup({ accountMax: 4, requestMax: 2 }), s = f.service, scope = room(s, []);
  s.request(alice, bob.principalId);
  f.at(4);
  s.request(alice, carol.principalId);
  f.at(7);
  refused(() => s.request(alice, dave.principalId), 3, 7);
  s.send(alice, scope, "Fixture send beside requests");
  f.at(9);
  refused(() => s.request(alice, dave.principalId), 1, 9);
  f.at(10);
  s.request(alice, dave.principalId);
  refused(() => s.request(alice, erin.principalId), 4, 10);
  // Request charges are account charges too: the fourth live charge fills the account.
  s.send(alice, scope, "Fixture fourth account charge");
  refused(() => s.send(alice, scope, "Fixture account now full"), 4, 10);
});

test("each second inside the window refuses with retry equal to the exact remaining wait", () => {
  const window = 30;
  const f = setup({ windowSeconds: window, accountMax: 2, requestMax: 1, roomMax: 2 }), s = f.service;
  const first = room(s, [bob]), second = room(s, []);
  s.send(alice, second, "Fixture account charge at zero");
  f.at(4);
  s.send(bob, first, "Fixture room charge at four");
  f.at(6);
  s.send(alice, first, "Fixture both charges at six");
  // Account frees at 30 (charge at 0); the first room frees at 34 (charge at 4).
  for (let offset = 6; offset < 34; offset++) {
    f.at(offset);
    const roomWait = 34 - offset;
    assert.ok(roomWait >= 1 && roomWait <= window);
    refused(() => s.send(alice, first, "Fixture swept room"), roomWait, offset);
    if (offset < 30) refused(() => s.send(alice, second, "Fixture swept account"), 30 - offset, offset);
  }
  f.at(34);
  s.send(alice, first, "Fixture released after sweep");
  refused(() => s.send(alice, second, "Fixture account full again"), 2, 34);
});

test("a one-second window refuses within the same second and never reports a zero wait", () => {
  const f = setup({ windowSeconds: 1, accountMax: 2, requestMax: 1, roomMax: 2 }), s = f.service, scope = room(s, []);
  s.send(alice, scope, "Fixture first instant");
  s.send(alice, scope, "Fixture second instant");
  refused(() => s.send(alice, scope, "Fixture same second"), 1, 0);
  refused(() => s.request(alice, bob.principalId), 1, 0);
  f.at(1);
  s.send(alice, scope, "Fixture next second");
  s.request(alice, bob.principalId);
  refused(() => s.send(alice, scope, "Fixture full next second"), 1, 1);
});

test("a backwards clock throws before any charge and leaves the remaining budget intact", () => {
  const f = setup({ accountMax: 3 }), s = f.service, scope = room(s, [bob]);
  f.at(5);
  const kept = s.send(alice, scope, "Fixture kept first");
  s.send(alice, scope, "Fixture kept second");
  f.at(7);
  assert.equal(s.messages(alice, scope).items.length, 2); // read only: no journal record at seven
  // Six is behind the last reading (7), not the last journal record (5), and is refused.
  f.at(6);
  assert.throws(() => s.send(alice, scope, "Fixture past send"), backwards);
  assert.throws(() => s.edit(alice, scope, kept.id, "Fixture past edit"), backwards);
  assert.throws(() => s.request(alice, carol.principalId), backwards);
  assert.throws(() => s.expire(), backwards);
  assert.throws(() => s.messages(bob, scope), backwards);
  f.at(7);
  assert.equal(s.messages(alice, scope).items.length, 2);
  s.send(alice, scope, "Fixture third slot intact");
  refused(() => s.send(alice, scope, "Fixture fourth refused"), 8, 7);
});

test("an invalid clock reading is a host fault, never caller input, and consumes nothing", () => {
  const f = setup({ accountMax: 2, requestMax: 1 }), s = f.service, scope = room(s, []);
  s.send(alice, scope, "Fixture before the fault");
  const readings: readonly unknown[] = [Number.NaN, 1_000.5, -1, Infinity, Number.MAX_SAFE_INTEGER + 1, "1001", null, undefined];
  for (const value of readings) {
    f.fault(() => value);
    for (const action of [() => s.send(alice, scope, "Fixture during fault"), () => s.request(alice, bob.principalId),
      () => s.expire(), () => s.messages(alice, scope)]) {
      assert.throws(action, (error: unknown) => {
        assert.ok(!(error instanceof MessagingInputError), "a clock fault must not read as invalid input");
        assert.deepEqual({ name: (error as Error).name, message: (error as Error).message }, unavailable);
        return true;
      });
    }
  }
  // A bad first reading also fails construction as a host fault.
  assert.throws(() => MessagingService.memory(() => Number.NaN, f.options), unavailable);
  // A rejected reading is never remembered as the latest clock value.
  f.fault(undefined);
  s.send(alice, scope, "Fixture second slot intact");
  refused(() => s.send(alice, scope, "Fixture third refused"), 10, 0);
  f.at(1);
  assert.equal(s.messages(alice, scope).items.length, 2); // nothing was journaled during the fault
});

test("expire() at retentionSeconds frees the quota once retention reaches the rate window edge", () => {
  const f = setup({ retentionSeconds: 10, accountMax: 2, requestMax: 1, inviteMax: 2 }), s = f.service, scope = room(s, []);
  s.send(alice, scope, "Fixture retained one");
  s.send(alice, scope, "Fixture retained two");
  f.at(9);
  assert.equal(s.expire(), 0);
  refused(() => s.send(alice, scope, "Fixture before retention"), 1, 9);
  f.at(10);
  assert.equal(s.expire(), 2);
  const tombstones = s.messages(alice, scope).items;
  assert.deepEqual(tombstones.map(m => m.state), ["expired", "expired"]);
  assert.ok(tombstones.every(m => !Object.hasOwn(m, "content")));
  s.send(alice, scope, "Fixture after retention one");
  s.send(alice, scope, "Fixture after retention two");
  refused(() => s.send(alice, scope, "Fixture after retention full"), 10, 10);
});

test("expiry or deletion inside the window never refunds a charge", () => {
  const f = setup({ retentionSeconds: 4, accountMax: 2, requestMax: 1, inviteMax: 2 }), s = f.service, scope = room(s, []);
  s.send(alice, scope, "Fixture expiring one");
  const withdrawn = s.send(alice, scope, "Fixture expiring two");
  f.at(1);
  s.setDeleted(alice, scope, withdrawn.id, true);
  refused(() => s.send(alice, scope, "Fixture after deletion"), 9, 1);
  f.at(4);
  assert.equal(s.expire(), 2);
  refused(() => s.send(alice, scope, "Fixture after expiry"), 6, 4);
  f.at(10);
  s.send(alice, scope, "Fixture window released");
});

test("slow mode passes a post exactly slowModeSeconds later and refuses it one second sooner", () => {
  // Slow mode is the widest abuse window here, so it also sets the cut-off for prior charges.
  const f = setup({ abuse: policy({ slowModeSeconds: 30 }) }), s = f.service;
  const first = room(s, [bob]), second = room(s, [bob]);
  s.send(bob, first, "Fixture slow note zero");
  f.at(1);
  refused(() => s.send(bob, first, "Fixture slow note early"), 29, 1);
  s.send(bob, second, "Fixture other room slow note");
  // Had the refusal at one been charged, this wait would be two, not one.
  f.at(29);
  refused(() => s.send(bob, first, "Fixture slow note late"), 1, 29);
  f.at(30);
  s.send(bob, first, "Fixture slow note on time");
  refused(() => s.send(bob, first, "Fixture slow note again"), 30, 30);
  refused(() => s.send(bob, second, "Fixture other room late"), 1, 30);
});

test("room raid window: a charge exactly windowSeconds old drops out, so the room reopens", () => {
  const f = setup({ abuse: policy({ roomMax: 2 }) }), s = f.service;
  const first = room(s, [bob, carol, dave, erin]), second = room(s, [carol]);
  s.send(bob, first, "Fixture raid note bob");
  s.send(carol, first, "Fixture raid note carol");
  f.at(5);
  refused(() => s.send(dave, first, "Fixture raid note early"), 15, 5);
  s.send(carol, second, "Fixture quiet room note");
  f.at(19);
  refused(() => s.send(dave, first, "Fixture raid note late"), 1, 19);
  f.at(20);
  s.send(dave, first, "Fixture raid note on time");
  s.send(erin, first, "Fixture raid note second");
  refused(() => s.send(alice, first, "Fixture raid note full"), 20, 20);
});

test("room and DM charges never share a budget, even when their ids are equal", () => {
  const f = setup({ roomMax: 1, accountMax: 4, requestMax: 1, relationship: () => "friends" }), s = f.service;
  const shared = "fixture-shared";
  const scope = room(s, [bob], shared), other = room(s, []);
  const dm: MessageScope = { kind: "dm", id: s.openConversation(alice, bob.principalId, shared).id };
  assert.equal(dm.id, scope.id);
  s.send(alice, dm, "Fixture direct one");
  s.send(alice, dm, "Fixture direct two");
  s.send(bob, scope, "Fixture room after directs");
  refused(() => s.send(alice, scope, "Fixture room now full"), 10, 0);
  // Only the account budget spans scopes: two DMs, one room post and one DM fill it.
  s.send(alice, other, "Fixture other room post");
  s.send(alice, dm, "Fixture direct three");
  refused(() => s.send(alice, dm, "Fixture account full"), 10, 0);
  refused(() => s.send(alice, other, "Fixture other room refused"), 10, 0);
});
