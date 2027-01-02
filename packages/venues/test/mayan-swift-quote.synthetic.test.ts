import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { describe, mock, test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { askOnce, isAbsent, parseReply, readBaseUnits, readInteger, readNumberText } from "../src/bridge-ask.js";
import type { BridgeAskSettings, BridgeQuery, BridgeReply, BridgeTransport } from "../src/bridge-ask.js";
import { checkBridgeTrade } from "../src/bridge-trade.js";
import type { BridgeTrade } from "../src/bridge-trade.js";
import { mayanSwiftRequest, readMayanSwiftReply, requestMayanSwiftQuote } from "../src/mayan-swift-quote.js";
import type { MayanSwiftOptions, MayanSwiftRefusal } from "../src/mayan-swift-quote.js";

// SYNTHETIC replies, shaped like the example in Mayan's Quote API page. No network, no recorded data.
const SOLANA_WALLET = encodeBase58(new Uint8Array(32).fill(1));
const SOLANA_TOKEN = "EPjFWdD5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM_WALLET = "0x" + "ab".repeat(20);
const EVM_TOKEN = "0x" + "cd".repeat(20);
const EVM_SWIFT = "0x40fFE85A28DC9993541449464d7529a922142960";
const SOLANA_SWIFT = "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny";
const NOW = 1_774_621_800;

type Json = Record<string, unknown>;

function trade(changes: Partial<BridgeTrade> = {}): BridgeTrade {
  const result = checkBridgeTrade({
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
    ...changes,
  });
  assert.ok(result.ok, "bad test trade");
  return result.trade;
}

const TO_SOLANA = trade();
const TO_BNB = trade({
  sourceChain: "solana",
  destinationChain: "bnb",
  sourceToken: SOLANA_TOKEN,
  destinationToken: EVM_TOKEN,
  destinationDecimals: 18,
  owner: SOLANA_WALLET,
  recipient: EVM_WALLET,
  minReceive: 1n,
});

const BASE_TOKEN = { wChainId: 30, decimals: 6, contract: "0x" + "CD".repeat(20), mint: SOLANA_WALLET };
const SOLANA_OUT = { wChainId: 1, decimals: 9, mint: SOLANA_TOKEN, contract: SOLANA_WALLET };

/** A good Swift quote for TO_SOLANA. A change to undefined leaves the field out of the JSON. */
function swift(changes: Json = {}): Json {
  return {
    type: "SWIFT",
    swiftVersion: "V2",
    swiftAuctionMode: 2,
    gasless: false,
    gasDrop: 0,
    slippageBps: 300,
    effectiveAmountIn64: "100000000",
    fromChain: "base",
    toChain: "solana",
    fromToken: BASE_TOKEN,
    toToken: SOLANA_OUT,
    submitRelayerFee64: "0",
    referrerBps: 0,
    swiftMayanContract: EVM_SWIFT,
    deadline64: String(NOW + 97),
    expectedAmountOut: 1.201839546,
    minAmountOut: 1.16578436,
    minReceived: 1.16578436,
    protocolBps: 3,
    cancelRelayerFee64: "9147",
    refundRelayerFee64: "711",
    ...changes,
  };
}

/** The same quote for TO_BNB. */
function swiftToBnb(changes: Json = {}): Json {
  return swift({
    fromChain: "solana",
    toChain: "bsc",
    fromToken: { ...SOLANA_OUT, decimals: 6 },
    toToken: { ...BASE_TOKEN, wChainId: 4, decimals: 18 },
    swiftMayanContract: SOLANA_SWIFT,
    ...changes,
  });
}

/** A reply as it comes over the wire. */
function reply(quotes: unknown, status = 200): BridgeReply {
  return { status, body: JSON.stringify({ quotes, minimumSdkVersion: [7, 0, 0] }) };
}

/** A number that JSON.stringify writes exactly like this. */
function wire(text: string): unknown {
  return (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(text);
}

function refuses(quote: Json, reason: MayanSwiftRefusal, field: string, asked = TO_SOLANA): void {
  assert.deepEqual(
    readMayanSwiftReply(reply([quote]), asked, NOW),
    { ok: false, reason, field: "body.quotes[0]." + field },
    field + ": " + JSON.stringify(quote).slice(0, 400),
  );
}

function best(quotes: Json[], asked = TO_SOLANA) {
  const result = readMayanSwiftReply(reply(quotes), asked, NOW);
  assert.ok(result.ok, "refused: " + JSON.stringify(result.ok ? null : result));
  return result.quote;
}

/** Never answers and never looks at the abort signal. */
const SILENT: BridgeTransport = { get: () => new Promise(() => {}) };
const ANSWERING: BridgeTransport = { get: async () => reply([swift()]) };

/** An object that gives the `first` values once and the `later` ones after that. It counts the reads. */
function changing<T extends object>(first: T, later: Partial<T>): { value: T; reads: Record<string, number> } {
  const reads: Record<string, number> = {};
  const value = {} as T;
  for (const name of Object.keys(first) as (keyof T & string)[]) {
    reads[name] = 0;
    Object.defineProperty(value, name, {
      enumerable: true,
      get() {
        const count = (reads[name] ?? 0) + 1;
        reads[name] = count;
        return count > 1 && name in later ? later[name] : first[name];
      },
    });
  }
  return { value, reads };
}

function timers(): number {
  return process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
}

describe("the Mayan Swift request", () => {
  const fixed = [
    ["swift", "true"], ["mctp", "false"], ["fastMctp", "false"], ["wormhole", "false"], ["monoChain", "false"],
    ["gasless", "false"], ["gasDrop", "0"], ["sdkVersion", "16_2_0"],
  ];
  const forwarder = ["forwarderAddress", "0x337685fdaB40D39bd02028545a4FfA7D287cC3E2"];

  test("EVM to Solana names forwarder and recipient", () => {
    const { path, query } = mayanSwiftRequest(TO_SOLANA);
    assert.equal(path, "/v3/quote");
    assert.deepEqual(Object.entries(query), [
      ["amountIn64", "100000000"], ["fromToken", EVM_TOKEN], ["fromChain", "base"],
      ["toToken", SOLANA_TOKEN], ["toChain", "solana"], ["slippageBps", "300"],
      ...fixed, forwarder, ["destinationAddress", SOLANA_WALLET],
    ]);
  });

  test("Solana to EVM names neither", () => {
    assert.deepEqual(Object.entries(mayanSwiftRequest(TO_BNB).query), [
      ["amountIn64", "100000000"], ["fromToken", SOLANA_TOKEN], ["fromChain", "solana"],
      ["toToken", EVM_TOKEN], ["toChain", "bsc"], ["slippageBps", "300"], ...fixed,
    ]);
  });

  test("EVM to EVM names the forwarder only", () => {
    const query = mayanSwiftRequest(trade({
      sourceChain: "arbitrum", destinationChain: "hyperevm", destinationToken: EVM_TOKEN, recipient: EVM_WALLET,
    })).query;
    assert.deepEqual([query.fromChain, query.toChain], ["arbitrum", "hyperevm"]);
    assert.deepEqual(Object.entries(query).slice(6), [...fixed, forwarder]);
  });

  test("a trade nobody checked throws", () => {
    assert.throws(() => mayanSwiftRequest({ ...TO_SOLANA, amount: 0n }), /^TypeError: not a checked bridge trade: amount$/);
    assert.throws(() => readMayanSwiftReply(reply([swift()]), { ...TO_SOLANA, minReceive: 0n }, NOW), TypeError);
  });
});

describe("a good Mayan Swift reply", () => {
  test("gives the full frozen quote", () => {
    const quote = best([swift()]);
    assert.deepEqual(quote, {
      provider: "mayan-swift",
      trade: TO_SOLANA,
      expectedReceive: 1_201_839_540n,
      minReceive: 1_165_784_360n,
      orderMinimum: 1_165_784_360n,
      deadline: BigInt(NOW + 97),
      auctionMode: 2,
      protocolBps: 3,
      cancelFee: 9147n,
      refundFee: 711n,
      barkFeeBps: 0,
      refundToken: null,
      recipientCheck: "not-reported",
      refundCheck: "not-verified-by-quote",
      signable: false,
    });
    assert.ok(Object.isFrozen(quote) && Object.isFrozen(quote.trade));
  });

  test("works from Solana, and on every EVM chain", () => {
    assert.equal(best([swiftToBnb()], TO_BNB).minReceive, 1_165_784_360_000_000_000n);
    const ids = { ethereum: 2, bnb: 4, arbitrum: 23, base: 30, hyperevm: 47 } as const;
    for (const chain of ["ethereum", "bnb", "arbitrum", "base", "hyperevm"] as const) {
      const quote = swift({ fromChain: chain === "bnb" ? "bsc" : chain, fromToken: { ...BASE_TOKEN, wChainId: ids[chain] } });
      assert.equal(best([quote], trade({ sourceChain: chain })).trade.sourceChain, chain);
    }
  });

  test("accepts null where it means absent, and mode 3", () => {
    const nothing = Object.fromEntries([
      "referrer", "referrers", "mpsDepositAddress", "mpsIntegratorId", "mpsUserId",
      "minReceivedBaseUnits", "cancelRelayerFee64", "refundRelayerFee64",
    ].map((name) => [name, null]));
    const quote = best([swift({ ...nothing, swiftAuctionMode: 3 })]);
    assert.deepEqual([quote.auctionMode, quote.cancelFee, quote.refundFee], [3, null, null]);
  });

  test("a cost that is left out is null, a cost of 0 is 0", () => {
    const quote = best([swift({ cancelRelayerFee64: undefined, refundRelayerFee64: "0", protocolBps: undefined })]);
    assert.deepEqual([quote.cancelFee, quote.refundFee, quote.protocolBps], [null, 0n, null]);
    assert.equal(best([swift({ protocolBps: 0 })]).protocolBps, 0);
    assert.equal(best([swift({ protocolBps: 10_000 })]).protocolBps, 10_000);
  });

  test("accepts the source token as the input contract", () => {
    assert.ok(best([swift({ swiftInputContract: EVM_TOKEN.toUpperCase().replace("0X", "0x") })]));
    assert.ok(best([swiftToBnb({ swiftInputContract: SOLANA_TOKEN })], TO_BNB));
  });

  test("picks the highest minimum, then the estimate, then the first", () => {
    const offer = (minReceived: number, expectedAmountOut: number, seconds: number) =>
      swift({ minReceived, minAmountOut: 1.17, expectedAmountOut, deadline64: String(NOW + seconds) });
    const quotes = [offer(1.15, 1.203, 1), offer(1.16, 1.201, 2), offer(1.16, 1.202, 3), offer(1.16, 1.202, 4)];
    assert.equal(best(quotes).deadline, BigInt(NOW + 3));
    assert.equal(best([...quotes].reverse()).deadline, BigInt(NOW + 4));
  });

  test("skips other route types, even broken ones", () => {
    assert.equal(best([{ type: "FAST_MCTP" }, swift(), { type: "swift" }]).minReceive, 1_165_784_360n);
  });

  test("reads plain decimals as they were written", () => {
    const tiny = wire("0.0000001");
    const quote = best([swift({ expectedAmountOut: tiny, minAmountOut: tiny, minReceived: tiny })], trade({ minReceive: 1n }));
    assert.deepEqual([quote.expectedReceive, quote.minReceive, quote.orderMinimum], [100n, 100n, 100n]);
    assert.equal(best([swift({ minReceived: wire("1.165784360") })]).minReceive, 1_165_784_360n);
    const long = wire("1." + "2".repeat(78));
    assert.equal(best([swift({ expectedAmountOut: long, minAmountOut: long })]).orderMinimum, 1_222_222_220n);
  });

  test("accepts every exact spelling of a whole number", () => {
    const plain = best([swift()]);
    const spellings: [name: string, texts: string[]][] = [
      ["swiftAuctionMode", ["2.0", "2e0", "0.2E+1", "20e-1"]], ["gasDrop", ["0.0", "-0", "-0.00", "0e5", "0E-400"]],
      ["slippageBps", ["300.0", "300.000", "3e2", "3.00E+2", "3000e-1"]], ["referrerBps", ["0.0", "-0.0", "0e0"]],
      ["protocolBps", ["3.0", "0.3e1"]],
    ];
    for (const [name, texts] of spellings) {
      for (const text of texts) assert.deepEqual(best([swift({ [name]: wire(text) })]), plain, name + " " + text);
    }
    for (const name of ["wChainId", "decimals"] as const) {
      for (const tail of [".0", ".00", "e0", "0e-1"]) {
        const fromToken = { ...BASE_TOKEN, [name]: wire(BASE_TOKEN[name] + tail) };
        const toToken = { ...SOLANA_OUT, [name]: wire(SOLANA_OUT[name] + tail) };
        assert.deepEqual(best([swift({ fromToken, toToken })]), plain, name + " " + tail);
      }
    }
    assert.equal(best([swift({ swiftAuctionMode: wire("3.0") })]).auctionMode, 3);
    assert.equal(best([swift({ protocolBps: wire("10000.0") })]).protocolBps, 10_000);
    assert.equal(best([swift({ protocolBps: wire("-0.0") })]).protocolBps, 0);
  });

  test("accepts twenty quotes", () => {
    assert.ok(best([...Array.from({ length: 19 }, () => ({ type: "WH" })), swift()]));
  });
});

describe("a Mayan Swift reply is refused", () => {
  function refusesReply(given: BridgeReply, reason: MayanSwiftRefusal, field: string): void {
    assert.deepEqual(readMayanSwiftReply(given, TO_SOLANA, NOW), { ok: false, reason, field }, JSON.stringify(given));
  }

  test("by status", () => {
    refusesReply(reply([swift()], 429), "busy", "status");
    for (const status of [201, 204, 301, 400, 401, 404, 500, 503]) {
      refusesReply(reply([swift()], status), "provider-error", "status");
    }
  });

  test("by the code of a 406", () => {
    const codes: [unknown, MayanSwiftRefusal][] = [
      ["ROUTE_NOT_FOUND", "no-route"], ["AMOUNT_TOO_SMALL", "amount-out-of-range"], ["AMOUNT_TOO_LARGE", "amount-out-of-range"],
      ["SDK_VERSION_TOO_OLD", "client-outdated"], ["route_not_found", "provider-error"], ["", "provider-error"],
      [406, "provider-error"], [null, "provider-error"],
    ];
    const refusal = (code: unknown) => JSON.stringify({ code, msg: "secret text" });
    for (const [code, reason] of codes) refusesReply({ status: 406, body: refusal(code) }, reason, "body.code");
    for (const body of ["", "null", "ROUTE_NOT_FOUND", '"ROUTE_NOT_FOUND"', '{"__proto__":{"code":"ROUTE_NOT_FOUND"}}']) {
      refusesReply({ status: 406, body }, "provider-error", "body.code");
    }
  });

  test("without a usable list of quotes", () => {
    for (const given of [null, "{}", [], {}, { quotes: null }, { quotes: { 0: swift() } }]) {
      refusesReply({ status: 200, body: JSON.stringify(given) }, "malformed", "body.quotes");
    }
    const { body } = reply([swift()]);
    for (const text of ["", "<html>", body.slice(1), body + "}", '{"__proto__":' + body + "}", "[".repeat(100_000)]) {
      refusesReply({ status: 200, body: text }, "malformed", "body.quotes");
    }
    // A body that was already parsed has lost its digits.
    refusesReply({ status: 200, body: JSON.parse(body) }, "malformed", "body.quotes");
    refusesReply(reply(Array.from({ length: 21 }, () => swift())), "malformed", "body.quotes");
    refusesReply(reply([]), "no-route", "body.quotes");
    refusesReply(reply([{ type: "WH" }, { type: "FAST_MCTP" }]), "no-route", "body.quotes");
  });

  test("when a quote has no type", () => {
    for (const quote of [null, 1, "SWIFT", [], {}, { type: null }, { type: 1 }]) {
      refusesReply(reply([swift(), quote]), "malformed", "body.quotes[1].type");
    }
  });

  test("when one Swift quote of several is bad", () => {
    refusesReply(reply([swift(), swift({ gasDrop: 1 })]), "unsupported-order", "body.quotes[1].gasDrop");
    refusesReply(reply([swift({ gasDrop: 1 }), swift()]), "unsupported-order", "body.quotes[0].gasDrop");
  });

  test("for another kind of order", () => {
    for (const value of ["V1", "v2", 2, null, undefined]) refuses(swift({ swiftVersion: value }), "unsupported-order", "swiftVersion");
    for (const value of [0, 1, 4, "2", null, undefined]) {
      refuses(swift({ swiftAuctionMode: value }), "unsupported-order", "swiftAuctionMode");
    }
    for (const value of [true, "false", 0, null, undefined]) refuses(swift({ gasless: value }), "unsupported-order", "gasless");
    for (const value of [0.01, "0", null, undefined]) refuses(swift({ gasDrop: value }), "unsupported-order", "gasDrop");
  });

  test("for another trade", () => {
    for (const value of [299, 301, "300", null, undefined]) refuses(swift({ slippageBps: value }), "trade-mismatch", "slippageBps");
    for (const value of ["99999999", "100000001", "0100000000", 100_000_000, null, undefined]) {
      refuses(swift({ effectiveAmountIn64: value }), "trade-mismatch", "effectiveAmountIn64");
    }
    for (const value of ["ethereum", "Base", 30, null, undefined]) {
      refuses(swift({ fromChain: value }), "trade-mismatch", "fromChain");
      refuses(swift({ toChain: value }), "trade-mismatch", "toChain");
    }
    refuses(swiftToBnb({ toChain: "bnb" }), "trade-mismatch", "toChain", TO_BNB);
  });

  test("for another token", () => {
    for (const token of [undefined, null, "token", {}]) {
      refuses(swift({ fromToken: token }), "trade-mismatch", "fromToken.wChainId");
      refuses(swift({ toToken: token }), "trade-mismatch", "toToken.wChainId");
    }
    refuses(swift({ fromToken: { ...BASE_TOKEN, wChainId: 2 } }), "trade-mismatch", "fromToken.wChainId");
    refuses(swift({ fromToken: { ...BASE_TOKEN, decimals: 18 } }), "trade-mismatch", "fromToken.decimals");
    refuses(swift({ fromToken: { ...BASE_TOKEN, contract: EVM_WALLET } }), "trade-mismatch", "fromToken.contract");
    refuses(swift({ fromToken: { ...BASE_TOKEN, contract: undefined, mint: EVM_TOKEN } }), "trade-mismatch", "fromToken.contract");
    refuses(swift({ toToken: { ...SOLANA_OUT, wChainId: "1" } }), "trade-mismatch", "toToken.wChainId");
    refuses(swift({ toToken: { ...SOLANA_OUT, decimals: "9" } }), "trade-mismatch", "toToken.decimals");
    refuses(swift({ toToken: { ...SOLANA_OUT, mint: SOLANA_WALLET } }), "trade-mismatch", "toToken.mint");
    refuses(swift({ toToken: { ...SOLANA_OUT, mint: SOLANA_TOKEN.toLowerCase() } }), "trade-mismatch", "toToken.mint");
    refuses(swift({ toToken: { ...SOLANA_OUT, mint: undefined, contract: SOLANA_TOKEN } }), "trade-mismatch", "toToken.mint");
  });

  test("when somebody else is paid", () => {
    for (const value of ["1", "00", "", 0, null, undefined]) {
      refuses(swift({ submitRelayerFee64: value }), "fee-present", "submitRelayerFee64");
    }
    for (const value of [1, "0", null, undefined]) refuses(swift({ referrerBps: value }), "fee-present", "referrerBps");
    for (const name of ["referrer", "referrers"]) {
      for (const value of [EVM_WALLET, "", {}, [], 0, false]) refuses(swift({ [name]: value }), "fee-present", name);
    }
  });

  test("when it wants a deposit", () => {
    for (const name of ["mpsDepositAddress", "mpsIntegratorId", "mpsUserId"]) {
      for (const value of [EVM_WALLET, "", 0]) refuses(swift({ [name]: value }), "deposit-address", name);
    }
  });

  test("when it swaps first or names a strange contract", () => {
    for (const value of [EVM_WALLET, "0x" + "0".repeat(40), "", 0, null]) {
      refuses(swift({ swiftInputContract: value }), "source-swap", "swiftInputContract");
    }
    refuses(swiftToBnb({ swiftInputContract: SOLANA_TOKEN.toLowerCase() }), "source-swap", "swiftInputContract", TO_BNB);
    for (const value of [EVM_WALLET, SOLANA_SWIFT, null, undefined]) {
      refuses(swift({ swiftMayanContract: value }), "wrong-contract", "swiftMayanContract");
    }
    for (const value of [EVM_SWIFT, SOLANA_SWIFT.toLowerCase(), undefined]) {
      refuses(swiftToBnb({ swiftMayanContract: value }), "wrong-contract", "swiftMayanContract", TO_BNB);
    }
  });

  test("when the deadline is not in the future", () => {
    for (const value of [String(NOW), String(NOW - 1), "0", "-1", "0" + (NOW + 97), NOW + 97, "soon", "", null, undefined]) {
      refuses(swift({ deadline64: value }), "expired", "deadline64");
    }
    assert.equal(best([swift({ deadline64: String(NOW + 1) })]).deadline, BigInt(NOW + 1));
  });

  test("when an amount is not a plain positive number", () => {
    const exponents = ["1e0", "1E0", "1.2e0", "12e-1", "1e-7", "1e+21"].map(wire);
    const others = ["0.0", "-0", "-1.2", "9".repeat(79), "1." + "2".repeat(79)].map(wire);
    for (const name of ["expectedAmountOut", "minAmountOut", "minReceived"]) {
      for (const value of [0, -1, "1.2", null, undefined, [1.2], { source: "1.2" }, ...exponents, ...others]) {
        refuses(swift({ [name]: value }), "malformed", name);
      }
    }
    for (const value of ["1.5", "-1", "+1", " 1", "01", "", "0x1", "9".repeat(79), 1_165_784_360, {}]) {
      refuses(swift({ minReceivedBaseUnits: value }), "malformed", "minReceivedBaseUnits");
    }
  });

  test("when a whole number only rounds to the right one", () => {
    const rounded: [name: string, text: string, reason: MayanSwiftRefusal][] = [
      ["swiftAuctionMode", "2.00000000000000001", "unsupported-order"], ["gasDrop", "1e-400", "unsupported-order"],
      ["slippageBps", "300.00000000000000001", "trade-mismatch"], ["referrerBps", "1e-400", "fee-present"],
      ["protocolBps", "3.00000000000000001", "malformed"], ["protocolBps", "10000.0000000000001", "malformed"],
      ["gasDrop", "0." + "0".repeat(400) + "1", "unsupported-order"], ["slippageBps", "300000000000000000001e-18", "trade-mismatch"],
      ["slippageBps", "-300.0", "trade-mismatch"], ["slippageBps", "30.0", "trade-mismatch"],
      ["protocolBps", "1e400", "malformed"], ["protocolBps", "10001.0", "malformed"], ["protocolBps", "-3.0", "malformed"],
    ];
    for (const [name, text, reason] of rounded) refuses(swift({ [name]: wire(text) }), reason, name);
    const near = (token: Json, name: string) => ({ ...token, [name]: wire(String(token[name]) + ".00000000000000001") });
    for (const name of ["wChainId", "decimals"]) {
      refuses(swift({ fromToken: near(BASE_TOKEN, name) }), "trade-mismatch", "fromToken." + name);
      refuses(swift({ toToken: near(SOLANA_OUT, name) }), "trade-mismatch", "toToken." + name);
    }
  });

  test("when the minimum breaks the slippage or the floor", () => {
    refuses(swift({ minAmountOut: 1.16 }), "min-out", "minAmountOut");
    refuses(swift({ minAmountOut: 1.201839547 }), "min-out", "minAmountOut");
    refuses(swift({ minReceived: 1.201839547 }), "min-out", "minReceived");
    refuses(swift(), "below-floor", "minReceived", trade({ minReceive: 1_165_784_361n }));
    assert.ok(best([swift()], trade({ minReceive: 1_165_784_360n })));
  });

  test("when a cost is malformed or eats the amount", () => {
    for (const value of [-1, 0.5, 10_001, "3", [], true, null]) refuses(swift({ protocolBps: value }), "malformed", "protocolBps");
    for (const name of ["cancelRelayerFee64", "refundRelayerFee64"]) {
      for (const value of ["-1", "1.5", "01", "", 711, false]) refuses(swift({ [name]: value }), "malformed", name);
    }
    refuses(swift({ cancelRelayerFee64: "99999289" }), "refund-cost", "cancelRelayerFee64");
    assert.equal(best([swift({ cancelRelayerFee64: "99999288" })]).cancelFee, 99_999_288n);
  });

  test("without repeating provider text", () => {
    const marked = Object.fromEntries(Object.keys(swift()).map((name) => [name, name === "type" ? "SWIFT" : "<marker>"]));
    for (const quote of [marked, ...Object.keys(marked).map((name) => swift({ [name]: "<marker>" }))]) {
      assert.doesNotMatch(JSON.stringify(readMayanSwiftReply(reply([quote]), TO_SOLANA, NOW)), /marker/);
    }
  });

  test("never, when the clock itself is wrong", () => {
    for (const now of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, "1" as unknown as number]) {
      assert.throws(() => readMayanSwiftReply(reply([swift()]), TO_SOLANA, now), TypeError);
    }
  });
});

describe("requestMayanSwiftQuote", () => {
  interface Call { path: string; query: BridgeQuery; signal: AbortSignal }

  function client(answer: () => BridgeReply | Promise<BridgeReply>, changes: Partial<MayanSwiftOptions> = {}) {
    const calls: Call[] = [];
    const log: string[] = [];
    const options: MayanSwiftOptions = {
      transport: {
        async get(path, query, signal) {
          calls.push({ path, query, signal });
          const given = await answer();
          log.push("reply");
          return given;
        },
      },
      budgetMs: 1_000,
      nowSeconds: () => { log.push("clock"); return NOW; },
      ...changes,
    };
    return { calls, log, options };
  }

  test("asks once and reads the clock after the reply", async () => {
    const { calls, log, options } = client(() => reply([swift()]));
    const result = await requestMayanSwiftQuote({ ...TO_SOLANA }, options);
    assert.ok(result.ok);
    assert.equal(result.quote.minReceive, 1_165_784_360n);
    assert.equal(calls.length, 1);
    assert.deepEqual({ path: calls[0]?.path, query: calls[0]?.query }, mayanSwiftRequest(TO_SOLANA));
    assert.equal(calls[0]?.signal.aborted, false);
    assert.deepEqual(log, ["reply", "clock"]);
  });

  test("does not retry a busy or failing provider", async () => {
    for (const [status, reason] of [[429, "busy"], [500, "provider-error"]] as const) {
      const { calls, options } = client(() => reply([], status));
      assert.deepEqual(await requestMayanSwiftQuote(TO_SOLANA, options), { ok: false, reason, field: "status" });
      assert.equal(calls.length, 1);
    }
    const { calls, log, options } = client(() => { throw new Error("no network"); });
    assert.deepEqual(await requestMayanSwiftQuote(TO_SOLANA, options), { ok: false, reason: "transport-failed", field: null });
    assert.equal(calls.length, 1);
    assert.deepEqual(log, []);
  });

  test("never sends a bad trade", async () => {
    const { calls, options } = client(() => reply([swift()]));
    const result = await requestMayanSwiftQuote({ ...TO_SOLANA, recipient: EVM_WALLET }, options);
    assert.deepEqual(result, { ok: false, reason: "invalid-trade", field: "recipient" });
    assert.equal(calls.length, 0);
  });

  test("refuses a getter that would expose an inherited minimum", async () => {
    const { calls, log, options } = client(() => reply([swift()]));
    let getters = 0;
    const prototype = { get minReceive() { getters += 1; return 1n; } };
    const input = Object.setPrototypeOf({
      ...TO_SOLANA,
      minReceive: 2_000_000_000n,
      get amount() {
        getters += 1;
        Reflect.deleteProperty(this, "minReceive");
        return TO_SOLANA.amount;
      },
    }, prototype);
    const result = await requestMayanSwiftQuote(input, options);
    assert.deepEqual(result, { ok: false, reason: "invalid-trade", field: "trade" });
    assert.equal(getters, 0);
    assert.equal(calls.length, 0);
    assert.deepEqual(log, []);
  });

  test("throws for wrong settings, before it looks at the trade", async () => {
    const wrong: Json[] = [
      ...[0, -1, 1.5, 30_001, Number.NaN, "20", undefined].map((budgetMs) => ({ budgetMs })),
      ...[undefined, null, {}, { get: 1 }].map((transport) => ({ transport })),
      { signal: {} }, { signal: null }, { nowSeconds: undefined }, { nowSeconds: NOW },
    ];
    for (const change of wrong) {
      const { calls, options } = client(() => reply([swift()]), change);
      await assert.rejects(requestMayanSwiftQuote("not a trade", options), TypeError, JSON.stringify(change));
      assert.equal(calls.length, 0);
    }
  });
});

describe("settings that change while they are used", () => {
  const first = { transport: SILENT, budgetMs: 20, signal: undefined, nowSeconds: () => NOW };
  const later = { transport: ANSWERING, budgetMs: 3_000, signal: AbortSignal.abort(), nowSeconds: () => Number.NaN };
  /** Answers after 60 ms. Only the later budget waits that long. */
  const slow: BridgeTransport = {
    get: (_path, _query, signal) => new Promise((resolve) => {
      const timer = setTimeout(() => resolve(reply([swift()])), 60);
      signal.addEventListener("abort", () => clearTimeout(timer));
    }),
  };
  const timeout = { ok: false, reason: "timeout" };
  const once = { transport: 1, budgetMs: 1, signal: 1 };

  test("requestMayanSwiftQuote reads each of them once", async () => {
    const all = changing<MayanSwiftOptions>(first, later);
    assert.deepEqual(await requestMayanSwiftQuote(TO_SOLANA, all.value), { ...timeout, field: null });
    assert.deepEqual(all.reads, { ...once, nowSeconds: 1 });
    const budget = changing<MayanSwiftOptions>({ ...first, transport: slow }, { budgetMs: 3_000 });
    assert.deepEqual(await requestMayanSwiftQuote(TO_SOLANA, budget.value), { ...timeout, field: null });
    const good = changing<MayanSwiftOptions>({ ...first, transport: ANSWERING, budgetMs: 1_000 }, { ...later, transport: SILENT });
    assert.ok((await requestMayanSwiftQuote(TO_SOLANA, good.value)).ok);
    assert.deepEqual(good.reads, { ...once, nowSeconds: 1 });
  });

  test("askOnce reads each of them once", async () => {
    const { nowSeconds: _unused, ...settings } = first;
    const all = changing<BridgeAskSettings>(settings, later);
    assert.deepEqual(await askOnce("/path", {}, all.value), timeout);
    assert.deepEqual(all.reads, once);
    const budget = changing<BridgeAskSettings>({ ...settings, transport: slow }, { budgetMs: 3_000 });
    assert.deepEqual(await askOnce("/path", {}, budget.value), timeout);
  });

  test("the checked get function is the one that is called", async () => {
    for (const run of [
      (transport: BridgeTransport) => requestMayanSwiftQuote(TO_SOLANA, { ...first, budgetMs: 1_000, transport }),
      (transport: BridgeTransport) => askOnce("/path", {}, { budgetMs: 1_000, transport }),
    ]) {
      const { value, reads } = changing<BridgeTransport>(ANSWERING, { get: () => { throw new Error("another one"); } });
      assert.ok((await run(value)).ok);
      assert.deepEqual(reads, { get: 1 });
    }
  });

  test("the transport and the clock keep their own object", async () => {
    class Host implements BridgeTransport {
      readonly answer = reply([swift()]);
      async get(): Promise<BridgeReply> { return this.answer; }
    }
    const options = { transport: new Host(), budgetMs: 1_000, now: NOW, nowSeconds() { return this.now; } };
    assert.ok((await requestMayanSwiftQuote(TO_SOLANA, options)).ok);
  });
});

describe("askOnce", () => {
  const ask = (changes: Partial<BridgeAskSettings>) => askOnce("/path", {}, { transport: SILENT, budgetMs: 1_000, ...changes });

  test("holds a 20 ms budget against a silent transport", async () => {
    const before = timers();
    let signal: AbortSignal | undefined;
    const transport: BridgeTransport = { get: (_path, _query, given) => { signal = given; return new Promise(() => {}); } };
    assert.deepEqual(await ask({ transport, budgetMs: 20 }), { ok: false, reason: "timeout" });
    assert.equal(signal?.aborted, true);
    assert.equal(timers(), before);
  });

  test("ends at the budget, not a tick before", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      for (const budgetMs of [1, 20, 30_000]) {
        let answer: unknown = "waiting";
        void ask({ budgetMs }).then((given) => { answer = given; });
        mock.timers.tick(budgetMs - 1);
        await new Promise(setImmediate);
        assert.equal(answer, "waiting");
        mock.timers.tick(1);
        await new Promise(setImmediate);
        assert.deepEqual(answer, { ok: false, reason: "timeout" });
      }
    } finally {
      mock.timers.reset();
    }
  });

  /** Keeps the process busy, so that no timer can run. */
  function block(ms: number): void {
    const end = performance.now() + ms;
    while (performance.now() < end);
  }

  test("refuses what comes after the budget but before the timer", async () => {
    const before = timers();
    const signals: AbortSignal[] = [];
    const late: BridgeTransport["get"][] = [
      () => { block(45); return Promise.resolve({ status: 200, body: "{}" }); },
      async () => { await null; block(45); return { status: 200, body: "{}" }; },
      async () => { await null; block(45); throw new Error("late"); },
    ];
    for (const get of late) {
      const transport: BridgeTransport = { get: (path, query, signal) => { signals.push(signal); return get(path, query, signal); } };
      assert.deepEqual(await ask({ transport, budgetMs: 20 }), { ok: false, reason: "timeout" });
      assert.equal(timers(), before);
    }
    assert.deepEqual(signals.map((signal) => signal.aborted), [true, true, true]);
  });

  test("keeps the caller's reason when the process is busy", async () => {
    const caller = new AbortController();
    const waiting = ask({ signal: caller.signal, budgetMs: 20 });
    caller.abort();
    block(45);
    assert.deepEqual(await waiting, { ok: false, reason: "cancelled" });
  });

  test("leaves no timer or listener behind", async () => {
    const before = timers();
    const caller = new AbortController();
    const settings: Partial<BridgeAskSettings>[] = [
      { transport: { get: async () => ({ status: 200, body: "" }) } },
      { transport: { get: () => { throw new Error("at once"); } } },
      { transport: { get: async () => { throw new Error("later"); } } },
      { transport: { get: async () => ({ status: 0, body: "" }) } },
      { budgetMs: 1 },
    ];
    for (const change of settings) {
      await ask({ signal: caller.signal, ...change });
      assert.equal(timers(), before);
      assert.equal(getEventListeners(caller.signal, "abort").length, 0);
    }
    const waiting = ask({ signal: caller.signal });
    assert.equal(timers(), before + 1);
    assert.equal(getEventListeners(caller.signal, "abort").length, 1);
    caller.abort();
    assert.deepEqual(await waiting, { ok: false, reason: "cancelled" });
    assert.equal(timers(), before);
    assert.equal(getEventListeners(caller.signal, "abort").length, 0);
  });

  test("does not send when the caller already gave up", async () => {
    const get = mock.fn(SILENT.get);
    assert.deepEqual(await ask({ transport: { get }, signal: AbortSignal.abort() }), { ok: false, reason: "cancelled" });
    assert.equal(get.mock.callCount(), 0);
  });

  test("keeps its reason when the transport fails on the abort", async () => {
    const obedient: BridgeTransport = {
      get: (_path, _query, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    };
    assert.deepEqual(await ask({ transport: obedient, budgetMs: 1 }), { ok: false, reason: "timeout" });
    const caller = new AbortController();
    const waiting = ask({ transport: obedient, signal: caller.signal });
    caller.abort();
    assert.deepEqual(await waiting, { ok: false, reason: "cancelled" });
  });

  test("ignores a reply or a failure that comes too late", async () => {
    const unhandled = mock.fn();
    process.on("unhandledRejection", unhandled);
    try {
      for (const late of ["reply", "failure"]) {
        let finish = (): void => {};
        const transport: BridgeTransport = {
          get: () => new Promise((resolve, reject) => {
            finish = () => late === "reply" ? resolve({ status: 200, body: "" }) : reject(new Error("late"));
          }),
        };
        const answer = await ask({ transport, budgetMs: 1 });
        finish();
        await new Promise(setImmediate);
        assert.deepEqual(answer, { ok: false, reason: "timeout" });
      }
      assert.equal(unhandled.mock.callCount(), 0);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  test("returns every status with its body, and copies the reply", async () => {
    for (const status of [100, 200, 406, 429, 599]) {
      const given = { status, body: '{"code":1.0}', extra: 1 };
      const answer = await ask({ transport: { get: async () => given } });
      assert.deepEqual(answer, { ok: true, reply: { status, body: '{"code":1.0}' } });
      assert.ok(answer.ok && Object.isFrozen(answer.reply));
    }
  });

  test("calls a reply without status or text a failed transport", async () => {
    const statuses = [undefined, "200", 99, 600, 200.5].map((status) => ({ status, body: "" }));
    const bodies = [undefined, null, {}, 1].map((body) => ({ status: 200, body }));
    const inherited = Object.create({ status: 200, body: "" });
    for (const given of [undefined, null, "200", {}, { status: 200 }, ...statuses, ...bodies, inherited]) {
      const transport = { get: async () => given };
      assert.deepEqual(await ask({ transport }), { ok: false, reason: "transport-failed" });
    }
  });
});

test("base units are plain digits, and absent is null", () => {
  const read = (value: unknown) => readBaseUnits({ value }, "value");
  assert.equal(read("0"), 0n);
  assert.equal(read("9".repeat(78)), BigInt("9".repeat(78)));
  assert.equal(read(null), null);
  assert.equal(readBaseUnits({}, "value"), null);
  assert.equal(readBaseUnits(null, "value"), null);
  assert.equal(readBaseUnits(Object.create({ value: "1" }), "value"), null);
  for (const value of ["", " 1", "1 ", "1\n", "+1", "-1", "00", "01", "1.0", "1e3", "0x1", "١", "9".repeat(79), 1, 1n, true, ["1"], undefined]) {
    assert.equal(read(value), "malformed", String(value));
  }
  // Undefined is a value here, not a missing field. An inherited one is missing.
  const absent = [{}, null, { value: null }, Object.create({ value: 1 }), { value: undefined }, { value: 0 }, { value: "" }];
  assert.deepEqual(absent.map((source) => isAbsent(source, "value")), [true, true, true, true, false, false, false]);
});

test("base units use the first own value exactly once", () => {
  for (const [first, expected] of [["123", 123n], ["01", "malformed"], [undefined, "malformed"], [null, null]] as const) {
    const { value, reads } = changing<{ units: unknown }>({ units: first }, { units: "7" });
    assert.equal(readBaseUnits(value, "units"), expected);
    assert.deepEqual(reads, { units: 1 });
  }
});

test("amounts cannot fall through to inherited values after inspection", () => {
  const first = parseReply('{"expectedAmountOut":1.234,"minReceivedBaseUnits":"123"}') as Json;
  const later = parseReply('{"expectedAmountOut":9,"minReceivedBaseUnits":"900"}') as Json;
  const source = new Proxy(Object.setPrototypeOf(first, later), {
    getOwnPropertyDescriptor(target, field) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, field);
      Reflect.deleteProperty(target, field);
      return descriptor;
    },
  });
  assert.equal(readNumberText(source, "expectedAmountOut"), "1.234");
  assert.equal(readBaseUnits(source, "minReceivedBaseUnits"), 123n);
  assert.equal(readNumberText(source, "expectedAmountOut"), null);
  assert.equal(readBaseUnits(source, "minReceivedBaseUnits"), null);
});

test("numbers keep the text of the reply", () => {
  const body = parseReply('{"a":0.99999999999999999,"b":[1.0e0,-0],"c":"1","d":{"source":"1"},"e":1,"e":2.0}');
  const texts = ["a", "c", "d", "e", "missing"].map((name) => readNumberText(body, name));
  assert.deepEqual(texts, ["0.99999999999999999", null, null, "2.0", null]);
  const list = (body as { b: unknown }).b;
  assert.deepEqual([readNumberText(list, "0"), readNumberText(list, "1")], ["1.0e0", "-0"]);
  assert.equal(readNumberText({ a: 1 }, "a"), null);
  // An object that only inherits from a number is not one.
  const three = parseReply("3") as object;
  assert.deepEqual([readNumberText({ three }, "three"), readInteger({ three }, "three")], ["3", 3]);
  const heir = { three: Object.create(three) };
  assert.deepEqual([readNumberText(heir, "three"), readInteger(heir, "three")], [null, null]);
  for (const text of [undefined, null, 1, {}, "", "{", "NaN"]) assert.equal(parseReply(text), undefined, String(text));
});

/** The integer in a JSON number, by bigint alone: digits x 10^exponent must leave no remainder. */
function wholeNumber(sign: string, whole: string, fraction: string, exponent: number): number | null {
  const digits = BigInt(whole + fraction);
  const power = exponent - fraction.length;
  const unit = 10n ** BigInt(Math.abs(power));
  if (power < 0 && digits % unit !== 0n) return null;
  const size = power < 0 ? digits / unit : digits * unit;
  if (size > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return size === 0n || sign === "" ? Number(size) : -Number(size);
}

test("integers agree with a bigint calculation", () => {
  const read = (text: string) => readInteger(parseReply('{"n":' + text + "}"), "n");
  const wholes = ["0", "2", "3", "10", "47", "300", "3000", "10000", "10001", "9007199254740991", "9007199254740992", "3" + "0".repeat(20)];
  const fractions = ["", "0", "00", "5", "50", "05", "3", "300", "0".repeat(20), "0".repeat(20) + "1", "9".repeat(20)];
  const exponents = [0, 1, 2, 3, 18, 20, 21, 400, -1, -2, -4, -18, -20, -21, -400];
  let whole = 0;
  let refused = 0;
  for (const sign of ["", "-"]) {
    for (const digits of wholes) {
      for (const fraction of fractions) {
        for (const exponent of exponents) {
          const mark = exponent === 0 ? "" : "e" + (exponent > 0 && fraction === "" ? "+" : "") + exponent;
          const text = sign + digits + (fraction === "" ? "" : "." + fraction) + mark;
          const want = wholeNumber(sign, digits, fraction, exponent);
          assert.equal(read(text), want, text);
          if (want === null) refused += 1;
          else whole += 1;
        }
      }
    }
  }
  assert.ok(whole > 500 && refused > 500, whole + " whole, " + refused + " refused");
  // Exponents no bigint can hold.
  const huge = "9".repeat(400);
  assert.deepEqual(["0e" + huge, "0e-" + huge, "1e" + huge, "1e-" + huge].map(read), [0, 0, null, null]);
  // Too small for a JavaScript number, with more zeros than its exponent has left.
  assert.equal(read("1" + "0".repeat(500) + "e-900"), null);
});
