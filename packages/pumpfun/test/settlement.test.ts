import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey, SYSTEM_PROGRAM, type RpcInstruction, type RpcTransaction } from "@bark/solana";
import { accountKeyList, nativeFlows, reconcileTrade } from "../src/settlement.js";
import { parsePumpLogs, parsePumpTransaction } from "../src/parse.js";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

const USER = "HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag";
const CURVE = "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB";
const FEE_RECIPIENT = "62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV";

// Balance deltas taken from the captured transaction.
const KEYS = [USER, CURVE, FEE_RECIPIENT];
const PRE = [1_000_000_000, 5_000_000_000, 10_000_000];
const POST = [1_000_000_000 + 1_523_511_448, 5_000_000_000 - 1_559_679_685, 10_000_000 + 7_408_479];

function transaction(): RpcTransaction {
  return {
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
    meta: {
      err: null,
      fee: 5_000,
      preBalances: PRE,
      postBalances: POST,
      logMessages: syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines),
    },
    transaction: {
      message: {
        accountKeys: KEYS.map((pubkey) => ({ pubkey })),
        instructions: [],
      },
      signatures: [TRADE_CAPTURE.signature],
    },
  };
}

test("native flows report signed deltas, largest first", () => {
  const flows = nativeFlows(transaction());
  assert.equal(flows.length, 3);
  assert.equal(flows[0]?.delta, 1_523_511_448n);
  assert.equal(flows[1]?.delta, 7_408_479n);
  assert.equal(flows[2]?.delta, -1_559_679_685n);
});

test("native flows reject unsafe balances instead of losing a lamport delta", () => {
  const tx = transaction();
  tx.transaction.message.accountKeys = [{ pubkey: USER }];
  tx.meta!.preBalances = JSON.parse("[9007199254740992]");
  tx.meta!.postBalances = JSON.parse("[9007199254740993]");
  assert.throws(() => nativeFlows(tx), { name: "RangeError", message: /preBalances/ });
  tx.meta!.preBalances = [Number.MAX_SAFE_INTEGER];
  assert.throws(() => nativeFlows(tx), { name: "RangeError", message: /postBalances/ });
});

test("native flows retain one-lamport deltas at the safe integer boundary", () => {
  const tx = transaction();
  tx.transaction.message.accountKeys = [{ pubkey: USER }];
  tx.meta!.preBalances = JSON.parse("[9007199254740990]");
  tx.meta!.postBalances = JSON.parse("[9007199254740991]");
  assert.deepEqual(nativeFlows(tx), [{ address: USER, delta: 1n }]);
});

test("includes address-lookup-table keys in balance order", () => {
  const tx = transaction();
  tx.transaction.message.accountKeys = [{ pubkey: USER }];
  tx.meta!.loadedAddresses = { writable: [CURVE], readonly: [FEE_RECIPIENT] };
  tx.meta!.preBalances = [1_000_000_000, 5_000_000_000, 10_000_000];
  tx.meta!.postBalances = [
    1_000_000_000 + 1_523_511_448,
    5_000_000_000 - 1_559_679_685,
    10_000_000 + 7_408_479,
  ];

  assert.deepEqual(accountKeyList(tx), [USER, CURVE, FEE_RECIPIENT]);
  const flows = nativeFlows(tx);
  assert.equal(flows.length, 3);
  assert.equal(flows.find((f) => f.address === CURVE)?.delta, -1_559_679_685n);
});

test("reconciles a sell against what the user actually received", () => {
  const parsed = parsePumpLogs(syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines), {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
  });
  const trade = parsed.trades[0];
  assert.ok(trade !== undefined);

  const settlement = reconcileTrade(trade, transaction());
  assert.equal(settlement.grossQuote, 1_559_679_685n);
  assert.equal(settlement.userDelta, 1_523_511_448n);
  assert.equal(settlement.totalCosts, 36_168_237n);
  assert.equal(settlement.networkFee, 5_000n);
  assert.equal(settlement.credits.length, 1);
  assert.equal(settlement.credits[0]?.address, FEE_RECIPIENT);
});

const WHOLE_SELL = syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines);
/** The recorded sell with its event line cut short. The balances still show that the sell happened. */
const CUT_SELL = WHOLE_SELL.map((line) => (line.startsWith("Program data: ") ? line.slice(0, 54) : line));

/** Reconciles the recorded sell and balances against chosen log lines. */
function reconcileRecorded(logMessages: string[], innerInstructions: RpcInstruction[] = []) {
  const tx = transaction();
  tx.meta!.logMessages = logMessages;
  tx.meta!.innerInstructions = [{ index: 0, instructions: innerInstructions }];
  const trade = parsePumpLogs(WHOLE_SELL, TRADE_CAPTURE).trades[0]!;
  const parsed = parsePumpTransaction(tx);
  const settlement = reconcileTrade(trade, tx, parsed);
  // A caller that passes no parse gets the same answer.
  assert.deepEqual(reconcileTrade(trade, tx), settlement);
  return { parsed, settlement };
}

/** The recorded sell's settlement when every event frame was read. */
const RECORDED_SETTLEMENT = {
  signature: TRADE_CAPTURE.signature,
  grossQuote: 1_559_679_685n,
  userDelta: 1_523_511_448n,
  totalCosts: 36_168_237n,
  credits: [{ address: FEE_RECIPIENT, delta: 7_408_479n }],
  networkFee: 5_000n,
};

