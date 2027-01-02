import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { test } from "node:test";
import { matchRoute } from "@bark/api";
import { hashKey, KeyStore } from "@bark/auth";
import {
  CommunityQueries, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore, sanitize, SocialBackend,
  type Announcement, type AppealRecord, type ChatMessage, type CommunityEvent, type CommunityIdentity, type CommunityRecord, type MarkupNode,
  type Profile, type SocialModerationState,
} from "@bark/community";
import { assertNoSecrets } from "@bark/messaging";
import { createRateLimiter } from "../src/rate-limit.js";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { readSocial, type R2SocialBinding } from "../src/routes/r2/social.js";
import { createSocialHandler } from "../src/routes/social/http.js";

// One refused text costs only its own item. A foreign or malformed record still costs the panel.
const time = 1796342400;
const project = "synthetic-project";
const viewerId = "synthetic-viewer";
const otherId = "synthetic-other";
const staffId = "synthetic-staff";
const reviewerId = "synthetic-reviewer";
const credential = "synthetic-credential";
const withheld = "Text withheld by the display check.";
/** Secret-shaped but made up: one repeated character. */
const unsafe = "a".repeat(64);
/** Refused by different rules, at different lengths. None is a real value. */
const refusals = [unsafe, "b".repeat(40), "word ".repeat(12).trim(), "c".repeat(9) + "\u202e", "<" + "d".repeat(5) + ">"];
const generated = "social-record-" + "7".repeat(64);
const clock = () => time;
const iso = () => new Date(time * 1000).toISOString();

const hubPath = `/v1/views/r2/community/${project}?mode=demo`;
const ownPath = `/v1/views/r2/profile/${viewerId}?mode=demo`;
const modPath = `/v1/views/r2/moderation?mode=demo&projectId=${project}`;

function actor(id: string, roles: CommunityIdentity["roles"] = [], keyId = id): CommunityIdentity {
  return { principalId: id, credential: { id: keyId, scopes: ["read"] }, chatProjects: [project], roles };
}
function fixture() {
  const repository = new InMemoryCommunityRepository<CommunityRecord>(iso);
  const preferences = PreferenceStore.memory(iso);
  const reviewers = { isAssigned: (id: string) => id === reviewerId };
  const posting = new PostingService(repository, clock);
  const moderation = new ModerationService(repository, clock, reviewers);
  const community = new CommunityQueries(repository, preferences);
  const social = SocialBackend.memory(clock, { reviewers });
  const viewer = actor(viewerId, [], credential);
  const creator = actor("synthetic-creator", [{ role: "creator", projectId: project }]);
  const staff = actor(staffId, [{ role: "bark-moderator" }]);
  const reviewer = actor(reviewerId, [{ role: "independent-reviewer" }]);
  const binding: R2SocialBinding = {
    synthetic: true, credentialId: credential, mode: "demo", viewer, projectIds: [project], profileIds: [],
    observedAt: time, community, preferences, social,
  };
  let nextKey = 0;
  const post = (author: CommunityIdentity, kind: "announcement" | "chat", body: string) => posting.post(author,
    { kind, projectId: project, text: body, source: { origin: "bark" }, idempotencyKey: "synthetic-post-" + ++nextKey });
  const profile = (input: { handle?: string; displayName?: string; bio?: string } = {}) => social.service.upsertProfile(viewer,
    { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: "", ...input });
  return { binding, community, moderation, social, viewer, creator, staff, reviewer, post, profile };
}

