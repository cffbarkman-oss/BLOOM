import assert from "node:assert/strict";
import { test } from "node:test";
import { MarketAlertService, type MarketAlertObservation, type MarketAlertRuleInput } from "@bark/alerts";
import { NotificationEngine } from "@bark/notify";
import {
  WebhookInputError, WebhookService, WebhookSubscriptionLimitError, verifyWebhookSignature,
  type DeliveryLog, type SubscriptionInput, type WebhookEvent, type WebhookRequest, type WebhookScope, type WebhookServiceOptions,
} from "../src/index.js";

/* Two things: the owner's own subscription limit is an error of its own with a usage view, and an occurrence that a
 * URL update cancelled can be queued once for the new URL. Offline: literal clocks and an in-process transport. */

const A = "https://receiver.example/a", B = "https://receiver.example/b", C = "https://receiver.example/c";
const to = (url: string, scopes: readonly WebhookScope[] = ["project.observed"]): SubscriptionInput => Object.freeze({ url, scopes: Object.freeze([...scopes]) });
/** Frozen, so a write to the caller's event throws. */
const observed = (id: string, recipientIds: readonly string[] = ["alice"], subjectId = "project-one"): WebhookEvent =>
  Object.freeze({ synthetic: true, id, kind: "project.observed", subjectId, observedAt: 10, recipientIds: Object.freeze([...recipientIds]) });

/** A service that records each send as "url eventId". Events in `failing` get 503, and events in `denied` lose access. */
function setup(options: Partial<WebhookServiceOptions> = {}) {
  const requests: WebhookRequest[] = [];
  const failing = new Set<string>(), denied = new Set<string>();
  /** `duringSend` runs once, inside the next send. */
  const hooks: { duringSend?: () => void } = {};
  const service = new WebhookService({ synthetic: true, baseDelaySeconds: 2, maxDelaySeconds: 2, random: () => 0,
    allows: (_owner, event) => !denied.has(event.id),
    transport: async request => {
      requests.push(request);
      const run = hooks.duringSend;
      delete hooks.duringSend;
      run?.();
      return failing.has(JSON.parse(request.body).eventId) ? 503 : 204;
    }, ...options });
  const sends = (): string[] => requests.map(row => row.url + " " + JSON.parse(row.body).eventId);
  const history = (id: string, owner = "alice"): (readonly [string, number, number, string])[] =>
    service.logs(owner, id)!.map((row: DeliveryLog) => [row.eventId, row.at, row.attempt, row.outcome]);
  return { service, requests, failing, denied, hooks, sends, history };
}
const refuses = (action: () => unknown, label?: string): void => assert.throws(action, WebhookInputError, label);
/** What one refused create threw. */
function refusal(service: WebhookService, owner: string, input: SubscriptionInput = to(A)): WebhookInputError {
  try { service.create(owner, input); }
  catch (error) { assert.ok(error instanceof WebhookInputError, String(error)); return error; }
  return assert.fail("create was not refused");
}

// ---------------------------------------------------------------- owner limit and usage

test("a full owner gets the limit error with its own numbers, and malformed input never does", () => {
  const { service } = setup();
  const first = service.create("alice", to(A)).subscription;
  for (let count = 1; count < 20; count++) service.create("alice", to(A));
  const limit = refusal(service, "alice");
  assert.ok(limit instanceof WebhookSubscriptionLimitError);
  assert.equal(limit.name, "WebhookSubscriptionLimitError");
  assert.deepEqual(limit.usage, { synthetic: true, used: 20, allowed: 20 });
  assert.deepEqual(limit.usage, service.usage("alice"));
  assert.doesNotMatch(limit.message + JSON.stringify(limit), /alice|receiver/, "neither owner nor URL");
  // Malformed input stays the general error, even for a full owner, and does not mention the limit.
  for (const malformed of [to("http://receiver.example/a"), to("https://10.0.0.1/"), to(A, []), null as unknown as SubscriptionInput]) {
    const error = refusal(service, "alice", malformed);
    assert.equal(error.constructor, WebhookInputError);
    assert.notEqual(error.message, limit.message);
  }
  assert.equal(refusal(service, "", to(A)).constructor, WebhookInputError, "a malformed owner");
  assert.equal(service.list("alice").length, 20);
  // One freed place allows exactly one create, and then the limit is back.
  assert.equal(service.delete("alice", first.id), true);
  service.create("alice", to(A));
  assert.ok(refusal(service, "alice") instanceof WebhookSubscriptionLimitError);
});

