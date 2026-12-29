import assert from "node:assert/strict";
import { test } from "node:test";
import type { FixtureEvent } from "@bark/projection";
import { InMemoryEventLog, type LifecycleEvent } from "@bark/lifecycle";
import type { ClaimReceipt, JournalEntry } from "@bark/ledger";
import type { CaseEntry } from "@bark/support";
import type { SocialRecord, SocialModerationRecord, SocialModerationAction, Appeal } from "@bark/community";
import {
  claimNotificationEvent, lifecycleNotificationEvent, moderationNotificationEvent, projectionNotificationEvent,
  socialNotificationEvent, supportNotificationEvent, type SourceAudience,
} from "../src/sources.js";

const clock = "2026-12-05T10:00:00.000Z";
const at = Date.parse(clock) / 1000;
const synthetic = true as const;
const source = (sourceEventId: string, ...recipientIds: string[]): SourceAudience =>
  ({ synthetic, sourceEventId, recipientIds });
const launch: FixtureEvent = {
  synthetic, id: "synthetic-sig:bark:launch:0", kind: "launch", signature: "synthetic-sig",
  source: "bark", index: 0, slot: 11, blockTime: at, observedAt: clock, chain: "solana-devnet",
  commitment: "finalized", projectId: "sample-project", mint: "synthetic-mint", programId: "synthetic-program",
  payload: { type: "launch", creatorAddress: "synthetic-creator" },
};

const projectionAudience = (record: FixtureEvent, ...recipientIds: string[]) =>
  ({ ...source(record.id, ...recipientIds), projectId: record.projectId, chain: record.chain });

test("synthetic projection notices use explicit finalized launch/stage observations only", () => {
  const audience = projectionAudience(launch, "user-b", "user-a", "user-a");
  const observed = projectionNotificationEvent(launch, audience);
  assert.deepEqual(observed, {
    synthetic, eventId: observed!.eventId, kind: "launch", subjectId: "sample-project",
    observedAt: at, recipientIds: ["user-a", "user-b"],
  });
  assert.equal(projectionNotificationEvent({ ...launch, commitment: "confirmed" }, audience), null);
  assert.equal(projectionNotificationEvent({ ...launch, kind: "trade", id: "synthetic-sig:bark:trade:0", payload: {
      type: "trade", quoteSize: 987654321234567890n, baseSize: 3n,
    } }, { ...projectionAudience(launch, "user-a"), sourceEventId: "synthetic-sig:bark:trade:0" }), null);
  assert.equal(projectionNotificationEvent({ ...launch, payload: { type: "stage", stage: "published" } }, audience)?.kind, "lifecycle");
  assert.equal(projectionNotificationEvent(launch, projectionAudience(launch)), null);
});

test("projection replay identity is stable across canonical/legacy IDs and re-observation time", () => {
  const first = projectionNotificationEvent(launch, projectionAudience(launch, "user-a"))!;
  const legacy = { ...launch, id: "synthetic-sig:0", observedAt: "2026-12-05T10:01:00.000Z" };
  assert.deepEqual(first, projectionNotificationEvent(legacy, projectionAudience(legacy, "user-a")));
  const distinct = { ...launch, chain: "solana-localnet" };
  assert.notEqual(first.eventId, projectionNotificationEvent(distinct, projectionAudience(distinct, "user-a"))!.eventId);
});

test("projection source binding denies mismatched, unqualified and malformed observations", () => {
  assert.equal(projectionNotificationEvent(launch, { ...projectionAudience(launch, "user-a"), sourceEventId: "another-event" }), null);
  assert.equal(projectionNotificationEvent(launch, { ...projectionAudience(launch, "user-a"), synthetic: false as true }), null);
  assert.equal(projectionNotificationEvent({ ...launch, synthetic: false as true }, projectionAudience(launch, "user-a")), null);
  assert.equal(projectionNotificationEvent({ ...launch, id: "bad" }, { ...projectionAudience(launch, "user-a"), sourceEventId: "bad" }), null);
  assert.equal(projectionNotificationEvent(launch, projectionAudience(launch, "user-a", "")), null);
  assert.equal(projectionNotificationEvent({ ...launch, projectId: "other-project" }, projectionAudience(launch, "user-a")), null);
  assert.equal(projectionNotificationEvent({ ...launch, chain: "solana-localnet" }, projectionAudience(launch, "user-a")), null);
  const invalidProject = { ...launch, projectId: "unscoped/path" };
  assert.equal(projectionNotificationEvent(invalidProject, projectionAudience(invalidProject, "user-a")), null);
});

