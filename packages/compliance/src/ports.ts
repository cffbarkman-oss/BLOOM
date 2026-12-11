import type {
  EligibilityContext, EligibilityDecision, EligibilityMatrix, PromotionRule, Ref, TermsVersion, UnixSeconds,
} from "./types.js";
import type { RetentionDecision, RetentionRule } from "./retention.js";

/** Read-only domain seams. No provider client, approval activation or effect adapter. */
export interface PolicyPort {
  current(deployment: "synthetic"): Promise<EligibilityMatrix | null>;
}

export interface EligibilityPort {
  evaluate(context: EligibilityContext, now: UnixSeconds): Promise<EligibilityDecision>;
}

export interface TermsPort {
  get(versionRef: Ref): Promise<TermsVersion | null>;
}

export interface PromotionPolicyPort {
  get(ruleRef: Ref): Promise<PromotionRule | null>;
}

export interface RetentionPolicyPort {
  get(ruleRef: Ref): Promise<RetentionRule | null>;
}

export interface RecordLifecyclePort {
  reviewRetention(recordRef: Ref, now: UnixSeconds): Promise<RetentionDecision>;
}
