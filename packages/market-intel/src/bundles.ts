/**
 * Bundle detection.
 *
 * A "bundle" here is a set of wallets that entered a token together: same
 * slot, near-adjacent transaction indexes, and/or a shared funding source.
 * The output always carries the reason it fired so that the UI can show
 * evidence instead of an unexplained flag.
 *
 * Three kinds of evidence are kept apart, strongest first:
 * - wallets with one funder, in one slot (high) or in nearby slots (medium);
 * - wallets without a shared funder that bought right next to each other (medium);
 * - wallets whose only neighbour is in a shared-funder bundle (low).
 * No wallet is listed in two bundles, so their amounts can be added up.
 *
 * An exchange or a service funds many unrelated wallets. When the caller has
 * labelled a funder as one, sharing it is reported but links nobody.
 */

import { sharedFunders, type FunderLabel, type SharedFunder } from "./clusters.js";

export interface WalletBuy {
  wallet: string;
  slot: number;
  /** Position of the transaction inside the block. */
  txIndex: number;
  tokens: bigint;
  sol: bigint;
  /** First funding source, when the caller has resolved one. */
  funder?: string;
}

export interface BundleOptions {
  /**
   * Largest transaction-index distance between neighbouring buys inside one slot.
   * It applies to wallets with no shared funder. Default 5.
   */
  maxTxGap?: number;
  /**
   * Largest slot distance between neighbouring buys that share a funder, at any
   * transaction index. 0 links buys inside one slot only. The limit is per step,
   * so a chain of buys can span more slots. Default 1.
   */
  funderSlotWindow?: number;
  /**
   * Minimum wallets for a bundle. For a low bundle, every wallet in its unbroken
   * run of neighbouring buys counts, even if another bundle lists it. Default 2.
   */
  minWallets?: number;
  /**
   * Labels already held for funders. Sharing a labelled exchange or service is
   * no link: such wallets are bundled only when they also bought next to each other.
   */
  funderLabels?: readonly FunderLabel[];
}

export type BundleConfidence = "high" | "medium" | "low";

export interface Bundle {
  /**
   * Wallets of this bundle, in entry order. No other bundle lists them. A low
   * bundle can hold a single wallet, because its neighbours are in nextTo.
   */
  wallets: string[];
  firstSlot: number;
  lastSlot: number;
  tokens: bigint;
  sol: bigint;
  confidence: BundleConfidence;
  reasons: string[];
  /**
   * Wallets of shared-funder bundles with a buy in this slot, at most maxTxGap
   * transactions away from a buy of this bundle. Their buys are not part of this
   * bundle's amounts. Absent when there are none.
   */
  nextTo?: string[];
}

/** Wallets funded by one labelled exchange or service, close enough in time for that funder to link them otherwise. */
export interface ServiceFunding extends SharedFunder {
  /** In entry order. A wallet can also be in a bundle, for another reason. */
  wallets: string[];
  firstSlot: number;
  lastSlot: number;
}

export interface BundleReport {
  bundles: Bundle[];
  bundledWallets: number;
  /**
   * Share of the observed tokens attributed to reported bundle runs, in [0, 1].
   * It is 0 when no buy was examined: read buysExamined before treating 0 as
   * "nothing bundled".
   */
  bundledTokenShare: number;
  largestBundle: number;
  /** A 0..100 summary of the share and the largest bundle. It is 0 when no buy was examined. */
  score: number;
  /**
   * Buys the detector examined. That is every input buy, with or without a funder.
   * detectBundles always sets it. A report without it (built by hand, or
   * before the field existed) cannot show that any buy was examined, so
   * assessRisk scores it only when it reports bundled wallets or tokens.
   */
  buysExamined?: number;
  /**
   * Examined buys with no resolved funder. The same-slot pass still examines
   * them, and only the shared-funder pass cannot see them.
   */
  withoutFunder?: number;
  /**
   * Shared funding that a label kept from forming a bundle. It adds nothing to
   * the counts, the share or the score. Absent when no label changed anything.
   */
  serviceFunding?: ServiceFunding[];
}

/** What ties a run together: its funder, its place in the block, or a neighbour in a shared-funder bundle. */
type BundleLink = "funder" | "slot" | "neighbour";