const unknown = { status: "unknown" } as const;
const lifecycle: LifecycleEvent = {
  type: "reconciliation-required", launchId: "sample-project", idempotencyKey: "fixture-event", synthetic,
  evidenceRefs: [],
  step: {
    stepId: "synthetic-step", actualStage: unknown, confirmation: unknown, finality: unknown, ownership: unknown,
    amountsSpent: { status: "observed", evidence: { id: "synthetic-private-receipt", source: "fixture", observedAt: clock },
      value: [{ asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "solana-devnet", decimals: 9 },
        units: 987654321234567890n }] }, unusedReserves: unknown,
    receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
    permittedNextActions: unknown,
  },
};

test("a lifecycle journal fact emits an update with no amounts, stage inference or raw receipt references", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycle);
  const audience = { ...source(record.id, "user-a"), projectId: "sample-project" };
  const event = lifecycleNotificationEvent(record, audience)!;
  assert.deepEqual(event, {
    synthetic, eventId: event.eventId, kind: "lifecycle", subjectId: "sample-project",
    observedAt: at, recipientIds: ["user-a"],
  });
  assert.deepEqual(event, lifecycleNotificationEvent(log.append(lifecycle), audience));
  assert.equal(lifecycleNotificationEvent({ ...record, id: "unknown" }, { ...audience, sourceEventId: "unknown" }), null);
  assert.equal(lifecycleNotificationEvent({ ...record, recordedAt: "2026-02-30T10:00:00Z" }, audience), null);
  assert.equal(lifecycleNotificationEvent({ ...record, event: { ...record.event, synthetic: undefined } }, audience), null);
  assert.equal(lifecycleNotificationEvent(record, { ...audience, projectId: "other-project" }), null);
});

const evidence = { status: "observed", reference: { id: "raw-observation", source: "fixture", observedAt: clock } } as const;
const claimReceipt: ClaimReceipt = {
  kind: "claimReceipt", synthetic, id: "receipt", projectId: "sample-project", recordedAt: clock, evidence,
  claimRequestId: "synthetic-claim", beneficiaryId: "fixture-beneficiary", idempotencyKey: "synthetic-claim-receipt",
  amount: 987654321234567890n, asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "solana-devnet", decimals: 9 },
};

test("claim observation notices bind the precise beneficiary/project and omit amount and receipt details", () => {
  const audience = { ...source(claimReceipt.id, "user-a"), projectId: "sample-project", beneficiaryId: "fixture-beneficiary" };
  const event = claimNotificationEvent(claimReceipt, audience)!;
  assert.deepEqual(event, {
    synthetic, eventId: event.eventId, kind: "claims", subjectId: "sample-project", observedAt: at, recipientIds: ["user-a"],
  });
  assert.equal(claimNotificationEvent(claimReceipt, { ...audience, beneficiaryId: "other-beneficiary" }), null);
  assert.equal(claimNotificationEvent(claimReceipt, { ...audience, projectId: "other-project" }), null);
  assert.equal(claimNotificationEvent({ ...claimReceipt, evidence: unknown }, audience), null);
  assert.equal(claimNotificationEvent({ ...claimReceipt, synthetic: undefined }, audience), null);
});

test("unknown journal beneficiaries are never an eligible audience", () => {
  const journal: JournalEntry = {
    kind: "journalEntry", synthetic, id: "journal-entry", projectId: "sample-project", recordedAt: clock,
    evidence, idempotencyKey: "synthetic-journal", amount: 987654321234567890n, asset: claimReceipt.asset,
    debitAccount: { id: "synthetic-account-A", fundClass: "beneficiary-liabilities" },
    creditAccount: { id: "synthetic-account-B", fundClass: "beneficiary-liabilities" },
    beneficiary: unknown,
  };
  const audience = { ...source(journal.id, "user-a"), projectId: journal.projectId, beneficiaryId: "fixture-beneficiary" };
  assert.equal(claimNotificationEvent(journal, audience), null);
  assert.equal(claimNotificationEvent({ ...journal, beneficiary: { status: "observed", value: "fixture-beneficiary", evidence: evidence.reference } }, audience)?.kind, "claims");
});

