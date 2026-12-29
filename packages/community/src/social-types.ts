import type { AbuseAssessment } from "./abuse.js";
import type { Appeal, MarkupNode, ModerationGround } from "./types.js";

/** A reviewer-recorded report label is neither verified misconduct nor a
 * safety verdict. Private case/reporter data never enters this projection. */
export interface SocialModerationLabel {
  readonly ground: ModerationGround;
  readonly status: "reported-not-verified";
}

export type Visibility = "public" | "followers" | "friends" | "private";

export interface PrivacySettings {
  readonly visibility: Visibility;
  readonly allowTranscription: boolean;
  readonly allowTranslation: boolean;
}

export interface ProfileInput {
  readonly handle: string;
  readonly displayName: string;
  readonly bio: string;
  readonly links?: readonly string[];
  readonly privacy?: Partial<PrivacySettings>;
}

export interface Profile {
  readonly id: string;
  readonly handle: string;
  readonly displayName: string;
  readonly bio: readonly MarkupNode[];
  readonly links: readonly string[];
  /** Processing opt-ins are private settings returned only to the owner. */
  readonly privacy: Pick<PrivacySettings, "visibility"> & Partial<Omit<PrivacySettings, "visibility">>;
  /** Viewer-eligible, explicitly shared associations, never proof of address control. */
  readonly wallets: readonly WalletAssociation[];
  readonly moderationLabels?: readonly SocialModerationLabel[];
}

export type ProfileData = Omit<Profile, "wallets" | "privacy" | "moderationLabels"> & { readonly privacy: PrivacySettings };

export interface WalletAssociation {
  readonly walletId: string;
  readonly association: "user-statement";
}

export interface Follow {
  readonly followerId: string;
  readonly targetId: string;
  readonly enabled: boolean;
  readonly updatedAt: number;
}

export type FriendshipAction = "request" | "accept" | "revoke";

export interface Friendship {
  readonly requesterId: string;
  readonly recipientId: string;
  readonly state: "pending" | "accepted" | "revoked";
  readonly updatedAt: number;
}

export type SocialLink = { readonly kind: "asset" | "project"; readonly id: string };

export interface SocialPostInput {
  readonly kind: "ruff" | "thesis";
  readonly text: string;
  readonly link: SocialLink;
  readonly evidenceReferences?: readonly string[];
  readonly visibility?: Visibility;
}

export interface SocialEditInput {
  readonly text: string;
  readonly visibility?: Visibility;
  readonly evidenceReferences?: readonly string[];
}

/** Social statements are not Bark opinions, performance evidence, scores, or entitlements.
 * Author-provided references are pointers, not verified facts. */
export interface Post {
  readonly id: string;
  readonly authorId: string;
  readonly kind: SocialPostInput["kind"];
  readonly link: SocialLink;
  readonly evidenceReferences: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly content: readonly MarkupNode[];
  readonly visibility: Visibility;
  readonly statement: "author-opinion" | "user-statement";
  readonly verification: { readonly state: "unknown" };
  readonly endorsement: "not-implied";
  readonly moderationLabels?: readonly SocialModerationLabel[];
}

export type SocialTarget = { readonly kind: "profile" | "post"; readonly id: string };
export interface SocialVisibility {
  isHidden(target: SocialTarget): boolean;
  /** Optional workspace-only visibility effects, independent of legacy hides. */
  isRemovedFromListings?(target: SocialTarget): boolean;
  isPostingRestricted?(principalId: string): boolean;
  labels?(target: SocialTarget): readonly ModerationGround[];
  /** Optional: the answers above from one read of the state behind them, for a
   * call that asks about many targets. A view must answer every question that
   * its port answers. Only isPostingRestricted may be missing: a write asks
   * that live. A view never sees a later change, so it ends with the call that
   * took it. */
  view?(): SocialVisibility;
}
export type SocialFeedKind = "home" | "profile" | "asset";

/** Raw append-only records exposed to trusted storage hosts, not public profile reads. */
export type SocialRecord = { readonly id: string; readonly at: number } & (
  | { readonly kind: "profile"; readonly profile: ProfileData; readonly originalBio: string }
  | { readonly kind: "wallet"; readonly ownerId: string; readonly walletId: string; readonly visible: boolean }
  | { readonly kind: "follow"; readonly follow: Follow }
  | { readonly kind: "friendship"; readonly actorId: string; readonly targetId: string; readonly action: FriendshipAction; readonly friendship: Friendship }
  | { readonly kind: "preference"; readonly ownerId: string; readonly targetId: string; readonly preference: "mute" | "block"; readonly enabled: boolean }
  | { readonly kind: "post"; readonly post: Post; readonly original: string; readonly abuse?: AbuseAssessment }
  | { readonly kind: "abuse-appeal"; readonly synthetic: true; readonly appeal: Appeal }
);