test("a full shared limit is not reported as the limit of an owner who still has places", () => {
  // [maxSubscriptions, places alice takes, her limit]. In each case the shared limit is then full too.
  for (const [max, taken, allowed] of [[1, 1, 1], [3, 3, 3], [20, 20, 20]] as const) {
    const { service } = setup({ maxSubscriptions: max });
    for (let count = 0; count < taken; count++) service.create("alice", to(A));
    const own = refusal(service, "alice");
    assert.ok(own instanceof WebhookSubscriptionLimitError, "alice of " + max);
    assert.deepEqual(own.usage, { synthetic: true, used: taken, allowed });
    assert.equal(refusal(service, "bob").constructor, WebhookInputError, "bob of " + max);
    assert.deepEqual(service.usage("bob"), { synthetic: true, used: 0, allowed });
  }
});

test("usage counts only the owner's subscriptions, and its result is read-only", () => {
  const { service } = setup();
  const read = (owner: string): readonly [number, number] => { const { used, allowed } = service.usage(owner); return [used, allowed]; };
  // "constructor" is a valid owner ID, and an owner nobody has seen uses nothing.
  for (const owner of ["alice", "constructor", "never-seen"]) assert.deepEqual(read(owner), [0, 20], owner);
  const own = service.create("alice", to(A)).subscription;
  service.create("alice", to(A));
  service.create("constructor", to(A));
  assert.deepEqual([read("alice"), read("constructor"), read("bob")], [[2, 20], [1, 20], [0, 20]]);
  service.update("alice", own.id, to(B));
  refusal(service, "alice", to(A, []));
  assert.equal(service.delete("bob", own.id), false);
  assert.deepEqual(read("alice"), [2, 20]);
  const view = service.usage("alice") as { used: number };
  assert.throws(() => { view.used = 0; }, TypeError);
  assert.equal(service.delete("alice", own.id), true);
  assert.deepEqual([read("alice"), read("constructor")], [[1, 20], [1, 20]]);
  for (const bad of ["", "a b", null, undefined, 7]) refuses(() => service.usage(bad as string), String(bad));
});

// ---------------------------------------------------------------- redelivery after a URL update

test("an occurrence cancelled by a URL update is queued and sent once for the new URL", async () => {
  const { service, requests, sends, history } = setup();
  const { subscription: { id }, secret } = service.create("alice", to(A));
  assert.equal(service.enqueue(observed("one"), 10), 1);
  service.update("alice", id, to(B));
  // The update alone redirects nothing: the tick cancels the old row.
  assert.equal(await service.runDue(11), 0);
  assert.deepEqual(history(id), [["one", 11, 0, "cancelled"]]);
  assert.deepEqual([1, 2, 3].map(() => service.enqueue(observed("one"), 12)), [1, 0, 0]);
  assert.equal(await service.runDue(12), 1);
  assert.equal(service.enqueue(observed("one"), 13), 0);
  assert.equal(await service.runDue(13), 0);
  assert.deepEqual(sends(), [B + " one"]);
  assert.deepEqual(history(id), [["one", 11, 0, "cancelled"], ["one", 12, 1, "delivered"]]);
  // The delivery ID and secret did not change, so the receiver's own dedupe and verification keep working.
  const { body, headers } = requests[0]!;
  const logs = service.logs("alice", id)!;
  assert.equal(new Set([...logs.map(row => row.deliveryId), headers["idempotency-key"], JSON.parse(body).deliveryId]).size, 1);
  assert.equal(verifyWebhookSignature(secret, body, headers["x-bark-timestamp"]!, headers["x-bark-signature"]!, 12), true);
  assert.ok(logs.every(row => row.synthetic === true) && JSON.parse(body).synthetic === true);
});

