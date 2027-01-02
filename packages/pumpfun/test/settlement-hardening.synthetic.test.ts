import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PublicKey, type RpcInstruction, type RpcTransaction } from "@bark/solana";
import type { ParsedPumpTransaction, PumpTrade } from "../src/parse.js";
import { PUMP_PROGRAM_ID } from "../src/programs.js";
import { accountKeyList, nativeFlows, reconcileTrade, type NativeFlow } from "../src/settlement.js";

// Synthetic, offline inputs only. No capture, network or environment is read.
// Every amount is in lamports. These are venue costs; Bark adds 0 bps.

function address(fill: number): string {
  return new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
}

const USER = new PublicKey(new Uint8Array(32).fill(7));
const MINT = new PublicKey(new Uint8Array(32).fill(8));
const FEE_RECIPIENT = new PublicKey(new Uint8Array(32).fill(9));
const CURVE = address(10);
const CREATOR_VAULT = address(11);
const PUMP = PUMP_PROGRAM_ID.toBase58();
const SIGNATURE = "synthetic-settlement-hardening";

interface Account {
  address: string;
  pre: number;
  post: number;
}

function transaction(
  accounts: readonly Account[],
  instructions: RpcInstruction[] = [{ programId: PUMP }],
): RpcTransaction {
  return {
    slot: 1,
    blockTime: null,
    meta: {
      err: null,
      fee: 5_000,
      preBalances: accounts.map((account) => account.pre),
      postBalances: accounts.map((account) => account.post),
    },
    transaction: {
      message: {
        accountKeys: accounts.map((account) => ({ pubkey: account.address })),
        instructions,
      },
      signatures: [SIGNATURE],
    },
  };
}

/** Casts a deliberately malformed value past the type checker. */
function malformed(value: unknown): RpcTransaction {
  return value as RpcTransaction;
}

/** Overwrites one field with a value its declared type forbids. */
function setField(target: object, field: string, value: unknown): void {
  (target as Record<string, unknown>)[field] = value;
}

/** A transaction built from a raw message and meta. */
function withMessage(message: unknown, meta: unknown): RpcTransaction {
  return malformed({ slot: 1, meta, transaction: { message, signatures: [SIGNATURE] } });
}

function syntheticTrade(kind: "buy" | "sell", solAmount: bigint): PumpTrade {
  return {
    signature: SIGNATURE,
    slot: 1,
    blockTime: null,
    kind,
    mint: MINT,
    user: USER,
    creator: null,
    feeRecipient: FEE_RECIPIENT,
    solAmount,
    tokenAmount: 1_000_000n,
    feeBasisPoints: 95,
    fee: 0n,
    creatorFeeBasisPoints: 5,
    creatorFee: 0n,
    quoteMint: null,
    quoteAmount: 0n,
    virtualSolReserves: 0n,
    virtualTokenReserves: 0n,
    realSolReserves: 0n,
    realTokenReserves: 0n,
    virtualQuoteReserves: 0n,
    realQuoteReserves: 0n,
    timestamp: 0,
    ixName: kind,
    mayhemMode: false,
    cashback: 0n,
    buybackFee: 0n,
    shareholders: [],
    layout: "v2",
  };
}

function parsedWith(trade: PumpTrade): ParsedPumpTransaction {
  return {
    signature: SIGNATURE,
    slot: 1,
    blockTime: null,
    failed: false,
    computeUnits: null,
    unattributed: 0,
    unreadable: 0,
    trades: [trade],
    creates: [],
    completions: [],
  };
}

function permutations<T>(values: readonly T[]): T[][] {
  if (values.length <= 1) {
    return [[...values]];
  }
  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map((rest) => [value, ...rest]),
  );
}