const supportBase = { synthetic, id: "response", caseId: "fixture-case", actorId: "fixture-agent", role: "support-agent", at: clock } as const;
const response: CaseEntry = { ...supportBase, type: "response-recorded", text: "Private support conversation" };
const caseSnapshot = { id: supportBase.caseId, subjectId: "fixture-subject" };
const supportAudience = { ...source(response.id, "user-a", "fixture-agent"), caseId: caseSnapshot.id, subjectId: caseSnapshot.subjectId };

test("support notices only expose neutral update existence to the bound audience, excluding the actor", () => {
  const event = supportNotificationEvent(response, caseSnapshot, supportAudience)!;
  assert.deepEqual(event, { synthetic, eventId: event.eventId, kind: "support", subjectId: caseSnapshot.id, observedAt: at, recipientIds: ["user-a"] });
  assert.equal(supportNotificationEvent({ ...supportBase, type: "status-changed", status: "in-progress" }, caseSnapshot, supportAudience)?.kind, "support");
  assert.equal(supportNotificationEvent(response, caseSnapshot, { ...supportAudience, subjectId: "other-subject" }), null);
  assert.equal(supportNotificationEvent({ ...response, caseId: "other-case" }, caseSnapshot, supportAudience), null);
  assert.equal(supportNotificationEvent(response, caseSnapshot, { ...supportAudience, sourceEventId: "wrong-event" }), null);
});

test("support staff-only notes, raw notification intents and own replies do not generate notices", () => {
  for (const record of [
    { ...supportBase, type: "note", text: "Internal note" },
    { ...supportBase, type: "notification-intended", notification: { recipientId: "user-a", templateId: "unapproved-copy" } },
    { ...response, role: "requester" },
  ] satisfies readonly CaseEntry[]) assert.equal(supportNotificationEvent(record, caseSnapshot, supportAudience), null);
});

const follow: SocialRecord = {
  kind: "follow", id: "fixture-follow", at,
  follow: { enabled: true, followerId: "fixture-follower", targetId: "user-a", updatedAt: at },
};

test("social relationship notices intersect host-visible audience with the correct recipient and exclude self", () => {
  const observed = socialNotificationEvent(follow, source(follow.id, "user-a", "user-b", "fixture-follower"));
  assert.deepEqual(observed, { synthetic, eventId: observed!.eventId, kind: "social", subjectId: "fixture-follower", observedAt: at, recipientIds: ["user-a"] });
  assert.equal(socialNotificationEvent(follow, source(follow.id, "user-b")), null);
  assert.equal(socialNotificationEvent({ ...follow, follow: { ...follow.follow, enabled: false } }, source(follow.id, "user-a")), null);

  const friendship: SocialRecord = {
    kind: "friendship", id: "fixture-request", at, actorId: "fixture-follower", targetId: "user-a", action: "request",
    friendship: { requesterId: "fixture-follower", recipientId: "user-a", updatedAt: at, state: "pending" },
  };
  assert.deepEqual(socialNotificationEvent(friendship, source(friendship.id, "user-a", "user-b"))?.recipientIds, ["user-a"]);
  assert.equal(socialNotificationEvent({ ...friendship, action: "revoke" }, source(friendship.id, "user-a")), null);
});

const post: SocialRecord = {
  kind: "post", id: "fixture-post-entry", at, original: "Private author supplied original",
  post: {
    id: "fixture-post", authorId: "fixture-author", kind: "ruff", link: { kind: "asset", id: "fixture-asset" },
    evidenceReferences: ["private-raw-pointer"], createdAt: at, updatedAt: at, revision: 1,
    content: [{ kind: "text", text: "Private author content" }], visibility: "followers",
    statement: "author-opinion", verification: { state: "unknown" }, endorsement: "not-implied",
  },
};

