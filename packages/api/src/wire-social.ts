import { array, bool, choices, int, literal, nonnegative, nullable, obj, page,
  pagination, ref, str, union, type WireRoute, type WireSchema } from "./wire-schema.js";

const visibility = choices("public", "followers", "friends", "private");
const postKind = choices("ruff", "thesis");
const actionKind = choices("hide", "remove");
const ground = choices("spam", "harassment", "threatening-content", "prohibited-link",
  "impersonation-report", "scam-report");
const moderationLabels = array(obj({ ground, status: literal("reported-not-verified") }));
const outcome = choices("upheld", "overturned");
const markup = ref("SocialMarkup");
const link = obj({ kind: choices("asset", "project"), id: str });
const target = obj({ kind: choices("profile", "post"), id: str });
const privacy = obj({ visibility, allowTranscription: bool, allowTranslation: bool },
  ["allowTranscription", "allowTranslation"]);
const post = ref("SocialPost");
const scope = obj({ kind: choices("room", "dm"), id: str });
const messageState = choices("active", "deleted", "expired");
const revision = { ...int, minimum: 1 };
const roomInput = (fields: Record<string, WireSchema>) => union(
  obj({ ...fields, kind: literal("group") }),
  obj({ ...fields, kind: choices("project", "tier-gated"), projectId: str }),
  obj({ ...fields, kind: literal("holder-gated"), projectId: str, assetId: str }),
);
const messageBase = {
  id: str, scope, authorId: str, createdAt: nonnegative, updatedAt: nonnegative,
  expiresAt: nonnegative, revision,
};
const moderationBase = {
  id: str, actorId: str, affectedId: str, action: actionKind, ground,
  reason: str, createdAt: nonnegative,
};
const appeal = ref("SocialAppeal");
const socialAction = ref("SocialModerationAction");
const messageAction = ref("MessageModerationAction");
const actionState = (action: WireSchema, role: WireSchema) => union(
  obj({ state: literal("active"), action }),
  obj({ state: literal("reversed"), action,
    reversal: obj({ actorId: str, role, reason: str, createdAt: nonnegative }) }),
);

export const socialSchemas: Record<string, WireSchema> = {
  SocialMarkup: union(
    obj({ kind: choices("text", "strong", "emphasis", "code"), text: str }),
    obj({ kind: literal("link"), text: str, href: str }),
  ),
  SocialProfile: obj({ id: str, handle: str, displayName: str, bio: array(markup),
    links: array(str), privacy, wallets: array(obj({ walletId: str, association: literal("user-statement") })),
    moderationLabels }, ["moderationLabels"]),
  SocialRelations: obj({
    following: array(obj({ followerId: str, targetId: str, enabled: bool, updatedAt: nonnegative })),
    friendships: array(obj({ requesterId: str, recipientId: str,
      state: choices("pending", "accepted", "revoked"), updatedAt: nonnegative })),
    muted: array(str), blocked: array(str),
  }),
  SocialPost: obj({
    id: str, authorId: str, kind: postKind, link, evidenceReferences: array(str),
    createdAt: nonnegative, updatedAt: nonnegative, revision, content: array(markup), visibility,
    statement: choices("author-opinion", "user-statement"), verification: obj({ state: literal("unknown") }),
    endorsement: literal("not-implied"), moderationLabels,
  }, ["moderationLabels"]),
  SocialPostPage: page(post),
  SocialPostConsent: obj({ id: str, purpose: literal("promotional-reuse"), postId: str,
    authorId: str, postRevision: revision, sequence: revision, granted: bool, createdAt: nonnegative }),
  SocialPostConsents: obj({ current: nullable(ref("SocialPostConsent")), history: array(ref("SocialPostConsent")) }),
  SocialAppeal: obj({ id: str, actionId: str, appellantId: str, reason: str, createdAt: nonnegative }),
  SocialAppealRecord: union(
    obj({ state: literal("pending"), appeal }),
    obj({ state: literal("decided"), appeal,
      decision: obj({ reviewerId: str, outcome, reason: str, createdAt: nonnegative }) }),
  ),
  SocialModerationAction: obj({ ...moderationBase, target, role: literal("bark-moderator") }),
  SocialModerationState: actionState(socialAction, literal("bark-moderator")),
  SocialAppealCase: obj({ appeal, action: socialAction }),
  Room: roomInput({ id: str, ownerId: str, createdAt: nonnegative, title: str }),
  RoomMembership: obj({ roomId: str, principalId: str, state: choices("invited", "active", "left"),
    updatedAt: nonnegative }),
  RoomEligibility: union(
    obj({ eligible: literal(true), reason: literal("eligible") }),
    obj({ eligible: literal(false), reason: choices("project-grant-required", "eligibility-unknown", "unavailable",
      "not-holder", "not-subscribed") }),
  ),
  MessageConversation: obj({ id: str, participants: { ...array(str), description: "The two conversation participants." },
    origin: choices("friends", "request"), createdAt: nonnegative }),
  MessageRequest: obj({ id: str, senderId: str, recipientId: str, createdAt: nonnegative,
    updatedAt: nonnegative, state: choices("pending", "accepted", "declined", "blocked") }),
  Message: union(
    obj({ ...messageBase, state: literal("active"), content: array(markup) }),
    obj({ ...messageBase, state: choices("deleted", "expired") }),
  ),
  MessageEvent: obj({ id: str, messageId: str, revision, state: messageState,
    kind: choices("sent", "edited", "reverted", "deleted", "restored", "expired"), at: nonnegative }),
  MessagePage: page(ref("Message")),
  MessageEventPage: page(ref("MessageEvent")),
  MessageReport: obj({ id: str, messageId: str, revision, reporterId: str, ground, reason: str, createdAt: nonnegative }),
  MessageReportReview: obj({ report: ref("MessageReport"), message: nullable(ref("Message")) }),
  MessageModerationAction: obj({ ...moderationBase, messageId: str, revision, scope,
    role: choices("creator", "bark-moderator"), reportId: nullable(str) }),
  MessageModerationState: actionState(messageAction, choices("creator", "bark-moderator")),
  MessageAppealCase: obj({ appeal, action: messageAction }),
  SocialAcknowledgement: obj({ recorded: literal(true) }),
  SocialAcknowledgementWithId: obj({ recorded: literal(true), id: str }),
};

