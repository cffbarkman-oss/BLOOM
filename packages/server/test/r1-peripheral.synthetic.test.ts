import assert from "node:assert/strict";
import { test } from "node:test";
import { CommunityQueries, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore,
  type CommunityIdentity, type CommunityRecord } from "@bark/community";
import { readPeripheral, type R1CommunityBinding, type R1SupportBinding } from "../src/routes/r1/peripheral.js";
import type { AccountContext } from "../src/routes/launchpad/ports.js";

const projectId = "synthetic-r1-project";
const principal = "synthetic-r1-viewer";
const context: AccountContext = { account: { id: "synthetic-r1-account", mode: "event", eventId: "synthetic-event-A" },
  beneficiaryId: "synthetic-beneficiary" };
const observedAt = "2026-12-04T00:00:00.000Z";
const isoClock = () => observedAt;
const clock = () => 1796342400;
function actor(id: string, creator = false): CommunityIdentity {
  return { principalId: id, credential: { id, scopes: ["read"] },
    chatProjects: [projectId], roles: creator ? [{ role: "creator", projectId }] : [] };
}

function communityFixture() {
  const repository = new InMemoryCommunityRepository<CommunityRecord>(isoClock);
  const preferences = PreferenceStore.memory(isoClock);
  const posting = new PostingService(repository, clock);
  const moderating = new ModerationService(repository, clock);
  const queries = new CommunityQueries(repository, preferences);
  const viewer = actor(principal);
  const owner = actor("synthetic-private-creator", true);
  const other = actor("synthetic-private-chat-author");
  const muted = actor("synthetic-private-muted-author");
  const hidden = posting.post(other, { kind: "chat", projectId, idempotencyKey: "synthetic-hidden",
    text: "synthetic-hidden-body", source: { origin: "bark" } });
  posting.post(muted, { kind: "chat", projectId, idempotencyKey: "synthetic-muted",
    text: "synthetic-muted-body", source: { origin: "bark" } });
  posting.post(owner, { kind: "announcement", projectId, idempotencyKey: "synthetic-announcement",
    text: "synthetic public statement", source: { origin: "bark" } });
  posting.post(other, { kind: "chat", projectId, idempotencyKey: "synthetic-chat",
    text: "synthetic visible chat", source: { origin: "x", post: { postId: "123", claimedHandle: "synthetic" } } });
  preferences.set(viewer, muted.principalId, "mute", true);
  moderating.moderate(owner, { id: "synthetic-private-action", projectId, role: "creator",
    action: "hide", target: { kind: "post", postId: hidden.id }, ground: "spam", reason: "synthetic private reason" });
  const binding: R1CommunityBinding = { ...context, synthetic: true, principalId: principal, projectId, observedAt, viewer, queries };
  return { binding };
}

test("R1 community read uses viewer queries, hides private authors and suppressed content, preserves visibility markers", async () => {
  const { binding } = communityFixture();
  const result = await readPeripheral({ community: () => binding }, context, principal, "R1-09", projectId);
  assert.equal(result.screen, "R1-09");
  assert.equal(result.synthetic, true);
  assert.equal(result.action, "blocked");
  if (result.screen !== "R1-09") assert.fail("wrong view");
  const evidence = result.data?.snapshot.evidence;
  if (!evidence || evidence.state !== "observed") assert.fail("missing observed evidence");
  assert.equal(evidence.observedAt, observedAt);
  assert.equal(evidence.value.announcements.length, 1);
  assert.equal(evidence.value.chat.length, 1);
  assert.equal(evidence.value.chat[0]!.attribution.verification.state, "unknown");
  assert.ok(evidence.value.feed.some(event => event.kind === "community-visibility-changed" && event.refresh === "project-posts"));
  const wire = JSON.stringify(result);
  for (const secret of ["synthetic-hidden-body", "synthetic-muted-body", "synthetic-private-chat-author", "synthetic-private-creator",
    "synthetic-private-action", "synthetic private reason", "authorId", "principalId", "actorId", "payload"])
    assert.ok(!wire.includes(secret), secret);
});

test("R1 community rejects mismatched event, beneficiary, viewer, project or synthetic scope before querying", async () => {
  const { binding } = communityFixture();
  const queries = { announcements: () => assert.fail("out-of-scope query"), chat: () => assert.fail("out-of-scope query"),
    feed: () => assert.fail("out-of-scope query"), ownModeration: () => assert.fail("out-of-scope query"),
    ownAppeals: () => assert.fail("out-of-scope query") };
  const invalid = [
    { ...binding, account: { ...context.account, eventId: "synthetic-event-B" } as AccountContext["account"] },
    { ...binding, beneficiaryId: "synthetic-other-beneficiary" },
    { ...binding, projectId: "synthetic-foreign-project" },
    { ...binding, viewer: actor("synthetic-other-viewer") },
    { ...binding, synthetic: undefined as unknown as true },
  ];
  for (const altered of invalid) {
    const result = await readPeripheral({ community: () => ({ ...altered, queries }) }, context, principal, "R1-09", projectId);
    assert.equal(result.screen, "R1-09");
    if (result.screen !== "R1-09") assert.fail("wrong view");
    assert.equal(result.data?.snapshot.evidence.state, "unavailable");
  }
});