describe("accountKeyList input hardening", () => {
  it("lists static keys, then loaded writable, then loaded readonly", () => {
    const tx = transaction([{ address: address(1), pre: 1, post: 1 }]);
    tx.meta!.loadedAddresses = { writable: [address(2), address(3)], readonly: [address(4)] };
    assert.deepEqual(accountKeyList(tx), [address(1), address(2), address(3), address(4)]);
  });

  it("treats absent or null loaded lists, and null loadedAddresses, as empty", () => {
    const tx = transaction([{ address: address(1), pre: 1, post: 1 }]);
    setField(tx.meta!, "loadedAddresses", { writable: null, readonly: [address(4)] });
    assert.deepEqual(accountKeyList(tx), [address(1), address(4)]);
    setField(tx.meta!, "loadedAddresses", { writable: [address(2)] });
    assert.deepEqual(accountKeyList(tx), [address(1), address(2)]);
    setField(tx.meta!, "loadedAddresses", null);
    assert.deepEqual(accountKeyList(tx), [address(1)]);
    tx.meta = null;
    assert.deepEqual(accountKeyList(tx), [address(1)]);
  });

  it("rejects a missing or non-array accountKeys with TypeError", () => {
    const shapes: unknown[] = [
      null,
      undefined,
      "transaction",
      {},
      { transaction: null },
      { transaction: {} },
      { transaction: { message: null } },
      { transaction: { message: {} } },
      { transaction: { message: { accountKeys: "keys" } } },
      { transaction: { message: { accountKeys: { length: 1, 0: { pubkey: address(1) } } } } },
    ];
    for (const shape of shapes) {
      assert.throws(() => accountKeyList(malformed(shape)), {
        name: "TypeError",
        message: "transaction.message.accountKeys must be an array",
      });
    }
  });

  it("rejects account keys without a string pubkey, sparse holes included", () => {
    const sparse: unknown[] = [];
    sparse[1] = { pubkey: address(2) };
    for (const accountKeys of [[null], [address(1)], [{ pubkey: 5 }], [{}], sparse]) {
      assert.throws(() => accountKeyList(withMessage({ accountKeys, instructions: [] }, null)), {
        name: "TypeError",
        message: "transaction.message.accountKeys[0].pubkey must be a string",
      });
    }
  });

  it("rejects malformed loaded lists instead of shifting balance indexes", () => {
    const message = { accountKeys: [{ pubkey: address(1) }], instructions: [] };
    const cases: Array<[unknown, string]> = [
      ["lookup", "meta.loadedAddresses must be an object"],
      [[address(2)], "meta.loadedAddresses must be an object"],
      [{ writable: "abc", readonly: [] }, "meta.loadedAddresses.writable must be an array"],
      [{ writable: [], readonly: { length: 1, 0: address(3) } }, "meta.loadedAddresses.readonly must be an array"],
      [{ writable: [5], readonly: [] }, "meta.loadedAddresses.writable[0] must be a string"],
      [{ writable: [address(2)], readonly: [address(3), null] }, "meta.loadedAddresses.readonly[1] must be a string"],
    ];
    for (const [loadedAddresses, expected] of cases) {
      const meta = { err: null, fee: 0, preBalances: [], postBalances: [], loadedAddresses };
      assert.throws(() => accountKeyList(withMessage(message, meta)), { name: "TypeError", message: expected });
    }
    assert.throws(() => accountKeyList(withMessage(message, 5)), {
      name: "TypeError",
      message: "transaction.meta must be an object or null",
    });
  });
});

describe("nativeFlows tie order", () => {
  const accounts: readonly Account[] = [
    { address: address(4), pre: 1_000, post: 1_500 },
    { address: address(2), pre: 2_000, post: 1_700 },
    { address: address(1), pre: 3_000, post: 3_500 },
    { address: address(3), pre: 4_000, post: 3_700 },
    { address: address(5), pre: 5_000, post: 5_900 },
  ];
  const sortedAddresses = (fills: number[]) => fills.map(address).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const [gainA, gainB] = sortedAddresses([1, 4]);
  const [lossA, lossB] = sortedAddresses([2, 3]);
  const expected: NativeFlow[] = [
    { address: address(5), delta: 900n },
    { address: gainA!, delta: 500n },
    { address: gainB!, delta: 500n },
    { address: lossA!, delta: -300n },
    { address: lossB!, delta: -300n },
  ];

  it("returns one order for every permutation of the account keys", () => {
    const orders = permutations(accounts).map((order) => nativeFlows(transaction(order)));
    assert.equal(orders.length, 120);
    for (const flows of orders) {
      assert.deepEqual(flows, expected);
    }
  });

  it("compares addresses by code unit, never by locale", () => {
    const labels = ["ab", "B1", "Ab", "1z"];
    const flows = nativeFlows(transaction(labels.map((label) => ({ address: label, pre: 10, post: 17 }))));
    assert.deepEqual(flows.map((flow) => flow.address), ["1z", "Ab", "B1", "ab"]);
  });

  it("orders ties across static and lookup-table accounts by address", () => {
    const tx = transaction([{ address: address(4), pre: 100, post: 160 }]);
    tx.meta!.loadedAddresses = { writable: [address(3)], readonly: [address(1)] };
    tx.meta!.preBalances = [100, 200, 300];
    tx.meta!.postBalances = [160, 260, 360];
    assert.deepEqual(nativeFlows(tx).map((flow) => flow.address), sortedAddresses([1, 3, 4]));
  });

  it("drops zero deltas and skips accounts whose balances are absent", () => {
    const tx = transaction([
      { address: address(1), pre: 50, post: 50 },
      { address: address(2), pre: 50, post: 40 },
      { address: address(3), pre: 50, post: 70 },
    ]);
    tx.meta!.postBalances = [50, 40];
    assert.deepEqual(nativeFlows(tx), [{ address: address(2), delta: -10n }]);
  });

  it("leaves frozen inputs untouched", () => {
    const tx = transaction(accounts);
    Object.freeze(tx.transaction.message.accountKeys);
    Object.freeze(tx.meta!.preBalances);
    Object.freeze(tx.meta!.postBalances);
    assert.deepEqual(nativeFlows(tx), expected);
    assert.deepEqual(tx.transaction.message.accountKeys.map((key) => key.pubkey), accounts.map((a) => a.address));
  });
});

