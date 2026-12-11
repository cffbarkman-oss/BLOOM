/**
 * Economic risk, separated from code risk.
 *
 * Raydium's own audit page says what audits miss: economic design, game-theoretic manipulation,
 * integration (F58). Every risk this research identified as *the* risk is in that second list -
 * coordinated early buyers (F46), sandwiching against "protected" flow (F47), and a migration fee
 * position reassigned by governance (F25).
 *
 * An audit asks "does the code do what it says". This asks "what does the mechanism do to people".
 * Both belong in a launch flow; only the second is Bark's differentiator, because nobody publishes
 * it.
 */

import { BOUNDS, type LaunchConfig } from "./config.js";
import type { MigrationConfig } from "./migration.js";

export type FindingSeverity = "low" | "medium" | "high";

export interface RiskFinding {
  id: string;
  severity: FindingSeverity;
  /** The question a creator should have to answer. */
  question: string;
  /** What the configuration actually does. */
  finding: string;
}

/**
 * Assesses a launch configuration for choices that are valid but extractive.
 *
 * Deliberately not a score. A creator is told which question their configuration raises, so they can
 * either change it or explain it - and a buyer can see the explanation.
 */
export function assessLaunchRisk(config: LaunchConfig, migration?: MigrationConfig): RiskFinding[] {
  const findings: RiskFinding[] = [];

  const schedule = config.feeSchedule;
  const decays = schedule.mode !== "fixed" && schedule.floorBps < schedule.cliffBps;
  if (!decays) {
    findings.push({
      id: "fee-does-not-decay",
      severity: "medium",
      question: "does the first block cost more than the thousandth?",
      finding:
        "the fee is flat, so a sniper pays the same as a patient buyer - which is why sniping pays on venues without a decay",
    });
  }

  if (config.reserved !== undefined) {
    const rounds = config.reserved.rounds;
    if (rounds.length === 1) {
      findings.push({
        id: "reserve-single-round",
        severity: "high",
        question: "is the reserved supply released in stages?",
        finding: "the entire reserve unlocks in one round, which is a dump schedule with a countdown",
      });
    } else {
      const first = rounds[0];
      if (first !== undefined && first.shareBps > 5_000) {
        findings.push({
          id: "reserve-front-loaded",
          severity: "medium",
          question: "does the first unlock hand over more than half the reserve?",
          finding: "the first round releases " + (first.shareBps / 100).toFixed(1) + "% of the reserve at once",
        });
      }
    }
  }

  if (migration !== undefined) {
    if (migration.lockBps === 0) {
      findings.push({
        id: "no-liquidity-lock",
        severity: "high",
        question: "can the creator withdraw the liquidity after graduation?",
        finding: "no liquidity is locked, so the pool can be drained by whoever holds the LP",
      });
    }
    if (migration.feeKeyOwner === "platform") {
      findings.push({
        id: "platform-owned-fee-key",
        severity: "medium",
        question: "who owns the fee stream after migration?",
        finding:
          "the platform owns it, so the creator's long-term income depends on a policy that has changed before at other venues",
      });
    }
  }

  if (config.creatorFeeBps >= BOUNDS.maxFeeBps) {
    findings.push({
      id: "creator-fee-at-ceiling",
      severity: "medium",
      question: "is the creator taking the maximum on every trade?",
      finding: "the creator fee is at the ceiling (" + config.creatorFeeBps + " bps) with no milestone or decay",
    });
  }

  return findings.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
}

function severityRank(severity: FindingSeverity): number {
  return severity === "high" ? 3 : severity === "medium" ? 2 : 1;
}

/** The highest severity present, or null when a configuration raises nothing. */
export function worstFinding(findings: RiskFinding[]): FindingSeverity | null {
  return findings.length === 0 ? null : findings[0]!.severity;
}