test("no tick is needed between the update and the repeated event", async () => {
  const { service, sends, history } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  assert.equal(service.enqueue(observed("one"), 10), 1);
  service.update("alice", id, to(B, ["project.observed", "alert.fired"]));
  assert.deepEqual([1, 2].map(() => service.enqueue(observed("one"), 12)), [1, 0]);
  assert.deepEqual(history(id), [["one", 12, 0, "cancelled"]], "the old row is settled at the time of that call");
  assert.equal(await service.runDue(12), 1);
  assert.deepEqual(sends(), [B + " one"]);
});

test("an update that keeps the URL still deduplicates, before and after the tick", async () => {
  // Another spelling of the same URL changes nothing, so the waiting copy is sent. Other scopes cancel it.
  const same: readonly (readonly [string, SubscriptionInput, number])[] = [
    ["identical", to(A), 1], ["other scopes", to(A, ["project.observed", "alert.fired"]), 0], ["host in capitals", to("HTTPS://Receiver.EXAMPLE/a"), 1],
    ["default port", to("https://receiver.example:443/a"), 1], ["dot segment", to("https://receiver.example/x/../a"), 1],
  ];
  for (const [label, input, sent] of same) {
    const { service, sends, history } = setup();
    const { id } = service.create("alice", to(A)).subscription;
    assert.equal(service.enqueue(observed("one"), 10), 1);
    assert.equal(service.update("alice", id, input)?.url, A, label);
    assert.equal(service.enqueue(observed("one"), 10), 0, label);
    assert.equal(await service.runDue(11), sent, label);
    assert.equal(service.enqueue(observed("one"), 12), 0, label);
    // The copy was sent, or cancelled without a URL change. A later URL change reopens neither.
    service.update("alice", id, to(B));
    assert.equal(service.enqueue(observed("one"), 13), 0, label);
    assert.equal(await service.runDue(13), 0, label);
    assert.deepEqual([sends(), history(id)], sent === 1 ? [[A + " one"], [["one", 11, 1, "delivered"]]] : [[], [["one", 11, 0, "cancelled"]]], label);
  }
  // The smallest real differences do count as another URL.
  for (const url of [A + "/", A + "?v=2", "https://receiver.example:8443/a", "https://receiver.example/A"]) {
    const { service } = setup();
    const { id } = service.create("alice", to(A)).subscription;
    service.enqueue(observed("one"), 10);
    service.update("alice", id, to(url));
    assert.equal(service.enqueue(observed("one"), 10), 1, url);
  }
});

test("rows that finished for any other reason stay deduplicated after a URL update", async () => {
  const { service, failing, denied, sends, history } = setup({ maxAttempts: 1, maxDeliveries: 4 });
  const { id } = service.create("alice", to(A)).subscription;
  failing.add("failed");
  for (const name of ["delivered", "failed", "revoked"]) assert.equal(service.enqueue(observed(name), 10), 1);
  denied.add("revoked");
  assert.equal(await service.runDue(10), 2);
  // Once bob subscribes, alice's share is two rows. Her third event finds no room and becomes a dead letter.
  service.create("bob", to(C));
  for (const [name, admitted] of [["queued-1", 2], ["queued-2", 1]] as const) {
    if (name === "queued-2") service.enqueue(observed("queued-0"), 11);
    assert.equal(service.enqueue(observed(name, ["alice", "bob"]), 11), admitted);
  }
  assert.equal(await service.runDue(11), 4);
  const before = history(id);
  assert.deepEqual(before.map(([name, , attempt, outcome]) => [name, attempt, outcome]), [["delivered", 1, "delivered"], ["failed", 1, "dead-letter"],
    ["revoked", 0, "cancelled"], ["queued-1", 1, "delivered"], ["queued-0", 1, "delivered"], ["queued-2", 0, "dead-letter"]]);
  denied.clear();
  service.update("alice", id, to(B));
  for (const name of ["delivered", "failed", "revoked", "queued-0", "queued-1", "queued-2"]) assert.equal(service.enqueue(observed(name), 12), 0, name);
  assert.equal(await service.runDue(12), 0);
  assert.deepEqual(history(id), before);
  assert.ok(sends().every(send => !send.startsWith(B)));
});