describe("nativeFlows input hardening", () => {
  const base = (): RpcTransaction => transaction([{ address: address(1), pre: 10, post: 20 }]);

  it("rejects balance fields that are not arrays", () => {
    for (const field of ["preBalances", "postBalances"] as const) {
      for (const value of [undefined, null, "123", 123, { length: 1, 0: 10 }]) {
        const tx = base();
        setField(tx.meta!, field, value);
        assert.throws(() => nativeFlows(tx), { name: "TypeError", message: "meta." + field + " must be an array" });
      }
    }
  });

  it("rejects a missing or non-object meta, yet a null meta yields no flows", () => {
    const message = { accountKeys: [{ pubkey: address(1) }], instructions: [] };
    for (const meta of [undefined, 5, "meta", true]) {
      assert.throws(() => nativeFlows(withMessage(message, meta)), {
        name: "TypeError",
        message: "transaction.meta must be an object or null",
      });
    }
    assert.deepEqual(nativeFlows(withMessage(message, null)), []);
  });

  it("rejects a transaction that is not an object", () => {
    for (const value of [null, undefined, "transaction", 7]) {
      assert.throws(() => nativeFlows(malformed(value)), {
        name: "TypeError",
        message: "transaction must be an object",
      });
    }
  });

  it("rejects malformed account keys even when balances are arrays", () => {
    const tx = base();
    setField(tx.transaction.message, "accountKeys", "keys");
    assert.throws(() => nativeFlows(tx), {
      name: "TypeError",
      message: "transaction.message.accountKeys must be an array",
    });
  });

  it("still rejects an unsafe or non-number lamport entry with RangeError", () => {
    for (const value of [null, "10", 1.5, -1, 2 ** 53, 10n]) {
      const tx = base();
      (tx.meta!.preBalances as unknown[])[0] = value;
      assert.throws(() => nativeFlows(tx), { name: "RangeError", message: /^meta\.preBalances/ });
    }
  });
});

