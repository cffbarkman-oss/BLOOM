/** Stable item IDs from FRONTIER-WORK (wave 2). These are boundaries, not permissions. */
export type FrontierItem = `F${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17}`;

export type FrontierQuestion = `Q${"01" | "02" | "03" | "04" | "05" | "06" | "07" | "08" | "09" | "10" | "11" | "12" | "13" | "14" | "15" | "16" | "17"}`;
/** Additional owner questions from the round-2/3 review, not assumptions.
 * Keep the existing Q-only type stable for the pinned frontier assumption seam. */
export type OwnerQuestionN = `N${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

// Primary blocking questions, where assigned. F15 has site-specific questions;
// F13/F16/F17 have no single assigned Q-number. Do not invent one.
const questions: Readonly<Partial<Record<FrontierItem, FrontierQuestion>>> = {
  F1: "Q01", F2: "Q01", F3: "Q03", F4: "Q01", F5: "Q03",
  F6: "Q01", F7: "Q01", F8: "Q01", F9: "Q02", F10: "Q01",
  F11: "Q04", F12: "Q13", F14: "Q05",
};

function marker(item: FrontierItem): string {
  return `TODO(${"frontier"}: ${item})`;
}

/** A deliberately unimplemented boundary; never an authorization or a result. */
export class FrontierPendingError extends Error {
  // Preserve the historical diagnostic name as well as the six legacy export aliases.
  override readonly name = "NotImplementedError";

  constructor(item: FrontierItem, site: string, question?: FrontierQuestion | OwnerQuestionN);
  constructor(item: undefined, site: string, question: FrontierQuestion | OwnerQuestionN, decisionReason: string);
  constructor(
    readonly item: FrontierItem | undefined,
    readonly site: string,
    readonly question: FrontierQuestion | OwnerQuestionN | undefined = item === undefined ? undefined : questions[item],
    decisionReason?: string,
  ) {
    // A question-only fence may span multiple F-items or have no assigned item.
    // Preserve existing stub messages exactly; do not invent an F-item mapping.
    super(item === undefined ? `Owner decision ${question} pending: ${decisionReason}` : marker(item));
  }
}

/** Only the shared error identity qualifies, not a matching string or error name. */
export function isFrontierPending(error: unknown): error is FrontierPendingError {
  return error instanceof FrontierPendingError;
}

export interface FrontierDenial {
  readonly allowed: false;
  readonly reason: string;
}

/** The only verdict provided by this helper is denial. */
export function frontierDeny(item: FrontierItem, reason?: string): FrontierDenial {
  return {
    allowed: false,
    reason: reason === undefined ? marker(item) : `${marker(item)}: ${reason}`,
  };
}
export * from "./registry.js";
export * from "./gate.js";
export { evaluateDevnetLaunch, LAUNCH_GATES, MAX_LAUNCH_EVIDENCE } from "./gate-devnet-launch.js";
export type {
  DevnetLaunchReport, LaunchEvidence, LaunchGate, LaunchGateId, LaunchGateProblem, LaunchGateReport, LaunchRefusal,
  LaunchRequest, LaunchReviewer,
} from "./gate-devnet-launch.js";
export * from "./gate-evidence-revocation.js";
export { requireOwnerDecision } from "./decision.js";