test("an occurrence that was being retried gets the full number of attempts at the new URL", async () => {
  const { service, failing, sends, history } = setup({ maxAttempts: 3 });
  const { id } = service.create("alice", to(A)).subscription;
  failing.add("one");
  service.enqueue(observed("one"), 10);
  for (const now of [10, 11]) assert.equal(await service.runDue(now), 1);
  service.update("alice", id, to(B));
  assert.equal(service.enqueue(observed("one"), 12), 1);
  for (const now of [12, 13, 14]) assert.equal(await service.runDue(now), 1);
  assert.equal(await service.runDue(15), 0);
  assert.deepEqual(sends(), [A, A, B, B, B].map(url => url + " one"));
  assert.deepEqual(history(id), [["one", 10, 1, "retry"], ["one", 11, 2, "retry"], ["one", 12, 2, "cancelled"],
    ["one", 12, 1, "retry"], ["one", 13, 2, "retry"], ["one", 14, 3, "dead-letter"]]);
  // The new URL has had its chance. A second move does not reopen a dead letter.
  service.update("alice", id, to(C));
  assert.equal(service.enqueue(observed("one"), 16), 0);
});

test("each real update allows one more copy, also back to an earlier URL", async () => {
  const { service, sends, history } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  service.enqueue(observed("one"), 10);
  // There and back before anything ran: the event was never sent, so losing it would be wrong.
  for (const url of [B, A]) service.update("alice", id, to(url));
  assert.deepEqual([1, 2].map(() => service.enqueue(observed("one"), 11)), [1, 0]);
  service.update("alice", id, to(B));
  assert.equal(await service.runDue(12), 0);
  // Two moves without a repeated event in between still allow one copy only.
  service.update("alice", id, to(C));
  assert.deepEqual([1, 2].map(() => service.enqueue(observed("one"), 13)), [1, 0]);
  assert.equal(await service.runDue(13), 1);
  for (const url of [A, B, C]) { service.update("alice", id, to(url)); assert.equal(service.enqueue(observed("one"), 14), 0, url); }
  assert.deepEqual(sends(), [C + " one"]);
  assert.deepEqual(history(id).map(row => row[3]), ["cancelled", "cancelled", "delivered"]);
});

test("a refused repeat queues nothing and leaves the new URL's one copy available", async () => {
  const { service, denied, sends, history } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  service.enqueue(observed("one"), 10);
  service.update("alice", id, to(B, ["alert.fired"]));
  assert.equal(service.enqueue(observed("one"), 11), 0, "the scope is gone");
  service.update("alice", id, to(B));
  refuses(() => service.enqueue(observed("one", ["alice"], "project-two"), 12), "the same ID with other content");
  denied.add("one");
  assert.equal(service.enqueue(observed("one"), 13), 0, "access is checked again");
  assert.equal(service.enqueue(observed("one", ["bob"]), 13), 0, "alice is not in the audience");
  assert.equal(await service.runDue(13), 0);
  denied.clear();
  assert.deepEqual([1, 2].map(() => service.enqueue(observed("one"), 14)), [1, 0]);
  assert.equal(await service.runDue(14), 1);
  assert.deepEqual(sends(), [B + " one"]);
  assert.deepEqual(history(id), [["one", 11, 0, "cancelled"], ["one", 14, 1, "delivered"]]);
});

