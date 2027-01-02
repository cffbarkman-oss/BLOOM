import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey, fromHex } from "@bark/solana";
import {
  BONDING_CURVE_V1_LENGTH, curveGraduation, decodeBondingCurve, formatGraduation,
  type BondingCurveAccount, type ParsedPumpTransaction, type PumpTrade,
} from "@bark/pumpfun";
import { renderCurve, renderTransaction } from "../src/render.js";

const CURVE_HEX =
  "17b7f83760d8ac602a68517fdaeb0200af41601d090000002ad03e3349ed0100af953c21020000000080c6a47e8d03000039a05a059db69c64cc3492dc4e6ad3c2686b5ba2a891115e10d376d73764f65f000000000000000000000000000000000000000000000000000000000000000000000000000000000000000066af9d060000000020753e1a000000000000ac23fc0600000000000000000000000000000000000000";

const MINT = new PublicKey("C6CSnQBoSQG8ShsHjAuVHFK7DusAfA4iJbKLJeMbpump");
const USER = new PublicKey("HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag");


function trade(): PumpTrade {
  return {
    signature: "sig",
    slot: 466943651,
    blockTime: 1_794_147_030,
    kind: "sell",
    mint: MINT,
    user: USER,
    creator: null,
    feeRecipient: USER,
    solAmount: 1_559_679_685n,
    tokenAmount: 30_428_421_475_159n,
    feeBasisPoints: 95,
    fee: 14_816_958n,
    creatorFeeBasisPoints: 30,
    creatorFee: 4_679_040n,
    quoteMint: null,
    quoteAmount: 1_559_679_685n,
    virtualSolReserves: 39_847_511_445n,
    virtualTokenReserves: 807_829_630_484_498n,
    realSolReserves: 9_847_511_445n,
    realTokenReserves: 527_929_630_484_498n,
    virtualQuoteReserves: 39_847_511_445n,
    realQuoteReserves: 9_847_511_445n,
    timestamp: 1_794_147_029,
    ixName: "sell",
    mayhemMode: false,
    cashback: 0n,
    buybackFee: 7_408_479n,
    shareholders: [],
    layout: "v2",
  };
}

function parsed(): ParsedPumpTransaction {
  return {
    signature: "sig",
    slot: 466943651,
    blockTime: 1_794_147_030,
    failed: false,
    computeUnits: 217_960,
    unattributed: 0,
    trades: [trade()],
    creates: [],
    completions: [],
  };
}

