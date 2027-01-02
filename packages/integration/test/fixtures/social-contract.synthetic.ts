/** Synthetic local-only social/messaging read fixtures. No endpoint calls, keys for a
 * live service, network, or claimed production data. */
import { hashKey, KeyStore, type ApiKey } from "@bark/auth";
import { SocialBackend, type CommunityIdentity, type RoleGrant } from "@bark/community";
import { MessagingBackend, type MessageScope } from "@bark/messaging";
import { InMemoryIdempotencyStore, type SocialOptions, type SocialPrincipalBinding } from "@bark/server";

interface SocialReadCase {
  readonly path: string;
  readonly params?: Record<string, string>;
  readonly query?: Record<string, number | string>;
  readonly token: string;
}

export function socialFixture(clock: () => number = () => 1_700_000_000): {
  synthetic: true;
  social: SocialOptions;
  keys: KeyStore;
  cases: SocialReadCase[];
} {
  const makeIdentity = (name: string, roles: readonly RoleGrant[] = []): CommunityIdentity => ({
    principalId: "synthetic-" + name,
    credential: { id: "synthetic-contract-credential-" + name, scopes: ["read"] },
    roles, chatProjects: [],
  });
  const owner = makeIdentity("owner");
  const member = makeIdentity("member");
  const stranger = makeIdentity("stranger");
  const moderator = makeIdentity("moderator", [{ role: "bark-moderator" }]);
  const reviewer = makeIdentity("reviewer", [{ role: "independent-reviewer" }]);
  const identities = [owner, member, stranger, moderator, reviewer];
  const token = (actor: CommunityIdentity) => "bk_synthetic-contract-fixture-" + actor.principalId;
  const records: ApiKey[] = identities.map(actor => ({
    id: actor.credential.id, hash: hashKey(token(actor)), prefix: "synthetic",
    scopes: ["read"], label: "synthetic contract fixture", createdAt: clock(), expiresAt: null,
  }));
  const binding = new Map(identities.map(actor => [actor.credential.id, {
    principalId: actor.principalId, canWrite: false, roles: actor.roles,
  } satisfies SocialPrincipalBinding]));
  const reviewers = { isAssigned: (principalId: string) => principalId === reviewer.principalId };
  const backend = SocialBackend.memory(clock, { reviewers, workspace: { synthetic: true, slaSeconds: { low: 120, medium: 60, high: 30 }, reviewers } });
  const messaging = MessagingBackend.memory(backend, clock, {
    retentionSeconds: 300, windowSeconds: 60, accountMax: 15, roomMax: 10, requestMax: 3, inviteMax: 15,
    holderFreshnessSeconds: 10, subscriptionFreshnessSeconds: 10, reviewers,
  });

  // Seed the trusted domain directly; the read-only client need never expose
  // social authoring or moderation methods to exercise the successful reads.
  for (const actor of [owner, member, stranger]) {
    backend.service.upsertProfile(actor, {
      handle: actor.principalId.replace("-", "_"), displayName: "Synthetic user", bio: "Synthetic profile",
      privacy: { visibility: "public" },
    });
  }
  backend.service.setWallet(owner, "synthetic-display-wallet-association", true);
  backend.service.follow(member, owner.principalId, true);
  backend.service.friendship(owner, member.principalId, "request");
  backend.service.friendship(member, owner.principalId, "accept");
  const assetId = "synthetic-contract-asset";
  const publish = (text: string) => backend.service.publish(owner, {
    kind: "thesis", text, link: { kind: "asset", id: assetId }, visibility: "public",
    evidenceReferences: ["synthetic-evidence"],
  });
  const visible = publish("Synthetic visible post");
  backend.service.edit(owner, visible.id, { text: "Synthetic revised post" });
  backend.consent.set(owner, visible.id, true);
  publish("Another synthetic visible post");
  const hidden = publish("Synthetic moderated post");
  backend.moderation.moderate(moderator, {
    id: "synthetic-social-action", target: { kind: "post", id: hidden.id },
    action: "hide", ground: "spam", reason: "Synthetic moderation reason",
  });
  const socialAppeal = backend.moderation.appeal(owner, "synthetic-social-appeal",
    "synthetic-social-action", "Synthetic appeal reason");

  const room = messaging.service.createRoom(owner, { kind: "group", title: "Synthetic group" }, "synthetic-room");
  messaging.service.setMembership(owner, room.id, member.principalId, true);
  messaging.service.setMembership(member, room.id, member.principalId, true);
  const conversation = messaging.service.openConversation(owner, member.principalId, "synthetic-conversation");
  messaging.service.request(owner, stranger.principalId, "synthetic-message-request");

  function seedMessages(scope: MessageScope) {
    messaging.service.send(owner, scope, "Synthetic visible note", "synthetic-visible-" + scope.kind);
    messaging.service.send(member, scope, "Another synthetic visible note", "synthetic-peer-" + scope.kind);
    const reported = messaging.service.send(owner, scope, "Synthetic reported note", "synthetic-reported-" + scope.kind);
    const report = messaging.moderation.report(member, "synthetic-report-" + scope.kind, reported.id,
      "spam", "Synthetic report reason", scope.kind);
    const action = messaging.moderation.moderate(moderator, "synthetic-action-" + scope.kind, reported.id,
      "spam", "Synthetic moderation reason", report.id, "hide", scope.kind);
    const appeal = messaging.moderation.appeal(owner, "synthetic-appeal-" + scope.kind, action.id,
      "Synthetic appeal reason", scope.kind);
    return { report, appeal };
  }
  const roomCase = seedMessages({ kind: "room", id: room.id });
  const dmCase = seedMessages({ kind: "dm", id: conversation.id });

  const cases: SocialReadCase[] = [];
  const get = (path: string, actor: CommunityIdentity, params?: Record<string, string>,
    query?: Record<string, string | number>) => cases.push({
      path, token: token(actor),
      ...(params === undefined ? {} : { params }),
      ...(query === undefined ? {} : { query }),
    });
  get("/social/profiles/:principalId", member, { principalId: owner.principalId });
  get("/social/relations", member);
  get("/social/posts/:postId", member, { postId: visible.id });
  get("/social/posts/:postId/history", owner, { postId: visible.id });
  get("/social/feed/home", member, undefined, { limit: 1 });
  get("/social/feed/profile/:principalId", member, { principalId: owner.principalId });
  get("/social/feed/asset/:assetId", member, { assetId });
  get("/social/posts/:postId/consents", owner, { postId: visible.id });
  get("/social/moderation", owner);
  get("/social/appeals", owner);
  get("/social/appeals/:appealId", reviewer, { appealId: socialAppeal.id });

  const roomParams = { roomId: room.id }, dmParams = { conversationId: conversation.id };
  get("/social/rooms/list", owner);
  get("/social/rooms/:roomId", member, roomParams);
  get("/social/rooms/:roomId/eligibility", member, roomParams);
  get("/social/rooms/:roomId/memberships", owner, roomParams);
  get("/social/rooms/:roomId/messages", member, roomParams, { limit: 1 });
  get("/social/rooms/:roomId/events", member, roomParams);
  get("/social/dm/conversations", member);
  get("/social/dm/conversations/:conversationId/messages", member, dmParams, { limit: 1 });
  get("/social/dm/conversations/:conversationId/events", member, dmParams);
  get("/social/dm/requests", owner);
  for (const [prefix, data] of [["/social/rooms", roomCase], ["/social/dm", dmCase]] as const) {
    get(prefix + "/reports/:reportId", moderator, { reportId: data.report.id });
    get(prefix + "/moderation", owner);
    get(prefix + "/appeals", owner);
    get(prefix + "/appeals/:appealId", reviewer, { appealId: data.appeal.id });
  }
  return {
    synthetic: true,
    social: { backend, messaging, bind: id => binding.get(id) ?? null, idempotency: new InMemoryIdempotencyStore() },
    keys: new KeyStore(records),
    cases,
  };
}