const read = (name: string): WireRoute => ({ response: ref(name) });
const list = (name: string): WireRoute => ({ response: array(ref(name)) });
const paged = (name: string): WireRoute => ({ response: ref(name), query: pagination });
const write = (body: WireSchema, id = false): WireRoute => ({
  body, response: ref(id ? "SocialAcknowledgementWithId" : "SocialAcknowledgement"),
});
const edit = obj({ text: str, evidenceReferences: array(str), visibility }, ["evidenceReferences", "visibility"]);
const reason = obj({ reason: str });
const decision = obj({ outcome, reason: str });
const text = obj({ text: str });
const messageEdit = union(text, obj({ restoreRevision: revision }));
const messageDeletion = obj({ deleted: bool });
const peer = obj({ peerId: str });

export const socialWire: Record<string, WireRoute> = {
  "/social/profiles/:principalId": read("SocialProfile"),
  "/social/profile": write(obj({
    handle: str, displayName: str, bio: str, links: array(str),
    privacy: obj({ visibility, allowTranscription: bool, allowTranslation: bool },
      ["visibility", "allowTranscription", "allowTranslation"]),
  }, ["links", "privacy"])),
  "/social/profile/wallet": write(obj({ walletId: str, visible: bool })),
  "/social/relations": read("SocialRelations"),
  "/social/follows/:principalId": write(obj({ enabled: bool })),
  "/social/friendships/:principalId": write(obj({ action: choices("request", "accept", "revoke") })),
  "/social/preferences/:principalId": write(obj({ kind: choices("mute", "block"), enabled: bool })),
  "/social/posts": write(obj({ kind: postKind, text: str, link, evidenceReferences: array(str), visibility },
    ["evidenceReferences", "visibility"]), true),
  "/social/posts/:postId": read("SocialPost"),
  "/social/posts/:postId/edit": write(edit),
  "/social/posts/:postId/history": list("SocialPost"),
  "/social/feed/home": paged("SocialPostPage"),
  "/social/feed/profile/:principalId": paged("SocialPostPage"),
  "/social/feed/asset/:assetId": paged("SocialPostPage"),
  "/social/posts/:postId/consent": write(obj({ granted: bool })),
  "/social/posts/:postId/consents": read("SocialPostConsents"),
  "/social/moderation/actions": write(obj({ target, action: actionKind, ground, reason: str }), true),
  "/social/moderation": list("SocialModerationState"),
  "/social/moderation/:actionId/reversal": write(reason),
  "/social/moderation/:actionId/appeal": write(reason, true),
  "/social/appeals": list("SocialAppealRecord"),
  "/social/appeals/:appealId": read("SocialAppealCase"),
  "/social/appeals/:appealId/decision": write(decision),
  "/social/rooms/create": write(roomInput({ title: str }), true),
  "/social/rooms/list": list("Room"),
  "/social/rooms/:roomId": read("Room"),
  "/social/rooms/:roomId/eligibility": read("RoomEligibility"),
  "/social/rooms/:roomId/memberships": list("RoomMembership"),
  "/social/rooms/:roomId/memberships/:principalId": write(obj({ active: bool })),
  "/social/rooms/:roomId/messages": paged("MessagePage"),
  "/social/rooms/:roomId/messages/send": write(text, true),
  "/social/rooms/:roomId/messages/:messageId/edit": write(messageEdit),
  "/social/rooms/:roomId/messages/:messageId/deletion": write(messageDeletion),
  "/social/rooms/:roomId/events": paged("MessageEventPage"),
  "/social/dm/conversations": list("MessageConversation"),
  "/social/dm/conversations/open": write(peer, true),
  "/social/dm/conversations/:conversationId/messages": paged("MessagePage"),
  "/social/dm/conversations/:conversationId/messages/send": write(text, true),
  "/social/dm/conversations/:conversationId/messages/:messageId/edit": write(messageEdit),
  "/social/dm/conversations/:conversationId/messages/:messageId/deletion": write(messageDeletion),
  "/social/dm/conversations/:conversationId/events": paged("MessageEventPage"),
  "/social/dm/requests": list("MessageRequest"),
  "/social/dm/requests/send": write(peer, true),
  "/social/dm/requests/:requestId/decision": write(obj({ decision: choices("accepted", "declined", "blocked") })),
};

for (const prefix of ["/social/rooms", "/social/dm"]) {
  socialWire[prefix + "/reports/send"] = write(obj({ messageId: str, ground, reason: str }), true);
  socialWire[prefix + "/reports/:reportId"] = read("MessageReportReview");
  socialWire[prefix + "/moderation/actions"] = write(obj({
    messageId: str, ground, reason: str, action: actionKind, reportId: str,
  }, ["reportId"]), true);
  socialWire[prefix + "/moderation"] = list("MessageModerationState");
  socialWire[prefix + "/moderation/:actionId/reversal"] = write(reason);
  socialWire[prefix + "/moderation/:actionId/appeal"] = write(reason, true);
  socialWire[prefix + "/appeals"] = list("SocialAppealRecord");
  socialWire[prefix + "/appeals/:appealId"] = read("MessageAppealCase");
  socialWire[prefix + "/appeals/:appealId/decision"] = write(decision);
}