async function read(binding: R2SocialBinding, path: string) {
  const url = new URL(path, "http://synthetic.invalid");
  const match = matchRoute("GET", url.pathname);
  assert.ok(match);
  const result = await readSocial({ bind: () => binding }, url, match, time + 60, "demo", credential);
  // Every response in this file passes here, so none may carry a refused text or a link.
  const wire = JSON.stringify(result);
  for (const refused of refusals) assert.ok(!wire.includes(refused));
  assert.ok(!wire.includes('"href"') && !wire.includes('"kind":"link"'));
  return result;
}
async function hub(binding: R2SocialBinding) {
  const view = await read(binding, hubPath);
  if (view.screen !== "R2-05" || !view.data) assert.fail("wrong view");
  return { state: view.state, ...view.data };
}
async function ownProfile(binding: R2SocialBinding) {
  const view = await read(binding, ownPath);
  if (view.screen !== "R2-06" || !view.data) assert.fail("wrong view");
  return view.data;
}
async function cases(binding: R2SocialBinding) {
  const view = await read(binding, modPath);
  if (view.screen !== "R2-07" || !view.data) assert.fail("wrong view");
  return view.data;
}

const chat: ChatMessage = {
  id: "post-" + "1".repeat(64), projectId: project, authorId: otherId, kind: "chat", createdAt: time,
  content: [{ kind: "text", text: "Safe discussion" }],
  attribution: { origin: "bark", verification: { state: "unknown" }, statement: "user-statement", endorsement: "not-implied" },
};
const announcement: Announcement = { ...chat, id: "post-" + "2".repeat(64), kind: "announcement", authorRole: "creator",
  attribution: { ...chat.attribution, statement: "creator-statement" } };
const refusedContent: readonly MarkupNode[] = [{ kind: "text", text: unsafe }];

/** Injected pages for records that the real domain would never store. */
function pages(binding: R2SocialBinding, posts: { chat?: readonly unknown[]; announcements?: readonly unknown[] }): R2SocialBinding {
  return { ...binding, community: { ...stubs,
    chat: () => ({ items: [...posts.chat ?? []] as ChatMessage[] }),
    announcements: () => ({ items: [...posts.announcements ?? []] as Announcement[] }) } };
}
const stubs = {
  feed: () => ({ items: [] }), ownModeration: () => ({ items: [] }), ownAppeals: () => ({ items: [] }),
};

const action = {
  id: generated, target: { kind: "profile" as const, id: viewerId }, action: "hide" as const, ground: "spam" as const,
  reason: "Recorded reason", actorId: staffId, affectedId: viewerId, role: "bark-moderator" as const, createdAt: time,
};
const reversal = { actorId: staffId, role: "bark-moderator" as const, reason: "Recorded reversal", createdAt: time };
const appeal = { id: generated, actionId: generated, appellantId: viewerId, reason: "Review request", createdAt: time };
const decision = { reviewerId, outcome: "upheld" as const, reason: "Recorded decision", createdAt: time };

/** Injected social cases, for ids and shapes that the real service refuses to store. */
function socialCases(binding: R2SocialBinding, actions: readonly unknown[], appeals: readonly unknown[] = []): R2SocialBinding {
  return { ...binding, social: { service: binding.social!.service, moderation: {
    ownActions: () => actions as readonly SocialModerationState[], ownAppeals: () => appeals as readonly AppealRecord[] } } };
}

test("fixture texts are really refused by the shared checks", () => {
  for (const refused of refusals)
    assert.throws(() => { assertNoSecrets(refused); sanitize(refused); }, "fixture must be refused");
  // The generated id has the same shape, so the panel used to fail.
  assert.throws(() => assertNoSecrets(generated), { name: "SecretInputError" });
  assert.doesNotThrow(() => { assertNoSecrets(withheld); sanitize(withheld); });
});