test("social post notices need a current bound audience; no text, links or evidence pointers cross the adapter", () => {
  const event = socialNotificationEvent(post, source(post.id, "fixture-author", "user-a"))!;
  assert.deepEqual(event, {
    synthetic, eventId: event.eventId, kind: "social", subjectId: "fixture-author", observedAt: at, recipientIds: ["user-a"],
  });
  assert.equal(socialNotificationEvent(post, source(post.id)), null);
  assert.equal(socialNotificationEvent({ ...post, post: { ...post.post, visibility: "private" } }, source(post.id, "user-a")), null);
  assert.equal(socialNotificationEvent({
    kind: "wallet", id: "fixture-wallet-observation", at, ownerId: "user-a", walletId: "fixture-wallet", visible: true,
  }, source("fixture-wallet-observation", "user-b")), null);
});

test("synthetic heuristic hold produces no social notice", () => {
  const held = { ...post, abuse: { synthetic: true as const, reasons: ["mass-mention" as const], retryAfterSeconds: null } };
  assert.equal(socialNotificationEvent(held, source(post.id, "user-a")), null);
});

const action: SocialModerationAction = {
  id: "fixture-action", target: { kind: "post", id: "fixture-post" },
  action: "hide", ground: "spam", reason: "Private moderator reason", createdAt: at,
  actorId: "fixture-moderator", affectedId: "fixture-affected", role: "bark-moderator",
};
const moderation: SocialModerationRecord = { id: action.id, kind: "moderation", action };

test("moderation notices are limited to the affected user with no outcome or reason disclosure", () => {
  const event = moderationNotificationEvent(moderation, source(action.id, action.affectedId, action.actorId, "public"))!;
  assert.deepEqual(event, { synthetic, eventId: event.eventId, kind: "moderation", subjectId: action.id, observedAt: at, recipientIds: [action.affectedId] });
  assert.equal(moderationNotificationEvent(moderation, source(action.id, action.actorId, "public")), null);
});

test("moderation reversal and appeal decision notifications require exact associations", () => {
  const reversal: SocialModerationRecord = {
    kind: "reversal", id: "fixture-reversal", actionId: action.id,
    reversal: { actorId: action.actorId, role: "bark-moderator", reason: "Private reversal reason", createdAt: at + 1 },
  };
  const appeal: Appeal = { id: "fixture-appeal", actionId: action.id, appellantId: action.affectedId, reason: "Private appeal reason", createdAt: at + 1 };
  const decision: SocialModerationRecord = {
    kind: "appeal-decision", appealId: appeal.id, id: "fixture-decision", decision: {
      reviewerId: "fixture-reviewer", outcome: "upheld", reason: "Private reviewer reasoning", createdAt: at + 2,
    },
  };
  assert.equal(moderationNotificationEvent(reversal, source(reversal.id, action.affectedId)), null);
  assert.equal(moderationNotificationEvent(reversal, source(reversal.id, action.affectedId), { action })?.observedAt, at + 1);
  assert.equal(moderationNotificationEvent(decision, source(decision.id, action.affectedId), { action }), null);
  assert.deepEqual(moderationNotificationEvent(decision, source(decision.id, action.affectedId, "fixture-reviewer"), { action, appeal })?.recipientIds, [action.affectedId]);
  assert.equal(moderationNotificationEvent(decision, source(decision.id, action.affectedId), { action, appeal: { ...appeal, appellantId: "someone-else" } }), null);
});

test.todo("TODO(frontier: F14): approved source-audience/visibility and notification disclosure policy (Q05/Q02)");
test.todo("TODO(Q14): approved wallet tracking scope, not inferred from holder/social wallet observations");

