import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { PnlError, computePosition, portfolio, type Portfolio } from "../src/pnl.js";
import { renderPnlCard } from "../src/card.js";
import { DrawdownInputError, drawdownStats, type DrawdownEpisode, type DrawdownReport, type EquityPoint } from "../src/drawdown.js";
import {
  periodFees, positionFees,
  type FeeAmount, type FeeFill, type FeeTotal, type FeeWindow, type PositionFees,
} from "../src/fee-breakdown.js";
import {
  reconcilePnlCardMetrics, type PnlCardIssue, type PnlCardIssueCode, type PnlCardMetricsInput,
} from "../src/card-reconciliation.js";

// Synthetic, offline fixtures only: no recorded transaction, no network call and no key.
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLET = "paper-wallet";
const WINDOW: FeeWindow = { start: 150, end: 400 };
const UNIT = { unit: "lamports" };

const known = (amount: bigint): FeeAmount => ({ status: "known", amount });
const unknown = (reason: string): FeeAmount => ({ status: "unknown", reason });
const complete = (amount: bigint): FeeTotal => ({ status: "complete", amount });

function fill(id: string, patch: Partial<FeeFill>): FeeFill {
  return {
    id, wallet: WALLET, mint: "mint-a", side: "buy", baseSize: 1_000n, quoteSize: 1_000_000n,
    quoteMint: SOL, quoteDecimals: 9, at: 100, signature: "tx-" + id,
    fees: { network: known(5_000n), priority: known(0n), venue: known(0n) },
    ...patch,
  };
}

// tx-1 trades both mints, so its network and priority fees show in each position but only once for the wallet.
const FILLS: readonly FeeFill[] = [
  fill("a1", { mint: "mint-a", baseSize: 1_000n, quoteSize: 1_000_000n, at: 100, signature: "tx-1",
    fees: { network: known(5_000n), priority: known(20_000n), venue: known(25_000n) } }),
  fill("b1", { mint: "mint-b", baseSize: 500n, quoteSize: 300_000n, at: 100, signature: "tx-1",
    fees: { network: known(5_000n), priority: known(20_000n), venue: known(3_000n) } }),
  fill("a2", { mint: "mint-a", side: "sell", baseSize: 400n, quoteSize: 500_000n, at: 200, signature: "tx-2",
    fees: { network: known(5_000n), priority: known(1_234n), venue: known(12_500n) } }),
  fill("b2", { mint: "mint-b", side: "sell", baseSize: 500n, quoteSize: 450_000n, at: 300, signature: "tx-3",
    fees: { network: known(5_000n), priority: known(0n), venue: known(1_500n) } }),
  fill("z1", { wallet: "other-wallet", at: 250, signature: "tx-9" }),
];

// Two drawdowns of 200: 1,000 -> 800 (recovered at 1,100), then 1,100 -> 900 (still open).
const EQUITY: readonly EquityPoint[] = [
  { atMs: 0, equity: 1_000n }, { atMs: 1_000, equity: 800n }, { atMs: 2_000, equity: 1_100n },
  { atMs: 3_000, equity: 900n }, { atMs: 4_000, equity: 1_000n },
];

const PRICES = { "mint-a": { numerator: 1_200n, denominator: 1n } };

type Drawn = Extract<DrawdownReport, { status: "drawdown" }>;

function mintsOf(fills: readonly FeeFill[]): string[] {
  return [...new Set(fills.filter((one) => one.wallet === WALLET).map((one) => one.mint))].sort();
}

/** Every report computed by the package's own functions from the same fills and series. */
function honest(fills: readonly FeeFill[] = FILLS, equity: readonly EquityPoint[] = EQUITY): PnlCardMetricsInput {
  const book = portfolio([...fills], WALLET, PRICES);
  return {
    wallet: WALLET, fills, window: WINDOW,
    positions: mintsOf(fills).map((mint) => positionFees(fills, WALLET, mint)),
    period: periodFees(fills, WALLET, WINDOW),
    equity, drawdown: drawdownStats(equity),
    card: { portfolio: book, options: UNIT, svg: renderPnlCard(book, UNIT) },
  };
}

function drawn(input: PnlCardMetricsInput): Drawn {
  assert.equal(input.drawdown.status, "drawdown");
  return input.drawdown as Drawn;
}

