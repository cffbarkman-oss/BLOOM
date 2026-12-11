/** Paper rank data only. No rewards, referral, cashback or competition qualification. */
import { loadPaperConfig, type PaperRankThreshold } from "./config.js";
import { PAPER_QUOTE_ASSET, type PaperAccount, type PaperAccountId, type PaperObservation, type PaperResult } from "./types.js";
import { checkAccount, nonempty } from "./validation.js";

export interface PaperRankResult extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly paperVolume: PaperObservation<bigint>;
  readonly qualificationMethod: { readonly status: "unknown" };
  readonly thresholds: readonly PaperRankThreshold[];
  readonly rank: { readonly status: "unknown" };
  /** Explicit policy exclusion, not a computed payout or a missing external observation. */
  readonly liveEligibility: {
    readonly rewards: "ineligible";
    readonly cashback: "ineligible";
    readonly referralIncome: "ineligible";
  };
}

/** TODO(Q03): thresholds and qualification method require an owner decision.
 * A supplied paper volume is a fictional statistic only; it cannot qualify for a live programme.
 */
export function paperRank(
  account: PaperAccount, paperVolume: PaperObservation<bigint>, configPath?: string | URL,
): PaperRankResult {
  const disclosure = checkAccount(account);
  const config = loadPaperConfig(configPath);
  let volume: PaperObservation<bigint>;
  if (paperVolume == null || paperVolume.status === "unknown") volume = { status: "unknown" };
  else if (paperVolume.status === "observed" && typeof paperVolume.value === "bigint" && paperVolume.value >= 0n) {
    volume = { status: "observed", value: paperVolume.value };
  } else if (paperVolume.status === "unavailable" && nonempty(paperVolume.reason)) {
    volume = { status: "unavailable", reason: paperVolume.reason };
  } else throw new TypeError("Invalid paper volume observation");
  return {
    mode: "paper", disclosure, accountId: account.id, quoteAsset: PAPER_QUOTE_ASSET,
    paperVolume: volume,
    qualificationMethod: config.rankQualificationMethod,
    thresholds: config.rankThresholds,
    rank: { status: "unknown" },
    liveEligibility: { rewards: "ineligible", cashback: "ineligible", referralIncome: "ineligible" },
  };
}

export interface LeaderboardResult extends PaperResult {
  readonly status: "unassigned";
  readonly reason: "owner-decision";
  readonly rows: readonly [];
}

/** TODO(owner decision, unassigned question): public paper leaderboard policy is undecided.
 * The only supported result is an explicitly unassigned, disclosed empty list.
 */
export interface Leaderboard {
  list(account: PaperAccount): LeaderboardResult;
}

export class UnassignedLeaderboard implements Leaderboard {
  list(account: PaperAccount): LeaderboardResult {
    return {
      mode: "paper", disclosure: checkAccount(account),
      status: "unassigned", reason: "owner-decision", rows: [],
    };
  }
}

/** TODO(owner decision, unassigned question): public rules are not defined.
 * Read contract only; no competition, qualification, reward, or prize operation.
 */
export interface PaperPublicRules {
  describe(account: PaperAccount): PaperResult & {
    readonly competitions: { readonly status: "unknown" };
    readonly paperRewards: { readonly status: "unknown" };
    readonly leaderboard: { readonly status: "unknown" };
  };
}
