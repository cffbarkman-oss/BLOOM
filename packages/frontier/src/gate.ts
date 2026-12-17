import type { FrontierQuestion, OwnerQuestionN } from "./index.js";

/** A recorded owner answer, not an implementation, review or release verdict.
 * `fenceRelease` is always `false`: recording an answer releases no fence. A release is a
 * separate owner step (a dated decision, the named gate review and a reviewed call-site change). */
export type OwnerDecision =
  | {
      readonly question: FrontierQuestion | OwnerQuestionN;
      readonly status: "unanswered";
      readonly source: null;
      readonly answeredOn: null;
      readonly fenceRelease: false;
      /** Why the question stays unanswered, for example an answer under review. */
      readonly note?: string;
    }
  | {
      readonly question: FrontierQuestion | OwnerQuestionN;
      readonly status: "answered";
      /** The dated owner rows (file, section and row numbers) that give this answer. */
      readonly source: string;
      /** Calendar date (Europe/Stockholm) of the latest dated owner row that changed the answer. */
      readonly answeredOn: string;
      /** Required for a registered answer at a fence; legacy status-only records may omit it. */
      readonly decisionId?: string;
      readonly fenceRelease: false;
      /** Open parts of a partial answer, or other context. Never an approval. */
      readonly note?: string;
    };

/** The recorded decision metadata consumed at frontier seams. Not an authorization. */
export interface FrontierGate {
  readonly decisions: readonly OwnerDecision[];
}

/** Reports only whether an answer is recorded, not whether its contents are approved. */
export function isAnswered(decision: OwnerDecision): decision is Extract<OwnerDecision, { status: "answered" }> {
  return decision.status === "answered";
}
