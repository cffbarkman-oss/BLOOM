import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPUTE_BUDGET_PROGRAM_ID, PublicKey, SYSTEM_PROGRAM, createProgramAddress, findProgramAddress, type RpcTransaction,
} from "@bark/solana";
import { AccountDecodeError } from "../src/accounts.js";
import {
  CREATOR_VAULT_RENT_EXEMPT_MINIMUM, CREATOR_VAULT_SEED, deriveCreatorVaultAddress, readCreatorVaultBalance,
} from "../src/creator-vault.js";
import {
  DEFAULT_CURVE_PARAMS, completionQuoteReserves, feeBreakdown, graduationProgress, initialCurveState,
  invariant, quoteBuy, quoteBuyWithBudget, quoteSell, splitBudget, type BuyQuote, type SellQuote,
} from "../src/curve.js";
import { deriveBondingCurveAddress } from "../src/derive.js";
import type { ParsedPumpTransaction, PumpTrade } from "../src/parse.js";
import { PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "../src/programs.js";
import { curveGraduation, formatGraduation } from "../src/progress.js";
import { accountKeyList, nativeFlows, reconcileTrade } from "../src/settlement.js";
import { V3_INSTRUCTIONS, decodeFeeConfig, identifyV3Instruction, selectFeeTier } from "../src/v3.js";

// Synthetic balances throughout. Only venue fees apply to quotes. Bark adds 0 bps.
const launch = Object.freeze(initialCurveState());

test("two simultaneous fee increments strand exactly two budget lamports", () => {
  // Both venue fees are integral at two billion lamports.
  for (const [budget, gross, protocol, creator, change] of [
    [2_025_000_000n, 2_000_000_000n, 19_000_000n, 6_000_000n, 0n],
    [2_025_000_001n, 2_000_000_000n, 19_000_000n, 6_000_000n, 1n],
    [2_025_000_002n, 2_000_000_000n, 19_000_000n, 6_000_000n, 2n],
    [2_025_000_003n, 2_000_000_001n, 19_000_001n, 6_000_001n, 0n],
  ] as const) {
    const fees = { protocol, creator, total: protocol + creator };
    assert.deepEqual(feeBreakdown(gross, DEFAULT_CURVE_PARAMS), fees);
    assert.deepEqual(splitBudget(budget, DEFAULT_CURVE_PARAMS), { quoteIntoCurve: gross, fees });
    const direct = quoteBuy(launch, gross);
    const buy = quoteBuyWithBudget(launch, budget);
    assert.deepEqual(buy, { ...direct, unspent: change });
    assert.equal(direct.unspent, 0n);
    assert.equal(buy.quoteIntoCurve, gross);
    assert.deepEqual(buy.fees, fees);
    assert.equal(buy.totalCost, gross + protocol + creator);
    assert.equal(buy.totalCost + buy.unspent, budget);
  }
});

test("a split exit leaves one lamport after restoring every token", () => {
  const params = DEFAULT_CURVE_PARAMS;
  assert.equal(launch.tokenTotalSupply, 1_000_000_000_000_000n);
  assert.equal(invariant(launch), 32_190_000_000_000_000_000_000_000n);
  const buy = quoteBuyWithBudget(launch, 2_025_000_003n);
  assert.equal(buy.tokensOut, 67_062_500_031_435n);
  const first = quoteSell(buy.state, 22_354_166_677_145n);
  const last = quoteSell(first.state, 44_708_333_354_290n);
  assert.equal(first.tokensIn + last.tokensIn, buy.tokensOut);
  assert.equal(first.grossQuote, 695_652_174n);
  assert.equal(last.grossQuote, 1_304_347_826n);
  for (const sell of [first, last]) {
    assert.deepEqual(sell.fees, feeBreakdown(sell.grossQuote, params));
    assert.equal(sell.netQuote + sell.fees.protocol + sell.fees.creator, sell.grossQuote);
  }
  let prior = launch;
  for (const [state, quoteDelta, tokenDelta] of [
    [buy.state, buy.quoteIntoCurve, -buy.tokensOut],
    [first.state, -first.grossQuote, first.tokensIn],
    [last.state, -last.grossQuote, last.tokensIn],
  ] as const) {
    assert.equal(state.realQuoteReserves - prior.realQuoteReserves, quoteDelta);
    assert.equal(state.virtualQuoteReserves, params.initialVirtualQuoteReserves + state.realQuoteReserves);
    assert.equal(state.realTokenReserves - prior.realTokenReserves, tokenDelta);
    assert.equal(state.virtualTokenReserves - state.realTokenReserves,
      params.initialVirtualTokenReserves - params.initialRealTokenReserves);
    assert.ok(invariant(state) > invariant(prior));
    prior = state;
  }
  assert.deepEqual(last.state, { ...launch, realQuoteReserves: 1n, virtualQuoteReserves: 30_000_000_001n });
  assert.equal(buy.totalCost - first.netQuote - last.netQuote,
    buy.fees.total + first.fees.total + last.fees.total + 1n);
});

test("a one-lamport gross sale currently quotes negative proceeds", () => {
  // Both rounded fees apply even when their sum exceeds gross.
  const buy = quoteBuy(launch, 2n);
  const sell = quoteSell(buy.state, buy.tokensOut);
  assert.equal(sell.grossQuote, 1n);
  assert.deepEqual(sell.fees, { protocol: 1n, creator: 1n, total: 2n });
  assert.equal(sell.netQuote, -1n);
  assert.equal(sell.netQuote + sell.fees.total + sell.state.realQuoteReserves, buy.quoteIntoCurve);
});

test("the reserve threshold precedes exact graduation by one lamport", () => {
  const target = completionQuoteReserves();
  assert.equal(target, 85_005_359_056n);
  // Each row starts from launch. The floored target can read 1 while still bonding.
  for (const [raised, fraction, display] of [
    [0n, 0, "0.00%"],
    [target / 4n, 0.25, "24.99%"],
    [target / 2n, 0.5, "49.99%"],
    [target - 1n, 85_005_359_055 / 85_005_359_056, "99.99%"],
    [target, 1, "99.99%"],
  ] as const) {
    const { state } = quoteBuy(launch, raised);
    assert.equal(graduationProgress(state), fraction);
    const exact = curveGraduation(state);
    assert.deepEqual(exact, {
      status: "bonding", quoteRaised: raised, quoteToGraduate: target + 1n - raised,
      progress: { numerator: raised, denominator: target + 1n },
    });
    assert.equal(formatGraduation(exact), display);
  }
  const final = quoteBuyWithBudget(launch, 86_067_926_047n);
  assert.equal(final.state.realQuoteReserves, target + 1n);
  assert.equal(final.unspent, 0n);
  assert.equal(final.completesCurve, true);
  for (const realQuoteReserves of [target + 1n, target + 2n, (1n << 64n) - 1n]) {
    const state = { ...final.state, realQuoteReserves };
    assert.equal(graduationProgress(state), 1);
    const exact = curveGraduation(state);
    assert.deepEqual(exact, {
      status: "graduated", quoteToGraduate: 0n, progress: { numerator: 1n, denominator: 1n },
    });
    assert.equal(formatGraduation(exact), "100.00%");
  }
});

test("shrinking token gaps raise the threshold until pricing becomes impossible", () => {
  const base = { ...DEFAULT_CURVE_PARAMS, initialVirtualTokenReserves: 100n, initialVirtualQuoteReserves: 12n };
  for (const [inventory, threshold] of [[20n, 3n], [50n, 12n], [75n, 36n], [99n, 1_188n]] as const) {
    const params = { ...base, initialRealTokenReserves: inventory };
    assert.equal(completionQuoteReserves(params), threshold);
    const state = initialCurveState(params);
    assert.equal(graduationProgress({ ...state, realQuoteReserves: threshold / 3n }, params), 1 / 3);
    assert.equal(graduationProgress({ ...state, realQuoteReserves: threshold + 1n }, params), 1);
    const invalid = { ...state, realQuoteReserves: -1n };
    assert.equal(graduationProgress(invalid, params), 0);
    const unknown = curveGraduation(invalid);
    assert.deepEqual(unknown, { status: "unknown", reason: "inconsistent-reserves" });
    assert.equal(formatGraduation(unknown), "unknown");
  }
  for (const initialRealTokenReserves of [100n, 101n]) {
    assert.throws(() => completionQuoteReserves({ ...base, initialRealTokenReserves }), RangeError);
  }
});

function syntheticKey(fill: number): PublicKey {
  return new PublicKey(new Uint8Array(32).fill(fill));
}

test("every creator byte participates in the vault address", () => {
  assert.equal(CREATOR_VAULT_SEED, "creator-vault");
  const addresses = new Set<string>();
  for (let position = 0; position < 32; position++) {
    const bytes = new Uint8Array(32);
    bytes[position] = 0x80;
    const creator = new PublicKey(bytes);
    const expected = findProgramAddress([CREATOR_VAULT_SEED, bytes], PUMP_PROGRAM_ID);
    const vault = deriveCreatorVaultAddress(creator);
    assert.deepEqual(vault, expected);
    assert.deepEqual(deriveCreatorVaultAddress(creator.toBase58()), vault);
    addresses.add(vault.address.toBase58());
  }
  assert.equal(addresses.size, 32);
});

const creator = syntheticKey(31);

test("only the canonical bump identifies this creator vault", () => {
  // Both bumps yield valid addresses with the same creator bytes.
  const atBump = (bump: number) => createProgramAddress(
    [CREATOR_VAULT_SEED, creator.toBytes(), Uint8Array.of(bump)], PUMP_PROGRAM_ID,
  );
  const address = atBump(254);
  assert.deepEqual(deriveCreatorVaultAddress(creator), { address, bump: 254 });
  assert.deepEqual(readCreatorVaultBalance({ creator, address, account: null }), {
    state: "unknown", reason: "account-absent", coverage: "vault-only",
    lamports: null, vaultAccruedLamports: null,
  });
  const alternate = atBump(253);
  assert.throws(() => readCreatorVaultBalance({ creator, address: alternate, account: null }), AccountDecodeError);
});

test("a vault deposit must cover any rent deficit before accrual", () => {
  const address = deriveCreatorVaultAddress(creator).address;
  const rent = CREATOR_VAULT_RENT_EXEMPT_MINIMUM;
  assert.equal(rent, 890_880n);
  const deposit = quoteBuy(launch, 2_000_000_001n).fees.creator;
  // Synthetic deposit only. Unswept fees on the curve remain outside vault coverage.
  for (const [wire, claimable] of [
    [890_879, 0n], [6_890_880, deposit - 1n], [890_880, 0n], [6_890_881, deposit],
  ] as const) {
    const balance = readCreatorVaultBalance({
      creator, address,
      account: { owner: SYSTEM_PROGRAM.toBase58(), data: ["", "base64"], executable: false, rentEpoch: 0, lamports: wire },
    });
    assert.equal(balance.state, "observed");
    assert.equal(balance.coverage, "vault-only");
    assert.equal(balance.rentExemptMinimumLamports, rent);
    assert.equal(balance.vaultAccruedLamports, claimable);
    assert.equal(balance.lamports, wire === 890_879 ? rent - 1n : rent + claimable);
  }
});

test("v3 rejects every truncated prefix and single-bit discriminator change", () => {
  // Independent IDL bytes in display order. A valid trailing tag cannot rescue a bad prefix.
  const tags = {
    buy_v3: 0x07051dc4f5176550n,
    sell_v3: 0x1c92de7726c469d5n,
    buy_exact_quote_in_v3: 0xe1f7501ed5b38488n,
    multi_hop_curve_swap: 0xe19a7516d756f667n,
    claim_cashback: 0x253a237ebe35e4c5n,
    claim_cashback_v2: 0x7af3cc415e741d37n,
  } satisfies Record<keyof typeof V3_INSTRUCTIONS, bigint>;
  for (const [name, tag] of Object.entries(tags)) {
    const data = new Uint8Array(16);
    const view = new DataView(data.buffer);
    view.setBigUint64(0, tag);
    view.setBigUint64(8, tags.sell_v3);
    assert.equal(identifyV3Instruction(data), name);
    assert.equal(identifyV3Instruction(data.subarray(0, 8)), name);
    for (let length = 0; length < 8; length++) {
      assert.equal(identifyV3Instruction(data.subarray(0, length)), null, name + " length " + length);
    }
    for (let bit = 0n; bit < 64n; bit++) {
      view.setBigUint64(0, tag ^ (1n << bit));
      assert.equal(identifyV3Instruction(data), null, name + " bit " + bit);
    }
  }
});

const pivot = 1n << 64n;
const maxCap = (1n << 128n) - 1n;

function syntheticConfig() {
  // Three adjacent u128 thresholds straddle the carry into the upper word.
  const data = new Uint8Array(69 + 3 * 40 + 4 + 24);
  const view = new DataView(data.buffer);
  view.setBigUint64(0, 0x8f3492bbdb7b4c9bn);
  view.setBigUint64(49, 100n, true); // flat protocol rate
  view.setBigUint64(57, 35n, true); // flat creator rate
  view.setUint32(65, 3, true);
  let offset = 69;
  for (const [low, high, protocol, creatorRate] of [
    [pivot - 1n, 0n, 95n, 30n],
    [0n, 1n, 90n, 25n],
    [1n, 1n, 85n, 20n],
  ] as const) {
    view.setBigUint64(offset, low, true);
    view.setBigUint64(offset + 8, high, true);
    view.setBigUint64(offset + 24, protocol, true);
    view.setBigUint64(offset + 32, creatorRate, true);
    offset += 40;
  }
  return decodeFeeConfig(syntheticKey(33), data);
}

test("v3 tier selection preserves adjacent caps across the u64 carry", () => {
  const config = syntheticConfig();
  // Below the first threshold this implementation uses flat fees.
  for (const [cap, protocolFeeBps, creatorFeeBps] of [
    [0n, 100n, 35n], [pivot - 2n, 100n, 35n], [pivot - 1n, 95n, 30n],
    [pivot, 90n, 25n], [pivot + 1n, 85n, 20n], [pivot + 2n, 85n, 20n], [maxCap, 85n, 20n],
  ] as const) {
    assert.deepEqual(selectFeeTier(config, cap), { lpFeeBps: 0n, protocolFeeBps, creatorFeeBps }, String(cap));
  }
});

test("invalid caps and unreachable corrupt tiers cannot yield flat fees", () => {
  const config = syntheticConfig();
  for (const cap of [-1n, maxCap + 1n]) {
    assert.throws(() => selectFeeTier(config, cap), RangeError);
  }
  config.feeTiers[2].fees.creatorFeeBps = pivot;
  assert.throws(() => selectFeeTier(config, 0n), { name: "RangeError", message: /creatorFeeBps.*u64/ });
});

const user = syntheticKey(41);
const mint = syntheticKey(42);
const feeRecipient = syntheticKey(43);
const curve = deriveBondingCurveAddress(mint).address;
const context = { signature: "synthetic-curve-settlement", slot: 1, blockTime: null };

function tradeEvidence(quote: BuyQuote | SellQuote) {
  const { state, fees } = quote;
  const kind = "tokensOut" in quote ? "buy" : "sell";
  const trade: PumpTrade = {
    ...context, kind, user, mint, creator, feeRecipient,
    solAmount: "quoteIntoCurve" in quote ? quote.quoteIntoCurve : quote.grossQuote,
    tokenAmount: "tokensOut" in quote ? quote.tokensOut : quote.tokensIn,
    feeBasisPoints: 95, fee: fees.protocol, creatorFeeBasisPoints: 30, creatorFee: fees.creator,
    quoteMint: null, quoteAmount: 0n,
    virtualSolReserves: state.virtualQuoteReserves, realSolReserves: state.realQuoteReserves,
    virtualTokenReserves: state.virtualTokenReserves, realTokenReserves: state.realTokenReserves,
    virtualQuoteReserves: state.virtualQuoteReserves, realQuoteReserves: state.realQuoteReserves,
    timestamp: 0, ixName: kind, mayhemMode: false, cashback: 0n, buybackFee: 0n, shareholders: [], layout: "v2",
  };
  const evidence: ParsedPumpTransaction = {
    ...context, failed: false, computeUnits: null, unattributed: 0, unreadable: 0, trades: [trade], creates: [], completions: [],
  };
  return { trade, evidence };
}

// The curve holds unswept creator fees on both legs.
function receipt(preBalances: number[], postBalances: number[], route: "pump" | "sponsored-router" = "pump") {
  const program = (route === "pump" ? PUMP_PROGRAM_ID : PUMP_ROUTER_PROGRAM_ID).toBase58();
  const keys = route === "pump"
    ? [user.toBase58(), program, COMPUTE_BUDGET_PROGRAM_ID]
    : [syntheticKey(44).toBase58(), user.toBase58(), program];
  const programs = route === "pump" ? [COMPUTE_BUDGET_PROGRAM_ID, program] : [program];
  return {
    slot: context.slot,
    transaction: {
      signatures: [context.signature],
      message: {
        accountKeys: keys.map(pubkey => ({ pubkey })),
        instructions: programs.map(programId => ({ programId })),
      },
    },
    meta: {
      err: null, fee: 5_000,
      loadedAddresses: { writable: [curve.toBase58(), feeRecipient.toBase58()], readonly: [mint.toBase58()] },
      preBalances, postBalances,
    },
  } satisfies RpcTransaction;
}

function buyReceipt() {
  return receipt(
    [5_000_000_000, 1, 1,       890_880,  1_000_000, 1],
    [2_974_994_997, 1, 1, 2_006_890_882, 20_000_001, 1],
  );
}

test("a budget buy reconciles retained creator fees and compute instructions", () => {
  const buy = quoteBuyWithBudget(launch, 2_025_000_003n);
  const { trade, evidence } = tradeEvidence(buy);
  const tx = buyReceipt();
  assert.deepEqual(accountKeyList(tx), [
    user.toBase58(), PUMP_PROGRAM_ID.toBase58(), COMPUTE_BUDGET_PROGRAM_ID,
    curve.toBase58(), feeRecipient.toBase58(), mint.toBase58(),
  ]);
  const credits = [
    { address: curve.toBase58(), delta: buy.quoteIntoCurve + buy.fees.creator },
    { address: feeRecipient.toBase58(), delta: buy.fees.protocol },
  ];
  const flows = nativeFlows(tx);
  assert.deepEqual(flows, [...credits, { address: user.toBase58(), delta: -buy.totalCost - 5_000n }]);
  assert.equal(flows.reduce((sum, flow) => sum + flow.delta, 0n), -5_000n);
  assert.deepEqual(reconcileTrade(trade, tx, evidence), {
    signature: context.signature, grossQuote: 2_000_000_001n, userDelta: -2_025_005_003n,
    totalCosts: 25_005_002n, credits, networkFee: 5_000n,
  });
});

test("a sponsored router sale excludes the payer fee from seller costs", () => {
  const buy = quoteBuy(launch, 2_000_000_001n);
  const sell = quoteSell(buy.state, buy.tokensOut);
  const { trade, evidence } = tradeEvidence(sell);
  const sponsor = syntheticKey(44).toBase58();
  const tx = receipt(
    [10_000, 2_974_994_997, 1, 2_006_890_882, 20_000_001, 1],
    [ 5_000, 4_949_994_997, 1,    12_890_882, 39_000_001, 1],
    "sponsored-router",
  );
  const credit = { address: feeRecipient.toBase58(), delta: sell.fees.protocol };
  const flows = nativeFlows(tx);
  assert.deepEqual(flows, [
    { address: user.toBase58(), delta: sell.netQuote }, credit,
    { address: sponsor, delta: -5_000n },
    { address: curve.toBase58(), delta: -sell.grossQuote + sell.fees.creator },
  ]);
  assert.equal(flows.reduce((sum, flow) => sum + flow.delta, 0n), -5_000n);
  assert.deepEqual(reconcileTrade(trade, tx, evidence), {
    signature: context.signature, grossQuote: 2_000_000_000n, userDelta: 1_975_000_000n,
    totalCosts: 25_000_000n, credits: [credit], networkFee: 5_000n,
  });
});

test("failure or a completion event blocks individual cost attribution", () => {
  const { trade, evidence } = tradeEvidence(quoteBuy(launch, 2_000_000_001n));
  const completion = { ...context, mint, user, bondingCurve: curve, timestamp: 0, quoteMint: null };
  for (const ambiguous of [{ ...evidence, failed: true }, { ...evidence, completions: [completion] }]) {
    const result = reconcileTrade(trade, buyReceipt(), ambiguous);
    assert.equal(result.totalCosts, null);
    assert.equal(result.userDelta, -2_025_005_003n);
    assert.equal(result.networkFee, 5_000n);
  }
});

test("a missing user balance differs from an observed zero delta", () => {
  // The sale nets exactly the network fee. Both user balances are present.
  const buy = quoteBuy(launch, 5_066n);
  const sell = quoteSell(buy.state, buy.tokensOut);
  assert.equal(sell.netQuote, 5_000n);
  const { trade, evidence } = tradeEvidence(sell);
  const tx = receipt(
    [1_000_000, 1, 1, 895_962, 1_000_049, 1],
    [1_000_000, 1, 1, 890_913, 1_000_098, 1],
  );
  const observed = reconcileTrade(trade, tx, evidence);
  assert.equal(observed.userDelta, 0n);
  assert.equal(observed.totalCosts, 5_065n);
  for (const field of ["preBalances", "postBalances"] as const) {
    const partial = structuredClone(tx);
    delete partial.meta[field][0];
    const result = reconcileTrade(trade, partial, evidence);
    assert.equal(result.userDelta, 0n);
    assert.equal(result.totalCosts, null);
  }
});
