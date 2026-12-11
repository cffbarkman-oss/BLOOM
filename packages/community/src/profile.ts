/** Independent observations, not entitlements, computed scores or investment advice.
 * Producers of observed values must hold evidence. There is no inference from one
 * record type to another and no profile field in the authorization or feed inputs. */
type NoObservation = { readonly state: "unknown" | "unavailable" };
interface Evidence {
  readonly evidenceReference: string;
  readonly observedAt: number;
}

export interface Reputation {
  readonly kind: "reputation";
  readonly principalId: string;
  readonly meaning: "community-participation-only-not-safety";
  readonly observation: NoObservation | (Evidence & {
    readonly state: "observed";
    readonly participationReference: string;
  });
}

export interface VerifiedPerformance {
  readonly kind: "verified-performance";
  readonly principalId: string;
  /** A reference to independently evidenced performance, not a computation or
   * guarantee of returns. The community package does not verify performance. */
  readonly observation: NoObservation | (Evidence & {
    readonly state: "observed";
    readonly verification: "evidence-backed";
    readonly reportReference: string;
  });
}

export interface SubscriptionStatus {
  readonly kind: "subscription-status";
  readonly principalId: string;
  /** No permissions, ranking boosts, or payment handling. */
  readonly observation: NoObservation | (Evidence & {
    readonly state: "observed";
    readonly status: "subscribed" | "not-subscribed";
  });
}