/** Changes one drawdown everywhere the report names it, as an edit to the shared object would. */
function withEpisode(report: Drawn, index: number, patch: Partial<DrawdownEpisode>): Drawn {
  const old = report.episodes[index]!;
  const changed: DrawdownEpisode = { ...old, ...patch };
  const swap = (episode: DrawdownEpisode): DrawdownEpisode => (episode === old ? changed : episode);
  const relative = report.maxRelativeDrawdown;
  return {
    ...report,
    episodes: report.episodes.map(swap),
    maxDrawdown: swap(report.maxDrawdown),
    longestDrawdown: swap(report.longestDrawdown),
    maxRelativeDrawdown: relative.status === "observed" ? { ...relative, episode: swap(relative.episode) } : relative,
  };
}

function withPosition(input: PnlCardMetricsInput, index: number, patch: Partial<PositionFees>): PnlCardMetricsInput {
  return { ...input, positions: input.positions.map((position, i) => (i === index ? { ...position, ...patch } : position)) };
}

function withBook(input: PnlCardMetricsInput, book: Portfolio): PnlCardMetricsInput {
  return { ...input, card: { portfolio: book, options: UNIT, svg: renderPnlCard(book, UNIT) } };
}

const issuesOf = (input: PnlCardMetricsInput): readonly PnlCardIssue[] => reconcilePnlCardMetrics(input).issues;
const fieldsOf = (issues: readonly PnlCardIssue[], code?: PnlCardIssueCode): string[] =>
  issues.filter((issue) => code === undefined || issue.code === code).map((issue) => issue.field);

test("honest reports of one wallet reconcile with no issue and leave the input unchanged", () => {
  const input = honest();
  const before = structuredClone(input);
  const result = reconcilePnlCardMetrics(input);
  assert.deepEqual(result, {
    purpose: "reporting-only", status: "consistent", wallet: WALLET, fillCount: 4, mints: ["mint-a", "mint-b"],
    feesComplete: true, drawdownStatus: "drawdown", issues: [],
  });
  assert.deepEqual(reconcilePnlCardMetrics(input), result);
  assert.deepEqual(input, before);
});

test("the fixture's fee figures match a hand count, shared transaction included", () => {
  const [a, b] = honest().positions;
  // Position A: tx-1 and tx-2. Position B: tx-1 and tx-3. Lamports throughout.
  assert.deepEqual([a!.network, a!.priority, a!.totalLamports, a!.sharedTransactions],
    [complete(10_000n), complete(21_234n), complete(68_734n), 1]);
  assert.deepEqual([b!.network, b!.priority, b!.totalLamports, b!.sharedTransactions],
    [complete(10_000n), complete(20_000n), complete(34_500n), 1]);
  // The wallet paid 78,234 once; positions add to 25,000 more, which is tx-1's network and priority again.
  assert.deepEqual(periodFees(FILLS, WALLET, { start: 0, end: 1_000 }).totalLamports, complete(78_234n));
  assert.equal(68_734n + 34_500n - 78_234n, 5_000n + 20_000n);
  // Window [150, 400) holds a2 and b2 only.
  assert.deepEqual(honest().period.totalLamports, complete(25_234n));
});

test("a venue fee one lamport off on one breakdown line is a mismatch on exactly that line", () => {
  const input = honest();
  const a = input.positions[0]!;
  const tampered = withPosition(input, 0, {
    breakdown: a.breakdown.map((line, i) => (i === 1 ? { ...line, venue: known(12_501n) } : line)),
  });
  const result = reconcilePnlCardMetrics(tampered);
  assert.equal(result.status, "inconsistent");
  assert.deepEqual(result.issues, [{
    code: "breakdown-mismatch", subject: "fee position mint-a", field: "breakdown[1].venue",
    expected: "{status: \"known\", amount: 12500n}", actual: "{status: \"known\", amount: 12501n}",
  }]);
});

test("position totals one lamport off their own lines fail conservation, each on its field", () => {
  let tampered = withPosition(honest(), 0, { totalLamports: complete(68_735n) });
  tampered = withPosition(tampered, 1, { network: complete(9_999n) });
  assert.deepEqual(issuesOf(tampered), [
    { code: "fee-total-mismatch", subject: "fee position mint-a", field: "totalLamports",
      expected: "{status: \"complete\", amount: 68734n}", actual: "{status: \"complete\", amount: 68735n}" },
    { code: "fee-total-mismatch", subject: "fee position mint-b", field: "network",
      expected: "{status: \"complete\", amount: 10000n}", actual: "{status: \"complete\", amount: 9999n}" },
  ]);
});

