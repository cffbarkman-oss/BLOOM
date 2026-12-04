import type { FrontierQuestion } from "./index.js";

/** A recorded owner answer, not an implementation, review or release verdict. */
export type OwnerDecision =
  | {
      readonly question: FrontierQuestion;
      readonly status: "unanswered";
      readonly source: null;
      readonly date: null;
    }
  | {
      readonly question: FrontierQuestion;
      readonly status: "answered";
      readonly source: string;
      readonly date: string;
    };

/** The decision record consumed at frontier seams. No gate evaluation is provided. */
export interface FrontierGate {
  readonly decisions: readonly OwnerDecision[];
}

/** Reports only whether an answer is recorded, not whether its contents are approved. */
export function isAnswered(decision: OwnerDecision): decision is Extract<OwnerDecision, { status: "answered" }> {
  return decision.status === "answered";
}
