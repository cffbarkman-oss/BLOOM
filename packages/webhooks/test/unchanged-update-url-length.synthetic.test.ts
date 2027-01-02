import assert from "node:assert/strict";
import { test } from "node:test";
import { WebhookInputError, WebhookService, type WebhookServiceOptions } from "../src/service.js";
import { resolveWebhookTarget, validateWebhookUrl, type WebhookRequest } from "../src/transport.js";
import type { SubscriptionInput, WebhookEvent, WebhookScope } from "../src/types.js";

/* Two rules of WebhookService. An update that changes nothing leaves the queue alone, while every real change still
 * cancels it. And a URL is stored only if its canonical text, which is what each attempt sends to, passes the
 * transport's own check. Offline: literal clocks, an in-process transport and a stub resolver. */

const A = "https://receiver.example/a", B = "https://receiver.example/b";
const LIMIT = 2_048;
const to = (url: string, scopes: readonly WebhookScope[] = ["project.observed"]): SubscriptionInput => ({ url, scopes });
const observed = (id: string): WebhookEvent =>
  ({ synthetic: true, id, kind: "project.observed", subjectId: "project-one", observedAt: 10, recipientIds: ["alice"] });

function setup(options: Partial<WebhookServiceOptions> = {}) {
  const requests: WebhookRequest[] = [];
  const endpoint = { status: 204 };
  const service = new WebhookService({ synthetic: true, allows: () => true, baseDelaySeconds: 2, maxDelaySeconds: 2, random: () => 0,
    transport: async request => { requests.push(request); return endpoint.status; }, ...options });
  const sends = (): string[] => requests.map(row => row.url + " " + JSON.parse(row.body).eventId);
  const history = (id: string) => service.logs("alice", id)!.map(row => [row.eventId, row.at, row.attempt, row.outcome]);
  return { service, requests, endpoint, sends, history };
}
function refusal(action: () => unknown): WebhookInputError {
  try { action(); }
  catch (error) { assert.ok(error instanceof WebhookInputError, String(error)); return error; }
  return assert.fail("not refused");
}

// ---------------------------------------------------------------- updates that change nothing

test("an update that changes nothing keeps the queued delivery, however its values are written", async () => {
  const both: readonly WebhookScope[] = ["project.observed", "alert.fired"];
  const cases: readonly (readonly [string, SubscriptionInput, SubscriptionInput])[] = [
    ["identical", to(A), to(A)],
    ["host in capitals", to(A), to("HTTPS://Receiver.EXAMPLE/a")],
    ["default port", to(A), to("https://receiver.example:443/a")],
    ["dot segment", to(A), to("https://receiver.example/x/../a")],
    ["no path", to("https://receiver.example/"), to("https://receiver.example")],
    ["encoded path", to("https://receiver.example/\u00E9"), to("https://receiver.example/%C3%A9")],
    ["same scopes in another order", to(A, both), to(A, [...both].reverse())],
  ];
  for (const [label, first, again] of cases) {
    const { service, sends, history } = setup();
    const { subscription } = service.create("alice", first);
    assert.equal(service.enqueue(observed("one"), 10), 1, label);
    for (let repeat = 0; repeat < 3; repeat++) assert.deepEqual(service.update("alice", subscription.id, again), subscription, label);
    assert.deepEqual([service.get("alice", subscription.id), history(subscription.id)], [subscription, []], label);
    // Still queued once: the repeated event is a duplicate, and the one copy goes out.
    assert.equal(service.enqueue(observed("one"), 10), 0, label);
    assert.equal(await service.runDue(10), 1, label);
    assert.deepEqual([sends(), history(subscription.id)], [[subscription.url + " one"], [["one", 10, 1, "delivered"]]], label);
  }
});

test("an unchanged update leaves a retry's attempt count, due time and every log entry as they were", async () => {
  const { service, endpoint, sends, history } = setup({ maxAttempts: 3, baseDelaySeconds: 10, maxDelaySeconds: 10 });
  const { id } = service.create("alice", to(A)).subscription;
  const same = (): void => {
    const before = service.logs("alice", id);
    service.update("alice", id, to(A));
    assert.deepEqual(service.logs("alice", id), before);
  };
  service.enqueue(observed("done"), 10);
  assert.equal(await service.runDue(10), 1);
  endpoint.status = 503;
  service.enqueue(observed("one"), 10);
  // With no jitter each retry is due five seconds after the last attempt.
  for (const [now, sent] of [[10, 1], [14, 0], [15, 1], [19, 0], [20, 1], [25, 0]] as const) {
    same();
    assert.equal(await service.runDue(now), sent, "at " + now);
  }
  same();
  assert.deepEqual(sends(), ["done", "one", "one", "one"].map(name => A + " " + name));
  assert.deepEqual(history(id), [["done", 10, 1, "delivered"], ["one", 10, 1, "retry"], ["one", 15, 2, "retry"], ["one", 20, 3, "dead-letter"]]);
  // Finished deliveries still deduplicate.
  for (const name of ["done", "one"]) assert.equal(service.enqueue(observed(name), 26), 0, name);
});