test("ids generated by the social route appear in actions and appeals", async () => {
  const { binding, social, profile } = fixture();
  profile();
  const token = (id: string) => "bk_synthetic-fixture-credential-" + id;
  const grants = [
    { id: viewerId, roles: [] }, { id: staffId, roles: [{ role: "bark-moderator" as const }] },
    { id: reviewerId, roles: [{ role: "independent-reviewer" as const }] },
  ];
  const keys = new KeyStore(grants.map(({ id }) => ({ id, hash: hashKey(token(id)), prefix: "synthetic",
    label: "synthetic test credential", scopes: ["read" as const], createdAt: time, expiresAt: null })));
  const handler = createSocialHandler(keys, {
    bind: id => ({ principalId: id, canWrite: true, roles: grants.find(grant => grant.id === id)!.roles }),
    backend: social, idempotency: new InMemoryIdempotencyStore(),
  }, createRateLimiter(time).consumeRoute, clock);
  let nextKey = 0;
  // In-process request object: no listener, socket or network.
  const write = async (id: string, path: string, body: unknown): Promise<string | undefined> => {
    const url = new URL(path, "http://synthetic.invalid"), match = matchRoute("POST", url.pathname);
    assert.ok(match);
    const headers = { authorization: ["Bearer " + token(id)], "idempotency-key": ["synthetic-write-" + ++nextKey] };
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST", headers: {}, headersDistinct: headers });
    const response = await handler(req as unknown as IncomingMessage, url, match, time, "synthetic-request");
    assert.equal(response.status, 200);
    return (response.body as { id?: string }).id;
  };
  const moderate = (reason: string) => write(staffId, "/social/moderation/actions",
    { target: { kind: "profile", id: viewerId }, action: "hide", ground: "spam", reason });
  const first = await moderate("First reason"), second = await moderate("Second reason");
  const appealed = await write(viewerId, `/social/moderation/${second}/appeal`, { reason: "Review request" });
  await write(staffId, `/social/moderation/${first}/reversal`, { reason: "Recorded reversal" });
  for (const id of [first, second, appealed]) assert.match(id ?? "", /^social-record-[0-9a-f]{64}$/);

  const pending = (await cases(binding)).social;
  assert.equal(pending.coverage, "observed");
  // Newest first, as before.
  assert.deepEqual(pending.value?.actions.map(entry => [entry.action.id, entry.state]), [[second, "active"], [first, "reversed"]]);
  assert.deepEqual(pending.value?.appeals.map(entry => [entry.state, entry.appeal.id, entry.appeal.actionId]),
    [["pending", appealed, second]]);

  await write(reviewerId, `/social/appeals/${appealed}/decision`, { outcome: "upheld", reason: "Recorded decision" });
  const decided = (await cases(binding)).social.value?.appeals[0];
  assert.equal(decided?.state === "decided" && decided.decision.reason, "Recorded decision");
  assert.equal(decided?.appeal.id, appealed);
});

test("near-miss moderation ids still fail the whole panel", async () => {
  const { binding } = fixture();
  const accepted = (await cases(socialCases(binding, [{ state: "active", action }], [{ state: "pending", appeal }]))).social;
  assert.equal(accepted.value?.actions[0]?.action.id, generated);
  assert.equal(accepted.value?.appeals[0]?.appeal.id, generated);
  assert.equal(accepted.value?.appeals[0]?.appeal.actionId, generated);

  const hex = "a".repeat(64);
  const nearMisses: readonly unknown[] = [
    "social-record-" + "a".repeat(40) + "0".repeat(23), // 63 characters
    "social-record-" + "a".repeat(65), "social-record-" + "A".repeat(64), "SOCIAL-RECORD-" + hex,
    "social-recorf-" + hex, "message-record-" + hex, "social-record" + hex, "x-" + generated, generated + "-x",
    generated + "\n", " " + generated, "social-record-" + "g".repeat(64), "social-record-0x" + hex, hex, "", 7, null, [generated],
  ];
  for (const id of nearMisses) {
    const label = JSON.stringify(id);
    for (const [actions, appeals] of [
      [[{ state: "active", action: { ...action, id } }], []],
      [[], [{ state: "pending", appeal: { ...appeal, id } }]],
      [[], [{ state: "pending", appeal: { ...appeal, actionId: id } }]],
      // A valid neighbour does not rescue the panel.
      [[{ state: "active", action }, { state: "active", action: { ...action, id } }], []],
    ]) {
      const { social } = await cases(socialCases(binding, actions!, appeals));
      assert.equal(social.state, "unavailable", label);
      assert.equal(social.value, null, label);
    }
  }
});