test("a recorded sell keeps its exact costs when every event frame was read", () => {
  const whole = reconcileRecorded(WHOLE_SELL);
  assert.deepEqual([whole.parsed.trades.length, whole.parsed.unreadable], [1, 0]);
  assert.deepEqual(whole.settlement, RECORDED_SETTLEMENT);

  // Two sells stay ambiguous, as before.
  const two = reconcileRecorded([...WHOLE_SELL, ...WHOLE_SELL]);
  assert.deepEqual([two.parsed.trades.length, two.parsed.unreadable], [2, 0]);
  assert.deepEqual(two.settlement, { ...RECORDED_SETTLEMENT, totalCosts: null });
});

test("an unread event frame withholds the sell's costs", () => {
  const program = PUMP_PROGRAM_ID.toBase58();
  const cases: [string, string[], RpcInstruction[], number, number][] = [
    ["a cut sell after the whole one", [...WHOLE_SELL, ...CUT_SELL], [], 1, 1],
    ["a cut sell before the whole one", [...CUT_SELL, ...WHOLE_SELL], [], 1, 1],
    ["two cut sells", [...CUT_SELL, ...WHOLE_SELL, ...syntheticPumpTrace.frame("Program data: AAAA")], [], 1, 2],
    ["an undecodable inner instruction", WHOLE_SELL, [{ programId: program, data: "0" }], 1, 1],
    ["only the cut sell", CUT_SELL, [], 0, 1],
  ];
  for (const [name, logs, inner, trades, unreadable] of cases) {
    const { parsed, settlement } = reconcileRecorded(logs, inner);
    assert.deepEqual([parsed.trades.length, parsed.unreadable], [trades, unreadable], name);
    // The balance facts stay. Only the cost claim is withheld.
    assert.deepEqual(settlement, { ...RECORDED_SETTLEMENT, totalCosts: null }, name);
  }
});

function buyFixture() {
  const logMessages = syntheticPumpTrace.frame("Program data: " + Buffer.from(LAUNCH_CAPTURE.buyEventHex, "hex").toString("base64"));
  const trade = parsePumpLogs(logMessages, LAUNCH_CAPTURE).trades[0]!;
  const tx: RpcTransaction = {
    slot: LAUNCH_CAPTURE.slot,
    blockTime: LAUNCH_CAPTURE.blockTime,
    meta: {
      err: null,
      fee: 1_000,
      preBalances: [Number(trade.solAmount) + 1_000],
      postBalances: [0],
      logMessages,
    },
    transaction: {
      message: {
        accountKeys: [{ pubkey: trade.user.toBase58() }],
        instructions: [
          { programId: "ComputeBudget111111111111111111111111111111" },
          { programId: PUMP_PROGRAM_ID.toBase58() },
        ],
      },
      signatures: [LAUNCH_CAPTURE.signature],
    },
  };
  return { trade, tx };
}

test("reconciles a buy against the user's native quote outflow", () => {
  const { trade, tx } = buyFixture();
  assert.equal(trade.kind, "buy");
  assert.equal(trade.quoteMint, null);
  const settlement = reconcileTrade(trade, tx);
  assert.equal(settlement.grossQuote, 246_404_309n);
  assert.equal(settlement.userDelta, -246_405_309n);
  assert.equal(settlement.totalCosts, 1_000n);
  assert.equal(settlement.networkFee, 1_000n);
});

test("reconciliation rejects an unsafe native network fee", () => {
  const { trade, tx } = buyFixture();
  tx.meta!.fee = JSON.parse("9007199254740993");
  assert.throws(() => reconcileTrade(trade, tx), { name: "RangeError", message: /fee/ });
});

test("does not reconcile native balance changes as non-native quote costs", () => {
  const { trade, tx } = buyFixture();
  const settlement = reconcileTrade({
    ...trade,
    quoteMint: new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
    quoteAmount: 200n,
  }, tx);
  assert.equal(settlement.grossQuote, 200n);
  assert.equal(settlement.totalCosts, null);
});

test("does not attribute transaction-wide balance changes to multiple trades", () => {
  const { trade, tx } = buyFixture();
  tx.meta!.logMessages = [...tx.meta!.logMessages!, ...syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines)];
  assert.equal(reconcileTrade(trade, tx).totalCosts, null);
});

test("does not attribute unrelated instruction flows to a trade", () => {
  const { trade, tx } = buyFixture();
  tx.transaction.message.instructions.push({ programId: SYSTEM_PROGRAM.toBase58() });
  assert.equal(reconcileTrade(trade, tx).totalCosts, null);
});

test("missing user account yields a zero delta instead of throwing", () => {
  const tx = transaction();
  tx.transaction.message.accountKeys = [{ pubkey: CURVE }];
  tx.meta!.preBalances = [5_000_000_000];
  tx.meta!.postBalances = [5_000_000_000 - 1_559_679_685];

  const parsed = parsePumpLogs(syntheticPumpTrace.frame(...TRADE_CAPTURE.logLines), {
    signature: TRADE_CAPTURE.signature,
    slot: TRADE_CAPTURE.slot,
  });
  const settlement = reconcileTrade(parsed.trades[0]!, tx);
  assert.equal(settlement.userDelta, 0n);
  assert.equal(settlement.totalCosts, null);
});
