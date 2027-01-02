import type { AlertRule, Channel } from "./alerts.js";
import { isSolanaAddress } from "./telegram-commands.js";

/**
 * Propose rules from what Bark already knows.
 *
 * A rules file is an opinion, and an opinion without a provenance is a guess someone will later
 * mistake for a decision. Every proposal here carries the fact it came from: the mint itself, a
 * holder share from a snapshot, a label from the label store.
 *
 * Proposals are not written into the engine directly. They are listed, with reasons, so a person can
 * delete the ones they did not mean - and so the dry run can be pointed at a file that was argued
 * about rather than generated and trusted.
 */

export interface HolderFact {
  address: string;
  /** Share of supply in basis points; the caller computes it, this module only reads it. */
  shareBps: number;
}

export interface LabelFact {
  address: string;
  kind: string;
  /** Where the label came from, e.g. a store file or a source name. */
  source: string;
}

export interface RuleContext {
  mint: string;
  holders?: HolderFact[];
  labels?: LabelFact[];
  /** Holders below this share are not proposed; a 0.1% holder is noise, not a signal. */
  minHolderShareBps?: number;
  /** How many wallet rules to propose at most, so a token with 10,000 holders stays readable. */
  maxWalletRules?: number;
}

export interface RuleProposal {
  rule: AlertRule;
  /** Why this rule exists, in the words of the fact that produced it. */
  reason: string;
}

export interface ProposalSet {
  proposals: RuleProposal[];
  /** Facts that were considered and not turned into rules, with the reason. */
  skipped: Array<{ subject: string; reason: string }>;
}

/** What one user watches, as the host read it for that user alone. */
export interface WatchlistContext {
  /** Token addresses. A token on two of the user's lists may repeat. */
  mints: readonly string[];
  /** Where this user wants to hear about them. */
  channels: readonly Channel[];
}

const short = (value: string): string => value.slice(0, 8);

export function proposeRules(context: RuleContext): ProposalSet {
  const proposals: RuleProposal[] = [];
  const skipped: Array<{ subject: string; reason: string }> = [];
  const minShare = context.minHolderShareBps ?? 200; // 2% of supply
  const maxWallets = context.maxWalletRules ?? 10;

  proposals.push({
    rule: { id: "token-" + context.mint, source: { kind: "token", mint: context.mint }, channels: ["app"] },
    reason: "the token itself",
  });

  const seenWallets = new Set<string>();
  const allHolders = [...(context.holders ?? [])].sort((a, b) => b.shareBps - a.shareBps);
  const holderCandidates = allHolders.filter((holder) => {
    if (holder.shareBps >= minShare) return true;
    // a holder considered and rejected is still a fact worth showing
    skipped.push({ subject: holder.address, reason: "below the " + (minShare / 100).toFixed(2) + "% share threshold" });
    return false;
  });
  for (const holder of holderCandidates) {
    if (seenWallets.has(holder.address)) {
      skipped.push({ subject: holder.address, reason: "already proposed from another holder record" });
      continue;
    }
    if (proposals.length - 1 >= maxWallets) {
      skipped.push({ subject: holder.address, reason: "over the wallet-rule cap of " + maxWallets });
      continue;
    }
    seenWallets.add(holder.address);
    proposals.push({
      rule: { id: "holder-" + holder.address, source: { kind: "wallet", address: holder.address }, channels: ["app"] },
      reason: "holder with " + (holder.shareBps / 100).toFixed(2) + "% of supply, from the holder snapshot",
    });
  }

  const seen = new Set<string>(seenWallets);
  for (const label of context.labels ?? []) {
    if (seen.has(label.address)) {
      skipped.push({ subject: label.address, reason: "already proposed from another label" });
      continue;
    }
    if (proposals.length - 1 >= maxWallets) {
      skipped.push({ subject: label.address, reason: "over the wallet-rule cap of " + maxWallets });
      continue;
    }
    seen.add(label.address);
    proposals.push({
      rule: { id: "label-" + label.address, source: { kind: "wallet", address: label.address }, channels: ["app"] },
      reason: "label '" + label.kind + "' from " + label.source,
    });
  }

  return { proposals, skipped };
}

/**
 * One rule per watched token, in the order of the list. The fact behind each rule is the list itself.
 *
 * An entry that is no token address becomes no rule and is reported, so nobody believes it is watched.
 */
export function proposeWatchlistRules(context: WatchlistContext): ProposalSet {
  const proposals: RuleProposal[] = [];
  const skipped: ProposalSet["skipped"] = [];
  const known: Record<string, true> = Object.create(null) as Record<string, true>;
  for (const mint of context.mints) {
    if (!isSolanaAddress(mint)) {
      skipped.push({ subject: typeof mint === "string" ? mint : "unreadable entry", reason: "not a token address" });
      continue;
    }
    if (known[mint] === true) continue;
    known[mint] = true;
    proposals.push({
      rule: { id: "watchlist-" + mint, source: { kind: "token", mint }, channels: [...context.channels] },
      reason: "on the user's watchlist",
    });
  }
  return { proposals, skipped };
}

export function renderProposals(set: ProposalSet, mint: string): string {
  const NL = String.fromCharCode(10);
  const lines = ["proposed rules for " + mint, ""];
  for (const proposal of set.proposals) {
    const target = proposal.rule.source;
    const source =
      target.kind === "token" ? "token " + short(target.mint)
        : target.kind === "wallet" ? "wallet " + short(target.address)
          : "trending filter";
    lines.push("  " + proposal.rule.id.padEnd(18) + " " + source.padEnd(16) + " from: " + proposal.reason);
  }
  if (set.skipped.length > 0) {
    lines.push("", "  not proposed:");
    for (const entry of set.skipped) lines.push("    " + entry.subject.slice(0, 8) + "  " + entry.reason);
  }
  lines.push("", "  nothing is enabled by writing these: they are proposals, and alerts --rules is a dry run");
  return lines.join(NL);
}
