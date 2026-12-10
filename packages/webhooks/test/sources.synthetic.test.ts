import assert from "node:assert/strict";
import test from "node:test";
import { createEngine } from "@bark/alerts";
import { ListingWorkflow, type ListingRequest, type AdmissionSubject } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import type { FixtureEvent } from "@bark/projection";
import { WebhookService } from "../src/service.js";
import {
  alertFiredWebhookEvent, listingStatusWebhookEvent, projectObservedWebhookEvent,
  type AlertWebhookAudience, type AlertWebhookSource, type ListingWebhookAudience,
} from "../src/sources.js";

const synthetic = true as const;
const clock = "2026-12-05T10:00:00.000Z";
const at = Date.parse(clock) / 1000;
const launch: FixtureEvent = {
  synthetic, id: "synthetic-sig:bark:launch:0", kind: "launch", signature: "synthetic-sig",
  source: "bark", index: 0, slot: 11, blockTime: at, observedAt: clock, chain: "solana-localnet",
  commitment: "finalized", projectId: "sample-project", mint: "synthetic-mint", programId: "synthetic-program",
  payload: { type: "launch", creatorAddress: "synthetic-creator" },
};
const launchAudience = {
  synthetic, sourceEventId: launch.id, projectId: launch.projectId, chain: launch.chain,
  recipientIds: ["user-b", "user-a", "user-a"],
};

test("S117 project source uses existing finalized launch notification and canonical replay identity", async () => {
  const event = projectObservedWebhookEvent(launch, launchAudience)!;
  assert.deepEqual(event, {
    synthetic, id: event.id, kind: "project.observed", subjectId: launch.projectId,
    observedAt: at, recipientIds: ["user-a", "user-b"],
  });
  const replay = { ...launch, id: "synthetic-sig:0", observedAt: "2026-12-05T10:01:00.000Z" };
  assert.deepEqual(projectObservedWebhookEvent(replay, { ...launchAudience, sourceEventId: replay.id }), event);
  assert.notEqual(projectObservedWebhookEvent({ ...launch, chain: "solana-devnet" },
    { ...launchAudience, chain: "solana-devnet" })?.id, event.id);
  const delivered: unknown[] = [];
  const worker = new WebhookService({ synthetic, allows: owner => owner === "user-a", transport: async request => {
    delivered.push(JSON.parse(request.body)); return 204;
  } });
  const subscription = { url: "https://receiver.example/events", scopes: ["project.observed"] as const };
  worker.create("user-a", subscription);
  worker.create("user-b", subscription); // revocation in the current access port
  worker.create("unbound-user", subscription); // not in source audience
  assert.equal(worker.enqueue(event, at), 1);
  assert.equal(worker.enqueue(event, at), 0);
  assert.equal(await worker.runDue(at), 1);
  assert.equal(delivered.length, 1);
  assert.deepEqual(delivered[0], { synthetic, deliveryId: (delivered[0] as { deliveryId: string }).deliveryId,
    eventId: event.id, kind: event.kind, subjectId: event.subjectId, observedAt: event.observedAt });
});

test("S117 project source refuses lifecycle, trade, non-finalized and mismatched observations", () => {
  for (const record of [
    { ...launch, payload: { type: "stage", stage: "published" } },
    { ...launch, kind: "trade", id: "synthetic-sig:bark:trade:0", payload: { type: "trade", quoteSize: 23n, baseSize: 9n } },
    { ...launch, commitment: "confirmed" },
    { ...launch, synthetic: false },
  ] as FixtureEvent[]) {
    assert.equal(projectObservedWebhookEvent(record, { ...launchAudience, sourceEventId: record.id }), null);
  }
  assert.equal(projectObservedWebhookEvent(launch, { ...launchAudience, sourceEventId: "another-event" }), null);
  assert.equal(projectObservedWebhookEvent(launch, { ...launchAudience, projectId: "another-project" }), null);
  assert.equal(projectObservedWebhookEvent(launch, { ...launchAudience, recipientIds: [] }), null);
});

function listing(origin: AdmissionSubject["origin"] = {
  status: "observed", value: "bark-launched", evidence: { id: "synthetic-origin", source: "fixture", observedAt: clock },
}) {
  const input = { id: "sample-request", projectId: launch.projectId, asset: { chain: launch.chain, address: launch.mint },
    evidenceRefs: ["synthetic-evidence"] };
  const source = new ListingWorkflow(new InMemoryRepository<ListingRequest>(() => clock), {
    synthetic, assetOf: () => ({ asset: input.asset, origin }), legacyListing: () => null,
    independentReviewer: () => true,
  });
  const audience: ListingWebhookAudience = {
    synthetic, requestId: input.id, projectId: input.projectId, occurrence: "decision", recipientIds: ["user-a"],
  };
  return { input, source, audience };
}

