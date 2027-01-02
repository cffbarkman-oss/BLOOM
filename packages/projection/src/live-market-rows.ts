/**
 * Live tokens as marketplace rows.
 *
 * A marketplace reads `DiscoveryRow`: one row per token and commitment, first made for synthetic replays. A live
 * read model says the same things in another form. Only this module converts between the two, in three places:
 *
 * - Commitment. A live confirmed track also holds finalized trades, and they still say "finalized". In a row every
 *   fact has the commitment of the row. So a finalized fact reads "confirmed" in a confirmed row. The other way
 *   round is an error: a finalized row never holds a fact that is only confirmed.
 * - Coverage. The slot ranges in which transactions are or may be missing become the gaps of the stream, with a count.
 * - Trade size. A marketplace trade has a quote amount, and a live one can lack it. Such a trade is left out and
 *   listed under `unavailableEvents`. The history of a live token is "partial" in every case.
 *
 * A label can get weaker here, never stronger. The rows say `synthetic: false`, and synthetic input is refused.
 *
 * Every new trade of a token gives a new history, and the other trades in it are the same objects as before. So this
 * module keeps one thing, for each commitment: what it made of each trade that can no longer change. An entry goes away
 * with its trade, and no answer depends on it. Two answers can share such a trade, so it is frozen. This module has no
 * network, clock or environment.
 */

import { MAX_LIMIT } from "@bark/api";
import { missingSlotCount } from "@bark/stream";
import type { StreamCoverage } from "./coverage.js";
import { discoverLive, type DiscoveryRow, type LiveDiscoveryRow } from "./discovery.js";
import { unknown, type Observation, type Observed } from "./observations.js";
import { frozen } from "./projection-live-balances.js";
import {
  liveChain, liveProjectId, type LiveChain, type LiveNetwork, type LiveProjectTrack, type LiveReadModel, type LiveStreamCoverage,
  type LiveTradeFact,
} from "./projection-live-trade-pipeline.js";
import type { TradeFact } from "./projection.js";
import type { Commitment } from "./source.js";

/** A marketplace trade, plus the details of a live source. */
export interface LiveMarketTrade extends TradeFact {
  /** Decimals of the quote token. Absent when unknown. */
  readonly quoteDecimals?: number;
  /** The decoder met bytes after the layout it knows, so the venue program may have changed. */
  readonly layout?: "extended-unknown";
}

/** A `DiscoveryRow` with live facts. Code that reads that type can read this one. Only the provenance differs. */
export interface LiveMarketplaceRow extends Omit<DiscoveryRow, "synthetic" | "facts"> {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  readonly facts: Omit<DiscoveryRow["facts"], "tradeHistory"> & {
    readonly tradeHistory: Observation<readonly Observed<LiveMarketTrade>[]>;
  };
}

/** The rows of one read model. `discovery` has the form that it has in a `PipelineResult`. */
export interface LiveMarketRows {
  readonly synthetic: false;
  readonly network: LiveNetwork;
  /** Of the read model. */
  readonly revision: number;
  /** By project id. A token has a row only where it was observed. */
  readonly discovery: Readonly<Record<Commitment, readonly LiveMarketplaceRow[]>>;
}

type Unavailable = Extract<Observation<never>, { readonly status: "unavailable" }>;

/** `fact` as a row of this commitment states it. It throws if that would make the fact stronger. */
function stated<Fact extends { readonly commitment: Commitment }>(fact: Fact, commitment: Commitment): Fact {
  const { commitment: own } = fact;
  if (own !== commitment && !(own === "finalized" && commitment === "confirmed")) {
    throw new Error("A live fact is not " + commitment + " but stands in that track");
  }
  return { ...fact, commitment };
}

/** Something was observed, but a marketplace row cannot say it. */
function withheld(fact: Observed<unknown>, reason: string): Unavailable {
  const { value: _, ...origin } = fact;
  return { ...origin, status: "unavailable", coverage: "unknown", reason };
}

/** Whether `value` is plain data that is frozen all the way down, so that every later read gives the same. A live trade is four
 * objects deep: the trade, its value, one fact in that and the evidence. A deeper one does not count, so a cycle ends too.
 * Getters are not looked for. The feed makes none, and the search would take several times as long as this check. */
