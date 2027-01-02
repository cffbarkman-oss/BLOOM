/**
 * Early-slot buyers ("snipers"), measured from a token's creation.
 *
 * A wallet that bought in the creation slot, or within the next few slots, did
 * something worth showing: it was there before most people could have seen the
 * token. That is a timing fact and nothing more. Buying early, being fast or
 * being large is not misconduct (owner decision 6 Dec 2026 #18), so this module
 * reports facts with their evidence and never a score, a verdict or an intent.
 *
 * Every number is reproducible from the inputs: slot distances come from the
 * caller's creation slot, supply shares are exact base-unit ratios rounded down
 * to parts per million, and cluster facts come from WalletClusterer output. A
 * fact that the inputs cannot establish is reported as unknown or unavailable,
 * never as a reassuring zero or false.
 *
 * Two reports come from the same facts. findEarlySlotBuyers lists every member
 * of a cluster beside every other one, so its output grows with the square of
 * one large cluster. summarizeEarlyBuyerClusters gives each cluster a full count
 * and a capped list, so one cluster has a bounded size however many wallets it has.
 */

import type { WalletCluster } from "./clusters.js";

/** Evidence states follow docs/evidence.md: an observation, or why there is none. */
export type SniperEvidence<T> =
  | { state: "observed"; value: T }
  | { state: "unknown"; reason: string }
  | { state: "unavailable"; reason: string };

export interface CreationObservation {
  /** Slot of the transaction that created the mint. */
  slot: number;
  /** Position of the creation transaction inside its block, when known. */
  txIndex?: number | null;
  /** Creator wallet, when known. */
  creator?: string | null;
}

export interface EarlyBuyObservation {
  /**
   * Stable occurrence identity from the evidence producer (for example the
   * transaction signature plus instruction position). A replay reuses it.
   */
  id: string;
  /** Buyer wallet (the owner, not a token account). Absent: unattributed. */
  wallet?: string | null;
  /** Absent: the buy cannot be placed relative to creation. */
  slot?: number | null;
  /** Position of the transaction inside its block, when known. */
  txIndex?: number | null;
  /** Base units received. Absent: amount unknown. */
  tokens?: bigint | null;
  /**
   * Owner the tokens came from (the curve or pool for a market buy), when the
   * producer resolved it. Equal to the wallet means a self-transfer, which is
   * not an acquisition and is left out of the early-buyer facts.
   */
  from?: string | null;
}

export interface EarlySlotInput {
  /** Null when the creation slot was not observed. */
  creation: CreationObservation | null;
  buys: readonly EarlyBuyObservation[];
  /** Mint supply in base units; null when not observed. */
  totalSupply: bigint | null;
  /** WalletClusterer.clusters() output; absent when no cluster evidence was gathered. */
  clusters?: readonly WalletCluster[];
  /**
   * The producer asserts that it supplied every buy of the window (for example,
   * it read every transaction of those slots). Default false: counts are lower bounds.
   */
  buysComplete?: boolean;
}

export interface EarlySlotOptions {
  /** Slots, counting the creation slot, in which a buy counts as early. Default 3. */
  windowSlots?: number;
  /**
   * A wallet whose window total is below this many parts per million of total
   * supply is dust. Default 100n (0.01%). A wallet that received nothing is always dust.
   */
  dustPpm?: bigint;
}

export interface SupplyShare {
  tokens: bigint;
  totalSupply: bigint;
  /** tokens / totalSupply in parts per million, rounded down. */
  ppm: bigint;
}

export interface EarlyBuyerClusterFact {
  clusterId: string;
  /** Wallets in the supplied cluster, early buyers or not. */
  clusterSize: number;
  /** Funders recorded for the cluster (WalletCluster.funders). */
  funders: string[];
  /** Other early buyers in the same cluster, in entry order. */
  otherEarlyBuyers: string[];
  /**
   * Whether the supplied cluster lists the creator. Null when the creator is not
   * known. False is a fact about the supplied cluster, not proof of independence.
   */
  withCreator: boolean | null;
}

