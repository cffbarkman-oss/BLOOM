import type { FixtureEvent } from "@bark/projection";

export type TrackingChain = "solana-localnet" | "solana-devnet";

export interface TrackedWallet {
  readonly synthetic: true;
  /** Opaque generation; deleting and re-adding creates a different ID. */
  readonly id: string;
  readonly address: string;
  readonly label: string;
  /** TODO(Q14): no sharing until identity and privacy policy are approved. */
  readonly visibility: "private";
  readonly createdAt: number;
}

export interface TrackWalletInput {
  readonly address: string;
  readonly label: string;
  readonly visibility?: "private";
}

export interface WalletActivity {
  readonly synthetic: true;
  readonly id: string;
  readonly category: "launch" | "trade" | "migration";
  readonly projectId: string;
  readonly address: string;
  /** Source block time, never notification delivery time. */
  readonly blockTime: number;
  readonly provenance: {
    readonly eventId: string;
    readonly source: string;
    readonly programId: string;
    readonly chain: TrackingChain;
    readonly commitment: "finalized";
    readonly slot: number;
    readonly observedAt: string;
  };
  readonly coverage: "observed";
}

export interface TrackingPageOptions {
  readonly limit?: number;
  readonly cursor?: string;
}

export interface TrackingPage {
  readonly synthetic: true;
  readonly items: readonly TrackedWallet[];
  readonly nextCursor?: string;
}

/** Why a record is withheld from every activity view.
 * - `conflicting-copies`: finalized copies of one occurrence state different facts.
 * - `conflicting-replay`: the occurrence was accepted before with different facts.
 * - `projection-conflict`: it contradicts another record's project, mint, launch, curve or pool
 *   identity. The projection quarantines such an event under the same name. */
export type WalletConflictReason = "conflicting-copies" | "conflicting-replay" | "projection-conflict";

/** One withheld record. It names the record only. The disputed facts stay out, and
 * so does any wallet that another copy names. */
export interface WalletActivityConflict {
  readonly synthetic: true;
  /** Canonical source event identifier: signature, source, kind and index. */
  readonly eventId: string;
  readonly kind: FixtureEvent["kind"];
  readonly reason: WalletConflictReason;
}

/** The withheld records of one refresh, for the host. It names no wallet and no user. */
export interface WalletTrackingRefresh {
  readonly synthetic: true;
  /** In event identifier order. */
  readonly conflicts: readonly WalletActivityConflict[];
  readonly conflictsTruncated: boolean;
}

/** How far a view can be relied on at the reader's own clock.
 * - `unknown`: nothing dates it, or its clocks disagree.
 * - `partial`: some of it is known to be missing or withheld.
 * - `stale`: nothing is known to be missing, but it is too old.
 * - `current`: none of these was found. It is never proof of complete coverage. */
export type WalletFreshnessLevel = "unknown" | "partial" | "stale" | "current";

export interface WalletActivityPage {
  readonly synthetic: true;
  readonly items: readonly WalletActivity[];
  readonly nextCursor?: string;
  /** Records withheld from this wallet's feed, on every page, in event identifier order. */
  readonly conflicts: readonly WalletActivityConflict[];
  readonly conflictsTruncated: boolean;
  /** The bounded source window is never complete wallet coverage. */
  readonly coverage: "partial" | "unknown";
  readonly window: { readonly from: number; readonly to: number } | null;
  readonly gaps: readonly { readonly from: number; readonly to: number; readonly status: "unknown" }[];
  readonly gapsTruncated: boolean;
  /** Even in observed slots, absent or unsupported actor evidence is unknown. */
  readonly attributionCoverage: "unknown";
}