test("the generated id exception reaches no other field", async () => {
  const { binding, viewer } = fixture();
  const view = await ownProfile({ ...binding, preferences: { get: () => ({ muted: [generated], blocked: [] }) },
    observations: () => ({ reputation: { kind: "reputation", principalId: viewer.principalId, meaning: "community-participation-only-not-safety",
      observation: { state: "observed", evidenceReference: generated, participationReference: "synthetic-participation", observedAt: time } } }) });
  assert.equal(view.communityPreferences.state, "unavailable");
  assert.equal(view.reputation.state, "unavailable");
  const { discussion } = await hub(pages(binding, { chat: [{ ...chat, id: generated }] }));
  assert.equal(discussion.state, "unavailable");
});

test("an unsafe post is left out and coverage is truncated", async () => {
  const { binding, viewer, creator, post } = fixture();
  post(creator, "announcement", "First statement");
  post(viewer, "chat", "First message");
  const before = await hub(binding);
  assert.equal(before.announcements.coverage, "observed");
  assert.equal(before.discussion.coverage, "observed");

  post(creator, "announcement", "Leaked " + unsafe);
  post(actor(otherId), "chat", unsafe);
  // Any node may hold the refused text, not only the first.
  post(actor("synthetic-third"), "chat", "Look at **" + unsafe + "** now");
  post(actor("synthetic-fourth"), "chat", "Last message");
  const after = await hub(binding);
  assert.equal(after.announcements.state, "observed");
  assert.equal(after.announcements.coverage, "truncated");
  assert.deepEqual(after.announcements.value, before.announcements.value);
  assert.equal(after.discussion.coverage, "truncated");
  assert.deepEqual(after.discussion.value?.map(entry => entry.content),
    [[{ kind: "text", text: "Last message" }], [{ kind: "text", text: "First message" }]]);
  assert.equal(after.feed.state, "observed");
});

test("a page of only unsafe posts is never reported empty", async () => {
  const { binding } = fixture();
  assert.equal((await hub(pages(binding, {}))).state, "empty");
  const view = await hub(pages(binding, { chat: [{ ...chat, content: refusedContent }] }));
  assert.deepEqual(view.discussion.value, []);
  assert.equal(view.discussion.state, "observed");
  assert.equal(view.discussion.coverage, "truncated");
  assert.equal(view.state, "partial");
});

test("a next page still truncates coverage without any refusal", async () => {
  const { binding } = fixture();
  const page = pages(binding, { chat: [chat] });
  const { discussion } = await hub({ ...page, community: { ...page.community!,
    chat: () => ({ items: [chat], nextCursor: "synthetic-cursor" }) } });
  assert.equal(discussion.value?.length, 1);
  assert.equal(discussion.coverage, "truncated");
});

