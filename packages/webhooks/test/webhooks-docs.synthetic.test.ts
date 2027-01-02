import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WebhookInputError, WebhookService, type WebhookServiceOptions } from "../src/service.js";
import { verifyWebhookSignature } from "../src/signatures.js";
import type { WebhookRequest } from "../src/transport.js";
import type { WebhookEvent } from "../src/types.js";

/* docs/webhooks.md against WebhookService. The limits and the signing times are read from the tables of the document
 * and then used to drive the service, so a change on either side alone fails here. Offline: literal clocks and an
 * in-process endpoint. */

const doc = readFileSync(new URL("../../../../docs/webhooks.md", import.meta.url), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

/** The text below one level-three heading, up to the next heading. */
function section(heading: string): string {
  const parts = doc.split(`\n### ${heading}\n`);
  assert.equal(parts.length, 2, `docs/webhooks.md needs exactly one section "${heading}"`);
  return parts[1]!.split(/\n#{2,3} /)[0]!;
}
/** The other cells of the one table row whose first cell is `label`. */
function cells(text: string, label: string): string[] {
  const rows = text.split("\n").filter(line => line.startsWith(`| ${label} |`));
  assert.equal(rows.length, 1, `exactly one table row "${label}"`);
  return rows[0]!.split("|").slice(2, -1).map(cell => cell.trim());
}
function leadingNumber(text: string): number {
  const digits = /^[0-9][0-9,]*/.exec(text)?.[0];
  assert.ok(digits !== undefined, `"${text}" starts with a number`);
  return Number(digits.replaceAll(",", ""));
}
function states(text: string, sentence: string): void {
  assert.ok(flat(text).includes(sentence), `docs/webhooks.md states: ${sentence}`);
}

const input = { url: "https://receiver.example/hook", scopes: ["project.observed"] as const };
function event(id: string, observedAt = 10, recipientIds: readonly string[] = ["alice"]): WebhookEvent {
  return { synthetic: true, id, kind: "project.observed", subjectId: "project-one", observedAt, recipientIds };
}
function setup(options: Partial<WebhookServiceOptions> = {}) {
  const sent: WebhookRequest[] = [];
  const service = new WebhookService({ synthetic: true, random: () => 0, allows: () => true,
    transport: async request => { sent.push(request); return 204; }, ...options });
  const { subscription, secret } = service.create("alice", input);
  const kept = (): string[] => service.logs("alice", subscription.id)!.map(row => row.eventId);
  return { service, sent, secret, subscription, kept };
}

test("the service keeps exactly the documented number of finished deliveries", async () => {
  const [value, dropped] = cells(section("Finished deliveries and duplicates"), "Finished deliveries per subscription");
  const limit = leadingNumber(value!);
  assert.equal(dropped, "At once when one more finishes; the one that finished first goes");
  const { service, kept } = setup();
  const finish = async (index: number): Promise<void> => {
    assert.equal(service.enqueue(event(`event-${index}`), 10 + index), 1);
    assert.equal(await service.runDue(10 + index), 1);
  };
  for (let index = 0; index < limit; index++) await finish(index);
  assert.equal(kept().length, limit);
  assert.equal(kept()[0], "event-0");
  // A pending delivery does not take one of the places, and the limit does not drop it.
  assert.equal(service.enqueue(event("waiting"), 10 + limit), 1);
  assert.equal(kept()[0], "event-0");
  assert.equal(await service.runDue(10 + limit), 1);
  assert.equal(kept().length, limit);
  assert.deepEqual([kept()[0], kept().at(-1)], ["event-1", "waiting"]);
});

test("the documented age is the age at which the service drops a finished delivery", async () => {
  const [value, dropped] = cells(section("Finished deliveries and duplicates"), "Age since the last log entry");
  const age = leadingNumber(value!);
  assert.equal(value, `${age.toLocaleString("en-US")} seconds (one day)`);
  assert.equal(age, 24 * 60 * 60);
  assert.equal(dropped, "At the next `enqueue` or `runDue` once that age is reached; no timer runs");
  for (const call of ["enqueue", "runDue"] as const) {
    let status = 503;
    const { service, kept } = setup({ baseDelaySeconds: 2, transport: async () => status });
    const visit = async (now: number): Promise<void> => {
      if (call === "runDue") await service.runDue(now);
      else service.enqueue(event("for-nobody", 10, ["nobody"]), now);
    };
    service.enqueue(event("event-one"), 10);
    assert.equal(await service.runDue(10), 1);
    status = 204;
    assert.equal(await service.runDue(20), 1);
    // The age counts from the last entry at 20, not from the first one at 10.
    await visit(20 + age - 1);
    assert.deepEqual(kept(), ["event-one", "event-one"], call);
    await visit(20 + age);
    assert.deepEqual(kept(), [], call);
  }
});

test("a repeated event is a duplicate only while its delivery is retained, as documented", async () => {
  const text = section("Finished deliveries and duplicates");
  states(text, "While a delivery is retained, enqueuing its event again for that subscription queues nothing, " +
    "and the same event ID with a different body is refused.");
  states(text, "Enqueuing it again sends it again, with the same delivery ID and `Idempotency-Key`.");
  states(text, "a different body for that ID is no longer noticed");
  const age = leadingNumber(cells(text, "Age since the last log entry")[0]!);
  const { service, sent, kept } = setup();
  assert.equal(service.enqueue(event("event-one"), 10), 1);
  assert.equal(await service.runDue(10), 1);
  const last = 10 + age - 1;
  assert.equal(service.enqueue(event("event-one"), last), 0);
  assert.throws(() => service.enqueue(event("event-one", 9), last), WebhookInputError);
  assert.equal(await service.runDue(last), 0);
  assert.equal(sent.length, 1);
  // Dropped one second later: the changed body now goes out under the old identity.
  assert.equal(service.enqueue(event("event-one", 9), 10 + age), 1);
  assert.deepEqual(kept(), []);
  assert.equal(await service.runDue(10 + age), 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.headers["idempotency-key"], sent[0]!.headers["idempotency-key"]);
  assert.equal(JSON.parse(sent[1]!.body).deliveryId, JSON.parse(sent[0]!.body).deliveryId);
  assert.notEqual(sent[1]!.body, sent[0]!.body);
});

test("the one documented exception queues a waiting event once more for a new URL", async () => {
  states(section("Finished deliveries and duplicates"), "The one exception is a delivery that was still waiting when an " +
    "update changed the URL. It is cancelled, and the host can enqueue that event once more for the new URL.");
  const { service, sent, subscription } = setup();
  assert.equal(service.enqueue(event("event-one"), 10), 1);
  service.update("alice", subscription.id, { ...input, url: "https://receiver.example/new" });
  assert.equal(service.enqueue(event("event-one"), 11), 1);
  assert.equal(service.enqueue(event("event-one"), 11), 0);
  assert.equal(await service.runDue(11), 1);
  assert.deepEqual(sent.map(request => request.url), ["https://receiver.example/new"]);
  assert.deepEqual(service.logs("alice", subscription.id)!.map(row => row.outcome), ["cancelled", "delivered"]);
});

test("each documented host call signs with the documented time", async () => {
  const text = section("Signing time");
  const times: Record<string, (now: number, readings: readonly number[]) => readonly number[]> = {
    "A fresh `clock()` reading for each delivery the tick handles, just before its permission check and send":
      (_now, readings) => readings,
    "The tick's `now` for every attempt of that tick": now => [now, now, now],
  };
  for (const call of ["runDue(now, { clock })", "runDue(now)"]) {
    const expected = times[cells(text, `\`${call}\``)[0]!];
    assert.ok(expected !== undefined, `known signing time for ${call}`);
    let time = 100;
    const readings: number[] = [], steps: string[] = [], sent: WebhookRequest[] = [];
    const { service, secret, subscription } = setup({
      allows: () => { steps.push("check"); return true; },
      // Each send takes 200 seconds of host time.
      transport: async request => { steps.push("send"); sent.push(request); time += 200; return 204; },
    });
    for (const id of ["event-one", "event-two", "event-three"]) service.enqueue(event(id), 100);
    steps.length = 0;
    const clock = (): number => { steps.push("clock"); readings.push(time); return time; };
    assert.equal(await service.runDue(100, call.includes("clock") ? { clock } : {}), 3);
    const signed = expected(100, readings);
    assert.equal(signed.length, 3);
    assert.deepEqual(sent.map(request => request.headers["x-bark-timestamp"]), signed.map(String), call);
    assert.deepEqual(service.logs("alice", subscription.id)!.map(row => row.at), signed, call);
    const accepted = sent.map((request, index) => verifyWebhookSignature(secret, request.body,
      request.headers["x-bark-timestamp"]!, request.headers["x-bark-signature"]!, 100 + 200 * index));
    // The third send leaves at 500: signed at 100 it is older than the 300 seconds which a receiver accepts.
    if (call.includes("clock")) {
      assert.deepEqual(steps, ["clock", "check", "send", "clock", "check", "send", "clock", "check", "send"]);
      assert.deepEqual(accepted, [true, true, true]);
    } else assert.deepEqual(accepted, [true, true, false]);
  }
});

test("a failing clock stops the tick before the send, as documented", async () => {
  const text = section("Signing time");
  states(text, "If `clock` throws, returns an invalid time or goes backwards, `runDue` then rejects before that send. " +
    "That delivery stays due, and deliveries already sent in the tick keep their outcome.");
  states(text, "A later `enqueue` or `runDue` is refused if its `now` is earlier than the last reading.");
  const failures: (() => number)[] = [() => { throw new Error("no time"); }, () => 50.5, () => 49];
  for (const failure of failures) {
    const { service, sent, kept } = setup();
    service.enqueue(event("event-one"), 10);
    service.enqueue(event("event-two"), 10);
    let reads = 0;
    await assert.rejects(service.runDue(10, { clock: () => ++reads === 1 ? 50 : failure() }), WebhookInputError);
    assert.equal(sent.length, 1);
    assert.deepEqual(kept(), ["event-one"]);
    await assert.rejects(service.runDue(49), WebhookInputError);
    assert.throws(() => service.enqueue(event("event-three"), 49), WebhookInputError);
    assert.equal(await service.runDue(50), 1);
    assert.deepEqual(kept(), ["event-one", "event-two"]);
  }
});

test("a full owner is logged as documented while the other owner's delivery is queued", async () => {
  const text = section("Capacity");
  states(text, "`maxDeliveries` (default 1,000) counts pending deliveries only.");
  states(text, "they are logged as `dead-letter` with attempt zero. Other owners' deliveries of the same event are still queued.");
  states(text, "If no owner has room, or the whole queue would exceed `maxDeliveries`, the call is refused and queues nothing.");
  const { service, subscription } = setup({ maxDeliveries: 2 });
  const bob = service.create("bob", input).subscription;
  assert.equal(service.enqueue(event("event-one"), 10), 1);
  assert.equal(service.enqueue(event("event-two", 10, ["alice", "bob"]), 10), 1);
  assert.deepEqual(service.logs("alice", subscription.id)!.map(row => [row.eventId, row.outcome, row.attempt]),
    [["event-two", "dead-letter", 0]]);
  assert.throws(() => service.enqueue(event("event-three", 10, ["alice", "bob"]), 10), WebhookInputError);
  assert.equal(await service.runDue(10), 2);
  assert.deepEqual(service.logs("bob", bob.id)!.map(row => [row.eventId, row.outcome]), [["event-two", "delivered"]]);
  // The documented default, for the only owner of a queue.
  const single = setup().service;
  for (let index = 0; index < 1000; index++) assert.equal(single.enqueue(event(`event-${index}`), 10), 1);
  assert.throws(() => single.enqueue(event("one-more"), 10), WebhookInputError);
});

test("the document no longer promises endless duplicate history or one signing time for a whole tick", () => {
  for (const outdated of ["persist for the lifetime of the subscription", "rather than evicting dedupe history",
    "Unix seconds at the worker attempt tick", "Use a consistent tick time"]) {
    assert.ok(!flat(doc).includes(outdated), `outdated: ${outdated}`);
  }
  states(doc, "decimal integer Unix seconds of this attempt (see [Signing time](#signing-time))");
});
