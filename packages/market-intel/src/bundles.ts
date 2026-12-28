/**
 * Bundle detection.
 *
 * A "bundle" here is a set of wallets that entered a token together: same
 * slot, near-adjacent transaction indexes, and/or a shared funding source.
 * The output always carries the reason it fired so that the UI can show
 * evidence instead of an unexplained flag.
 */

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
  /** Minimum wallets to report a bundle. Default 2. */
  minWallets?: number;
}

export type BundleConfidence = "high" | "medium" | "low";

export interface Bundle {
  wallets: string[];
  firstSlot: number;
  lastSlot: number;
  tokens: bigint;
  sol: bigint;
  confidence: BundleConfidence;
  reasons: string[];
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
}

function sortByEntry(a: WalletBuy, b: WalletBuy): number {
  return a.slot === b.slot ? a.txIndex - b.txIndex : a.slot - b.slot;
}

function confidenceOf(buys: WalletBuy[], sharedFunder: boolean): BundleConfidence {
  const slots = new Set(buys.map((buy) => buy.slot));
  if (sharedFunder && slots.size === 1) {
    return "high";
  }
  if (sharedFunder || slots.size === 1) {
    return "medium";
  }
  return "low";
}

function toBundle(buys: WalletBuy[], wallets: string[], sharedFunder: boolean): Bundle {
  const slots = buys.map((buy) => buy.slot);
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
  const reasons: string[] = [];
  if (sharedFunder) {
    reasons.push("shared funding source");
  }
  if (new Set(slots).size === 1) {
    reasons.push("same slot");
  } else {
    reasons.push("adjacent slots");
  }
  if (wallets.length > 2) {
    reasons.push(wallets.length + " wallets");
  }

  return {
    wallets,
    firstSlot,
    lastSlot,
    tokens,
    sol,
    confidence: confidenceOf(buys, sharedFunder),
    reasons,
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

  const grouped = [...buys].sort(sortByEntry);
  const claimed = new Set<string>();
  const bundles: Bundle[] = [];
  const reportRun = (run: WalletBuy[], sharedFunder: boolean): void => {
    const wallets = [...new Set(run.map((buy) => buy.wallet))];
    if (wallets.length >= minWallets) {
      bundles.push(toBundle(run, wallets, sharedFunder));
      // Claim owners immediately so later runs cannot report them again.
      for (const wallet of wallets) {
        claimed.add(wallet);
      }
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

  for (const members of byFunder.values()) {
    const sorted = members.slice().sort(sortByEntry);
    let run: WalletBuy[] = [];
    for (const buy of sorted) {
      // A wallet claimed by an earlier bundle must not interrupt a run of
      // still-unclaimed wallets (as in the same-slot pass below).
      if (claimed.has(buy.wallet)) {
        continue;
      }
      const previous = run[run.length - 1];
      // The shared funder is the link, so the transaction index does not count.
      // Spreading the buys across a block must not hide them.
      const adjacent = previous !== undefined && buy.slot - previous.slot <= slotWindow;
      if (previous !== undefined && adjacent) {
        run.push(buy);
      } else {
        reportRun(run, true);
        run = claimed.has(buy.wallet) ? [] : [buy];
      }
    }
    reportRun(run, true);
  }

  let run: WalletBuy[] = [];
  const flush = (): void => {
    reportRun(run, false);
    run = [];
  };

  for (const buy of grouped) {
    if (claimed.has(buy.wallet)) {
      continue;
    }
    const previous = run[run.length - 1];
    const adjacent =
      previous !== undefined &&
      previous.slot === buy.slot &&
      buy.txIndex - previous.txIndex <= maxTxGap;
    if (previous === undefined || adjacent) {
      run.push(buy);
    } else {
      flush();
      run = claimed.has(buy.wallet) ? [] : [buy];
    }
  }
  flush();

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
  };
}