test("an unknown fee shown as zero, or an incomplete total that also claims an amount, is caught", () => {
  const fills = FILLS.map((one) => (one.id === "b2"
    ? { ...one, fees: { ...one.fees, priority: unknown("priority fee not in the event") } } : one));
  const input = honest(fills);
  const clean = reconcilePnlCardMetrics(input);
  assert.equal(clean.status, "consistent");
  assert.equal(clean.feesComplete, false);
  assert.deepEqual(input.period.priority, { status: "incomplete", knownAmount: 1_234n, unknown: 1 });

  // A producer that reads the unknown priority fee as 0 claims complete figures.
  const silentZero = { ...input, period: { ...input.period, priority: complete(1_234n), totalLamports: complete(25_234n), complete: true } };
  const issues = issuesOf(silentZero);
  assert.deepEqual(fieldsOf(issues, "fee-total-mismatch"), ["priority", "totalLamports", "complete"]);
  assert.equal(issues.length, 3);

  // An incomplete total never carries an amount, so a partial sum cannot be read as the whole.
  const sneaked = { status: "incomplete", knownAmount: 20_000n, unknown: 1, amount: 20_000n } as unknown as FeeTotal;
  const partial = withPosition(input, 1, { priority: sneaked });
  assert.deepEqual(issuesOf(partial), [{
    code: "fee-total-mismatch", subject: "fee position mint-b", field: "priority",
    expected: "{status: \"incomplete\", knownAmount: 20000n, unknown: 1}",
    actual: "{status: \"incomplete\", knownAmount: 20000n, unknown: 1, amount: 20000n}",
  }]);
});

test("a missing, an extra and a duplicated fee position are each named, and nothing else is", () => {
  const input = honest();
  const a = input.positions[0]!;
  const issues = issuesOf({ ...input, positions: [a, a, positionFees(FILLS, WALLET, "mint-z")] });
  assert.deepEqual(issues, [
    { code: "position-duplicate", subject: "fee position mint-a", field: "mint", expected: "one report", actual: "another at #1" },
    { code: "position-unexpected", subject: "fee position #2", field: "mint", expected: "a mint the wallet traded", actual: "\"mint-z\"" },
    { code: "position-missing", subject: "fee position mint-b", field: "mint", expected: "one report", actual: "none" },
  ]);
});

test("reports for another wallet or another window are scope mismatches and do not conserve", () => {
  const input = honest();
  const foreign = withPosition(input, 0, { wallet: "other-wallet" });
  assert.deepEqual(issuesOf(foreign).map((issue) => [issue.code, issue.field]), [["scope-mismatch", "wallet"]]);

  const wider = { ...input, period: periodFees(FILLS, WALLET, { start: 0, end: 400 }) };
  const issues = issuesOf(wider);
  assert.deepEqual(issues.map((issue) => [issue.code, issue.field]), [
    ["scope-mismatch", "start"],
    ["fee-total-mismatch", "fillCount"], ["fee-total-mismatch", "transactionCount"],
    ["fee-total-mismatch", "network"], ["fee-total-mismatch", "priority"],
    ["fee-total-mismatch", "venue[0].fillCount"], ["fee-total-mismatch", "venue[0].total"],
    ["fee-total-mismatch", "totalLamports"],
  ]);
  assert.equal(issues[7]!.expected, "{status: \"complete\", amount: 25234n}");
  assert.equal(issues[7]!.actual, "{status: \"complete\", amount: 78234n}");
});

test("Bark's line stays at 0 bps and 0 in every total and every fill", () => {
  const input = honest();
  const a = input.positions[0]!;
  const tampered = withPosition(input, 0, {
    bark: { bps: 0, amount: 1n } as unknown as PositionFees["bark"],
    breakdown: a.breakdown.map((line, i) => (i === 0 ? { ...line, bark: { bps: 25, amount: 0n } as unknown as typeof line.bark } : line)),
  });
  assert.deepEqual(issuesOf(tampered).map((issue) => [issue.code, issue.field, issue.actual]), [
    ["fee-total-mismatch", "bark", "{bps: 0, amount: 1n}"],
    ["breakdown-mismatch", "breakdown[0].bark", "{bps: 25, amount: 0n}"],
  ]);
});

