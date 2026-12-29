import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { encodeBase58, findAssociatedTokenAddress, NATIVE_SOL_MINT, PublicKey, SYSTEM_PROGRAM } from "@bark/solana";
import { checkBridgeTrade } from "../src/bridge-trade.js";
import type { BridgeTrade, BridgeTradeField } from "../src/bridge-trade.js";

// SYNTHETIC trades. The wallets are repeated bytes that lie on the curve. Nobody holds them.
const SOLANA_WALLET = encodeBase58(new Uint8Array(32).fill(1));
const SOLANA_TOKEN = "EPjFWdD5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN_ACCOUNT = findAssociatedTokenAddress(new PublicKey(SOLANA_WALLET), new PublicKey(SOLANA_TOKEN)).address.toBase58();
const EVM_WALLET = "0x" + "Ab".repeat(20);
const EVM_TOKEN = "0x" + "Cd".repeat(20);
const EVM_ZERO = "0x" + "0".repeat(40);
const EVM_NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const U64_MAX = 18_446_744_073_709_551_615n;
const U256_MAX = 115792089237316195423570985008687907853269984665640564039457584007913129639935n;

type Fields = Record<keyof BridgeTrade, unknown>;

/** 100 USDC on Base for at least 1.1 of a 9-decimal token on Solana. */
const TO_SOLANA: Fields = {
  sourceChain: "base",
  destinationChain: "solana",
  sourceToken: EVM_TOKEN,
  sourceDecimals: 6,
  destinationToken: SOLANA_TOKEN,
  destinationDecimals: 9,
  amount: 100_000_000n,
  owner: EVM_WALLET,
  recipient: SOLANA_WALLET,
  slippageBps: 300,
  minReceive: 1_100_000_000n,
};

/** The same trade the other way round. */
const TO_EVM: Fields = {
  ...TO_SOLANA,
  sourceChain: "solana",
  destinationChain: "bnb",
  sourceToken: SOLANA_TOKEN,
  destinationToken: EVM_TOKEN,
  owner: SOLANA_WALLET,
  recipient: EVM_WALLET,
};

function accepted(input: unknown): BridgeTrade {
  const result = checkBridgeTrade(input);
  assert.ok(result.ok, "refused: " + (result.ok ? "" : result.field));
  return result.trade;
}

/** The whole answer is compared, so a refusal that carried the bad value would fail here. */
function refused(input: unknown, field: BridgeTradeField, label: string): void {
  assert.deepEqual(checkBridgeTrade(input), { ok: false, field }, label);
}

describe("checkBridgeTrade accepts", () => {
  test("a trade, as a frozen copy in one spelling", () => {
    const input = { ...TO_SOLANA };
    const trade = accepted(input);
    assert.deepEqual(trade, {
      ...TO_SOLANA, sourceToken: EVM_TOKEN.toLowerCase(), owner: EVM_WALLET.toLowerCase(),
    });
    assert.ok(Object.isFrozen(trade));
    input.amount = 1n;
    assert.equal(trade.amount, 100_000_000n);
    assert.deepEqual(accepted(trade), trade);
  });

  test("every pair of different chains", () => {
    const chains = ["solana", "ethereum", "bnb", "arbitrum", "base", "hyperevm"];
    const side = (chain: string) => chain === "solana"
      ? { token: SOLANA_TOKEN, wallet: SOLANA_WALLET } : { token: EVM_TOKEN, wallet: EVM_WALLET };
    let pairs = 0;
    for (const sourceChain of chains) {
      for (const destinationChain of chains) {
        const from = side(sourceChain);
        const to = side(destinationChain);
        const input = {
          ...TO_SOLANA, sourceChain, destinationChain,
          sourceToken: from.token, owner: from.wallet, destinationToken: to.token, recipient: to.wallet,
        };
        if (sourceChain === destinationChain) {
          refused(input, "destinationChain", sourceChain);
        } else {
          assert.equal(accepted(input).destinationChain, destinationChain);
          pairs += 1;
        }
      }
    }
    assert.equal(pairs, 30);
  });

  test("each limit itself", () => {
    const low = accepted({ ...TO_SOLANA, sourceDecimals: 0, destinationDecimals: 0, amount: 1n, slippageBps: 0, minReceive: 1n });
    assert.deepEqual([low.sourceDecimals, low.destinationDecimals, low.amount, low.slippageBps, low.minReceive], [0, 0, 1n, 0, 1n]);
    const high = accepted({
      ...TO_SOLANA, sourceDecimals: 38, destinationDecimals: 38, amount: U256_MAX, slippageBps: 500, minReceive: U64_MAX,
    });
    assert.deepEqual([high.sourceDecimals, high.amount, high.slippageBps, high.minReceive], [38, U256_MAX, 500, U64_MAX]);
    const back = accepted({ ...TO_EVM, amount: U64_MAX, minReceive: U256_MAX });
    assert.deepEqual([back.amount, back.minReceive], [U64_MAX, U256_MAX]);
  });

  test("a wallet shared by both EVM sides", () => {
    const trade = accepted({ ...TO_EVM, sourceChain: "base", sourceToken: EVM_TOKEN, owner: EVM_WALLET });
    assert.equal(trade.owner, trade.recipient);
  });

  test("each field on its only read", () => {
    const reads: PropertyKey[] = [];
    const input = new Proxy({ ...TO_SOLANA }, {
      get() { throw new Error("unexpected property lookup"); },
      getOwnPropertyDescriptor(target, field) {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, field);
        reads.push(field);
        Reflect.set(target, field, "changed");
        return descriptor;
      },
    });
    assert.deepEqual(accepted(input), accepted(TO_SOLANA));
    assert.deepEqual(reads, Object.keys(TO_SOLANA));
  });
});