test("a foreign or malformed post fails its panel, unsafe or not", async () => {
  const { binding } = fixture();
  const valid = await hub(pages(binding, { chat: [chat], announcements: [announcement] }));
  assert.equal(valid.discussion.value?.length, 1);
  assert.equal(valid.announcements.value?.length, 1);

  const faults: readonly (readonly [string, object])[] = [
    ["project", { projectId: "synthetic-foreign" }], ["id", { id: "synthetic-plain" }], ["timestamp", { createdAt: -1 }],
    ["time just before the epoch", { createdAt: -0.5 }], ["time without a value", { createdAt: Number.NaN }],
    ["time past the safe range", { createdAt: 2 ** 53 }], ["time as text", { createdAt: String(time) }], ["unknown kind", { kind: "synthetic" }],
    ["origin", { attribution: { ...chat.attribution, origin: "synthetic" } }],
    ["statement", { attribution: { ...chat.attribution, statement: "synthetic" } }],
    ["content", { content: null }],
  ];
  for (const [label, fault] of faults) {
    for (const content of [chat.content, refusedContent]) {
      const view = await hub(pages(binding, {
        chat: [chat, { ...chat, content, ...fault }], announcements: [announcement, { ...announcement, content, ...fault }] }));
      assert.equal(view.discussion.state, "unavailable", label);
      assert.equal(view.announcements.state, "unavailable", label);
    }
  }
  for (const content of [chat.content, refusedContent]) {
    // A post in the wrong list, or with the wrong author role, is a scope failure too.
    const swapped = await hub(pages(binding, { chat: [{ ...announcement, content }], announcements: [{ ...chat, content }] }));
    assert.equal(swapped.discussion.state, "unavailable");
    assert.equal(swapped.announcements.state, "unavailable");
    const role = await hub(pages(binding, { chat: [chat], announcements: [{ ...announcement, content, authorRole: "synthetic" }] }));
    assert.equal(role.announcements.state, "unavailable");
    assert.equal(role.discussion.state, "observed", "the other panel is independent");
  }
  // A malformed node counts before or after a refused one.
  for (const bad of [{ kind: "text", text: 7 }, { kind: "image", text: "Alt" }, { kind: "image", text: unsafe }, { kind: "text" }, null]) {
    for (const content of [[...refusedContent, bad], [bad, ...refusedContent], [bad]]) {
      const { discussion } = await hub(pages(binding, { chat: [{ ...chat, content }] }));
      assert.equal(discussion.state, "unavailable", JSON.stringify(bad));
    }
  }
});

const event = { id: "community-event-" + "3".repeat(64), source: "bark", projectId: project, sequence: 3, recordedAt: time,
  kind: "community-visibility-changed", payload: { refresh: "project-posts" } };
/** One injected feed page beside an ordinary chat page. */
function feedOf(binding: R2SocialBinding, events: readonly unknown[]): R2SocialBinding {
  const page = pages(binding, { chat: [chat] });
  return { ...page, community: { ...page.community!, feed: () => ({ items: [...events] as CommunityEvent[] }) } };
}

test("records and snapshots timed within a second keep their panel, with the time floored", async () => {
  const { binding, viewer, profile } = fixture();
  profile();
  const late = time + 0.999, floored = String(time);
  const at = { ...binding, observedAt: time + 0.75 };
  const records = { ...pages(at, { chat: [{ ...chat, createdAt: late }], announcements: [{ ...announcement, createdAt: late }] }) };
  const view = await hub({ ...records, community: { ...records.community!, feed: () => ({ items: [{ ...event, recordedAt: late }] as CommunityEvent[] }) } });
  for (const fact of [view.discussion, view.announcements, view.feed]) assert.deepEqual([fact.state, fact.observedAt, fact.coverage], ["observed", floored, "observed"]);
  assert.deepEqual([view.discussion.value?.[0]?.createdAt, view.announcements.value?.[0]?.createdAt], [floored, floored]);
  assert.deepEqual([view.feed.value?.[0]?.recordedAt, view.feed.value?.[0]?.sequence], [floored, "3"]);

  const own = await ownProfile({ ...at, observations: () => ({ subscription: { kind: "subscription-status", principalId: viewer.principalId,
    observation: { state: "observed", status: "subscribed", evidenceReference: "synthetic-evidence", observedAt: late } } }) });
  for (const fact of [own.identity, own.communityPreferences, own.socialPreferences, own.subscription])
    assert.deepEqual([fact.state, fact.observedAt], ["observed", floored]);

  const { social } = await cases(socialCases(at, [{ state: "reversed", action: { ...action, createdAt: late }, reversal: { ...reversal, createdAt: late } }],
    [{ state: "decided", appeal: { ...appeal, createdAt: late }, decision: { ...decision, createdAt: late } }]));
  assert.deepEqual([social.state, social.observedAt], ["observed", floored]);
  const [moved] = social.value!.actions, [ruled] = social.value!.appeals;
  assert.ok(moved?.state === "reversed" && ruled?.state === "decided");
  assert.deepEqual([moved.action, moved.reversal, ruled.appeal, ruled.decision].map(entry => entry.createdAt), [floored, floored, floored, floored]);
});