test("a drawdown with peak and trough swapped is an inversion, not only a mismatch", () => {
  const input = honest();
  const report = drawn(input);
  const swapped = withEpisode(report, 0, { peakEquity: 800n, troughEquity: 1_000n });
  const issues = issuesOf({ ...input, drawdown: swapped });
  assert.deepEqual(issues.filter((issue) => issue.code === "drawdown-inversion"), [{
    code: "drawdown-inversion", subject: "drawdown", field: "episodes[0].troughEquity",
    expected: "below the peak 800n", actual: "1000n",
  }]);
  assert.deepEqual(fieldsOf(issues, "drawdown-mismatch"), [
    "episodes[0].peakEquity", "episodes[0].troughEquity", "maxDrawdown", "maxRelativeDrawdown", "longestDrawdown",
  ]);
  assert.ok(issues.some((issue) => issue.code === "drawdown-bound" && issue.field === "episodes[0].amount"
    && issue.expected === "-200n (peak - trough)" && issue.actual === "200n"));
});

test("backward drawdown times are inversions: a recovery before its trough, or overlapping drawdowns", () => {
  const input = honest();
  const report = drawn(input);
  const early = withEpisode(report, 0, {
    recovery: { status: "recovered", atMs: 500, equity: 1_100n, troughToRecoveryMs: 1_000 },
  });
  assert.deepEqual(issuesOf({ ...input, drawdown: early }).filter((issue) => issue.code === "drawdown-inversion"), [{
    code: "drawdown-inversion", subject: "drawdown", field: "episodes[0].recovery.atMs",
    expected: "after the trough at 1000", actual: "500",
  }]);
  const overlap = withEpisode(report, 1, { peakAtMs: 1_500 });
  const issues = issuesOf({ ...input, drawdown: overlap });
  assert.deepEqual(issues.filter((issue) => issue.code === "drawdown-inversion"), [{
    code: "drawdown-inversion", subject: "drawdown", field: "episodes[1].peakAtMs",
    expected: "at or after 2000, where the drawdown before ended", actual: "1500",
  }]);
  assert.deepEqual(fieldsOf(issues, "drawdown-bound"), ["episodes[1].declineMs", "episodes[1].durationMs"]);
});

test("bps rounded down, and a tie handed to the later drawdown, break the report's own bounds", () => {
  const input = honest();
  const report = drawn(input);
  // 200 * 10,000 / 1,100 = 1,818.18..., so the honest figure is 1,819.
  const floored = withEpisode(report, 1, { bps: { status: "observed", value: 1_818n, rounding: "ceil" } });
  assert.deepEqual(issuesOf({ ...input, drawdown: floored }).filter((issue) => issue.code === "drawdown-bound"), [{
    code: "drawdown-bound", subject: "drawdown", field: "episodes[1].bps", expected: "observed 1819n, rounded up",
    actual: "{status: \"observed\", value: 1818n, rounding: \"ceil\"}",
  }]);
  // Both drawdowns lose 200 over 2,000 ms, so the earliest is the largest and the longest.
  const later = { ...report, maxDrawdown: report.episodes[1]!, longestDrawdown: report.episodes[1]! };
  const issues = issuesOf({ ...input, drawdown: later });
  assert.deepEqual(fieldsOf(issues, "drawdown-mismatch"), ["maxDrawdown", "longestDrawdown"]);
  assert.deepEqual(issues.filter((issue) => issue.code === "drawdown-bound").map((issue) => [issue.field, issue.expected, issue.actual]), [
    ["maxDrawdown", "episodes[0] (largest amount, earliest on a tie)", "episodes[1]"],
    ["longestDrawdown", "episodes[0] (longest, earliest on a tie)", "episodes[1]"],
  ]);
});

test("a peak at or below zero has no bps and no largest ratio; only the last drawdown may stay open", () => {
  const equity: EquityPoint[] = [
    { atMs: 0, equity: -100n }, { atMs: 1_000, equity: -300n }, { atMs: 2_000, equity: -50n },
    { atMs: 3_000, equity: 500n }, { atMs: 4_000, equity: 200n },
  ];
  const input = honest(FILLS, equity);
  assert.equal(reconcilePnlCardMetrics(input).status, "consistent");
  const report = drawn(input);
  const rated: Drawn = {
    ...withEpisode(report, 0, { bps: { status: "observed", value: 0n, rounding: "ceil" } }),
    maxRelativeDrawdown: { status: "observed", episode: report.episodes[1]! },
  };
  assert.deepEqual(issuesOf({ ...input, drawdown: rated }).filter((issue) => issue.code === "drawdown-bound")
    .map((issue) => [issue.field, issue.expected]), [
    ["episodes[0].bps", "unavailable: the peak is not above 0"],
    ["maxRelativeDrawdown", "{status: \"unavailable\", reason: \"peak-not-positive\", unratedEpisodes: 1}"],
  ]);
  const open = withEpisode(report, 0, { recovery: { status: "not-recovered", asOfMs: 4_000 } });
  assert.deepEqual(issuesOf({ ...input, drawdown: open }).filter((issue) => issue.code === "drawdown-bound")
    .map((issue) => issue.field), ["episodes[0].recovery.status", "episodes[0].durationMs"]);
});