test("renders a trade with its fee breakdown", async (t) => {
  const text = renderTransaction(parsed());
  assert.match(text, /trades {5}1/);
  assert.match(text, /SELL/);
  assert.match(text, /1\.559679 SOL/);
  assert.match(text, /@95bps/);
  assert.match(text, /@30bps/);
  assert.match(text, /217,960 CU/);
  // Control: the native SOL fee line is byte-for-byte what it was before denominations.
  assert.ok(text.split("\n").includes("  fees     protocol 0.014816 SOL @95bps, creator 0.004679 SOL @30bps"));
  // The decoded trade does not establish token precision: exact base units with the mint.
  assert.match(text, /1\.559679 SOL {2}30428421475159 base units of C6CSnQBoSQG8ShsHjAuVHFK7DusAfA4iJbKLJeMbpump \(precision unknown\)/);

  await t.test("a non-SOL quote is never labelled SOL", () => {
    const usdc = new PublicKey("EPjFWdd5AufqSSqeM2qACszvjVcVrXSWAo3mNJBEnUE");
    const other = renderTransaction({ ...parsed(), trades: [{ ...trade(), quoteMint: usdc, quoteAmount: 150_000n }] });
    assert.match(other, /SELL {2}C6CSnQ\.\.\.Mbpump {2}150000 base units of EPjF\S+ \(precision unknown\)/);
    assert.match(other, /fees {5}protocol 14816958 base units of EPjF\S+ \(precision unknown\) @95bps/);
    assert.doesNotMatch(other, /SOL/);
  });

  await t.test("launch symbol, name and uri cannot inject terminal controls", () => {
    const create = {
      signature: "sig", slot: 1, blockTime: null, name: "Bark\n  creator   FAKE", symbol: "\u202eKRAB\u001b[2K",
      uri: "https://x.invalid/\u2066a\u0085", mint: MINT, bondingCurve: USER, user: USER, creator: USER, tokenProgram: USER,
      timestamp: 0, virtualQuoteReserves: 0n, virtualTokenReserves: 0n, realTokenReserves: 0n, tokenTotalSupply: 0n,
      quoteMint: null, creatorFeeBps: 0n, isMayhemMode: false, isCashbackEnabled: false, isHolderReward: false, depth: 0,
    };
    const shown = renderTransaction({ ...parsed(), trades: [], creates: [create] });
    assert.ok(shown.split("\n").includes("LAUNCH  \ufffdKRAB\ufffd[2K  Bark\ufffd  creator   FAKE"));
    assert.ok(shown.split("\n").includes("  uri       https://x.invalid/\ufffda\ufffd"));
    assert.equal(shown.split("\n").filter(line => line.startsWith("  creator ")).length, 1);
    assert.doesNotMatch(shown, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  });
});

test("renders settlement credits when provided", () => {
  const text = renderTransaction(parsed(), [
    {
      signature: "sig",
      grossQuote: 1_559_679_685n,
      userDelta: 1_523_511_448n,
      totalCosts: 36_168_237n,
      credits: [{ address: "62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV", delta: 7_408_479n }],
      networkFee: 5_000n,
    },
  ]);
  assert.match(text, /settled/);
  assert.match(text, /credit/);
});

test("renders an unattributed settlement without per-trade costs or credits", () => {
  const text = renderTransaction(parsed(), [
    {
      signature: "sig",
      grossQuote: 1_559_679_685n,
      userDelta: 1_523_511_448n,
      totalCosts: null,
      credits: [{ address: "62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV", delta: 7_408_479n }],
      networkFee: 5_000n,
    },
  ]);
  assert.match(text, /not individually reconciled/);
  assert.doesNotMatch(text, /\bcosts\b|\bcredit\b/);
});

test("renders a decoded curve", () => {
  const curve = decodeBondingCurve(
    "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB",
    fromHex(CURVE_HEX),
  );
  const text = renderCurve(curve);
  assert.match(text, /layout {5}v2/);
  assert.match(text, /progress/);
  assert.match(text, /39\.147553 SOL/);
  // The curve account carries no token mint or precision, so tokens stay in base units.
  assert.match(text, /virtual {4}39\.147553 SOL \/ \d+ base units \(mint and precision unknown\)/);
  assert.match(text, /price {6}\S+ quote base units per token base unit/);
  assert.equal(curve.creator !== null, true);
});

interface SyntheticCurveFields {
  virtualTokens: bigint;
  virtualQuote: bigint;
  realTokens: bigint;
  realQuote: bigint;
  complete?: boolean;
  quoteMint?: PublicKey;
  layout?: "v1" | "v2";
}

/**
 * SYNTHETIC: the captured curve bytes with chosen fields overwritten, read back
 * through the real decoder so each case renders what an account would hold.
 */
function syntheticCurve(fields: SyntheticCurveFields): BondingCurveAccount {
  const captured = fromHex(CURVE_HEX);
  const data = Uint8Array.from(fields.layout === "v1" ? captured.slice(0, BONDING_CURVE_V1_LENGTH) : captured);
  const view = new DataView(data.buffer);
  view.setBigUint64(8, fields.virtualTokens, true);
  view.setBigUint64(16, fields.virtualQuote, true);
  view.setBigUint64(24, fields.realTokens, true);
  view.setBigUint64(32, fields.realQuote, true);
  data[48] = fields.complete === true ? 1 : 0;
  if (fields.quoteMint !== undefined) {
    data.set(fields.quoteMint.toBytes(), 83);
  }
  return decodeBondingCurve("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", data);
}

/** The value printed after a line label; the label must appear exactly once. */
function lineValue(text: string, label: string): string {
  const lines = text.split(String.fromCharCode(10)).filter((line) => line.startsWith(label.padEnd(11)));
  assert.equal(lines.length, 1, label);
  return (lines[0] ?? "").slice(11);
}

const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const EMPTY = { virtualTokens: 0n, virtualQuote: 0n, realTokens: 0n, realQuote: 0n };

/** SYNTHETIC: 40 SOL into a fresh curve with the observed launch parameters. */
const MID_CURVE = {
  virtualTokens: 459_857_142_857_143n,
  virtualQuote: 70_000_000_000n,
  realTokens: 179_957_142_857_143n,
  realQuote: 40_000_000_000n,
};

test("a migrated curve reads graduated and shows no price", () => {
  for (const fields of [
    { ...EMPTY, complete: true },
    { ...EMPTY, complete: true, layout: "v1" as const },
    { ...EMPTY, complete: true, quoteMint: USDC },
  ]) {
    const curve = syntheticCurve(fields);
    assert.equal(curve.complete, true);
    assert.equal(curve.virtualTokenReserves, 0n);
    const text = renderCurve(curve);
    assert.equal(lineValue(text, "complete"), "yes");
    assert.equal(lineValue(text, "price"), "unavailable (curve complete)");
    assert.equal(lineValue(text, "progress"), "100.00%");
  }
});

test("a completed curve awaiting migration shows no price either", () => {
  // SYNTHETIC: sold out, reserves still in place, so spotPrice alone would print a number.
  const text = renderCurve(syntheticCurve({
    virtualTokens: 279_900_000_000_000n,
    virtualQuote: 115_005_359_057n,
    realTokens: 0n,
    realQuote: 85_005_359_057n,
    complete: true,
  }));
  assert.equal(lineValue(text, "real"), "85.005359 SOL");
  assert.equal(lineValue(text, "price"), "unavailable (curve complete)");
  assert.equal(lineValue(text, "progress"), "100.00%");
});

test("mid-curve progress is the curveGraduation rule, rounded down", () => {
  const curve = syntheticCurve(MID_CURVE);
  const text = renderCurve(curve);
  // 40,000,000,000 / 85,005,359,057 = 47.0558...%, which rounding to nearest would print as 47.06%.
  assert.equal(lineValue(text, "progress"), "47.05%");
  assert.equal(lineValue(text, "progress"), formatGraduation(curveGraduation(curve)));
  assert.equal(lineValue(text, "price"), "1.5222e-4 quote base units per token base unit");
});

test("the captured curve keeps its price and progress", () => {
  const text = renderCurve(decodeBondingCurve("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", fromHex(CURVE_HEX)));
  assert.equal(lineValue(text, "price"), "4.7609e-5 quote base units per token base unit");
  assert.equal(lineValue(text, "progress"), "10.76%");
});

test("an open curve one lamport from completion stays below 100%", () => {
  // SYNTHETIC: 85,005,359,056 lamports raised, 1,962 token base units left.
  const text = renderCurve(syntheticCurve({
    virtualTokens: 279_900_000_001_962n,
    virtualQuote: 115_005_359_056n,
    realTokens: 1_962n,
    realQuote: 85_005_359_056n,
  }));
  assert.equal(lineValue(text, "complete"), "no");
  assert.equal(lineValue(text, "progress"), "99.99%");
});

test("progress follows the reserves of a curve launched with other parameters", () => {
  // SYNTHETIC: 17 SOL into a curve that opened at 12 virtual SOL. The default
  // 85 SOL target would read 20.00%; this curve completes at 34,002,143,623 lamports.
  const curve = syntheticCurve({
    virtualTokens: 444_000_000_000_000n,
    virtualQuote: 29_000_000_000n,
    realTokens: 164_100_000_000_000n,
    realQuote: 17_000_000_000n,
  });
  assert.equal(lineValue(renderCurve(curve), "progress"), "49.99%");
});

test("a non-SOL curve shows progress from its own reserves", () => {
  // SYNTHETIC: 5,000 USDC into a curve that opened at 4,000 virtual USDC; it completes at 11,334,047,875 base units.
  const text = renderCurve(syntheticCurve({
    virtualTokens: 476_888_888_888_889n,
    virtualQuote: 9_000_000_000n,
    realTokens: 196_988_888_888_889n,
    realQuote: 5_000_000_000n,
    quoteMint: USDC,
  }));
  assert.equal(lineValue(text, "real"), "5000000000 base units of " + USDC.toBase58() + " (precision unknown)");
  assert.equal(lineValue(text, "progress"), "44.11%");
  assert.equal(lineValue(text, "price"), "1.8872e-5 quote base units per token base unit");
});

test("reserves that contradict an open curve never read as a percentage", () => {
  for (const fields of [
    { ...MID_CURVE, realTokens: 0n },
    { ...MID_CURVE, realTokens: MID_CURVE.virtualTokens },
    { ...MID_CURVE, virtualQuote: 0n },
    EMPTY,
  ]) {
    assert.equal(lineValue(renderCurve(syntheticCurve(fields)), "progress"), "unknown");
    assert.equal(
      lineValue(renderCurve(syntheticCurve({ ...fields, quoteMint: USDC })), "progress"),
      "n/a (no completion target for this quote)",
    );
  }
});

test("an open curve with an empty virtual reserve shows no price", () => {
  for (const fields of [EMPTY, { ...MID_CURVE, virtualQuote: 0n }, { ...MID_CURVE, virtualTokens: 0n }]) {
    const text = renderCurve(syntheticCurve(fields));
    assert.equal(lineValue(text, "complete"), "no");
    assert.equal(lineValue(text, "price"), "unavailable (empty virtual reserves)");
  }
});
