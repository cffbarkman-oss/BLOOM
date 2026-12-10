// Independently specified synthetic base-unit F1 cases.
// Design: curve-engine-and-final-fill.md §4 (configuration A, reference
// vectors, graduation threshold) and §5a (worked vectors A–D).
import { discloseIntegerInitialization, graduationBudget, opening, quote, stateAt } from "./f1.js";
import type { CurveConfig } from "./f1.js";
import type { OracleVector } from "./types.js";

const zeroFees = [0n, 0n, 0n, 0n] as const;
export const preferred6x6 = {
  maxSupply: 1_000_000_000_000_000n,
  saleInventory: 800_000_000_000_000n,
  teamTokens: 0n,
  netPoolTokens: 200_000_000_000_000n,
  grossPoolTokens: 200_000_000_000_000n,
  netQuoteTarget: 25_000_000_000n,
  feeBps: zeroFees,
} satisfies CurveConfig;

export const toy = {
  maxSupply: 15n, saleInventory: 12n, teamTokens: 0n,
  netPoolTokens: 3n, grossPoolTokens: 3n, netQuoteTarget: 9n,
  feeBps: [1_000n, 0n, 0n, 0n],
} satisfies CurveConfig;

const minimum = {
  maxSupply: 3n, saleInventory: 2n, teamTokens: 0n,
  netPoolTokens: 1n, grossPoolTokens: 1n, netQuoteTarget: 1n,
  feeBps: zeroFees,
} satisfies CurveConfig;

const coarse = {
  maxSupply: 16n, saleInventory: 10n, teamTokens: 0n,
  netPoolTokens: 6n, grossPoolTokens: 6n, netQuoteTarget: 1n,
  feeBps: zeroFees,
} satisfies CurveConfig;

const wideScale = 4_611_686_018_427_387_903n; // (max u64 − 3) / 4, worked vector D
const wide = {
  maxSupply: 3n * wideScale, saleInventory: 2n * wideScale, teamTokens: 0n,
  netPoolTokens: wideScale, grossPoolTokens: wideScale, netQuoteTarget: wideScale,
  feeBps: zeroFees,
} satisfies CurveConfig;

const maxU64 = 18_446_744_073_709_551_615n;
// Mathematical width, not native field qualification: actual integer debit
// is max-u64 but the terminal effective quote reserve exceeds max-u64.
const wideDebit = { ...minimum, netQuoteTarget: maxU64 } satisfies CurveConfig;
const preferredWithFees = { ...preferred6x6, feeBps: [60n, 3n, 5n, 12n] } satisfies CurveConfig;

export type F1Request = {
  readonly side: "buy" | "sell";
  readonly mode: "exact-in" | "exact-out";
  readonly amount: bigint;
};

type AtState = {
  readonly config: CurveConfig;
  readonly sold: bigint;
  readonly backing: bigint;
};

export type F1VectorInput =
  | { readonly operation: "opening"; readonly config: CurveConfig }
  | (AtState & { readonly operation: "quote"; readonly request: F1Request })
  | (AtState & { readonly operation: "graduation" })
  | {
    readonly operation: "disclosure";
    readonly config: CurveConfig;
    readonly venue: { readonly tokenReserve: bigint; readonly quoteReserve: bigint };
  };

const vector = (id: string, input: F1VectorInput): OracleVector<F1VectorInput> =>
  ({ id: `f1.${id}`, synthetic: true, input });

const trade = (
  id: string, config: CurveConfig,
  side: F1Request["side"], mode: F1Request["mode"], amount: bigint,
  sold = 0n, backing = 0n,
): OracleVector<F1VectorInput> =>
  vector(id, { operation: "quote", config, sold, backing, request: { side, mode, amount } });

const budget = (id: string, config: CurveConfig, sold = 0n, backing = 0n) =>
  vector(id, { operation: "graduation", config, sold, backing });