function sortByEntry(a: WalletBuy, b: WalletBuy): number {
  return a.slot === b.slot ? a.txIndex - b.txIndex : a.slot - b.slot;
}

function walletsOf(buys: WalletBuy[]): string[] {
  return [...new Set(buys.map((buy) => buy.wallet))];
}

/**
 * Cuts buys in entry order into runs whose neighbours are linked. A wallet
 * that is not open is skipped and does not break a run. Reporting a run can
 * close its wallets, so the next buy is asked again.
 */
function eachRun(
  buys: WalletBuy[],
  linked: (previous: WalletBuy, next: WalletBuy) => boolean,
  isOpen: (wallet: string) => boolean,
  visit: (run: WalletBuy[]) => void,
): void {
  let run: WalletBuy[] = [];
  for (const buy of buys) {
    if (!isOpen(buy.wallet)) {
      continue;
    }
    const previous = run[run.length - 1];
    if (previous !== undefined && !linked(previous, buy)) {
      visit(run);
      run = [];
      if (!isOpen(buy.wallet)) {
        continue;
      }
    }
    run.push(buy);
  }
  if (run.length > 0) {
    visit(run);
  }
}

function toBundle(buys: WalletBuy[], wallets: string[], link: BundleLink, nextTo: string[]): Bundle {
  let tokens = 0n;
  let sol = 0n;
  let firstSlot = Infinity;
  let lastSlot = -Infinity;
  for (const buy of buys) {
    tokens += buy.tokens;
    sol += buy.sol;
    firstSlot = Math.min(firstSlot, buy.slot);
    lastSlot = Math.max(lastSlot, buy.slot);
  }
  const oneSlot = firstSlot === lastSlot;
  const reasons: string[] = [];
  if (link === "funder") {
    reasons.push("shared funding source");
  }
  reasons.push(oneSlot ? "same slot" : "adjacent slots");
  if (wallets.length > 2) {
    reasons.push(wallets.length + " wallets");
  }
  if (nextTo.length > 0) {
    reasons.push("next to a wallet of a shared-funder bundle");
  }

  return {
    wallets,
    firstSlot,
    lastSlot,
    tokens,
    sol,
    confidence: link === "neighbour" ? "low" : link === "funder" && oneSlot ? "high" : "medium",
    reasons,
    ...(nextTo.length > 0 ? { nextTo: [...nextTo] } : {}),
  };
}

function totalTokens(buys: WalletBuy[]): bigint {
  let total = 0n;
  for (const buy of buys) {
    total += buy.tokens;
  }
  return total;
}

/**
 * Detects bundles in a token's early buy set.
 *
 * Pass the first buys of a mint (roughly the first block or two); the heuristic
 * is about entry timing, not lifetime accumulation.
 */