test("every real change still cancels the queue, and an unchanged update after it brings nothing back", async () => {
  const both: readonly WebhookScope[] = ["project.observed", "alert.fired"];
  const changes: readonly (readonly [string, SubscriptionInput, SubscriptionInput, number])[] = [
    // The last number says whether the same event may be queued once more. Only a new URL allows that.
    ["new URL", to(A), to(B), 1], ["other path case", to(A), to("https://receiver.example/A"), 1],
    ["scope added", to(A), to(A, both), 0], ["scope removed", to(A, both), to(A), 0],
    ["scope replaced", to(A, both), to(A, ["project.observed", "listing.status.changed"]), 0],
    ["URL and scopes", to(A), to(B, both), 1],
  ];
  for (const [label, first, next, again] of changes) {
    const { service, sends, history } = setup();
    const { subscription } = service.create("alice", first);
    service.enqueue(observed("one"), 10);
    const changed = { ...subscription, ...next };
    for (let repeat = 0; repeat < 2; repeat++) assert.deepEqual(service.update("alice", subscription.id, next), changed, label);
    assert.deepEqual(service.get("alice", subscription.id), changed, label);
    assert.equal(await service.runDue(10), 0, label);
    assert.deepEqual([sends(), history(subscription.id)], [[], [["one", 10, 0, "cancelled"]]], label);
    service.update("alice", subscription.id, next);
    assert.deepEqual([1, 2].map(() => service.enqueue(observed("one"), 11)), [again, 0], label);
    service.update("alice", subscription.id, next);
    assert.equal(await service.runDue(11), again, label);
    assert.deepEqual(sends(), again === 1 ? [next.url + " one"] : [], label);
  }
});

test("moving to another URL and back is two changes: the first copy stays cancelled", async () => {
  const { service, sends, history } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  service.enqueue(observed("one"), 10);
  // The last update changes nothing, and must not match the old copy just because the URL is the same again.
  for (const url of [B, A, A]) service.update("alice", id, to(url));
  assert.equal(await service.runDue(10), 0);
  assert.deepEqual(history(id), [["one", 10, 0, "cancelled"]]);
  assert.equal(service.enqueue(observed("one"), 11), 1);
  assert.equal(await service.runDue(11), 1);
  assert.deepEqual(sends(), [A + " one"]);
});

test("an unchanged update is still refused during a send and inside a permission check", async () => {
  const refused: WebhookInputError[] = [];
  let id = "", inCheck = false, sent = 0;
  const attempt = (): void => { refused.push(refusal(() => service.update("alice", id, to(A)))); };
  const service = new WebhookService({ synthetic: true, allows: () => { if (inCheck) attempt(); return true; },
    transport: async () => { attempt(); sent++; return 204; } });
  id = service.create("alice", to(A)).subscription.id;
  service.enqueue(observed("one"), 10);
  inCheck = true;
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual([refused.length, sent, service.logs("alice", id)!.map(row => row.outcome)], [2, 1, ["delivered"]]);
});

test("the view of an unchanged update is a copy, and another owner learns nothing from one", () => {
  const { service } = setup();
  const { subscription } = service.create("alice", to(A));
  (service.update("alice", subscription.id, to(A))!.scopes as WebhookScope[]).push("alert.fired");
  assert.deepEqual(service.get("alice", subscription.id), subscription);
  assert.equal(service.update("bob", subscription.id, to(A)), null);
  assert.equal(service.update("alice", "never-created", to(A)), null);
});

test("create and update read each input field once, so the checked URL is the stored one", () => {
  const { service } = setup();
  const reads = { url: 0, scopes: 0 };
  const shifting = (url: string): SubscriptionInput => {
    Object.assign(reads, { url: 0, scopes: 0 });
    return {
      get url() { return ++reads.url === 1 ? url : "https://10.0.0.1/"; },
      get scopes(): readonly WebhookScope[] { return ++reads.scopes === 1 ? ["project.observed"] : []; },
    };
  };
  const { subscription } = service.create("alice", shifting(A));
  assert.deepEqual([subscription.url, subscription.scopes, reads], [A, ["project.observed"], { url: 1, scopes: 1 }]);
  assert.deepEqual(service.update("alice", subscription.id, shifting(B)), { ...subscription, url: B });
  assert.deepEqual(reads, { url: 1, scopes: 1 });
});

// ---------------------------------------------------------------- length of the stored URL

/** Each way a URL grows when it is made canonical: the text before the filler, a unit, and its canonical text. */
const growth: readonly (readonly [string, string, string, string])[] = [
  ["accent in the path", "https://receiver.example/", "\u00E9", "%C3%A9"],
  ["emoji in the path", "https://receiver.example/", "\u{1F436}", "%F0%9F%90%B6"],
  ["quote in the query", "https://receiver.example/?q=", '"', "%22"],
];