export const f1Vectors: readonly OracleVector<F1VectorInput>[] = [
  vector("preferred.opening-6x6", { operation: "opening", config: preferred6x6 }),
  budget("preferred.opening-budget", preferred6x6),
  trade("preferred.buy-one-quote", preferred6x6, "buy", "exact-in", 1n),
  trade("preferred.buy-one-token", preferred6x6, "buy", "exact-out", 1n),
  trade("preferred.buy-small", preferred6x6, "buy", "exact-in", 1_234_567n),
  trade("preferred.sell-small", preferred6x6, "sell", "exact-in", 1_234_567n, 158_001_168_436n, 1_234_567n),
  trade("preferred.sell-one-quote", preferred6x6, "sell", "exact-out", 1n, 158_001_168_436n, 1_234_567n),
  trade("preferred.one-shot-in", preferred6x6, "buy", "exact-in", 25_000_000_000n),
  trade("preferred.one-shot-out", preferred6x6, "buy", "exact-out", 800_000_000_000_000n),
  trade("preferred.cap-minus-one", preferred6x6, "buy", "exact-in", 24_999_999_999n),
  trade("preferred.cap-plus-one", preferred6x6, "buy", "exact-in", 25_000_000_001n),
  budget("preferred.after-small-budget", preferred6x6, 158_001_168_436n, 1_234_567n),
  trade("preferred.last-in", preferred6x6, "buy", "exact-in", 24_998_765_434n, 158_001_168_436n, 1_234_567n),
  trade("preferred.last-out", preferred6x6, "buy", "exact-out", 799_841_998_831_564n, 158_001_168_436n, 1_234_567n),
  budget("preferred.graduated-budget", preferred6x6, 800_000_000_000_000n, 25_000_000_000n),
  trade("preferred.graduated-buy-refused", preferred6x6, "buy", "exact-in", 1n, 800_000_000_000_000n, 25_000_000_000n),
  trade("preferred.graduated-sell-one", preferred6x6, "sell", "exact-in", 1n, 800_000_000_000_000n, 25_000_000_000n),
  vector("preferred.integer-disclosure", {
    operation: "disclosure", config: preferred6x6,
    venue: { tokenReserve: 1_066_666_666_666_666n, quoteReserve: 8_333_333_334n },
  }),
  trade("preferred.fee-bearing-terminal", preferredWithFees, "buy", "exact-in", 25_201_612_904n),

  // Toy: opening reserves are integers; the §5a(A) worked vectors therefore
  // also apply to rational reserves and can be checked without calibration drift.
  vector("toy.opening", { operation: "opening", config: toy }),
  trade("toy.buy-zero", toy, "buy", "exact-in", 0n),
  trade("toy.buy-dust", toy, "buy", "exact-in", 1n),
  trade("toy.buy-two", toy, "buy", "exact-in", 2n),
  trade("toy.buy-five", toy, "buy", "exact-in", 5n),
  trade("toy.buy-nine-out", toy, "buy", "exact-out", 9n),
  trade("toy.sell-one", toy, "sell", "exact-in", 1n, 9n, 4n),
  trade("toy.sell-two", toy, "sell", "exact-in", 2n, 9n, 4n),
  trade("toy.sell-nine", toy, "sell", "exact-in", 9n, 9n, 4n),
  trade("toy.sell-two-out", toy, "sell", "exact-out", 2n, 9n, 4n),
  trade("toy.sell-above-held", toy, "sell", "exact-in", 10n, 9n, 4n),
  budget("toy.remaining-budget", toy, 9n, 4n),
  trade("toy.final-minus-one", toy, "buy", "exact-in", 6n, 9n, 4n),
  trade("toy.final-at-cap", toy, "buy", "exact-in", 7n, 9n, 4n),
  trade("toy.final-above-cap", toy, "buy", "exact-in", 8n, 9n, 4n),

  // With rational y0=3/2 this coarse cohort reaches S at one quote unit.
  // Its representable integer y0=2 needs two, per §5a(B).
  vector("coarse.opening", { operation: "opening", config: coarse }),
  trade("coarse.finish", coarse, "buy", "exact-in", 1n),
  vector("coarse.integer-disclosure", {
    operation: "disclosure", config: coarse,
    venue: { tokenReserve: 25n, quoteReserve: 2n },
  }),

  trade("minimum.finish-one", minimum, "buy", "exact-in", 1n),
  trade("wide.cap-minus-one", wide, "buy", "exact-in", wideScale - 1n),
  trade("wide.cap", wide, "buy", "exact-in", wideScale),
  trade("wide.cap-plus-one", wide, "buy", "exact-in", wideScale + 1n),
  trade("u64.max-minus-one", wideDebit, "buy", "exact-in", maxU64 - 1n),
  trade("u64.max-debit", wideDebit, "buy", "exact-in", maxU64),
  trade("u64.max-plus-one", wideDebit, "buy", "exact-in", maxU64 + 1n),
];

export function evaluateF1Vector(input: F1VectorInput) {
  switch (input.operation) {
    case "opening":
      return opening(input.config);
    case "quote":
      return quote(input.config, stateAt(input.config, input.sold, input.backing), input.request);
    case "graduation":
      return graduationBudget(input.config, stateAt(input.config, input.sold, input.backing));
    case "disclosure":
      return discloseIntegerInitialization(input.config, input.venue);
  }
}