export interface EarlySlotBuyer {
  wallet: string;
  firstSlot: number;
  /** Null when the position of the first buy inside its slot is not established. */
  firstTxIndex: number | null;
  /** firstSlot minus the creation slot; 0 is the creation slot itself. */
  slotDistance: number;
  /** Null when a transaction index needed to decide it is unknown. */
  inCreationTransaction: boolean | null;
  /** Null when the creator is not known. */
  creator: boolean | null;
  /** Distinct buys inside the window. */
  buyCount: number;
  /** Buys by this wallet that have no slot, so they may belong in the window. */
  untimedBuys: number;
  /** Gross base units received inside the window, not current holdings. */
  tokens: SniperEvidence<bigint>;
  supplyShare: SniperEvidence<SupplyShare>;
  dust: SniperEvidence<boolean>;
  cluster: SniperEvidence<EarlyBuyerClusterFact>;
  /** Buy occurrence ids inside the window, in entry order. */
  evidence: string[];
  /** Plain-language facts, without any judgement of intent. */
  facts: string[];
}

/** A supplied cluster holding two or more early buyers, or an early buyer and the creator. */
export interface EarlyBuyerGroup {
  clusterId: string;
  clusterSize: number;
  funders: string[];
  /** Early buyers in the cluster, in entry order. */
  wallets: string[];
  withCreator: boolean | null;
  tokens: SniperEvidence<bigint>;
  supplyShare: SniperEvidence<SupplyShare>;
  facts: string[];
}

export interface EarlySlotWindow {
  creationSlot: number;
  creationTxIndex: number | null;
  windowSlots: number;
  /** Last slot inside the window (inclusive). */
  lastSlot: number;
}

export interface EarlySlotCoverage {
  /** Buy observations passed in, replays included. */
  supplied: number;
  /** Identical repeats of an occurrence id, counted once. */
  replays: number;
  /** Distinct attributed, timed acquisitions inside the window. */
  inWindow: number;
  afterWindow: number;
  selfTransfers: number;
  /** Attributed buys without a slot. */
  untimed: number;
  /** Buys without a wallet. */
  unattributed: number;
  /** True only when the buy set was asserted complete and every buy had a wallet and a slot. */
  complete: boolean;
}

export interface EarlySlotTotals {
  wallets: number;
  /** Wallets whose dust state is observed true. */
  dustWallets: number;
  /** Early buyers that belong to a reported group. */
  groupedWallets: number;
  tokens: SniperEvidence<bigint>;
  supplyShare: SniperEvidence<SupplyShare>;
}

export type EarlySlotReport =
  | {
      state: "observed";
      window: EarlySlotWindow;
      /** In entry order: first slot, then position in the slot, then wallet. */
      buyers: EarlySlotBuyer[];
      groups: EarlyBuyerGroup[];
      totals: EarlySlotTotals;
      coverage: EarlySlotCoverage;
      limitations: string[];
    }
  | {
      state: "unavailable";
      reason: string;
      supplied: number;
      limitations: string[];
    };

/** The start of a list that can be very long. */
export interface CappedList {
  /** Length of the whole list, whether or not all of it is listed. */
  total: number;
  /** The first names of the whole list, never more than the report's maxListed. */
  listed: string[];
  /** How many names were left out. Zero means that the list is whole. */
  omitted: number;
}

/** An EarlyBuyerGroup whose size does not depend on how many wallets or funders the cluster has. */
export interface EarlyBuyerClusterSummary {
  clusterId: string;
  /** Wallets in the supplied cluster, early buyers or not. */
  clusterSize: number;
  /** Funders recorded for the cluster, in text order. */
  funders: CappedList;
  /** Early buyers in the cluster, in entry order. */
  earlyBuyers: CappedList;
  /** Null when the creator is not known. */
  withCreator: boolean | null;
  /** Over every early buyer of the cluster, listed or not. */
  tokens: SniperEvidence<bigint>;
  /** Over every early buyer of the cluster, listed or not. */
  supplyShare: SniperEvidence<SupplyShare>;
  facts: string[];
}

