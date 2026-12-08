import type { CurveParams, ExactRational } from "@bark/curve";
import type { SyntheticEntry } from "./corpus.js";
import { createTestEngine } from "./engine.js";
import type { Effect, Instruction } from "./model.synthetic.js";
import { U } from "./model.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, type ReservePolicy } from "./policy.js";
import { ceil, floor, rational } from "./rational.js";

type Trade = Extract<Instruction, { kind: "trade" }>;

function signed(units: bigint) {
  return { units, sign: units < 0n ? "negative" : units > 0n ? "positive" : "zero" } as const;
}

function paramsFor({ sale, netBase, netQuote }: SyntheticEntry["ideal"]): CurveParams {
  return { saleInventory: sale, netPoolTokens: netBase, netQuoteTarget: netQuote,
    maxSupply: sale + netBase, grossPoolTokens: netBase, teamTokens: 0n,
    tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    openingPrice: rational(netBase * netQuote, sale * sale), terminalPrice: rational(netQuote, netBase),
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 } };
}

// Use the disclosed seed rule and actual backing to derive an integer-unit witness
// independently of the quote and its exactAmountOut field. Both reserves share d.
function policyQuote(entry: SyntheticEntry, ix: Trade, params: CurveParams, policy: ReservePolicy) {
  const { sale, netQuote, netBase } = entry.ideal;
  const { inventory, raised } = entry.pre;
  const sold = sale - inventory;
  if (entry.pre.migrated || ix.cap < 0n || ix.target < 0n || ix.cap > U || ix.target > U)
    return { policy: policy.name, status: "outside-fixture-domain" } as const;
  let d = sale - netBase;
  let x = sale * sale;
  let y = netBase * netQuote;
  if (policy.name === "conservative-integer") {
    x /= d;
    y = (y + d - 1n) / d;
    d = 1n;
  }
  // Venue snapshots need not be reachable from an F1 calibration. A missing
  // quote is an explicit coverage gap. Unexpected engine errors still propagate.
  if (x <= sale * d || (x - sold * d) * (y + raised * d) < x * y)
    return { policy: policy.name, status: "unrepresentable-state" } as const;
  x -= sold * d;
  y += raised * d;
  const engine = createTestEngine(params, policy, ix.mode);
  const state = engine.snapshot(sold, raised);
  const buy = ix.side === "buy";
  const exactOut = ix.mode === "exact-out";
  const amount = exactOut ? ix.target : ix.cap;
  const input = buy ? y : x;
  const output = buy ? x : y;
  const cost = (out: bigint) => rational(input * out, output - out * d);
  const budget = buy ? ceil(cost(inventory)) : 0n;
  const report = { policy: policy.name, deviation: state.deviation };
  const exceedsBudget = buy && !exactOut && ix.cap > budget;
  let debit = ix.cap;
  if (exactOut && ix.target * d < output) debit = ceil(cost(ix.target));
  if (exceedsBudget && ix.mode === "partial-fill") debit = budget;
  const rawReceipt = rational(output * debit, input + debit * d);
  const receipt = exactOut ? ix.target : floor(rawReceipt);
  // A sold-out position is a completed sale: the engine refuses both sides of it.
  const refused = amount === 0n || inventory === 0n || (buy && (exactOut && ix.target > inventory ||
    exceedsBudget && ix.mode === "bounded-exact-in")) ||
    (!buy && (debit > sold || receipt > raised));
  if (refused) {
    try {
      engine.quote(state, ix.side, exactOut ? "exact-out" : "exact-in", amount);
    } catch (error) {
      if (error instanceof RangeError) return { ...report, status: "refused", reason: error.message } as const;
      throw error;
    }
    throw new Error(entry.id + ": engine accepted a refused request");
  }

  const quote = engine.quote(state, ix.side, exactOut ? "exact-out" : "exact-in", amount);
  const expectedReceipt = buy && receipt > inventory ? inventory : receipt;
  if (quote.amountIn !== debit || quote.amountOut !== expectedReceipt)
    throw new Error(`${entry.id} ${policy.name} expected debit/receipt ${debit}/${expectedReceipt}, got ${quote.amountIn}/${quote.amountOut}`);
  const reference: ExactRational = exactOut ? cost(ix.target)
    : buy && rawReceipt.numerator > inventory * rawReceipt.denominator ? rational(inventory) : rawReceipt;
  const rounded = exactOut ? quote.amountIn : quote.amountOut;
  const residual = rational(rounded * reference.denominator - reference.numerator, reference.denominator);
  return { ...report, status: debit > ix.cap || expectedReceipt < ix.target || expectedReceipt === 0n
    ? "outside-intent" : "fill", debit: quote.amountIn, receipt: quote.amountOut,
    rounding: { direction: exactOut ? "ceil-debit" : "floor-receipt", residual,
      sign: signed(residual.numerator).sign } } as const;
}

export function compareTrade(entry: SyntheticEntry, ix: Trade, prediction: Effect) {
  const params = paramsFor(entry.ideal);
  const engineR = policyQuote(entry, ix, params, ExactRationalPolicy);
  const engineI = policyQuote(entry, ix, params, ConservativeIntegerPolicy);
  const adapter = { path: entry.path, status: prediction.status, debit: prediction.debit, receipt: prediction.receipt };
  type Prediction = typeof engineR | typeof adapter;
  function difference(left: Prediction, right: Prediction) {
    if (!("debit" in left) || !("debit" in right))
      return null;
    return { debit: signed(left.debit - right.debit), receipt: signed(left.receipt - right.receipt) };
  }
  return { synthetic: true, profile: "test", lane: "synthetic", id: entry.id, source: entry.source,
    path: entry.path, instruction: ix, debitAsset: ix.side === "buy" ? "quote" : "base",
    receiptAsset: ix.side === "buy" ? "base" : "quote", adapter, engineR, engineI,
    adapterMinusEngineR: adapter.status === "fill" ? difference(adapter, engineR) : null,
    adapterMinusEngineI: adapter.status === "fill" ? difference(adapter, engineI) : null,
    engineIMinusEngineR: difference(engineI, engineR) } as const;
}