test("one equity point is insufficient, and a report calling it no drawdown is refused field by field", () => {
  const input = honest(FILLS, [{ atMs: 0, equity: 1_000n }]);
  const clean = reconcilePnlCardMetrics(input);
  assert.deepEqual([clean.status, clean.drawdownStatus], ["consistent", "insufficient"]);
  const zero: DrawdownReport = { purpose: "reporting-only", status: "no-drawdown", points: 1, firstAtMs: 0, lastAtMs: 0 };
  assert.deepEqual(issuesOf({ ...input, drawdown: zero }).map((issue) => [issue.code, issue.field, issue.actual]), [
    ["drawdown-mismatch", "status", "\"no-drawdown\""],
    ["drawdown-mismatch", "reason", "absent"],
    ["drawdown-mismatch", "firstAtMs", "0"],
    ["drawdown-mismatch", "lastAtMs", "0"],
  ]);
});

test("an edited realized line in the SVG is a render mismatch on that line", () => {
  const input = honest();
  const svg = input.card.svg;
  assert.ok(svg.includes("Realized: +250000 lamports"));
  const edited = { ...input, card: { ...input.card, svg: svg.replace("Realized: +250000", "Realized: +260000") } };
  const issues = issuesOf(edited);
  assert.deepEqual(issues.map((issue) => [issue.code, issue.field]), [["card-render-mismatch", "svg line 5"]]);
  assert.ok(issues[0]!.expected.endsWith("Realized: +250000 lamports</text>\""));
  assert.ok(issues[0]!.actual.endsWith("Realized: +260000 lamports</text>\""));
});

test("a card portfolio that disagrees with the fills is caught even when its SVG matches it", () => {
  const input = honest();
  const book = input.card.portfolio;
  const inflated = withBook(input, { ...book, realizedPnl: 260_000n });
  assert.deepEqual(issuesOf(inflated), [{
    code: "card-total-mismatch", subject: "card", field: "realizedPnl",
    expected: "250000n (sum of the positions)", actual: "260000n",
  }]);
  // Internally consistent but stale: mint-b's realized figure and the total both moved by 10,000.
  const stale = withBook(input, {
    ...book, realizedPnl: 260_000n,
    positions: book.positions.map((position) => (position.mint === "mint-b"
      ? { ...position, realizedPnl: 160_000n, orderUnknown: true } : position)),
  });
  assert.deepEqual(issuesOf(stale).map((issue) => [issue.code, issue.subject, issue.field]), [
    ["card-position-mismatch", "card position mint-b", "realizedPnl"],
    ["card-position-mismatch", "card position mint-b", "orderUnknown"],
    ["card-total-mismatch", "card", "realizedPnl"],
  ]);
});

test("a card rendered from data that changes between reads is flagged as nondeterministic", () => {
  const input = honest();
  const book = input.card.portfolio;
  let reads = 0;
  const flaky: Portfolio = {
    wallet: book.wallet, positions: book.positions, unrealizedPnl: book.unrealizedPnl, unvalued: book.unvalued,
    get realizedPnl(): bigint {
      reads += 1;
      return reads % 2 === 1 ? 250_001n : 250_000n;
    },
  };
  const issues = issuesOf({ ...input, card: { ...input.card, portfolio: flaky } });
  const flagged = issues.find((issue) => issue.code === "card-nondeterministic");
  assert.deepEqual(flagged && [flagged.field, flagged.expected.includes("+250001"), flagged.actual.includes("+250000")],
    ["svg line 5", true, true]);
});

