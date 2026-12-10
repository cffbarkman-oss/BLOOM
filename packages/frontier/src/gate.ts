import type { FrontierQuestion, OwnerQuestionN } from "./index.js";

/** A recorded owner answer, not an implementation, review or release verdict. */
export type OwnerDecision =
  | {
      readonly question: FrontierQuestion | OwnerQuestionN;
      readonly status: "unanswered";
      readonly source: null;
      readonly date: null;
    }
  | {
      readonly question: FrontierQuestion | OwnerQuestionN;
      readonly status: "answered";
      readonly source: string;
      readonly date: string;
      /** Required for a registered answer at a fence; legacy status-only records may omit it. */
      readonly decisionId?: string;
    };

/** The recorded decision metadata consumed at frontier seams. Not an authorization. */
export interface FrontierGate {
  readonly decisions: readonly OwnerDecision[];
}

/** Reports only whether an answer is recorded, not whether its contents are approved. */
export function isAnswered(decision: OwnerDecision): decision is Extract<OwnerDecision, { status: "answered" }> {
  return decision.status === "answered";
}