test("a feed sequence is a counter, so a fraction fails the feed and is never rounded", async () => {
  const { binding } = fixture();
  for (const [sequence, shown] of [[1, "1"], [Number.MAX_SAFE_INTEGER, "9007199254740991"]] as const)
    assert.equal((await hub(feedOf(binding, [{ ...event, sequence }]))).feed.value?.[0]?.sequence, shown);
  for (const sequence of [2.7, 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "3", 3n, null, undefined]) {
    const view = await hub(feedOf(binding, [event, { ...event, sequence }]));
    assert.deepEqual([view.feed.state, view.feed.value], ["unavailable", null], String(sequence));
    assert.equal(view.discussion.state, "observed", "the other panel is independent");
  }
});

test("a snapshot without a usable time is unauthorized before any read", async () => {
  const { binding } = fixture();
  const deny = () => assert.fail("read without a snapshot time");
  const community = { announcements: deny, chat: deny, feed: deny, ownModeration: deny, ownAppeals: deny };
  for (const observedAt of [Number.NaN, Number.POSITIVE_INFINITY, -1, -0.5, 2 ** 53, String(time), BigInt(time), null, undefined])
    await assert.rejects(() => read({ ...binding, community, observedAt: observedAt as number }, hubPath), { code: "unauthorized" }, String(observedAt));
});

test("unsafe social moderation reasons are replaced and cases stay", async () => {
  const { binding, social, viewer, staff, reviewer, profile } = fixture();
  profile();
  const target = { kind: "profile" as const, id: viewerId };
  social.moderation.moderate(staff, { id: "synthetic-first", action: "remove", target, ground: "harassment", reason: unsafe });
  social.moderation.reverse(staff, "synthetic-reversal", "synthetic-first", unsafe);
  social.moderation.moderate(staff, { id: "synthetic-second", action: "hide", target, ground: "spam", reason: "Recorded reason" });
  social.moderation.appeal(viewer, "synthetic-appeal", "synthetic-second", unsafe);
  social.moderation.decide(reviewer, "synthetic-decision", "synthetic-appeal", "upheld", unsafe);
  const { state, coverage, value } = (await cases(binding)).social;
  assert.equal(state, "observed");
  // Nothing is left out, so the list stays complete.
  assert.equal(coverage, "observed");
  const createdAt = String(time), role = "bark-moderator", targetClass = "profile";
  assert.deepEqual(value, {
    actions: [
      { state: "active", action: { id: "synthetic-second", action: "hide", targetClass, role, ground: "spam", reason: "Recorded reason", createdAt } },
      { state: "reversed", action: { id: "synthetic-first", action: "remove", targetClass, role, ground: "harassment", reason: withheld, createdAt },
        reversal: { role, reason: withheld, createdAt } },
    ],
    appeals: [{ state: "decided", appeal: { id: "synthetic-appeal", actionId: "synthetic-second", reason: withheld, createdAt },
      decision: { outcome: "upheld", reason: withheld, createdAt } }],
  });
});

test("unsafe community moderation reasons are replaced and cases stay", async () => {
  const { binding, moderation, viewer, creator, post } = fixture();
  const own = post(viewer, "chat", "Own message");
  moderation.moderate(creator, { id: "synthetic-action", projectId: project, role: "creator", action: "hide",
    target: { kind: "post", postId: own.id }, ground: "spam", reason: unsafe });
  moderation.appeal(viewer, "synthetic-appeal", "synthetic-action", unsafe);
  const { coverage, value } = (await cases(binding)).community;
  assert.equal(coverage, "observed");
  assert.deepEqual(value?.actions.map(entry => [entry.action.id, entry.action.ground, entry.action.reason]),
    [["synthetic-action", "spam", withheld]]);
  assert.deepEqual(value?.appeals.map(entry => [entry.appeal.id, entry.appeal.reason]), [["synthetic-appeal", withheld]]);
});