test("unvalued mints must be held and named once, and one card cannot span two quote denominations", () => {
  const input = honest();
  const book = input.card.portfolio;
  assert.deepEqual(issuesOf(withBook(input, { ...book, unvalued: ["mint-a", "mint-a", "mint-b"] })), [
    { code: "card-total-mismatch", subject: "card", field: "unvalued[1]", expected: "a held mint, named once", actual: "\"mint-a\"" },
    { code: "card-total-mismatch", subject: "card", field: "unvalued[2]", expected: "a held mint, named once", actual: "\"mint-b\"" },
  ]);

  const mixed = FILLS.map((one) => (one.mint === "mint-b" ? { ...one, quoteMint: USDC, quoteDecimals: 6 } : one));
  assert.throws(() => portfolio([...mixed], WALLET), PnlError);
  const positions = ["mint-a", "mint-b"].map((mint) => computePosition([...mixed], WALLET, mint));
  const handMade: Portfolio = {
    wallet: WALLET, positions, realizedPnl: 250_000n, unrealizedPnl: 0n, unvalued: ["mint-a"],
  };
  const fees = {
    ...input, fills: mixed, positions: ["mint-a", "mint-b"].map((mint) => positionFees(mixed, WALLET, mint)),
    period: periodFees(mixed, WALLET, WINDOW),
  };
  assert.deepEqual(issuesOf(withBook(fees, handMade)), [{
    code: "card-total-mismatch", subject: "card", field: "quote denomination",
    expected: "one quote denomination", actual: "2 denominations",
  }]);
});

test("refused input throws instead of reconciling, as the source functions do", () => {
  const input = honest();
  assert.throws(() => reconcilePnlCardMetrics({ ...input, wallet: "" }), PnlError);
  assert.throws(() => reconcilePnlCardMetrics({ ...input, fills: "fills" as unknown as FeeFill[] }), PnlError);
  assert.throws(() => reconcilePnlCardMetrics({ ...input, window: { start: 400, end: 150 } }), PnlError);
  assert.throws(() => reconcilePnlCardMetrics({ ...input, positions: {} as unknown as PositionFees[] }), PnlError);
  assert.throws(() => reconcilePnlCardMetrics({ ...input, card: null as unknown as PnlCardMetricsInput["card"] }), PnlError);
  assert.throws(() => reconcilePnlCardMetrics({ ...input, equity: [EQUITY[1]!, EQUITY[0]!] }),
    (error: unknown) => error instanceof DrawdownInputError && error.code === "unordered-timestamps");
  assert.throws(() => reconcilePnlCardMetrics({ ...input, card: { ...input.card, options: { unit: "lamports\n" } } }), RangeError);

  // One fill id under two mints would count its fees twice in a period.
  const repeated = [...FILLS, fill("a1", { mint: "mint-b", at: 500, signature: "tx-7" })];
  assert.throws(() => reconcilePnlCardMetrics({ ...input, fills: repeated }), /appears more than once/);
  // tx-1 states its network fee as 5,000 on mint-a and 6,000 on mint-b. Each position alone looks fine.
  const conflicting = FILLS.map((one) => (one.id === "b1" ? { ...one, fees: { ...one.fees, network: known(6_000n) } } : one));
  assert.doesNotThrow(() => positionFees(conflicting, WALLET, "mint-a"));
  assert.throws(() => reconcilePnlCardMetrics({ ...input, fills: conflicting }), /two different known network fees/);
});

// ---- Generated wallets: honest reports always reconcile, and one changed figure never does ----

interface Spec {
  readonly mint: string;
  readonly side: "buy" | "sell";
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  readonly at: number;
  readonly tx: number | null;
  readonly hideTxFee: boolean;
  readonly venue: bigint | null;
}

const arbitrarySpec: fc.Arbitrary<Spec> = fc.record({
  mint: fc.constantFrom("mint-a", "mint-b", "mint-c"),
  side: fc.constantFrom<"buy" | "sell">("buy", "sell"),
  baseSize: fc.bigInt({ min: 1n, max: 1_000n }),
  quoteSize: fc.bigInt({ min: 0n, max: 1_000_000n }),
  at: fc.integer({ min: 0, max: 99 }),
  tx: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
  hideTxFee: fc.boolean(),
  venue: fc.option(fc.bigInt({ min: 0n, max: 50_000n }), { nil: null }),
});

const arbitraryWallet = fc.record({
  specs: fc.array(arbitrarySpec, { minLength: 1, maxLength: 12 }),
  usdc: fc.boolean(),
  start: fc.integer({ min: 0, max: 99 }),
  length: fc.integer({ min: 1, max: 100 }),
  equity: fc.array(fc.bigInt({ min: -1_000n, max: 1_000n }), { maxLength: 10 }),
  priced: fc.boolean(),
});

