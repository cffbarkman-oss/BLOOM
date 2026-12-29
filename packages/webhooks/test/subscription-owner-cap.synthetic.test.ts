import assert from "node:assert/strict";
import { test } from "node:test";
import { WebhookInputError, WebhookService, WebhookSubscriptionLimitError } from "../src/service.js";
import type { SubscriptionInput, WebhookSubscription } from "../src/types.js";

/* The limit of one owner is min(maxSubscriptions, 20). All owners together share maxSubscriptions.
 * Offline: no transport is installed and nothing is sent. */

const CAP = 20;
const input: SubscriptionInput = { url: "https://receiver.example/events", scopes: ["project.observed"] };

const setup = (maxSubscriptions?: number): WebhookService =>
  new WebhookService({ synthetic: true, ...(maxSubscriptions === undefined ? {} : { maxSubscriptions }) });
const add = (service: WebhookService, owner: string): WebhookSubscription => service.create(owner, input).subscription;
/** Create until the first refusal, and return what was created. */
function fill(service: WebhookService, owner: string): WebhookSubscription[] {
  const created: WebhookSubscription[] = [];
  while (created.length <= 1_000) {
    try { created.push(add(service, owner)); }
    catch (error) { assert.ok(error instanceof WebhookInputError, String(error)); return created; }
  }
  return assert.fail("create never refused");
}
/** The create throws and leaves the owner's list unchanged. */
function refusesCreate(service: WebhookService, owner: string, label?: string): void {
  const before = service.list(owner);
  assert.throws(() => service.create(owner, input), WebhookInputError, label);
  assert.deepEqual(service.list(owner), before, label);
}

test("one owner gets exactly 20 places and leaves the rest", () => {
  const service = setup();
  const alice = fill(service, "alice");
  assert.equal(alice.length, CAP);
  assert.equal(new Set(alice.map(row => row.id)).size, CAP);
  assert.deepEqual(service.list("alice"), alice);
  refusesCreate(service, "alice");
  // "constructor" is a valid owner ID, and "Alice" and "alice.2" are not alice.
  for (const owner of ["bob", "constructor", "Alice", "alice.2"]) {
    const own = add(service, owner);
    assert.deepEqual(service.list(owner), [own], owner);
    assert.equal(service.get("alice", own.id), null, owner);
  }
  assert.deepEqual(service.list("alice"), alice);
});

test("an owner named like an object member has the same limit", () => {
  for (const owner of ["constructor", "toString", "hasOwnProperty", "7"]) {
    const service = setup();
    assert.equal(fill(service, owner).length, CAP, owner);
    assert.equal(fill(service, "alice").length, CAP, owner);
  }
});

test("one owner's limit is the smaller of maxSubscriptions and 20", () => {
  // [maxSubscriptions, places alice gets first, places bob gets after her]
  for (const [max, first, second] of [
    [1, 1, 0], [3, 3, 0], [19, 19, 0], [20, 20, 0], [21, 20, 1], [39, 20, 19], [40, 20, 20], [41, 20, 20], [1_000, 20, 20],
  ] as const) {
    const service = setup(max);
    assert.equal(fill(service, "alice").length, first, "alice of " + max);
    assert.equal(fill(service, "bob").length, second, "bob of " + max);
    for (const owner of ["alice", "bob"]) refusesCreate(service, owner, owner + " of " + max);
  }
});

test("five full owners use up the default shared limit", () => {
  const service = setup();
  for (const owner of ["a", "b", "c", "d", "e"]) assert.equal(fill(service, owner).length, CAP, owner);
  refusesCreate(service, "f", "the shared limit still applies to an owner with nothing");
  assert.equal(service.delete("a", service.list("a")[0]!.id), true);
  add(service, "f");
  refusesCreate(service, "a", "the freed place is shared, and f took it");
});

test("refused creates use no place, and only the owner limit has its own error", () => {
  const service = setup(CAP + 1);
  const alice = fill(service, "alice");
  const errors = [input, { ...input, scopes: [] }].map(candidate => {
    try { service.create("alice", candidate); } catch (error) { return error; }
    return assert.fail("accepted");
  });
  // The limit error is still a WebhookInputError, so a host that maps only that class keeps working.
  assert.ok(errors[0] instanceof WebhookInputError && errors[0] instanceof WebhookSubscriptionLimitError);
  assert.ok(errors[1] instanceof WebhookInputError && !(errors[1] instanceof WebhookSubscriptionLimitError));
  for (let index = 0; index < 50; index++) refusesCreate(service, "alice");
  // The last shared place is still free.
  const bob = add(service, "bob");
  assert.deepEqual(service.list("bob"), [bob]);
  assert.deepEqual(service.list("alice"), alice);
});

test("a full owner can still update, which neither uses nor frees a place", () => {
  const service = setup();
  const alice = fill(service, "alice");
  const change: SubscriptionInput = { url: "https://receiver.example/moved", scopes: ["alert.fired"] };
  const expected = alice.map(row => ({ ...row, ...change }));
  assert.deepEqual(alice.map(row => service.update("alice", row.id, change)), expected);
  assert.deepEqual(service.list("alice"), expected);
  refusesCreate(service, "alice");
});

test("deleting one subscription frees exactly one place", () => {
  const service = setup();
  const alice = fill(service, "alice");
  const [gone, ...kept] = alice;
  // Deleting as another owner or by unknown ID frees nothing.
  assert.equal(service.delete("bob", gone!.id), false);
  assert.equal(service.delete("alice", "never-created"), false);
  refusesCreate(service, "alice");
  assert.deepEqual([1, 2].map(() => service.delete("alice", gone!.id)), [true, false]);
  const fresh = fill(service, "alice");
  assert.equal(fresh.length, 1);
  assert.ok(!alice.some(row => row.id === fresh[0]!.id));
  assert.deepEqual(service.list("alice"), [...kept, ...fresh]);
  for (const row of service.list("alice")) assert.equal(service.delete("alice", row.id), true);
  assert.equal(fill(service, "alice").length, CAP);
});

test("mixed creates, updates and deletes match a plain count per owner", () => {
  const owners = ["alice", "bob", "constructor"] as const;
  const max = 50; // Below three full owners, so both limits are reached.
  const service = setup(max);
  const model: Record<string, string[]> = Object.assign(Object.create(null), { alice: [], bob: [], constructor: [] });
  const seen = { created: 0, ownerLimit: 0, sharedLimit: 0, updated: 0, deleted: 0 };
  let state = 1;
  const draw = (below: number): number => { state = (state * 48_271) % 2_147_483_647; return state % below; };
  for (let step = 0; step < 3_000; step++) {
    const owner = owners[draw(owners.length)]!, own = model[owner]!, action = draw(10);
    if (action < 6) {
      const total = owners.reduce((sum, name) => sum + model[name]!.length, 0);
      if (total < max && own.length < CAP) { own.push(add(service, owner).id); seen.created++; }
      else { refusesCreate(service, owner, "step " + step); seen[total < max ? "ownerLimit" : "sharedLimit"]++; }
    } else if (own.length > 0) {
      const index = draw(own.length), id = own[index]!;
      if (action === 6) { assert.equal(service.update(owner, id, input)?.id, id); seen.updated++; }
      else { assert.equal(service.delete(owner, id), true); own.splice(index, 1); seen.deleted++; }
    }
    for (const name of owners) assert.deepEqual(service.list(name).map(row => row.id), model[name], name + " at step " + step);
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 0, "never happened: " + what);
});