describe("reconcileTrade input hardening", () => {
  const user = USER.toBase58();
  const fee = FEE_RECIPIENT.toBase58();
  // The user pays 5_000 network fee and 10_000 venue fee on a 1_000_000 buy.
  const buyAccounts: readonly Account[] = [
    { address: user, pre: 50_000_000, post: 48_985_000 },
    { address: CURVE, pre: 900_000_000, post: 901_000_000 },
    { address: fee, pre: 2_000_000, post: 2_010_000 },
  ];

  it("reconciles a synthetic buy and sell to the exact lamport", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    const bought = reconcileTrade(buy, transaction(buyAccounts), parsedWith(buy));
    assert.deepEqual(bought, {
      signature: SIGNATURE,
      grossQuote: 1_000_000n,
      userDelta: -1_015_000n,
      totalCosts: 15_000n,
      credits: [
        { address: CURVE, delta: 1_000_000n },
        { address: fee, delta: 10_000n },
      ],
      networkFee: 5_000n,
    });

    const sell = syntheticTrade("sell", 2_000_000n);
    const sold = reconcileTrade(sell, transaction([
      { address: user, pre: 50_000_000, post: 51_975_000 },
      { address: CURVE, pre: 900_000_000, post: 898_000_000 },
      { address: fee, pre: 2_000_000, post: 2_020_000 },
    ]), parsedWith(sell));
    assert.equal(sold.userDelta, 1_975_000n);
    assert.equal(sold.totalCosts, 25_000n);
    assert.deepEqual(sold.credits, [{ address: fee, delta: 20_000n }]);
  });

  it("orders equal-delta credits by address whatever the account key order", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    const accounts: readonly Account[] = [
      { address: user, pre: 50_000_000, post: 48_975_000 },
      { address: CURVE, pre: 900_000_000, post: 901_000_000 },
      { address: fee, pre: 2_000_000, post: 2_010_000 },
      { address: CREATOR_VAULT, pre: 3_000_000, post: 3_010_000 },
    ];
    const [first, second] = [fee, CREATOR_VAULT].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const expected: NativeFlow[] = [
      { address: CURVE, delta: 1_000_000n },
      { address: first!, delta: 10_000n },
      { address: second!, delta: 10_000n },
    ];
    for (const order of [accounts, [...accounts].reverse()]) {
      const settlement = reconcileTrade(buy, transaction(order), parsedWith(buy));
      assert.deepEqual(settlement.credits, expected);
      assert.equal(settlement.totalCosts, 25_000n);
    }
  });

  it("gives the same result for an omitted or undefined parse", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    const omitted = reconcileTrade(buy, transaction(buyAccounts));
    assert.deepEqual(reconcileTrade(buy, transaction(buyAccounts), undefined), omitted);
    assert.equal(omitted.totalCosts, 15_000n);
  });

  it("withholds costs unless the evidence reports exactly zero unread frames", () => {
    for (const kind of ["buy", "sell"] as const) {
      const trade = syntheticTrade(kind, 1_000_000n);
      const zero = reconcileTrade(trade, transaction(buyAccounts), parsedWith(trade));
      assert.equal(zero.totalCosts, kind === "buy" ? 15_000n : 2_015_000n);
      const { unreadable: _dropped, ...absent } = parsedWith(trade);
      const malformedCounts = [undefined, null, 1, 2, -1, 0.5, Number.NaN, Infinity, "0", "", false, 0n, []]
        .map((unreadable) => ({ ...parsedWith(trade), unreadable }) as ParsedPumpTransaction);
      const withheld: ParsedPumpTransaction[] = [absent, ...malformedCounts];
      for (const evidence of withheld) {
        // Only the cost claim is withheld: the observed balances do not depend on events.
        assert.deepEqual(reconcileTrade(trade, transaction(buyAccounts), evidence), { ...zero, totalCosts: null },
          kind + " with unreadable " + String(evidence.unreadable));
      }
    }
  });

  it("rejects a non-object trade before reading the transaction", () => {
    for (const value of [null, undefined, "trade", 5]) {
      assert.throws(() => reconcileTrade(value as unknown as PumpTrade, malformed(null)), {
        name: "TypeError",
        message: "trade must be an object",
      });
    }
  });

  it("rejects a transaction that is not an object before parsing it", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    for (const value of [null, undefined, "transaction", 5]) {
      assert.throws(() => reconcileTrade(buy, malformed(value)), {
        name: "TypeError",
        message: "transaction must be an object",
      });
    }
  });

  it("rejects an unknown kind instead of costing it as a sell", () => {
    const swap = { ...syntheticTrade("sell", 1_000_000n), kind: "swap" } as unknown as PumpTrade;
    assert.throws(() => reconcileTrade(swap, transaction(buyAccounts), parsedWith(swap)), {
      name: "TypeError",
      message: "trade.kind must be buy or sell",
    });
  });

  it("rejects a gross quote amount that is not a bigint", () => {
    for (const solAmount of [1_000_000, "1000000", null]) {
      const trade = { ...syntheticTrade("buy", 0n), solAmount } as unknown as PumpTrade;
      assert.throws(() => reconcileTrade(trade, transaction(buyAccounts), parsedWith(trade)), {
        name: "TypeError",
        message: "trade gross quote amount must be a bigint",
      });
    }
  });

  it("rejects malformed shapes inside the transaction", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    const noInstructions = transaction(buyAccounts);
    setField(noInstructions.transaction.message, "instructions", undefined);
    assert.throws(() => reconcileTrade(buy, noInstructions, parsedWith(buy)), {
      name: "TypeError",
      message: "transaction.message.instructions must be an array",
    });
    const noBalances = transaction(buyAccounts);
    setField(noBalances.meta!, "postBalances", "48985000");
    assert.throws(() => reconcileTrade(buy, noBalances, parsedWith(buy)), {
      name: "TypeError",
      message: "meta.postBalances must be an array",
    });
    const noKeys = transaction(buyAccounts);
    noKeys.meta = null;
    setField(noKeys.transaction.message, "accountKeys", null);
    assert.throws(() => reconcileTrade(buy, noKeys, parsedWith(buy)), {
      name: "TypeError",
      message: "transaction.message.accountKeys must be an array",
    });
  });

  it("reports unknown costs and fee when the meta is null", () => {
    const buy = syntheticTrade("buy", 1_000_000n);
    const tx = transaction(buyAccounts);
    tx.meta = null;
    const settlement = reconcileTrade(buy, tx, parsedWith(buy));
    assert.equal(settlement.userDelta, 0n);
    assert.equal(settlement.totalCosts, null);
    assert.equal(settlement.networkFee, null);
    assert.deepEqual(settlement.credits, []);
  });
});