test("a foreign or malformed case fails the panel, unsafe or not", async () => {
  const { binding } = fixture();
  const state = async (actions: readonly unknown[], appeals: readonly unknown[]) =>
    (await cases(socialCases(binding, actions, appeals))).social.state;
  for (const reason of ["Recorded reason", unsafe]) {
    const hidden = { ...action, reason }, back = { ...reversal, reason };
    const filed = { ...appeal, reason }, ruled = { ...decision, reason };
    assert.equal(await state([{ state: "reversed", action: hidden, reversal: back }],
      [{ state: "decided", appeal: filed, decision: ruled }]), "observed");
    for (const fault of [{ affectedId: otherId }, { role: "synthetic" }, { ground: "synthetic" }, { action: "synthetic" },
      { target: { kind: "synthetic" } }, { createdAt: -1 }, { reason: 7 }, { reason: undefined }])
      assert.equal(await state([{ state: "active", action: { ...hidden, ...fault } }], []), "unavailable", JSON.stringify(fault));
    for (const fault of [{ role: "synthetic" }, { createdAt: -0.5 }, { reason: null }])
      assert.equal(await state([{ state: "reversed", action: hidden, reversal: { ...back, ...fault } }], []), "unavailable", JSON.stringify(fault));
    for (const fault of [{ appellantId: otherId }, { createdAt: Number.NaN }, { reason: [reason] }])
      assert.equal(await state([], [{ state: "pending", appeal: { ...filed, ...fault } }]), "unavailable", JSON.stringify(fault));
    for (const fault of [{ outcome: "synthetic" }, { createdAt: -1 }, { reason: {} }])
      assert.equal(await state([], [{ state: "decided", appeal: filed, decision: { ...ruled, ...fault } }]), "unavailable", JSON.stringify(fault));
    assert.equal(await state([{ state: "synthetic", action: hidden }], []), "unavailable");
    assert.equal(await state([], [{ state: "synthetic", appeal: filed }]), "unavailable");
  }
});

test("an unsafe bio is replaced and the identity stays", async () => {
  const { binding, viewer, profile } = fixture();
  profile({ bio: "Hello **" + unsafe + "** and more" });
  const view = await ownProfile({ ...binding, observations: () => ({
    subscription: { kind: "subscription-status", principalId: viewer.principalId,
      observation: { state: "observed", status: "subscribed", evidenceReference: "synthetic-evidence", observedAt: time } },
  }) });
  assert.equal(view.identity.state, "observed");
  // The safe nodes beside the refused one go too.
  assert.deepEqual(view.identity.value,
    { handle: "syntheticviewer", displayName: "Synthetic Viewer", bio: [{ kind: "text", text: withheld }] });
  assert.equal(view.subscription.value?.status, "subscribed");
  profile({ bio: "Plain bio" });
  assert.deepEqual((await ownProfile(binding)).identity.value?.bio, [{ kind: "text", text: "Plain bio" }]);
  profile({ bio: "" });
  assert.deepEqual((await ownProfile(binding)).identity.value?.bio, []);
});

test("an unsafe name or malformed bio withholds the whole identity", async () => {
  const observations = () => assert.fail("observations read for a withheld identity");
  for (const input of [{ displayName: unsafe }, { handle: "e".repeat(32) }, { displayName: unsafe, bio: unsafe }]) {
    const { binding, profile } = fixture();
    profile(input);
    const { identity } = await ownProfile({ ...binding, observations });
    assert.equal(identity.state, "unavailable");
    assert.equal(identity.value, null);
  }
  const { binding, social, viewer, profile } = fixture();
  profile();
  const stored = social.service.profile(viewer, viewerId)!;
  for (const fault of [{ id: otherId }, { handle: 7 }, { displayName: null }, { bio: null }, { bio: [...refusedContent, { kind: "text", text: 7 }] },
    { bio: [...refusedContent, { kind: "image", text: "Alt" }] }]) {
    const { identity } = await ownProfile({ ...binding, observations, social: { moderation: social.moderation, service: {
      profile: () => ({ ...stored, ...fault }) as unknown as Profile, ownRelations: social.service.ownRelations.bind(social.service) } } });
    assert.equal(identity.state, "unavailable", JSON.stringify(fault));
  }
});

