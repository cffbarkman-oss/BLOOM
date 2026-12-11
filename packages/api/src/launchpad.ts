/** Launchpad-specific grants; legacy read/trade/admin keys imply none of these. */
export type LaunchpadScope = "launchpad:read" | "launchpad:draft" | "launchpad:consent" | "launchpad:claim";

export type LaunchpadMode = "paper" | "demo" | "live" | "event";
export const LAUNCHPAD_MODES = ["paper", "demo", "live", "event"] as const satisfies readonly LaunchpadMode[];

export interface LaunchpadRoutePolicy {
  readonly launchpadScope: LaunchpadScope;
  readonly idempotencyRequired?: true;
}

/** Coverage qualifies a source observation; it is never a risk or safety assertion. */
export type LaunchpadCoverage = "unknown" | "observed" | "partial" | "truncated";
export type LaunchpadEvidence<T> =
  | {
      readonly state: "unknown";
      readonly value: null;
      readonly source: null;
      readonly observedAt: null;
      readonly coverage: "unknown";
    }
  | {
      readonly state: "unavailable";
      readonly value: null;
      readonly source: string | null;
      readonly observedAt: string | null;
      readonly coverage: "unknown";
    }
  | {
      readonly state: "observed";
      readonly value: T;
      readonly source: string;
      readonly observedAt: string;
      readonly coverage: LaunchpadCoverage;
    };

export type LaunchpadAsset =
  | { readonly kind: "projectToken"; readonly projectId: string; readonly chain: string; readonly decimals: number }
  | { readonly kind: "chainAsset"; readonly assetId: string; readonly chain: string; readonly decimals: number };

/** Integer base units as a decimal string (never a JSON number or display amount). */
export interface LaunchpadAmount {
  readonly asset: LaunchpadAsset;
  readonly units: string;
}


export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

/** Draft configuration request only; no evidence, account, or authority supplied by the caller. */
export interface LaunchpadDraftRequest {
  readonly identity: { readonly name: string; readonly symbol: string; readonly description: string };
  readonly chain: string;
  readonly templateVersion: string;
  readonly path: "curve" | "directPool";
  readonly fixedSupply: { readonly units: string; readonly decimals: number };
}