test("non-test notification source adapters refuse launch/social publication without denying neutral status observations", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const audience = projectionAudience(launch, "user-a");
    const sourceEvent = source(post.id, "user-a");
    const originalLaunch = projectionNotificationEvent(launch, audience);
    const originalSocial = socialNotificationEvent(post, sourceEvent);
    const stage = { ...launch, payload: { type: "stage", stage: "published" } } as const;
    const stageNotice = projectionNotificationEvent(stage, audience);
    const supportNotice = supportNotificationEvent(response, caseSnapshot, supportAudience);
    const claimAudience = { ...source(claimReceipt.id, "user-a"), projectId: claimReceipt.projectId, beneficiaryId: claimReceipt.beneficiaryId };
    const claimNotice = claimNotificationEvent(claimReceipt, claimAudience);
    assert.equal(originalLaunch?.kind, "launch");
    assert.equal(originalSocial?.kind, "social");
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => projectionNotificationEvent(launch, audience), { code: "compliance-pending" });
      assert.throws(() => socialNotificationEvent(post, sourceEvent), { code: "compliance-pending" });
      assert.throws(() => socialNotificationEvent(follow, source(follow.id, "user-a")), { code: "compliance-pending" });
      assert.deepEqual(projectionNotificationEvent(stage, audience), stageNotice);
      assert.deepEqual(supportNotificationEvent(response, caseSnapshot, supportAudience), supportNotice);
      assert.deepEqual(claimNotificationEvent(claimReceipt, claimAudience), claimNotice);
    }
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});

test("malformed social and moderation records give no notice and never throw", () => {
  const reversal = { kind: "reversal", id: "fixture-reversal", actionId: action.id,
    reversal: { actorId: action.actorId, role: "bark-moderator", reason: "Private reversal reason", createdAt: at } };
  const appeal: Appeal = { id: "fixture-appeal", actionId: action.id, appellantId: action.affectedId, reason: "Private appeal reason", createdAt: at };
  const decision = { kind: "appeal-decision", id: "fixture-decision", appealId: appeal.id,
    decision: { reviewerId: "fixture-reviewer", outcome: "upheld", reason: "Private reviewer reasoning", createdAt: at } };
  const social = (record: unknown): unknown =>
    socialNotificationEvent(record as SocialRecord, source((record as SocialRecord | null)?.id ?? "fixture-id", "user-a"));
  const moderated = (record: unknown, association: unknown = { action, appeal }): unknown =>
    moderationNotificationEvent(record as SocialModerationRecord, source((record as SocialModerationRecord | null)?.id ?? "fixture-id", action.affectedId),
      association as { readonly action: SocialModerationAction });
  // Controls: each base record gives a notice, so every null below comes from its one broken part.
  for (const record of [post, follow]) assert.notEqual(social(record), null);
  for (const record of [moderation, reversal, decision]) assert.notEqual(moderated(record), null);
  const broken = [undefined, null, 0, "text", true];
  for (const value of [...broken, [], {}, { kind: "unlisted" }]) {
    assert.equal(social(value), null);
    assert.equal(moderated(value), null);
  }
  for (const value of [...broken, {}]) {
    assert.equal(social({ ...post, post: value }), null);
    assert.equal(social({ ...follow, follow: value }), null);
    assert.equal(moderated({ ...moderation, action: value }), null);
    assert.equal(moderated({ ...reversal, reversal: value }), null);
    assert.equal(moderated({ ...decision, decision: value }), null);
    assert.equal(moderated(reversal, { action: value }), null);
    assert.equal(moderated(decision, { action, appeal: value }), null);
  }
  for (const record of [reversal, decision]) for (const value of broken) if (value !== undefined) assert.equal(moderated(record, value), null);
  // An unknown actor could be the recipient. So no kind of record gives a notice.
  for (const actorId of [undefined, null, "", 7]) {
    const unattributed = { ...action, actorId };
    assert.equal(moderated({ ...moderation, action: unattributed }), null);
    for (const record of [reversal, decision]) assert.equal(moderated(record, { action: unattributed, appeal }), null);
  }
  // Only a known shared visibility reaches anyone. An unknown one is treated as private.
  const shown = (visibility: unknown) => social({ ...post, post: { ...post.post, visibility } });
  for (const visibility of ["public", "followers", "friends"]) assert.notEqual(shown(visibility), null);
  for (const visibility of ["private", "PUBLIC", "everyone", "", undefined, null, 0, ["public"]]) assert.equal(shown(visibility), null);
});