test("S117 listing source binds real retained decision/removal, not request submission or appeal", () => {
  const { input, source, audience } = listing();
  assert.equal(listingStatusWebhookEvent(source, audience), null);
  source.submit(input, "synthetic-requester", clock);
  assert.equal(listingStatusWebhookEvent(source, audience), null);
  source.startReview(input.id, "synthetic-reviewer", clock);
  assert.equal(listingStatusWebhookEvent(source, audience), null);
  source.decide(input.id, "synthetic-decider", clock);
  const decision = listingStatusWebhookEvent(source, audience)!;
  assert.deepEqual(decision, {
    synthetic, id: decision.id, kind: "listing.status.changed", subjectId: input.projectId,
    observedAt: at, recipientIds: ["user-a"],
  });
  const removalAudience = { ...audience, occurrence: "removal" as const };
  assert.equal(listingStatusWebhookEvent(source, removalAudience), null);
  source.remove(input.id, "listing-policy", "synthetic-remover", "2026-12-05T10:00:10.000Z");
  const removal = listingStatusWebhookEvent(source, removalAudience)!;
  assert.deepEqual(removal, { ...decision, id: removal.id, observedAt: at + 10 });
  assert.notEqual(decision.id, removal.id);
  source.appeal(input.id, { evidenceRefs: ["synthetic-appeal"] }, "synthetic-requester", "2026-12-05T10:00:15.000Z");
  source.decideAppeal(input.id, "upheld", "synthetic-independent", "2026-12-05T10:00:20.000Z");
  // Re-reading an operational appeal does not produce a new listing occurrence.
  assert.deepEqual(listingStatusWebhookEvent(source, audience), decision);
  assert.deepEqual(listingStatusWebhookEvent(source, removalAudience), removal);
  assert.equal(listingStatusWebhookEvent(source, { ...audience, projectId: "another-project" }), null);
  assert.equal(listingStatusWebhookEvent(source, { ...audience, recipientIds: [""] }), null);
});

test("S117 listing pending/unknown origin only emits a neutral status-record change", () => {
  const { input, source, audience } = listing({ status: "unknown" });
  source.submit(input, "synthetic-requester", clock);
  source.startReview(input.id, "synthetic-reviewer", clock);
  assert.equal(source.decide(input.id, "synthetic-decider", clock).decision?.admission.state, "pending");
  const notice = listingStatusWebhookEvent(source, audience)!;
  assert.deepEqual(notice, {
    synthetic, id: notice.id, kind: "listing.status.changed", subjectId: input.projectId,
    observedAt: at, recipientIds: ["user-a"],
  });
});

async function alertFixture() {
  const sourceEventId = "sample-alert-event";
  const ruleId = "sample-rule";
  const engine = createEngine({
    rules: [{ id: ruleId, source: { kind: "token", mint: "synthetic-mint" }, channels: ["app"] }],
    // Missing channel intentionally: a rule's fire is not proof that delivery succeeded.
    channels: [],
  });
  const fixture = { synthetic, mint: "synthetic-mint", quoteSize: 487n, at };
  const outcome = await engine.handle(fixture, sourceEventId);
  const source: AlertWebhookSource = { synthetic, engineId: "sample-engine", outcome, observedAt: fixture.at };
  const audience: AlertWebhookAudience = { synthetic, engineId: source.engineId, sourceEventId, ruleId, recipientIds: ["user-a"] };
  return { engine, fixture, source, audience };
}

test("S117 alert source uses actual fired rule outcome and omits trade, amount and delivery details", async () => {
  const { source, audience } = await alertFixture();
  assert.equal(source.outcome.failed, 1);
  const event = alertFiredWebhookEvent(source, audience)!;
  assert.deepEqual(event, {
    synthetic, id: event.id, kind: "alert.fired", subjectId: audience.ruleId, observedAt: at, recipientIds: ["user-a"],
  });
  assert.deepEqual(alertFiredWebhookEvent(source, audience), event);
  const differentEngine = { ...source, engineId: "another-engine" };
  assert.notEqual(alertFiredWebhookEvent(differentEngine, { ...audience, engineId: differentEngine.engineId })?.id, event.id);
});

test("S117 alert source refuses duplicate, suppressed, mismatched and unmarked source outcomes", async () => {
  const { engine, fixture, source, audience } = await alertFixture();
  const duplicate = await engine.handle(fixture, audience.sourceEventId);
  assert.equal(alertFiredWebhookEvent({ ...source, outcome: duplicate }, audience), null);
  const suppressed = await engine.handle({ ...fixture, mint: "another-mint" }, "other-event");
  assert.equal(alertFiredWebhookEvent({ ...source, outcome: suppressed }, { ...audience, sourceEventId: "other-event" }), null);
  assert.equal(alertFiredWebhookEvent(source, { ...audience, engineId: "another-engine" }), null);
  assert.equal(alertFiredWebhookEvent(source, { ...audience, sourceEventId: "another-event" }), null);
  assert.equal(alertFiredWebhookEvent(source, { ...audience, ruleId: "another-rule" }), null);
  assert.equal(alertFiredWebhookEvent({ ...source, outcome: { ...source.outcome, outcomes: [] } }, audience), null);
  assert.equal(alertFiredWebhookEvent({ ...source, synthetic: false as true }, audience), null);
  assert.equal(alertFiredWebhookEvent(source, { ...audience, recipientIds: [] }), null);
});

test("S117 explicit non-test profile cannot publish synthetic webhook source events", async () => {
  const { source, audience } = await alertFixture();
  const previous = process.env.BARK_FRONTIER_PROFILE;
  process.env.BARK_FRONTIER_PROFILE = "production";
  try {
    assert.throws(() => alertFiredWebhookEvent(source, audience), /Q05/);
    assert.throws(() => projectObservedWebhookEvent(launch, launchAudience), /Q05/);
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
});