export interface EarlyBuyerClusterOptions extends EarlySlotOptions {
  /** Longest list of early buyers, or of funders, per cluster. From 1 to MAX_LISTED_CLUSTER_WALLETS, default 20. */
  maxListed?: number;
}

export type EarlyBuyerClusterReport =
  | {
      state: "observed";
      window: EarlySlotWindow;
      maxListed: number;
      /** The clusters that findEarlySlotBuyers reports as groups, in the same order. */
      clusters: EarlyBuyerClusterSummary[];
      /** Early buyers outside every supplied cluster. Their links are not known. */
      withoutCluster: number;
      totals: EarlySlotTotals;
      coverage: EarlySlotCoverage;
      limitations: string[];
    }
  | Extract<EarlySlotReport, { state: "unavailable" }>;

/** Upper limit of maxListed, so that a cluster summary is bounded for every caller. */
export const MAX_LISTED_CLUSTER_WALLETS = 1_000;

const PPM = 1_000_000n;

const LIMITATIONS: readonly string[] = [
  "Buying early is a timing fact, not misconduct. No intent is inferred.",
  "The list covers only the supplied buys; a short or empty list never shows that no early buying happened.",
  "Cluster membership is shared-funding or co-signing evidence, not proof of one owner.",
  "Token amounts are gross receipts inside the window, not current holdings.",
];

interface Placed {
  buy: EarlyBuyObservation;
  wallet: string;
  slot: number;
  txIndex: number | null;
}

interface Tally {
  wallet: string;
  buys: Placed[];
  untimed: number;
}

/**
 * A supplied cluster and the early buyers found in it. There is one of these per
 * supplied cluster, never per cluster id, because two clusters can carry one id.
 */
interface ClusterMembers {
  cluster: WalletCluster;
  /** Early buyers in the cluster, in entry order. Internal: a report gets copies. */
  wallets: string[];
  /** The tallies of those wallets, in the same order. */
  tallies: Tally[];
  /** Set with the first early buyer. Null when the creator is not known. */
  withCreator: boolean | null;
}

function absent(value: unknown): value is undefined | null {
  return value === undefined || value === null;
}

function requireOrdinal(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) {
    throw new RangeError(name + " must be a nonnegative safe integer");
  }
  return value;
}

function requireName(name: string, value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(name + " must be a nonempty string");
  }
  return value;
}

function optionalOrdinal(name: string, value: unknown): number | null {
  return absent(value) ? null : requireOrdinal(name, value);
}

function optionalName(name: string, value: unknown): string | null {
  return absent(value) ? null : requireName(name, value);
}

