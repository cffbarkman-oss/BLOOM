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

/** What one reader can see in one channel at `observedAt`. Only active messages
 * count. A message that is withdrawn, expired, held, hidden or by a blocked
 * author is left out, and nothing here says that it was. A channel that the
 * reader may not read has no counts. It looks exactly like one that does not
 * exist. */
export type ConversationSummary = { readonly scope: MessageScope; readonly observedAt: number } & (
  | {
    readonly readable: true;
    readonly visible: number;
    /** Visible messages by other people after the supplied read cursor. Null
     * is unknown: no cursor came, or it names no message of this channel. */
    readonly unread: number | null;
    /** Creation time of the newest visible message. Null if there is none. */
    readonly latestVisibleAt: number | null;
    /** The cursor to supply once the reader has read all that is counted here.
     * The caller keeps it. It is never behind the supplied one, and like every
     * cursor of the `messages` list it is a position, never an entitlement.
     * Null if nothing is visible and no known position was supplied. */
    readonly readCursor: string | null;
  }
  | { readonly readable: false; readonly visible: null; readonly unread: null; readonly latestVisibleAt: null; readonly readCursor: null }
);

export interface ChannelDigestWindow {
  /** First second of the window, by message creation. */
  readonly from: number;
  /** The second at which the window ends. It is not part of the window. */
  readonly to: number;
  /** Most authors to list, from 1 to 200. The default is 50. */
  readonly limit?: number;
}
export interface ChannelDigestAuthor {
  readonly authorId: string;
  readonly messages: number;
  readonly firstAt: number;
  readonly latestAt: number;
  readonly latestMessageId: string;
}
/** Who wrote how much in one channel, as one reader sees it at `observedAt`.
 * It counts the same messages as `ConversationSummary` and carries no text. */
export interface ChannelDigest {
  readonly scope: MessageScope;
  readonly from: number;
  readonly to: number;
  readonly observedAt: number;
  /** True if the window also covers seconds that this digest cannot speak for.
   * Either it has not ended yet, or it starts so early that the present
   * retention setting has already expired its first messages. */
  readonly partial: boolean;
  /** All visible messages and authors in the window, even those that are not listed. */
  readonly messageCount: number;
  readonly authorCount: number;
  /** Most messages first, then the latest writer, then by author id. */
  readonly authors: readonly ChannelDigestAuthor[];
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

export interface MessagingOptions {
  readonly allowedHosts?: readonly string[];
  /** TODO(Q05): explicit local retention window, not an approved legal schedule. */
  readonly retentionSeconds: number;
  readonly windowSeconds: number;
  readonly accountMax: number;
  readonly roomMax: number;
  /** Strictly smaller than the account budget, for unsolicited requests. */
  readonly requestMax: number;
  /** Most room invites that one person may send in the window, over all their
   * rooms. A new invite after the person left counts again. Separate from the
   * account budget, and there is no default. */
  readonly inviteMax: number;
  /** Host-bound community relationship, not a supplied claim of friendship. */
  readonly relationship: (identity: CommunityIdentity, peerId: string) => "friends" | "others" | "blocked" | "unknown";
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
