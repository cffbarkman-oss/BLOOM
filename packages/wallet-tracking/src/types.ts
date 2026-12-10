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

export interface WalletActivityPage {
  readonly synthetic: true;
  readonly items: readonly WalletActivity[];
  readonly nextCursor?: string;
  /** The bounded source window is never complete wallet coverage. */
  readonly coverage: "partial" | "unknown";
  readonly window: { readonly from: number; readonly to: number } | null;
  readonly gaps: readonly { readonly from: number; readonly to: number; readonly status: "unknown" }[];
  readonly gapsTruncated: boolean;
  /** Even in observed slots, absent or unsupported actor evidence is unknown. */
  readonly attributionCoverage: "unknown";
}