function sameBuy(a: EarlyBuyObservation, b: EarlyBuyObservation): boolean {
  return (a.wallet ?? null) === (b.wallet ?? null)
    && (a.slot ?? null) === (b.slot ?? null)
    && (a.txIndex ?? null) === (b.txIndex ?? null)
    && (a.tokens ?? null) === (b.tokens ?? null)
    && (a.from ?? null) === (b.from ?? null);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Known positions sort before unknown ones inside a slot; ids break remaining ties. */
function compareEntry(a: Placed, b: Placed): number {
  if (a.slot !== b.slot) return a.slot - b.slot;
  if (a.txIndex !== b.txIndex) {
    if (a.txIndex === null) return 1;
    if (b.txIndex === null) return -1;
    return a.txIndex - b.txIndex;
  }
  return compareText(a.buy.id, b.buy.id);
}

/** Exact percentage of a parts-per-million value, trailing zeros trimmed. */
function percentText(ppm: bigint): string {
  const whole = ppm / 10_000n;
  const fraction = (ppm % 10_000n).toString().padStart(4, "0").replace(/0+$/, "");
  return whole.toString() + (fraction.length === 0 ? "" : "." + fraction) + "%";
}

function shareText(share: SupplyShare): string {
  return share.ppm === 0n && share.tokens > 0n ? "under 0.0001%" : percentText(share.ppm);
}

function sumTokens(buys: readonly Placed[]): SniperEvidence<bigint> {
  let total = 0n;
  let missing = 0;
  for (const { buy } of buys) {
    if (absent(buy.tokens)) missing += 1;
    else total += buy.tokens;
  }
  return missing === 0
    ? { state: "observed", value: total }
    : { state: "unknown", reason: "amount unknown for " + missing + " of " + buys.length + " buys" };
}

function shareOf(tokens: SniperEvidence<bigint>, totalSupply: bigint | null): SniperEvidence<SupplyShare> {
  if (totalSupply === null) return { state: "unavailable", reason: "total supply not observed" };
  if (tokens.state !== "observed") return { state: "unknown", reason: tokens.reason };
  return { state: "observed", value: { tokens: tokens.value, totalSupply, ppm: (tokens.value * PPM) / totalSupply } };
}

function dustOf(tokens: SniperEvidence<bigint>, totalSupply: bigint | null, dustPpm: bigint): SniperEvidence<boolean> {
  if (tokens.state !== "observed") return { state: "unknown", reason: tokens.reason };
  if (tokens.value === 0n) return { state: "observed", value: true };
  if (totalSupply === null) return { state: "unavailable", reason: "dust is relative to total supply, which was not observed" };
  return { state: "observed", value: tokens.value * PPM < dustPpm * totalSupply };
}

/** Finds the cluster of a wallet. Every wallet of one supplied cluster leads to the same object. */
function clusterLookup(clusters: readonly WalletCluster[]): Record<string, ClusterMembers | undefined> {
  const byWallet = Object.create(null) as Record<string, ClusterMembers | undefined>;
  for (const cluster of clusters) {
    requireName("cluster id", cluster?.id);
    if (!Array.isArray(cluster.wallets) || !Array.isArray(cluster.funders)) {
      throw new TypeError("cluster wallets and funders must be arrays");
    }
    const members: ClusterMembers = { cluster, wallets: [], tallies: [], withCreator: null };
    for (const wallet of cluster.wallets) {
      requireName("cluster wallet", wallet);
      if (byWallet[wallet] !== undefined) throw new Error("wallet appears in more than one cluster");
      byWallet[wallet] = members;
    }
  }
  return byWallet;
}

/** Checked input with every early buyer placed: what both reports are built from. */
interface EarlyEntry {
  window: EarlySlotWindow;
  creator: string | null;
  totalSupply: bigint | null;
  dustPpm: bigint;
  /** Early buyers in entry order. Their own buys are in entry order too. */
  early: Tally[];
  /** Members of the cluster of each wallet; null when no cluster evidence was supplied. */
  byWallet: Record<string, ClusterMembers | undefined> | null;
  coverage: EarlySlotCoverage;
  limitations: string[];
}

function firstBuy(tally: Tally): Placed {
  return tally.buys[0]!;
}

/** Null when a buy in the first slot has no position, because that buy may be the first one. */
function firstPosition(tally: Tally): number | null {
  const head = firstBuy(tally);
  return tally.buys.some(buy => buy.slot === head.slot && buy.txIndex === null) ? null : head.txIndex;
}

/** Validates the input and puts the early buyers in order. Throws on contradictory evidence. */
function placeEarlyBuyers(
  input: EarlySlotInput,
  options: EarlySlotOptions,
): EarlyEntry | Extract<EarlySlotReport, { state: "unavailable" }> {
  const windowSlots = options.windowSlots ?? 3;
  if (!Number.isSafeInteger(windowSlots) || windowSlots < 1) throw new RangeError("windowSlots must be a positive safe integer");
  const dustPpm = options.dustPpm ?? 100n;
  if (typeof dustPpm !== "bigint" || dustPpm < 0n || dustPpm > PPM) throw new RangeError("dustPpm must be bigint parts per million within [0, 1000000]");
  const totalSupply = input.totalSupply;
  if (totalSupply !== null && (typeof totalSupply !== "bigint" || totalSupply <= 0n)) {
    throw new RangeError("total supply must be positive bigint units or null");
  }
  if (!Array.isArray(input.buys)) throw new TypeError("buys must be an array");

  const creation = input.creation;
  const creationSlot = creation === null ? null : requireOrdinal("creation slot", creation.slot);
  const creationTxIndex = creation === null ? null : optionalOrdinal("creation txIndex", creation.txIndex);
  const creator = creation === null ? null : optionalName("creator", creation.creator);
  if (creationSlot !== null && creationSlot > Number.MAX_SAFE_INTEGER - (windowSlots - 1)) {
    throw new RangeError("window end exceeds the safe slot range");
  }
  const byWallet = input.clusters === undefined ? null : clusterLookup(input.clusters);

  // Validate every observation and drop identical replays of one occurrence.
  const seen = Object.create(null) as Record<string, EarlyBuyObservation | undefined>;
  const distinct: EarlyBuyObservation[] = [];
  let replays = 0;
  for (const buy of input.buys) {
    const id = requireName("buy id", buy?.id);
    optionalName("buy wallet", buy.wallet);
    optionalName("buy from", buy.from);
    const slot = optionalOrdinal("buy slot", buy.slot);
    const txIndex = optionalOrdinal("buy txIndex", buy.txIndex);
    // On chain nothing of a mint trades before the mint exists: such a buy means the
    // creation slot or the buy set is wrong, whoever the buyer is.
    if (creationSlot !== null && slot !== null && (slot < creationSlot
      || (slot === creationSlot && txIndex !== null && creationTxIndex !== null && txIndex < creationTxIndex))) {
      throw new RangeError("buy precedes the recorded creation");
    }
    if (!absent(buy.tokens)) {
      if (typeof buy.tokens !== "bigint" || buy.tokens < 0n) throw new RangeError("buy tokens must be nonnegative bigint units");
      if (totalSupply !== null && buy.tokens > totalSupply) throw new RangeError("a single buy exceeds total supply");
    }
    const known = seen[id];
    if (known !== undefined) {
      if (!sameBuy(known, buy)) throw new Error("conflicting buy occurrence");
      replays += 1;
      continue;
    }
    seen[id] = buy;
    distinct.push(buy);
  }

  if (creationSlot === null) {
    return {
      state: "unavailable",
      reason: "creation slot not observed: no slot distance can be measured",
      supplied: input.buys.length,
      limitations: [...LIMITATIONS],
    };
  }

  const tallies = Object.create(null) as Record<string, Tally | undefined>;
  const tallyOf = (wallet: string): Tally => {
    const existing = tallies[wallet];
    if (existing !== undefined) return existing;
    const created: Tally = { wallet, buys: [], untimed: 0 };
    tallies[wallet] = created;
    return created;
  };
  let inWindow = 0;
  let afterWindow = 0;
  let selfTransfers = 0;
  let untimed = 0;
  let unattributed = 0;
  for (const buy of distinct) {
    if (absent(buy.wallet)) { unattributed += 1; continue; }
    const wallet = buy.wallet;
    if (buy.from === wallet) { selfTransfers += 1; continue; }
    if (absent(buy.slot)) { untimed += 1; tallyOf(wallet).untimed += 1; continue; }
    if (buy.slot - creationSlot >= windowSlots) { afterWindow += 1; continue; }
    inWindow += 1;
    tallyOf(wallet).buys.push({ buy, wallet, slot: buy.slot, txIndex: buy.txIndex ?? null });
  }

  const early: Tally[] = [];
  for (const wallet of Object.keys(tallies)) {
    const tally = tallies[wallet]!;
    if (tally.buys.length === 0) continue;
    tally.buys.sort(compareEntry);
    early.push(tally);
  }
  early.sort((a, b) => {
    const left = firstBuy(a);
    const right = firstBuy(b);
    if (left.slot !== right.slot) return left.slot - right.slot;
    const leftIndex = firstPosition(a);
    const rightIndex = firstPosition(b);
    if (leftIndex !== rightIndex) {
      if (leftIndex === null) return 1;
      if (rightIndex === null) return -1;
      return leftIndex - rightIndex;
    }
    return compareText(a.wallet, b.wallet);
  });

  // One walk in entry order collects the early buyers per cluster. Neither report
  // has to search the whole list again.
  for (const tally of early) {
    const members = byWallet?.[tally.wallet];
    if (members === undefined) continue;
    if (members.wallets.length === 0 && creator !== null) members.withCreator = members.cluster.wallets.includes(creator);
    members.wallets.push(tally.wallet);
    members.tallies.push(tally);
  }

  const complete = input.buysComplete === true && untimed === 0 && unattributed === 0;
  const limitations = [...LIMITATIONS];
  if (!complete) limitations.push("The buy set is not established as complete, so every count is a lower bound.");
  return {
    window: { creationSlot, creationTxIndex, windowSlots, lastSlot: creationSlot + (windowSlots - 1) },
    creator,
    totalSupply,
    dustPpm,
    early,
    byWallet,
    coverage: {
      supplied: input.buys.length,
      replays,
      inWindow,
      afterWindow,
      selfTransfers,
      untimed,
      unattributed,
      complete,
    },
    limitations,
  };
}

/** The clusters worth reporting. They hold two early buyers or more, or one early buyer beside a different wallet that is the creator. */
function reportedClusters({ early, byWallet, creator }: EarlyEntry): ClusterMembers[] {
  const reported: ClusterMembers[] = [];
  for (const tally of early) {
    const members = byWallet?.[tally.wallet];
    // A cluster is considered once, at its first early buyer.
    if (members === undefined || members.tallies[0] !== tally) continue;
    if (members.wallets.length >= 2 || (members.withCreator === true && members.wallets[0] !== creator)) reported.push(members);
  }
  return reported;
}

/** Everything about one reported cluster except its lists of names. */
function clusterFacts(members: ClusterMembers, totalSupply: bigint | null, funders: string) {
  const { cluster, wallets, withCreator } = members;
  const tokens = sumTokens(members.tallies.flatMap(member => member.buys));
  const supplyShare = shareOf(tokens, totalSupply);
  const facts = [wallets.length + " early " + (wallets.length === 1 ? "buyer is" : "buyers are") + " in cluster "
    + cluster.id + " (" + cluster.wallets.length + " wallets)"];
  if (cluster.funders.length > 0) facts.push("funders recorded for the cluster: " + funders);
  if (withCreator === true) facts.push("the creator is in this cluster");
  if (supplyShare.state === "observed") facts.push("together received " + shareText(supplyShare.value) + " of supply inside the window");
  else facts.push("combined share of supply " + supplyShare.state + ": " + supplyShare.reason);
  return { tokens, supplyShare, facts };
}

function totalsOf({ early, totalSupply, dustPpm }: EarlyEntry, clusters: readonly ClusterMembers[]): EarlySlotTotals {
  const tokens = sumTokens(early.flatMap(tally => tally.buys));
  let dustWallets = 0;
  for (const tally of early) {
    const dust = dustOf(sumTokens(tally.buys), totalSupply, dustPpm);
    if (dust.state === "observed" && dust.value) dustWallets += 1;
  }
  return {
    wallets: early.length,
    dustWallets,
    groupedWallets: clusters.reduce((sum, members) => sum + members.wallets.length, 0),
    tokens,
    supplyShare: shareOf(tokens, totalSupply),
  };
}

function capped(names: readonly string[], maxListed: number): CappedList {
  const listed = names.slice(0, maxListed);
  return { total: names.length, listed, omitted: names.length - listed.length };
}

/**
 * Lists the wallets that bought within the first `windowSlots` slots of a mint,
 * counting the creation slot, with the evidence behind each fact.
 *
 * Contradictory evidence throws rather than producing a report: a buy before
 * the recorded creation, a single buy larger than total supply, one occurrence
 * id with two different observations, or a wallet in two clusters. A missing
 * creation slot yields an unavailable report, not an empty list.
 *
 * Each buyer lists all the other early buyers of its cluster. When a cluster can
 * be large, use summarizeEarlyBuyerClusters for the cluster facts instead.
 */
export function findEarlySlotBuyers(input: EarlySlotInput, options: EarlySlotOptions = {}): EarlySlotReport {
  const entry = placeEarlyBuyers(input, options);
  if ("state" in entry) return entry;
  const { window, creator, totalSupply, dustPpm, early, byWallet, coverage, limitations } = entry;
  const { creationSlot, creationTxIndex } = window;

  const buyers: EarlySlotBuyer[] = early.map(tally => {
    const head = firstBuy(tally);
    const slotDistance = head.slot - creationSlot;
    const inCreationSlot = tally.buys.filter(buy => buy.slot === creationSlot);
    const inCreationTransaction = inCreationSlot.length === 0 ? false
      : creationTxIndex !== null && inCreationSlot.some(buy => buy.txIndex === creationTxIndex) ? true
        : creationTxIndex === null || inCreationSlot.some(buy => buy.txIndex === null) ? null : false;
    const isCreator = creator === null ? null : tally.wallet === creator;
    const tokens = sumTokens(tally.buys);
    const supplyShare = shareOf(tokens, totalSupply);
    const dust = dustOf(tokens, totalSupply, dustPpm);

    let cluster: SniperEvidence<EarlyBuyerClusterFact>;
    if (byWallet === null) {
      cluster = { state: "unavailable", reason: "no cluster evidence was supplied" };
    } else {
      const found = byWallet[tally.wallet];
      cluster = found === undefined
        ? { state: "unknown", reason: "no supplied cluster covers this wallet" }
        : {
            state: "observed",
            value: {
              clusterId: found.cluster.id,
              clusterSize: found.cluster.wallets.length,
              funders: [...found.cluster.funders],
              otherEarlyBuyers: found.wallets.filter(wallet => wallet !== tally.wallet),
              withCreator: found.withCreator,
            },
          };
    }

    const facts: string[] = [];
    facts.push(slotDistance === 0
      ? "bought in the creation slot (slot " + head.slot + ")"
      : "first bought " + slotDistance + (slotDistance === 1 ? " slot" : " slots") + " after creation (slot " + head.slot + ")");
    if (inCreationTransaction === true) facts.push("bought inside the creation transaction");
    if (isCreator === true) facts.push("is the token creator");
    if (tally.buys.length > 1) facts.push(tally.buys.length + " buys inside the window");
    if (tally.untimed > 0) facts.push(tally.untimed + " more " + (tally.untimed === 1 ? "buy has" : "buys have") + " no slot and may belong in the window");
    if (tokens.state === "observed") {
      facts.push("received " + tokens.value.toString() + " base units inside the window"
        + (supplyShare.state === "observed" ? " (" + shareText(supplyShare.value) + " of supply)" : ""));
    } else {
      facts.push(tokens.reason);
    }
    if (supplyShare.state === "unavailable") facts.push("share of supply unavailable: " + supplyShare.reason);
    if (dust.state === "observed" && dust.value) facts.push("dust: below " + percentText(dustPpm) + " of supply");
    if (cluster.state === "observed") {
      const fact = cluster.value;
      const others = fact.otherEarlyBuyers.length;
      facts.push("in cluster " + fact.clusterId + " (" + fact.clusterSize + " wallets) with "
        + (others === 0 ? "no other early buyer" : others + " other early " + (others === 1 ? "buyer" : "buyers")));
      if (fact.withCreator === true && isCreator !== true) facts.push("the creator is in the same cluster");
    } else {
      facts.push("cluster " + cluster.state + ": " + cluster.reason + " (not evidence of independence)");
    }

    return {
      wallet: tally.wallet,
      firstSlot: head.slot,
      firstTxIndex: firstPosition(tally),
      slotDistance,
      inCreationTransaction,
      creator: isCreator,
      buyCount: tally.buys.length,
      untimedBuys: tally.untimed,
      tokens,
      supplyShare,
      dust,
      cluster,
      evidence: tally.buys.map(buy => buy.buy.id),
      facts,
    };
  });

  const clusters = reportedClusters(entry);
  const groups = clusters.map((members): EarlyBuyerGroup => {
    const { cluster, wallets, withCreator } = members;
    const { tokens, supplyShare, facts } = clusterFacts(members, totalSupply, cluster.funders.join(", "));
    return {
      clusterId: cluster.id,
      clusterSize: cluster.wallets.length,
      funders: [...cluster.funders],
      wallets: [...wallets],
      withCreator,
      tokens,
      supplyShare,
      facts,
    };
  });

  return { state: "observed", window, buyers, groups, totals: totalsOf(entry, clusters), coverage, limitations };
}

/**
 * The cluster facts of findEarlySlotBuyers at a bounded size per cluster.
 *
 * Every cluster gives the full count of its early buyers and of its funders, but
 * lists only the first `maxListed` of each. Counts, amounts and supply shares
 * always cover the whole cluster. The lists do not depend on the input order:
 * early buyers come in entry order, and funders in text order.
 *
 * It accepts and refuses the same input as findEarlySlotBuyers. A missing
 * creation slot gives an unavailable report here too, not an empty one. With no
 * cluster evidence, the list is empty and a limitation says why.
 */
export function summarizeEarlyBuyerClusters(input: EarlySlotInput, options: EarlyBuyerClusterOptions = {}): EarlyBuyerClusterReport {
  const maxListed = options.maxListed ?? 20;
  if (!Number.isSafeInteger(maxListed) || maxListed < 1 || maxListed > MAX_LISTED_CLUSTER_WALLETS) {
    throw new RangeError("maxListed must be an integer from 1 to " + MAX_LISTED_CLUSTER_WALLETS);
  }
  const entry = placeEarlyBuyers(input, options);
  if ("state" in entry) return entry;
  const { window, totalSupply, early, byWallet, coverage, limitations } = entry;

  const reported = reportedClusters(entry);
  const clusters = reported.map((members): EarlyBuyerClusterSummary => {
    const { cluster, wallets, withCreator } = members;
    const funders = capped([...cluster.funders].sort(compareText), maxListed);
    const earlyBuyers = capped(wallets, maxListed);
    const { tokens, supplyShare, facts } = clusterFacts(members, totalSupply,
      funders.listed.join(", ") + (funders.omitted > 0 ? " and " + funders.omitted + " more" : ""));
    if (earlyBuyers.omitted > 0) facts.push("only the first " + earlyBuyers.listed.length + " early buyers are listed");
    return { clusterId: cluster.id, clusterSize: cluster.wallets.length, funders, earlyBuyers, withCreator, tokens, supplyShare, facts };
  });
  if (byWallet === null) limitations.push("No cluster evidence was supplied, so an empty cluster list shows nothing about links.");

  return {
    state: "observed",
    window,
    maxListed,
    clusters,
    withoutCluster: early.filter(tally => byWallet?.[tally.wallet] === undefined).length,
    totals: totalsOf(entry, reported),
    coverage,
    limitations,
  };
}