test("a URL update reopens the occurrences of that one subscription only", async () => {
  const { service, sends } = setup();
  const moved = service.create("alice", to(A)).subscription.id;
  service.create("alice", to(A + "/second"));
  const bob = service.create("bob", to(A + "/bob")).subscription.id;
  const event = observed("one", ["alice", "bob"]);
  assert.equal(service.enqueue(event, 10), 3);
  assert.equal(service.update("bob", moved, to(C)), null, "another owner cannot move it");
  refuses(() => service.update("alice", moved, to("https://127.0.0.1/")), "a refused URL is no update");
  assert.equal(service.enqueue(event, 10), 0);
  service.update("alice", moved, to(B));
  assert.deepEqual([1, 2].map(() => service.enqueue(event, 11)), [1, 0]);
  assert.equal(await service.runDue(11), 3);
  assert.deepEqual(sends(), [A + "/second one", A + "/bob one", B + " one"]);
  // Deleting is still final: a new subscription starts without any history.
  assert.equal(service.delete("bob", bob), true);
  assert.deepEqual(service.logs("bob", service.create("bob", to(C)).subscription.id), []);
});

test("rows of a replaced URL hold no queue place against the new ones", async () => {
  const { service, failing, sends, history } = setup({ maxDeliveries: 4 });
  const { id } = service.create("alice", to(A)).subscription;
  const names = ["one", "two", "three", "four"];
  for (const name of names) { failing.add(name); assert.equal(service.enqueue(observed(name), 10), 1); }
  assert.equal(await service.runDue(10), 4);
  refuses(() => service.enqueue(observed("five"), 10), "the old endpoint is down and the queue is full");
  service.create("bob", to(C)); // Alice's share is now two of the four places.
  failing.clear();
  service.update("alice", id, to(B));
  // If the four old rows still counted, alice would get both of these as dead letters.
  for (const name of ["one", "two"]) assert.equal(service.enqueue(observed(name, ["alice", "bob"]), 11), 2);
  assert.deepEqual(history(id).slice(-4), names.map(name => [name, 11, 1, "cancelled"]));
  // A repeat without room throws. It stays possible, and works after the next tick.
  refuses(() => service.enqueue(observed("three"), 11));
  assert.equal(await service.runDue(11), 4);
  for (const name of ["three", "four"]) assert.deepEqual([1, 2].map(() => service.enqueue(observed(name), 12)), [1, 0]);
  assert.equal(await service.runDue(12), 2);
  assert.deepEqual(sends().filter(send => send.startsWith(B)), names.map(name => B + " " + name));
});

test("an update and a repeat during another send wait for the next tick", async () => {
  const { service, hooks, sends, history } = setup();
  service.create("alice", to(A));
  const { id } = service.create("bob", to(A + "/bob")).subscription;
  const event = observed("one", ["alice", "bob"]);
  assert.equal(service.enqueue(event, 10), 2);
  const during: unknown[] = [];
  hooks.duringSend = () => {
    refuses(() => service.update("alice", service.list("alice")[0]!.id, to(C)), "this one is being sent");
    service.update("bob", id, to(B));
    during.push(service.enqueue(event, 10), service.enqueue(event, 10));
  };
  assert.equal(await service.runDue(10), 1, "bob's old row is not sent, and the new one waits");
  assert.deepEqual(during, [1, 0]);
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual(sends(), [A + " one", B + " one"]);
  assert.deepEqual(history(id, "bob"), [["one", 10, 0, "cancelled"], ["one", 10, 1, "delivered"]]);
});

