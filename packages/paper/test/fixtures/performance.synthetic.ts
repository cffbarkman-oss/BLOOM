import {
  PAPER_QUOTE_ASSET, referenceDisclosure,
  type PaperAccount, type PaperExternalFlow, type PaperFill, type PaperObservation, type PaperPerformanceInput,
} from "../../src/index.js";
import { fillFixture, orderFixture } from "./ledger.synthetic.js";

export const performanceFixture = {
  synthetic: true,
  seed: 42,
  openedAtMs: 1000,
  endsAtMs: 3000,
  initialEquity: 1_000_000n,
} as const;

export function seen<T>(value: T): PaperObservation<T> {
  return { status: "observed", value };
}

export function performanceAccount(): PaperAccount {
  return {
    mode: "paper", id: "paper:account:synthetic-performance", creatorId: "synthetic-creator",
    quoteAsset: PAPER_QUOTE_ASSET, openedAtMs: performanceFixture.openedAtMs,
    resetFrom: null, disclosure: referenceDisclosure(performanceFixture.seed),
  };
}

export function performanceInput(account: PaperAccount, patch: Partial<PaperPerformanceInput> = {}): PaperPerformanceInput {
  return {
    mode: "paper", disclosure: account.disclosure, accountId: account.id, quoteAsset: PAPER_QUOTE_ASSET,
    startsAtMs: account.openedAtMs, endsAtMs: performanceFixture.endsAtMs,
    fillHistory: seen([]), marks: seen([]), externalFlows: seen([]),
    startingEquity: seen(performanceFixture.initialEquity), endingEquity: seen(performanceFixture.initialEquity),
    ...patch,
  };
}

export function depositWithGrowth(): PaperExternalFlow {
  return {
    id: "paper:flow:synthetic-deposit", kind: "deposit", atMs: 2000, quoteUnits: 500_000n,
    equityBefore: seen(1_100_000n), equityAfter: seen(1_600_000n),
  };
}

export function performanceFills(account: PaperAccount): readonly PaperFill[] {
  // Reverse lexical ids deliberately: at an equal millisecond timestamp append-order must win.
  const buy = orderFixture(account, "z-buy", { baseUnits: 10n });
  const sell = orderFixture(account, "a-sell", { side: "sell", baseUnits: 4n });
  return [
    fillFixture(buy, { quoteUnits: 100n, filledAtMs: 1501 }),
    fillFixture(sell, { quoteUnits: 60n, filledAtMs: 1501 }),
  ];
}

export function weightedAverageFills(account: PaperAccount): readonly PaperFill[] {
  // Three different ids at the same timestamp, with fractional cost allocations in both methods.
  const first = orderFixture(account, "z-first", { baseUnits: 2n });
  const second = orderFixture(account, "y-second", { baseUnits: 2n });
  const sell = orderFixture(account, "a-sell", { side: "sell", baseUnits: 3n });
  return [
    fillFixture(first, { quoteUnits: 1n, filledAtMs: 1501 }),
    fillFixture(second, { quoteUnits: 2n, filledAtMs: 1501 }),
    fillFixture(sell, { quoteUnits: 6n, filledAtMs: 1501 }),
  ];
}
