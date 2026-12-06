/** Test-only activity standings, not a performance or qualification metric. */
import { randomUUID } from "node:crypto";
import { requireSyntheticLeaderboardAccess, type SyntheticLeaderboardAccess } from "./leaderboard-access.js";
import { PaperRecords, type PaperLeaderboardPrivateAccount } from "./records.js";
import { validTime } from "./validation.js";
import type { PaperAccountId } from "./types.js";

export type PaperLeaderboardPeriod = "day" | "week" | "all-time";
export interface PaperLeaderboardRow {
  readonly synthetic: true;
  readonly simulated: true;
  readonly handle: string;
  readonly rank: number;
  readonly completedTrades: number;
}
export interface PaperLeaderboardResult {
  readonly synthetic: true;
  readonly simulated: true;
  readonly mode: "paper";
  readonly simulator: "reference-naive";
  readonly statement: "Simulated results only; not live or verified performance.";
  readonly metric: "distinct-completed-paper-trades";
  readonly period: PaperLeaderboardPeriod;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly minimumTrades: 3;
  readonly rows: readonly PaperLeaderboardRow[];
}
export interface PaperLeaderboardModerationFlag {
  readonly synthetic: true;
  readonly simulated: true;
  readonly status: "review-suggested";
  readonly reason: "overlapping-paper-quote-requests";
  /** Private stable host bindings, not public report identifiers or evidence. */
  readonly creatorIds: readonly [string, string];
  readonly overlappingRequestCount: number;
}

export interface SyntheticPaperLeaderboardOptions extends SyntheticLeaderboardAccess {
  readonly records: PaperRecords;
}

const ACCESS = Object.freeze({ synthetic: true, profile: "test" } as const);
const DAY_MS = 86_400_000;
const MINIMUM = 3 as const;
const labels = { synthetic: true, simulated: true } as const;
const lexical = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

interface FirstTrade {
  readonly accountId: PaperAccountId;
  readonly filledAtMs: number;
}
interface OwnerHistory {
  active: PaperLeaderboardPrivateAccount | null;
  readonly requests: Map<string, FirstTrade>;
  latestResetAtMs: number | null;
}

function ownerHistories(accounts: readonly PaperLeaderboardPrivateAccount[]): Map<string, OwnerHistory> {
  const histories = new Map<string, OwnerHistory>();
  for (const account of accounts) {
    let history = histories.get(account.creatorId);
    if (history === undefined) {
      history = { active: null, requests: new Map(), latestResetAtMs: null };
      histories.set(account.creatorId, history);
    }
    if (account.status === "active") {
      if (history.active !== null) throw new TypeError("Ambiguous local paper account history");
      history.active = account;
    }
    if (account.resetFrom !== null) {
      history.latestResetAtMs = Math.max(history.latestResetAtMs ?? account.openedAtMs, account.openedAtMs);
    }
    // Use the first recorded completed use over the entire owner lineage:
    // replaying a quote request after the window rolls or after a reset does
    // not generate an additional distinct trade.
    for (const fill of account.fills) {
      const prior = history.requests.get(fill.quoteRequestId);
      if (prior === undefined || fill.filledAtMs < prior.filledAtMs) {
        history.requests.set(fill.quoteRequestId, { accountId: account.accountId, filledAtMs: fill.filledAtMs });
      }
    }
  }
  return histories;
}

/** Cross-owner repeated quote request IDs are a heuristic, not proof that
 * people share control. No IP, wallet, device, browser, or contact tracking.
 * Keep the private review hint separate from the public rows; no automated
 * report, accusation, moderation decision or side effect. */
function duplicateFlags(histories: ReadonlyMap<string, OwnerHistory>, nowMs: number): PaperLeaderboardModerationFlag[] {
  const ownersByRequest = new Map<string, string[]>();
  for (const [creatorId, history] of histories) {
    for (const [requestId, first] of history.requests) {
      if (first.filledAtMs >= nowMs) continue;
      const owners = ownersByRequest.get(requestId) ?? [];
      owners.push(creatorId);
      ownersByRequest.set(requestId, owners);
    }
  }
  const overlaps = new Map<string, Map<string, number>>();
  for (const observedOwners of ownersByRequest.values()) {
    const owners = [...observedOwners].sort(lexical);
    for (let i = 0; i < owners.length; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        let peers = overlaps.get(owners[i]!);
        if (peers === undefined) {
          peers = new Map();
          overlaps.set(owners[i]!, peers);
        }
        const other = owners[j]!;
        peers.set(other, (peers.get(other) ?? 0) + 1);
      }
    }
  }
  const flags: PaperLeaderboardModerationFlag[] = [];
  for (const [first, peers] of [...overlaps.entries()].sort(([a], [b]) => lexical(a, b))) {
    for (const [second, count] of [...peers.entries()].sort(([a], [b]) => lexical(a, b))) {
      if (count >= MINIMUM) flags.push({
        ...labels, status: "review-suggested", reason: "overlapping-paper-quote-requests",
        creatorIds: [first, second], overlappingRequestCount: count,
      });
    }
  }
  return flags;
}