test("link syntax inside typed text is shown as text", async () => {
  const { binding, viewer, staff, social, post, profile } = fixture();
  post(viewer, "chat", "`[x](y)`");
  post(actor(otherId), "chat", "Array **a[0](1)** call");
  profile({ bio: "Use `[label](target)` here" });
  assert.deepEqual((await ownProfile(binding)).identity.value?.bio,
    [{ kind: "text", text: "Use " }, { kind: "code", text: "[label](target)" }, { kind: "text", text: " here" }]);
  // A hidden profile is hidden here too. Read the bio first.
  social.moderation.moderate(staff, { id: "synthetic-action", action: "hide", target: { kind: "profile", id: viewerId },
    ground: "prohibited-link", reason: "Removed [x](y) from the bio" });
  const { discussion } = await hub(binding);
  assert.equal(discussion.coverage, "observed");
  assert.deepEqual(discussion.value?.map(entry => entry.content), [
    [{ kind: "text", text: "Array " }, { kind: "strong", text: "a[0](1)" }, { kind: "text", text: " call" }],
    [{ kind: "code", text: "[x](y)" }],
  ]);
  assert.equal((await cases(binding)).social.value?.actions[0]?.action.reason, "Removed [x](y) from the bio");
  const nodes: readonly MarkupNode[] = [{ kind: "code", text: "[a](b) [c](d)" }, { kind: "link", text: "Label", href: "https://example.test/private" }];
  const mixed = await hub(pages(binding, { chat: [{ ...chat, content: nodes }] }));
  // The label stays; the address is never sent.
  assert.deepEqual(mixed.discussion.value?.[0]?.content, [{ kind: "code", text: "[a](b) [c](d)" }, { kind: "text", text: "Label" }]);
  assert.ok(!JSON.stringify(mixed).includes("example.test"));
  // Both checks still read the original text around link syntax.
  for (const refused of refusals) {
    const view = await hub(pages(binding, { chat: [chat, { ...chat, content: [{ kind: "code", text: "[x](" + refused + ")" }] }] }));
    assert.equal(view.discussion.value?.length, 1);
    assert.equal(view.discussion.coverage, "truncated");
  }
});

test("a refusal reveals neither text, length nor rule", async t => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map(name => t.mock.method(console, name, () => {}));
  const { binding, social, viewer, profile } = fixture();
  profile();
  const stored = social.service.profile(viewer, viewerId)!;
  const views = [];
  for (const refused of refusals) {
    const content = [{ kind: "text", text: refused }];
    const selected: R2SocialBinding = { ...pages(binding, { chat: [chat, { ...chat, content }], announcements: [{ ...announcement, content }] }),
      social: { service: { profile: () => ({ ...stored, bio: content }) as Profile, ownRelations: social.service.ownRelations.bind(social.service) },
        moderation: { ownActions: () => [{ state: "reversed", action: { ...action, reason: refused }, reversal: { ...reversal, reason: refused } }],
          ownAppeals: () => [{ state: "decided", appeal: { ...appeal, reason: refused }, decision: { ...decision, reason: refused } }] } } };
    views.push([await hub(selected), await ownProfile(selected), await cases(selected)]);
  }
  // Five different refusals, one identical answer.
  assert.equal(views.length, refusals.length);
  for (const view of views) assert.deepEqual(view, views[0]);
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});