function supportFixture() {
  const caseId = "synthetic-case";
  const opening = { id: "synthetic-open", caseId, actorId: principal, role: "requester", at: observedAt, type: "opened",
    synthetic: true, summary: "synthetic issue", financialImpact: "money-related" } as const;
  const instruction = { id: "private-instruction", state: "executed", amount: 999n, recipientReference: "private-recipient",
    approval: { actorId: "private-approver" }, execution: { receiptId: "private-receipt" } } as const;
  const payment = { id: "synthetic-payment", caseId, actorId: "private-agent", role: "support-agent", at: observedAt,
    type: "payment-instruction-recorded", synthetic: true, instruction } as const;
  const record = { id: caseId, category: "claims", subjectId: "private-subject", summary: "synthetic issue", openedAt: observedAt,
    updatedAt: observedAt, status: "open", financialImpact: "money-related", references: [{ kind: "receipt", id: "private-linked-receipt" }],
    reconciliations: [], corrections: [], compensations: [], paymentInstructions: [instruction],
    flags: ["compliance-review-required"], intendedNotifications: [{ recipientId: "private-notification" }],
    version: 2 } as const;
  const repository = {
    get: (id: string) => { assert.equal(id, caseId); return record; },
    history: (id: string) => { assert.equal(id, caseId); return [opening, payment]; },
  };
  const binding: R1SupportBinding = { ...context, synthetic: true, principalId: principal, observedAt, caseIds: [caseId], repository };
  return { binding, record, opening, payment };
}

test("R1 support scoped case status and history do not expose subjects, private links, money or payment authority", async () => {
  const { binding } = supportFixture();
  const result = await readPeripheral({ support: () => binding }, context, principal, "R1-10");
  if (result.screen !== "R1-10") assert.fail("wrong view");
  const evidence = result.data?.snapshot.evidence;
  if (!evidence || evidence.state !== "observed") assert.fail("missing observed evidence");
  const row = evidence.value.items[0]!;
  assert.equal(row.status, "open");
  assert.deepEqual(row.references, [{ kind: "receipt", state: "unavailable" }]);
  assert.deepEqual(row.paymentInstructions, [{ state: "executed", amount: { status: "frontier-pending", item: "F15" },
    settlement: { status: "frontier-pending", item: "F4" } }]);
  assert.deepEqual(row.history.map(entry => entry.id), ["synthetic-open", "synthetic-payment"]);
  assert.deepEqual(row.flags, ["compliance-review-required"]);
  assert.deepEqual(row.intendedNotifications, [{ state: "intended", delivery: "unknown" }]);
  const wire = JSON.stringify(result);
  for (const forbidden of ["private-instruction", "private-recipient", "private-approver", "private-receipt", "private-agent",
    "private-subject", "private-linked-receipt", "private-notification", principal, "actorId", "subjectId", "999", "recipientReference"])
    assert.ok(!wire.includes(forbidden), forbidden);
});

test("R1 support refuses unrelated requester, non-synthetic case history and mismatched case identity", async () => {
  const { binding, record, opening, payment } = supportFixture();
  for (const repository of [
    { get: () => record, history: () => [{ ...opening, actorId: "synthetic-other-viewer" }, payment] },
    { get: () => record, history: () => [opening, { ...payment, synthetic: undefined }] },
    { get: () => ({ ...record, id: "synthetic-foreign-case" }), history: () => [opening, payment] },
  ]) {
    const result = await readPeripheral({ support: () => ({ ...binding, repository }) }, context, principal, "R1-10");
    if (result.screen !== "R1-10") assert.fail("wrong view");
    assert.equal(result.data?.snapshot.evidence.state, "unavailable");
    assert.equal(result.state, "partial");
    assert.equal(result.data?.snapshot.evidence.value, null);
  }
});

test("R1 support omits unconfigured or mismatched scope without reading any case", async () => {
  const repository = { get: () => assert.fail("out-of-scope case read"), history: () => assert.fail("out-of-scope case read") };
  const { binding } = supportFixture();
  const result = await readPeripheral({ support: () => ({ ...binding, principalId: "synthetic-other-viewer", repository }) },
    context, principal, "R1-10");
  if (result.screen !== "R1-10") assert.fail("wrong view");
  assert.equal(result.data?.snapshot.evidence.state, "unavailable");
  const absent = await readPeripheral(undefined, context, principal, "R1-10");
  assert.deepEqual(absent, result);
});

test("R1 community compliance refuses an injected publication read before querying", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const { binding } = communityFixture();
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    const fail = () => assert.fail("restricted read reached an injected community publication source");
    const candidate = { ...binding, queries: { announcements: fail, chat: fail, feed: fail, ownModeration: fail, ownAppeals: fail } };
    await assert.rejects(() => readPeripheral({ community: () => candidate }, context, principal, "R1-09", projectId),
      { code: "compliance-pending" });
    assert.equal((await readPeripheral(undefined, context, principal, "R1-08")).screen, "R1-08");
  }
});