export function detectBundles(buys: WalletBuy[], options: BundleOptions = {}): BundleReport {
  const maxTxGap = options.maxTxGap ?? 5;
  const slotWindow = options.funderSlotWindow ?? 1;
  const minWallets = Math.max(2, options.minWallets ?? 2);

  const labelled = sharedFunders(options.funderLabels);

  const grouped = [...buys].sort(sortByEntry);
  const claimed = new Set<string>();
  const isOpen = (wallet: string): boolean => !claimed.has(wallet);
  const bundles: Bundle[] = [];
  const report = (run: WalletBuy[], wallets: string[], link: BundleLink, nextTo: string[] = []): void => {
    bundles.push(toBundle(run, wallets, link, nextTo));
    // Claim owners immediately so later runs cannot report them again.
    for (const wallet of wallets) {
      claimed.add(wallet);
    }
  };

  const byFunder = new Map<string, WalletBuy[]>();
  let withoutFunder = 0;
  for (const buy of grouped) {
    if (buy.funder === undefined) {
      // Counted, not dropped: the same-slot pass below still examines it.
      withoutFunder += 1;
      continue;
    }
    const members = byFunder.get(buy.funder) ?? [];
    members.push(buy);
    byFunder.set(buy.funder, members);
  }

  // The shared funder is the link, so the transaction index does not count.
  // Spreading the buys across a block must not hide them.
  const withinSlots = (previous: WalletBuy, next: WalletBuy): boolean => next.slot - previous.slot <= slotWindow;
  const serviceFunding: ServiceFunding[] = [];
  for (const [funder, members] of byFunder) {
    const label = labelled[funder];
    if (label !== undefined) {
      // Kept as evidence, but it claims nobody: the same-slot pass judges these wallets on their own.
      eachRun(members, withinSlots, () => true, (run) => {
        const wallets = walletsOf(run);
        if (wallets.length >= minWallets) {
          serviceFunding.push({ ...label, wallets, firstSlot: run[0]!.slot, lastSlot: run[run.length - 1]!.slot });
        }
      });
      continue;
    }
    // A wallet claimed by an earlier bundle must not interrupt a run of
    // still-unclaimed wallets (as in the same-slot pass below).
    eachRun(members, withinSlots, isOpen, (run) => {
      const wallets = walletsOf(run);
      if (wallets.length >= minWallets) {
        report(run, wallets, "funder");
      }
    });
  }

  // Neighbouring buys inside one slot, whoever made them. A funder's claim takes
  // a wallet into another bundle, but it does not undo who bought next to whom.
  const funded = new Set(claimed);
  const adjacent = (previous: WalletBuy, next: WalletBuy): boolean =>
    previous.slot === next.slot && next.txIndex - previous.txIndex <= maxTxGap;
  const neighbourhoods: { all: WalletBuy[]; fundedBuys: WalletBuy[] }[] = [];
  eachRun(grouped, adjacent, () => true, (all) => {
    neighbourhoods.push({ all, fundedBuys: all.filter((buy) => funded.has(buy.wallet)) });
  });
  // The funded buys within reach of a run. No step inside a run is longer than
  // maxTxGap, so whatever lies between its two ends is within reach.
  const besideRun = (run: WalletBuy[], fundedBuys: WalletBuy[]): WalletBuy[] => {
    const from = run[0]!.txIndex - maxTxGap;
    const to = run[run.length - 1]!.txIndex + maxTxGap;
    return fundedBuys.filter((buy) => buy.txIndex >= from && buy.txIndex <= to);
  };

  // First the wallets that are neighbours without the help of a funded wallet.
  for (const { all, fundedBuys } of neighbourhoods) {
    eachRun(all, adjacent, isOpen, (run) => {
      const wallets = walletsOf(run);
      if (wallets.length >= minWallets) {
        report(run, wallets, "slot", walletsOf(besideRun(run, fundedBuys)));
      }
    });
  }
  // Then the wallets that only a funded wallet connects. They stay outside its
  // bundle: standing next to it is weaker evidence than sharing its funder. A run
  // that only touches a wallet of another bundle has no such neighbour.
  for (const { all, fundedBuys } of neighbourhoods) {
    const rest: { run: WalletBuy[]; beside: WalletBuy[] }[] = [];
    eachRun(all, adjacent, isOpen, (run) => {
      const beside = besideRun(run, fundedBuys);
      if (beside.length > 0) {
        rest.push({ run, beside });
      }
    });
    if (rest.length > 0 && walletsOf(all).length >= minWallets) {
      const buysLeft = rest.flatMap(({ run }) => run);
      report(buysLeft, walletsOf(buysLeft), "neighbour", walletsOf(rest.flatMap(({ beside }) => beside)));
    }
  }

  const allTokens = totalTokens(grouped);
  let bundledTokens = 0n;
  const bundledWallets = new Set<string>();
  let largest = 0;
  for (const bundle of bundles) {
    bundledTokens += bundle.tokens;
    largest = Math.max(largest, bundle.wallets.length);
    for (const wallet of bundle.wallets) {
      bundledWallets.add(wallet);
    }
  }

  // With no examined buy the share is a placeholder 0. The buysExamined count
  // below tells that case apart from examined buys.
  const share = allTokens === 0n ? 0 : Number(bundledTokens) / Number(allTokens);
  const sizeFactor = Math.min(1, largest / 10);
  const score = Math.round(100 * (0.7 * share + 0.3 * sizeFactor));

  return {
    bundles,
    bundledWallets: bundledWallets.size,
    bundledTokenShare: share,
    largestBundle: largest,
    score,
    buysExamined: grouped.length,
    withoutFunder,
    ...(serviceFunding.length > 0 ? { serviceFunding } : {}),
  };
}
