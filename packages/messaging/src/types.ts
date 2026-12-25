import type { AbuseAssessment, AbusePolicy, Appeal, CommunityIdentity, MarkupNode } from "@bark/community";
import type { Eligibility, RoomGate } from "./gates.js";

export type RoomInput = RoomGate & { readonly title: string };
export type Room = RoomInput & {
  readonly id: string;
  readonly ownerId: string;
  readonly createdAt: number;
};

export type MembershipState = "invited" | "active" | "left";
export interface Membership {
  readonly roomId: string;
  readonly principalId: string;
  readonly state: MembershipState;
  readonly updatedAt: number;
}

export type MessageScope = { readonly kind: "room" | "dm"; readonly id: string };
export type MessageState = "active" | "deleted" | "expired";
interface MessageBase {
  readonly id: string;
  readonly scope: MessageScope;
  readonly authorId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Immutable per-message deadline; editing does not extend retention. */
  readonly expiresAt: number;
  readonly revision: number;
}
export type Message = MessageBase & (
  | { readonly state: "active"; readonly content: readonly MarkupNode[] }
  | { readonly state: "deleted" | "expired"; readonly content?: never }
);

export interface Conversation {
  readonly id: string;
  readonly participants: readonly [string, string];
  readonly origin: "friends" | "request";
  readonly createdAt: number;
}

export type RequestState = "pending" | "accepted" | "declined" | "blocked";
export interface MessageRequest {
  readonly id: string;
  readonly senderId: string;
  readonly recipientId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly state: RequestState;
}

/** Metadata-only pull feed. A later transport would have to recheck access
 * before delivery; a cursor is a position, never an entitlement. */
export interface MessageEvent {
  readonly id: string;
  readonly messageId: string;
  readonly revision: number;
  readonly state: MessageState;
  readonly kind: "sent" | "edited" | "reverted" | "deleted" | "restored" | "expired";
  readonly at: number;
}

export interface MessagingPageOptions {
  readonly after?: string;
  readonly limit?: number;
}

export interface MessageTarget {
  readonly id: string;
  readonly authorId: string;
  readonly roomId: string | null;
  readonly roomOwnerId: string | null;
  readonly conversationId: string | null;
  readonly participantIds: readonly string[] | null;
  readonly revision: number;
}

/** Trusted composition only: never pass this metadata/review port to a caller
 * or expose it as a route independent from the reported-message flow. */
export interface MessageModerationPort {
  reportTarget(identity: CommunityIdentity, messageId: string): MessageTarget | null;
  lookupModerationTarget(messageId: string): MessageTarget | null;
  reportedMessage(messageId: string, revision: number): Message | null;
}

export type Relationship = "friends" | "others" | "blocked" | "unknown";

export interface MessagingOptions {
  readonly allowedHosts?: readonly string[];
  /** TODO(Q05): explicit local retention window, not an approved legal schedule. */
  readonly retentionSeconds: number;
  readonly windowSeconds: number;
  readonly accountMax: number;
  readonly roomMax: number;
  /** Strictly smaller than the account budget, for unsolicited requests. */
  readonly requestMax: number;
  /** Host-bound community relationship, not a supplied claim of friendship. */
  readonly relationship: (identity: CommunityIdentity, peerId: string) => Relationship;
  /** Optional per-request view of the same decisions as `relationship`, for
   * one reader and one synchronous list. It must never outlive the request
   * and must fail for every peer or for none: a list then stops checking
   * messages past its page. Requires `moderationSnapshot` with `moderation`. */
  readonly relationshipSnapshot?: (identity: CommunityIdentity) => (peerId: string) => Relationship;
  readonly eligibility: (room: Room, identity: CommunityIdentity, now: number) => Eligibility;
  readonly moderation?: (messageId: string) => boolean;
  /** Optional per-request view of the same moderation decisions as
   * `moderation`, read once for a whole list instead of once per message.
   * Requires `moderation` for single-message checks. */
  readonly moderationSnapshot?: () => (messageId: string) => boolean;
  /** Trusted synthetic-only room-abuse policy; never a client setting.
   * Missing account creation evidence is treated conservatively as unknown. */
  readonly abuse?: AbusePolicy;
  readonly accountCreatedAt?: (principalId: string) => number | null;
  /** Constructor-time trusted wiring; never part of the client service surface. */
  readonly captureModerationPort?: (port: MessageModerationPort) => void;
}

interface EventBase { readonly id: string; readonly at: number }
interface ActorEvent extends EventBase { readonly actorId: string }
interface AbuseWriteMetadata {
  readonly synthetic: true;
  readonly accountCreatedAt: number | null;
  readonly assessment: AbuseAssessment;
}

/** Trusted raw journal, not the message feed or a staff export. */
export type MessagingRecord =
  | (ActorEvent & { readonly kind: "room"; readonly room: Room })
  | (ActorEvent & { readonly kind: "membership"; readonly membership: Membership })
  | (ActorEvent & { readonly kind: "conversation"; readonly conversation: Conversation })
  | (ActorEvent & { readonly kind: "request"; readonly request: MessageRequest })
  | (ActorEvent & { readonly kind: "request-decision"; readonly request: MessageRequest; readonly conversation: Conversation | null })
  | (ActorEvent & { readonly kind: "sent" | "edited"; readonly message: Message; readonly original: string; readonly abuse?: AbuseWriteMetadata })
  | (ActorEvent & { readonly kind: "reverted"; readonly messageId: string; readonly targetRevision: number; readonly abuse?: AbuseWriteMetadata })
  | (ActorEvent & { readonly kind: "restored"; readonly messageId: string; readonly abuse?: AbuseWriteMetadata })
  | (ActorEvent & { readonly kind: "deleted"; readonly messageId: string })
  | (ActorEvent & { readonly kind: "abuse-throttled"; readonly roomId: string; readonly assessment: AbuseAssessment })
  | (ActorEvent & { readonly kind: "abuse-appeal"; readonly messageId: string; readonly appeal: Appeal })
  | (EventBase & { readonly kind: "expired"; readonly messageId: string });