/** A provisional local synthetic preview. Neither the existing unassigned
 * public competition contract nor production/counsel policy is activated.
 * A trusted host supplies identity bindings for visibility; there is no
 * public setter or caller-provided handle/score/report. */
export class SyntheticPaperLeaderboard {
  readonly #records: PaperRecords;
  readonly #handles = new Map<string, string>();

  constructor(options: SyntheticPaperLeaderboardOptions) {
    requireSyntheticLeaderboardAccess(options);
    if (!(options.records instanceof PaperRecords)) throw new TypeError("Expected local paper records");
    this.#records = options.records;
  }

  #histories(): Map<string, OwnerHistory> {
    // A whole inventory from the actual local records, not a selected subset
    // or a structural substitute with precomputed scores. Re-read on every
    // operation so opt-out, reset and new records apply immediately.
    const accounts = PaperRecords.prototype.syntheticLeaderboardInventory.call(this.#records, ACCESS);
    return ownerHistories(accounts);
  }

  /** Host-only current opt-in. Revocation deletes the pseudonym; a fresh
   * opt-in gets a new opaque random handle unrelated to account identity. */
  setVisibility(creatorId: string, visible: boolean): void {
    const histories = this.#histories();
    if (typeof creatorId !== "string" || !histories.has(creatorId) || typeof visible !== "boolean") {
      throw new TypeError("Expected a known host-bound paper creator and explicit visibility");
    }
    if (!visible) {
      this.#handles.delete(creatorId);
      return;
    }
    if (!this.#handles.has(creatorId)) {
      let handle: string;
      do {
        handle = "paper-trader-" + randomUUID();
      } while ([...this.#handles.values()].includes(handle));
      this.#handles.set(creatorId, handle);
    }
  }

  /** For trusted moderation composition only. The hint does not authorize
   * intake on behalf of a user or a decision under the existing workspace. */
  moderationFlags(nowMs: number): readonly PaperLeaderboardModerationFlag[] {
    const histories = this.#histories();
    if (!validTime(nowMs)) throw new TypeError("Invalid paper moderation hint time");
    return duplicateFlags(histories, nowMs);
  }

  list(period: PaperLeaderboardPeriod, nowMs: number): PaperLeaderboardResult {
    const histories = this.#histories();
    if (!validTime(nowMs) || (period !== "day" && period !== "week" && period !== "all-time")) {
      throw new TypeError("Invalid paper leaderboard period");
    }
    const startsAtMs = period === "all-time" ? 0 : Math.max(0, nowMs - DAY_MS * (period === "day" ? 1 : 7));
    const held = new Set(duplicateFlags(histories, nowMs).flatMap(flag => flag.creatorIds));
    const candidates: Omit<PaperLeaderboardRow, "rank">[] = [];
    for (const [creatorId, history] of histories) {
      const handle = this.#handles.get(creatorId);
      if (handle === undefined || held.has(creatorId) || history.active === null ||
          history.active.openedAtMs >= nowMs) continue;
      // A fresh account must not erase a reset from the requested interval.
      // All-time excludes all reset lineages. Rolling periods exclude resets
      // at or after their lower boundary; no retired fills are concatenated.
      if (history.latestResetAtMs !== null &&
          (period === "all-time" || history.latestResetAtMs >= startsAtMs)) continue;
      let completedTrades = 0;
      const at = new Set<number>();
      for (const trade of history.requests.values()) {
        if (trade.accountId === history.active.accountId &&
            trade.filledAtMs >= startsAtMs && trade.filledAtMs < nowMs) {
          completedTrades++;
          at.add(trade.filledAtMs);
        }
      }
      if (completedTrades >= MINIMUM && at.size >= 2) candidates.push({ ...labels, handle, completedTrades });
    }
    candidates.sort((a, b) => b.completedTrades - a.completedTrades || lexical(a.handle, b.handle));
    let rank = 0;
    const rows = candidates.map((candidate, i): PaperLeaderboardRow => {
      if (i === 0 || candidates[i - 1]!.completedTrades !== candidate.completedTrades) rank = i + 1;
      return { ...candidate, rank };
    });
    return {
      ...labels, mode: "paper", simulator: "reference-naive",
      statement: "Simulated results only; not live or verified performance.",
      metric: "distinct-completed-paper-trades", period, startsAtMs, endsAtMs: nowMs,
      minimumTrades: MINIMUM, rows,
    };
  }
}