function settled(value: unknown, depth = 4): boolean {
  if (typeof value !== "object" || value === null) return true;
  if (depth === 0 || !Object.isFrozen(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const fields = value as Readonly<Record<string, unknown>>;
  // A plain loop, because the first read of a model asks this for every trade in it.
  for (const name in fields) if (!settled(fields[name], depth - 1)) return false;
  return true;
}

/** A trade as a row states it. Without a known quote amount it has no `value`. */
type MarketTradeForm = Observed<LiveMarketTrade> | Unavailable;

/** The frozen form of each settled trade. Every other trade is converted at each read. The commitments never mix, because
 * a finalized trade reads "confirmed" in one and "finalized" in the other. */
const kept: Readonly<Record<Commitment, WeakMap<Observed<LiveTradeFact>, MarketTradeForm>>> =
  { confirmed: new WeakMap(), finalized: new WeakMap() };

function marketTrade(item: Observed<LiveTradeFact>, commitment: Commitment): MarketTradeForm {
  const before = kept[commitment].get(item);
  if (before !== undefined) return before;
  // A trade with a form at either commitment was found to be settled, and it stays so.
  const lasting = kept.confirmed.has(item) || kept.finalized.has(item) || settled(item);
  const trade = stated(item, commitment);
  const { quoteSize, price, side, pool, block0Fee, ...rest } = trade.value;
  const size = stated(quoteSize, commitment);
  const form: MarketTradeForm = size.status !== "observed" ? withheld(trade, "The quote amount of this trade is unknown")
    : { ...trade, value: { ...rest, quoteSize: size.value, price: stated(price, commitment), side: stated(side, commitment),
      pool: stated(pool, commitment), block0Fee: stated(block0Fee, commitment) } };
  if (lasting) kept[commitment].set(item, frozen(form));
  return form;
}

/** The trades with a known quote amount, and one entry for each trade without. */
function marketHistory(history: LiveProjectTrack["tradeHistory"], commitment: Commitment): {
  readonly tradeHistory: LiveMarketplaceRow["facts"]["tradeHistory"]; readonly omitted: readonly Unavailable[];
} {
  const track = stated(history, commitment);
  if (track.status !== "observed") return { tradeHistory: track, omitted: [] };
  const shown: Observed<LiveMarketTrade>[] = [], omitted: Unavailable[] = [];
  for (const item of track.value) {
    const trade = marketTrade(item, commitment);
    if ("value" in trade) shown.push(trade);
    else omitted.push(trade);
  }
  // The newest shown trade gives the origin and the time. A trade that was left out must not make the list look newer
  // than it is. An empty list would read as "no trades", so a history without a usable trade is not an observed one.
  const newest = shown.at(-1);
  return { omitted, tradeHistory: newest === undefined ? omitted.at(-1) ?? unknown(commitment)
    : { ...newest, value: shown, coverage: "partial" } };
}

/** The stream coverage in the marketplace form, or null when nothing was observed. A gap can lie outside the window,
 * for example when the newest transactions are the missing ones. It counts all the same. */
function marketCoverage(stream: LiveStreamCoverage | undefined): StreamCoverage | null {
  if (!stream?.window) return null;
  const { chain, commitment, window, gaps } = stream;
  const ranges = gaps.map(({ from, to }) => ({ from, to }));
  const missing = { status: "unknown", coverage: "unknown", source: null, observedAt: null, evidence: null, commitment } as const;
  return { chain, commitment, window: { from: window.from, to: window.to }, coverage: "partial",
    gaps: ranges.map(range => ({ ...range, ...missing })), missingSlots: missingSlotCount(ranges) };
}

function marketRow(row: LiveDiscoveryRow, chain: LiveChain, streamCoverage: StreamCoverage | null): LiveMarketplaceRow {
  const { id, commitment, facts, interpretation, risk } = row;
  const at = <Fact extends { readonly commitment: Commitment }>(fact: Fact): Fact => stated(fact, commitment);
  const tokenId = at(facts.tokenId), stage = at(facts.stage), holders = at(facts.holderSnapshot);
  if (tokenId.status !== "observed" || tokenId.value.chain !== chain || liveProjectId(chain, tokenId.value.address) !== id) {
    throw new Error("A live project holds the facts of another token");
  }
  const { tradeHistory, omitted } = marketHistory(facts.tradeHistory, commitment);
  return {
    synthetic: false, network: row.network, id, commitment, sortKeys: row.sortKeys, risk: at(risk), streamCoverage,
    interpretation: { ...interpretation, stage },
    facts: {
      tokenId, stage, tradeHistory, launch: at(facts.launch), curveId: at(facts.curveId), curveState: at(facts.curveState),
      curveProgramId: at(facts.curveProgramId), poolId: at(facts.poolId), poolState: at(facts.poolState),
      poolProgramId: at(facts.poolProgramId), migrationTime: at(facts.migrationTime), swapState: at(facts.swapState),
      createdAtSlot: at(facts.createdAtSlot), taxExemptCreator: at(facts.taxExemptCreator),
      globalBlock0TaxBps: at(facts.globalBlock0TaxBps), lastObservedActivity: at(facts.lastObservedActivity),
      globalMinConfigurableCreatorFeeBps: at(facts.globalMinConfigurableCreatorFeeBps),
      // A live track names no single pool and no migration: see `liveTrack`.
      poolLinks: [], migrationObservations: [],
      // A marketplace snapshot is a list of the largest accounts with their sum. Live balances come from different
      // slots, so that sum could count a token twice.
      holderSnapshotReference: unknown(commitment),
      holderSnapshot: holders.status === "observed" ? withheld(holders, "Live balances are no snapshot of the largest accounts") : holders,
      evidenceReferences: facts.evidenceReferences.map(at), unavailableEvents: [...facts.unavailableEvents.map(at), ...omitted],
    },
  };
}

/** Every live token as a marketplace row, for each commitment. It throws, and gives no rows at all, when the model is
 * synthetic, is of another network or contradicts itself. */
export function liveMarketRows(input: LiveReadModel): LiveMarketRows {
  const model: LiveReadModel = { ...input };
  const { network, chain, revision } = model;
  if (model.synthetic !== false) throw new Error("Only an explicit live read model becomes live market rows");
  if (chain !== liveChain(network)) throw new Error("A live read model names two networks");
  for (const [id, project] of model.projects) {
    if (project.synthetic !== false) throw new Error("A synthetic project cannot become a live market row");
    if (project.id !== id || project.network !== network) throw new Error("A live read model lists a project under a wrong id or network");
  }
  const rowsAt = (commitment: Commitment): readonly LiveMarketplaceRow[] => {
    const coverage = marketCoverage(model.streamCoverage.find(stream => stream.chain === chain && stream.commitment === commitment));
    const found: LiveMarketplaceRow[] = [];
    let cursor: string | undefined;
    do {
      const page = discoverLive(model, { commitment, sort: "projectId", limit: MAX_LIMIT, cursor });
      for (const row of page.items) found.push(marketRow(row, chain, coverage));
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    return found;
  };
  return { synthetic: false, network, revision, discovery: { confirmed: rowsAt("confirmed"), finalized: rowsAt("finalized") } };
}