test("endless URL changes keep one waiting copy and at most 100 finished rows", async () => {
  const { service, sends, history } = setup({ maxDeliveries: 1 });
  const { id } = service.create("alice", to(A)).subscription;
  service.enqueue(observed("one"), 10);
  for (let index = 0; index < 250; index++) {
    service.update("alice", id, to(index % 2 === 0 ? B : A));
    assert.equal(service.enqueue(observed("one"), 11 + index), 1);
    refuses(() => service.enqueue(observed("two"), 11 + index), "the only place is taken");
  }
  assert.deepEqual(history(id), Array.from({ length: 100 }, (_, index) => ["one", 161 + index, 0, "cancelled"]));
  assert.equal(await service.runDue(261), 1);
  assert.deepEqual([sends(), history(id).length], [[A + " one"], 100]);
  assert.equal(service.enqueue(observed("one"), 262), 0);
});

test("within one second the cancelled row is evicted before the copy that replaced it", async () => {
  const { service, history } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  service.enqueue(observed("one"), 10);
  service.update("alice", id, to(B));
  assert.equal(service.enqueue(observed("one"), 10), 1);
  for (let index = 0; index < 99; index++) service.enqueue(observed("other-" + index), 10);
  assert.equal(await service.runDue(10, { maxPerOwner: 1000 }), 100);
  // 101 rows finished at second 10. The first in queue order was evicted, and that is the cancelled one.
  assert.deepEqual(history(id).filter(([name]) => name === "one"), [["one", 10, 1, "delivered"]]);
  assert.equal(service.enqueue(observed("one"), 11), 0);
});

test("a market alert follows the same rule while its firing and the preference still allow it", async () => {
  const asset = { chain: "synthetic-chain", address: "synthetic-token" };
  const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
    sourceId: "market-candles-finalized", cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
  const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
    synthetic: true, asset, metric: "price", intervalSeconds: 60, closedAt, sourceId: rule.sourceId, unit: rule.unit, value: { numerator, denominator: "1" },
    sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
  });
  for (const lost of ["nothing", "preference", "rule"] as const) {
    const source = new MarketAlertService({ synthetic: true });
    const list = source.create("alice", { assets: [asset], rules: [rule] });
    const marketAlerts = new NotificationEngine({ synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 }, undefined, source);
    marketAlerts.setPreference("alice", { category: "market-alert", channel: "webhook", enabled: true });
    source.ingest(observation(60, "9"), 60);
    const [fire] = source.ingest(observation(120, "11"), 120);
    assert.ok(fire);
    marketAlerts.ingestMarketAlert(fire, 120);
    const { service, requests, history } = setup({ marketAlerts });
    const { id } = service.create("alice", to(A, ["alert.fired"])).subscription;
    assert.equal(service.enqueueMarketAlert(fire, 120), 1);
    service.update("alice", id, to(B, ["alert.fired"]));
    if (lost === "preference") marketAlerts.setPreference("alice", { category: "market-alert", channel: "webhook", enabled: false });
    if (lost === "rule") source.delete("alice", list.id);
    const again = lost === "nothing" ? 1 : 0;
    assert.deepEqual([1, 2].map(() => service.enqueueMarketAlert(fire, 121)), [again, 0], lost);
    assert.equal(await service.runDue(121), again, lost);
    assert.deepEqual(requests.map(row => [row.url, JSON.parse(row.body).message]), again === 1 ? [[B, fire.message]] : [], lost);
    assert.deepEqual(history(id).map(row => row[3]), { nothing: ["cancelled", "delivered"], preference: ["cancelled"], rule: [] }[lost], lost);
  }
});