test("the limit counts the stored text: 2,048 characters are accepted and one more is refused", async () => {
  for (const [label, base, unit, encoded] of growth) {
    const units = Math.floor((LIMIT - base.length) / encoded.length);
    const fill = LIMIT - base.length - units * encoded.length;
    const exact = base + unit.repeat(units) + "x".repeat(fill), stored = base + encoded.repeat(units) + "x".repeat(fill);
    assert.ok(exact.length < LIMIT && stored.length === LIMIT, label);
    const { service, sends } = setup();
    const { subscription } = service.create("alice", to(exact));
    assert.equal(subscription.url, stored, label);
    const second = service.create("alice", to(A)).subscription;
    assert.equal(service.update("alice", second.id, to(exact))?.url, stored, label);
    // The transport accepts the stored text, and the owner's own view is a valid update that changes nothing.
    const target = await resolveWebhookTarget(stored, async () => [{ address: "93.184.215.14", family: 4 }]);
    assert.equal("https://receiver.example" + target.path, stored, label);
    assert.equal(service.enqueue(observed("one"), 10), 2, label);
    assert.deepEqual(service.update("alice", subscription.id, { url: stored, scopes: subscription.scopes }), subscription, label);
    assert.equal(await service.runDue(10), 2, label);
    assert.deepEqual(sends(), [stored + " one", stored + " one"], label);
    // One more character, and the supplied text is still far below the limit.
    const over = exact + "x";
    assert.ok(over.length < LIMIT && validateWebhookUrl(over).href.length === LIMIT + 1, label);
    refusal(() => service.create("alice", to(over)));
    refusal(() => service.update("alice", subscription.id, to(over)));
  }
});

test("a slash added after the host counts too", () => {
  const { service } = setup();
  const base = "https://receiver.example", query = (length: number): string => "?" + "q".repeat(length - base.length - 1);
  const fits = base + query(LIMIT - 1), grows = base + query(LIMIT);
  assert.deepEqual([fits.length, grows.length], [LIMIT - 1, LIMIT]);
  assert.equal(service.create("alice", to(fits)).subscription.url.length, LIMIT);
  refusal(() => service.create("alice", to(grows)));
});

test("a URL that grows too long is refused like one supplied too long, and stores nothing", async () => {
  const { service, sends } = setup();
  const grown = "https://receiver.example/" + "\u00E9".repeat(400), supplied = "https://receiver.example/" + "x".repeat(LIMIT);
  assert.ok(grown.length < LIMIT && supplied.length > LIMIT);
  const same = (act: (url: string) => unknown): void => {
    const [one, two] = [grown, supplied].map(url => refusal(() => act(url)));
    assert.deepEqual([one!.constructor, one!.name, one!.message], [two!.constructor, two!.name, two!.message]);
    assert.equal(one!.constructor, WebhookInputError);
    assert.doesNotMatch(one!.message, /receiver|%C3/);
  };
  same(url => service.create("alice", to(url)));
  assert.deepEqual([service.list("alice"), service.usage("alice").used], [[], 0]);
  const { subscription } = service.create("alice", to(A));
  service.enqueue(observed("one"), 10);
  same(url => service.update("alice", subscription.id, to(url, ["alert.fired"])));
  assert.deepEqual(service.list("alice"), [subscription]);
  // A refused update is no update, so the queued copy still goes to the old URL.
  assert.equal(service.enqueue(observed("one"), 10), 0);
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual(sends(), [A + " one"]);
});

test("the local test mode applies the same limit to its loopback addresses too", () => {
  const { service } = setup({ syntheticLocal: true });
  const base = "http://127.0.0.1:8080/";
  refusal(() => service.create("alice", to(base + "\u00E9".repeat(400))));
  const { subscription } = service.create("alice", to(base + "\u00E9".repeat(300)));
  assert.equal(subscription.url, base + "%C3%A9".repeat(300));
  assert.equal(validateWebhookUrl(subscription.url, true).href, subscription.url);
});

test("whatever characters a URL holds, it is refused or stored in a form the transport accepts", () => {
  const pieces = ["a", "/", "..", "%41", "\u00E9", "\u{1F436}", '"', "'", "?", "|", "{", "^", ";", "&x=1", "%"];
  const seen = { stored: 0, grewTooLong: 0 };
  let state = 11;
  const draw = (below: number): number => { state = state * 48_271 % 2_147_483_647; return state % below; };
  const { service } = setup();
  const { id } = service.create("alice", to(A)).subscription;
  for (let run = 0; run < 1_500; run++) {
    let url = "https://receiver.example/";
    for (const length = 100 + draw(1_900); url.length < length;) url += pieces[draw(pieces.length)]!.repeat(1 + draw(40));
    if (url.length > LIMIT) continue;
    const { href } = validateWebhookUrl(url), before = service.get("alice", id);
    if (href.length > LIMIT) {
      refusal(() => service.update("alice", id, to(url)));
      assert.deepEqual(service.get("alice", id), before);
      seen.grewTooLong++;
    } else {
      assert.equal(service.update("alice", id, to(url))?.url, href);
      assert.equal(validateWebhookUrl(href).href, href);
      seen.stored++;
    }
  }
  assert.ok(seen.stored > 300 && seen.grewTooLong > 300, JSON.stringify(seen));
});