type GeneratedWallet = typeof arbitraryWallet extends fc.Arbitrary<infer T> ? T : never;

// Network and priority fees of tx-0 to tx-4, in lamports.
const TX_NETWORK = [5_000n, 10_000n, 5_000n, 0n, 7_500n];
const TX_PRIORITY = [0n, 1_234n, 20_000n, 99n, 0n];

function generated(wallet: GeneratedWallet): PnlCardMetricsInput {
  const fills = wallet.specs.map((spec, i): FeeFill => {
    // A transaction's fees depend on the transaction alone, so its fills never contradict.
    const network = spec.tx === null || spec.hideTxFee ? unknown("not in this event") : known(TX_NETWORK[spec.tx]!);
    return {
      id: "f" + i, wallet: WALLET, mint: spec.mint, side: spec.side, baseSize: spec.baseSize, quoteSize: spec.quoteSize,
      quoteMint: wallet.usdc ? USDC : SOL, quoteDecimals: wallet.usdc ? 6 : 9, at: spec.at,
      ...(spec.tx === null ? {} : { signature: "tx-" + spec.tx }),
      fees: {
        network,
        priority: spec.tx === null ? unknown("unsigned") : known(TX_PRIORITY[spec.tx]!),
        venue: spec.venue === null ? unknown("venue fee not observed") : known(spec.venue),
      },
    };
  });
  const window = { start: wallet.start, end: wallet.start + wallet.length };
  const equity = wallet.equity.map((value, i) => ({ atMs: i * 1_000, equity: value }));
  const prices: Record<string, { numerator: bigint; denominator: bigint }> = wallet.priced
    ? { "mint-a": { numerator: 3n, denominator: 2n }, "mint-b": { numerator: 1n, denominator: 7n } } : {};
  const book = portfolio([...fills], WALLET, prices);
  return {
    wallet: WALLET, fills, window,
    positions: mintsOf(fills).map((mint) => positionFees(fills, WALLET, mint)),
    period: periodFees(fills, WALLET, window),
    equity, drawdown: drawdownStats(equity),
    card: { portfolio: book, svg: renderPnlCard(book) },
  };
}

test("generated wallets: honest reports always reconcile, and feesComplete follows the reports", () => {
  fc.assert(fc.property(arbitraryWallet, (wallet) => {
    const input = generated(wallet);
    const result = reconcilePnlCardMetrics(input);
    assert.deepEqual(result.issues, []);
    assert.equal(result.status, "consistent");
    assert.equal(result.feesComplete, input.positions.every((position) => position.complete) && input.period.complete);
  }), { seed: 20261221, numRuns: 300 });
});

test("generated wallets: one changed fee line, or one changed drawdown trough, is always reported", () => {
  fc.assert(fc.property(arbitraryWallet, fc.nat(), fc.nat(), (wallet, pickPosition, pickLine) => {
    const input = generated(wallet);
    const index = pickPosition % input.positions.length;
    const position = input.positions[index]!;
    const lineAt = pickLine % position.breakdown.length;
    // Unknown never silently becomes 0: an unknown venue fee restated as known 0 is a change too.
    const tampered = withPosition(input, index, {
      breakdown: position.breakdown.map((line, i) => (i !== lineAt ? line
        : { ...line, venue: line.venue.status === "known" ? known(line.venue.amount + 1n) : known(0n) })),
    });
    const issues = issuesOf(tampered);
    assert.deepEqual(issues.map((issue) => [issue.code, issue.subject, issue.field]),
      [["breakdown-mismatch", "fee position " + position.mint, "breakdown[" + lineAt + "].venue"]]);

    if (input.drawdown.status === "drawdown") {
      const report = drawn(input);
      const at = pickLine % report.episodes.length;
      const deeper = withEpisode(report, at, { troughEquity: report.episodes[at]!.troughEquity - 1n });
      const found = issuesOf({ ...input, drawdown: deeper });
      assert.ok(found.some((issue) => issue.code === "drawdown-mismatch" && issue.field === "episodes[" + at + "].troughEquity"));
      assert.ok(found.some((issue) => issue.code === "drawdown-bound" && issue.field === "episodes[" + at + "].amount"));
    }
  }), { seed: 20261222, numRuns: 300 });
});