test("random updates, repeats, failures and ticks match a plain model of the rule", async () => {
  type Row = { readonly target: number; readonly eventId: string; stale: "no" | "same-url" | "new-url"; attempts: number };
  const scopes: readonly (readonly WebhookScope[])[] = [["project.observed"], ["project.observed", "alert.fired"]];
  const owners = ["alice", "alice", "bob"], urls = [A, B, C], names = ["e0", "e1", "e2", "e3"];
  const seen = { queued: 0, requeued: 0, duplicate: 0, movedBack: 0, sent: 0, failed: 0, revoked: 0, unchanged: 0, rescoped: 0 };
  let state = 7;
  const draw = (below: number): number => { state = state * 48_271 % 2_147_483_647; return state % below; };
  for (let run = 0; run < 150; run++) {
    const { service, failing, denied, sends } = setup({ maxAttempts: 2 });
    // Each subscription has its own path, so that a send names its target.
    const address = (target: number, url: number): string => urls[url]! + "/" + target;
    const targets = owners.map((owner, target) => ({ owner, url: 0, scope: 0, id: service.create(owner, to(address(target, 0))).subscription.id }));
    // `waiting` is the queue in order. An occurrence is "open" once a URL update has cancelled it. Any other end makes it "closed".
    let waiting: Row[] = [];
    const settled = new Map<string, "open" | "closed">(), expected: string[] = [];
    const key = (row: Pick<Row, "target" | "eventId">): string => row.target + " " + row.eventId;
    const settle = (row: Row, as: "open" | "closed"): void => { waiting = waiting.filter(other => other !== row); settled.set(key(row), as); };
    for (let step = 0; step < 40; step++) {
      const now = 10 + step, action = draw(10), label = `run ${run}, step ${step}`;
      if (action < 3) {
        const target = draw(targets.length), url = draw(urls.length), scope = draw(scopes.length), row = targets[target]!;
        const moved = url !== row.url, rescoped = scope !== row.scope;
        for (const other of waiting) {
          if (other.target !== target) continue;
          if (moved) other.stale = "new-url";
          else if (rescoped && other.stale === "no") { other.stale = "same-url"; seen.rescoped++; }
          else if (!rescoped && other.stale === "no") seen.unchanged++;
        }
        Object.assign(row, { url, scope });
        assert.equal(service.update(row.owner, row.id, to(address(target, url), scopes[scope]!))?.url, address(target, url), label);
      } else if (action < 7) {
        const eventId = names[draw(names.length)]!, audience = [["alice"], ["bob"], ["alice", "bob"]][draw(3)]!;
        for (const row of [...waiting]) if (row.stale === "new-url") settle(row, "open");
        let count = 0;
        for (const [target, { owner }] of targets.entries()) {
          const known = waiting.some(row => key(row) === key({ target, eventId })) ? "waiting" : settled.get(key({ target, eventId }));
          if (!audience.includes(owner)) continue;
          if (known === "waiting" || known === "closed") { seen.duplicate++; continue; }
          if (denied.has(eventId)) continue;
          if (known === "open") { seen.requeued++; if (targets[target]!.url === 0) seen.movedBack++; } else seen.queued++;
          waiting.push({ target, eventId, stale: "no", attempts: 0 });
          count++;
        }
        assert.equal(service.enqueue(observed(eventId, audience), now), count, label);
      } else if (action === 7) {
        const name = names[draw(names.length)]!, set = draw(2) === 0 ? failing : denied;
        if (!set.delete(name)) set.add(name);
      } else {
        for (const row of [...waiting]) {
          if (row.stale !== "no") { settle(row, row.stale === "new-url" ? "open" : "closed"); continue; }
          if (denied.has(row.eventId)) { settle(row, "closed"); seen.revoked++; continue; }
          expected.push(address(row.target, targets[row.target]!.url) + " " + row.eventId);
          row.attempts++;
          if (!failing.has(row.eventId)) { settle(row, "closed"); seen.sent++; }
          else if (row.attempts === 2) { settle(row, "closed"); seen.failed++; }
        }
        await service.runDue(now);
        assert.deepEqual(sends(), expected, label);
      }
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 20, `${what} happened only ${count} times`);
});
