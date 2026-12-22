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

/** Only an object literal or a null-prototype record counts; arrays and class instances do not. */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Copy a supplied observation, or refuse it with a `TypeError`. An omitted (`null` or
 * `undefined`) observation is unknown. Each field is read once, so the value that was
 * checked is the value returned, even from an accessor.
 */
function readPaperVolume(input: unknown): PaperObservation<bigint> {
  if (input === null || input === undefined) return { status: "unknown" };
  if (isPlainRecord(input)) {
    const status = input.status;
    if (status === "unknown") return { status };
    if (status === "observed") {
      const value = input.value;
      if (typeof value === "bigint" && value >= 0n) return { status, value };
    } else if (status === "unavailable") {
      const reason = input.reason;
      if (nonempty(reason)) return { status, reason };
    }
  }
  throw new TypeError("Invalid paper volume observation");
}

/** TODO(Q03): thresholds and qualification method require an owner decision.
 * A supplied paper volume is a fictional statistic only; it cannot qualify for a live programme.
 */
export function paperRank(
  account: PaperAccount, paperVolume: PaperObservation<bigint>, configPath?: string | URL,
): PaperRankResult {
  const disclosure = checkAccount(account);
  const config = loadPaperConfig(configPath);
  const volume = readPaperVolume(paperVolume);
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
