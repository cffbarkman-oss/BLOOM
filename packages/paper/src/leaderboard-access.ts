import { FrontierPendingError } from "@bark/frontier";

export interface SyntheticLeaderboardAccess {
  readonly profile: "test";
  readonly synthetic: true;
}

/** TODO(frontier: F14) F14-18: public paper standings, privacy and moderation
 * authority require owner/counsel decisions. A local test fixture cannot grant them.
 * Match the recon compliance profile rule: an explicit non-test deployment
 * overrides even node:test, and absence outside node:test is not permission. */
export function requireSyntheticLeaderboardAccess(input: SyntheticLeaderboardAccess): void {
  const profile = process.env.BARK_FRONTIER_PROFILE;
  const test = profile === "test" || (profile === undefined &&
    (process.env.NODE_TEST_CONTEXT === "child-v8" || process.env.NODE_TEST_CONTEXT === "child"));
  if (input?.profile !== "test" || input.synthetic !== true || !test) {
    throw new FrontierPendingError("F14", "@bark/paper.SyntheticPaperLeaderboard", "Q05");
  }
}