describe("checkBridgeTrade refuses", () => {
  test("anything but the eleven fields", () => {
    for (const input of [undefined, null, 1, "trade", [], {}, () => TO_SOLANA]) refused(input, "trade", typeof input);
    for (const field of Object.keys(TO_SOLANA)) {
      const { [field as keyof Fields]: _, ...rest } = TO_SOLANA;
      refused(rest, "trade", "without " + field);
      refused(Object.assign(Object.create({ [field]: _ }), rest), "trade", "inherited " + field);
      refused({ ...rest, extra: _ }, "trade", "renamed " + field);
    }
    refused({ ...TO_SOLANA, referrer: EVM_WALLET }, "trade", "extra field");
    refused({ ...TO_SOLANA, [Symbol("extra")]: 1 }, "trade", "extra symbol");
    refused(Object.defineProperty({ ...TO_SOLANA }, "extra", { value: 1 }), "trade", "hidden extra field");
    refused(Object.defineProperty({ ...TO_SOLANA }, "amount", { enumerable: false }), "trade", "hidden field");
  });

  test("bad chains", () => {
    for (const chain of ["", "Solana", "bsc", "polygon", "constructor", 1, null, undefined, ["solana"]]) {
      refused({ ...TO_SOLANA, sourceChain: chain }, "sourceChain", String(chain));
      refused({ ...TO_SOLANA, destinationChain: chain }, "destinationChain", String(chain));
    }
  });

  test("bad amounts", () => {
    for (const amount of [0n, -1n, U256_MAX + 1n, 1, "1", null, undefined]) {
      refused({ ...TO_SOLANA, amount }, "amount", String(amount));
      refused({ ...TO_EVM, minReceive: amount }, "minReceive", String(amount));
    }
    refused({ ...TO_EVM, amount: U64_MAX + 1n }, "amount", "above u64 on Solana");
    refused({ ...TO_SOLANA, minReceive: U64_MAX + 1n }, "minReceive", "above u64 on Solana");
  });

  test("bad decimals and slippage", () => {
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "6", 6n, null, undefined]) {
      refused({ ...TO_SOLANA, sourceDecimals: value }, "sourceDecimals", String(value));
      refused({ ...TO_SOLANA, destinationDecimals: value }, "destinationDecimals", String(value));
      refused({ ...TO_SOLANA, slippageBps: value }, "slippageBps", String(value));
    }
    refused({ ...TO_SOLANA, sourceDecimals: 39 }, "sourceDecimals", "39");
    refused({ ...TO_SOLANA, destinationDecimals: 39 }, "destinationDecimals", "39");
    refused({ ...TO_SOLANA, slippageBps: 501 }, "slippageBps", "501");
  });

  test("bad EVM addresses", () => {
    const hex = "ab".repeat(20);
    for (const address of [
      "", hex, "0X" + hex, "0x" + hex.slice(1), "0x" + hex + "a", "0x" + hex.slice(1) + "g", " 0x" + hex, "0x" + hex + "\n",
      SOLANA_WALLET, 1, null, undefined, ["0x" + hex],
    ]) {
      const label = JSON.stringify(address) ?? "undefined";
      refused({ ...TO_SOLANA, sourceToken: address }, "sourceToken", label);
      refused({ ...TO_EVM, destinationToken: address }, "destinationToken", label);
      refused({ ...TO_SOLANA, owner: address }, "owner", label);
      refused({ ...TO_EVM, recipient: address }, "recipient", label);
    }
  });

  test("bad Solana addresses", () => {
    for (const address of [
      "", "1" + SOLANA_WALLET, SOLANA_WALLET.slice(1), SOLANA_WALLET + " ", SOLANA_WALLET.slice(0, -1) + "0", "z".repeat(44),
      encodeBase58(new Uint8Array(31).fill(1)), encodeBase58(new Uint8Array(33).fill(1)), "1".repeat(100_000),
      EVM_WALLET, 1, null, undefined, [SOLANA_WALLET],
    ]) {
      const label = String(address).slice(0, 50);
      refused({ ...TO_EVM, sourceToken: address }, "sourceToken", label);
      refused({ ...TO_SOLANA, destinationToken: address }, "destinationToken", label);
      refused({ ...TO_EVM, owner: address }, "owner", label);
      refused({ ...TO_SOLANA, recipient: address }, "recipient", label);
    }
  });

  test("native coins, as a token and as a wallet", () => {
    for (const address of [EVM_ZERO, EVM_NATIVE, EVM_NATIVE.toLowerCase()]) {
      refused({ ...TO_SOLANA, sourceToken: address }, "sourceToken", address);
      refused({ ...TO_EVM, destinationToken: address }, "destinationToken", address);
      refused({ ...TO_SOLANA, owner: address }, "owner", address);
      refused({ ...TO_EVM, recipient: address }, "recipient", address);
    }
    // Both lie on the curve, so the wallet check alone would let them through.
    for (const address of [SYSTEM_PROGRAM.toBase58(), NATIVE_SOL_MINT]) {
      refused({ ...TO_EVM, sourceToken: address }, "sourceToken", address);
      refused({ ...TO_SOLANA, destinationToken: address }, "destinationToken", address);
      refused({ ...TO_EVM, owner: address }, "owner", address);
      refused({ ...TO_SOLANA, recipient: address }, "recipient", address);
    }
  });

  test("a token account as a wallet", () => {
    refused({ ...TO_EVM, owner: TOKEN_ACCOUNT }, "owner", "token account");
    refused({ ...TO_SOLANA, recipient: TOKEN_ACCOUNT }, "recipient", "token account");
  });

  test("a token as its own wallet, in any spelling", () => {
    refused({ ...TO_SOLANA, owner: EVM_TOKEN.toLowerCase() }, "owner", "EVM source");
    refused({ ...TO_EVM, recipient: EVM_TOKEN.toLowerCase() }, "recipient", "EVM destination");
    refused({ ...TO_EVM, sourceToken: SOLANA_WALLET }, "owner", "Solana source");
    refused({ ...TO_SOLANA, destinationToken: SOLANA_WALLET }, "recipient", "Solana destination");
  });

  test("the first bad field, in the order of the type", () => {
    const wrong = Object.fromEntries(Object.keys(TO_SOLANA).map((field) => [field, "wrong"])) as Fields;
    for (const field of Object.keys(TO_SOLANA) as (keyof BridgeTrade)[]) {
      refused(wrong, field, field);
      wrong[field] = TO_SOLANA[field];
    }
    assert.ok(checkBridgeTrade(wrong).ok);
  });

  test("accessors without invoking them", () => {
    let reads = 0;
    for (const field of Object.keys(TO_SOLANA) as (keyof BridgeTrade)[]) {
      const input = Object.defineProperty({ ...TO_SOLANA }, field, {
        enumerable: true,
        get: () => { reads += 1; return TO_SOLANA[field]; },
      });
      refused(input, "trade", field);
      refused(Object.defineProperty({ ...TO_SOLANA }, field, { set() {}, enumerable: true }), "trade", field);
    }
    assert.equal(reads, 0);
  });

  test("a getter that throws, without its message", () => {
    const fail = (): never => { throw new Error("secret input text"); };
    for (const field of Object.keys(TO_SOLANA) as (keyof BridgeTrade)[]) {
      const input = Object.defineProperty({ ...TO_SOLANA }, field, { enumerable: true, get: fail });
      refused(input, "trade", field);
    }
    // An earlier bad field ends the check before the getter runs.
    let reads = 0;
    const get = (): never => { reads += 1; return fail(); };
    refused(Object.defineProperty({ ...TO_SOLANA, sourceChain: "wrong" }, "amount", { enumerable: true, get }), "sourceChain", "order");
    assert.equal(reads, 0);
  });

  test("a proxy that throws when looked at", () => {
    const fail = (): never => { throw new Error("secret input text"); };
    refused(new Proxy({ ...TO_SOLANA }, { ownKeys: fail }), "trade", "ownKeys");
    refused(new Proxy({ ...TO_SOLANA }, { getOwnPropertyDescriptor: fail }), "trade", "getOwnPropertyDescriptor");
    const { proxy, revoke } = Proxy.revocable({ ...TO_SOLANA }, {});
    revoke();
    refused(proxy, "trade", "revoked");
  });

  test("a minimum lost during descriptor inspection", () => {
    let inheritedReads = 0;
    const prototype = { get minReceive() { inheritedReads += 1; return 1n; } };
    const target = Object.setPrototypeOf({ ...TO_SOLANA }, prototype);
    const input = new Proxy(target, {
      getOwnPropertyDescriptor(object, field) {
        if (field === "amount") Reflect.deleteProperty(object, "minReceive");
        return Reflect.getOwnPropertyDescriptor(object, field);
      },
    });
    refused(input, "trade", "missing minimum");
    assert.equal(inheritedReads, 0);
  });
});
