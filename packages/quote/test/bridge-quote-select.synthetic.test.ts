import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  selectBridgeQuote,
  type BridgeMayanQuote, type BridgeMayanResult, type BridgeMayanTrade, type BridgeQuoteOptions, type BridgeQuoteRequest,
  type BridgeQuoteSelection, type BridgeQuoteSources,
} from "../src/bridge-quote-select.js";
import { quoteDeBridgeDln, type DeBridgeDlnAccount } from "../src/debridge-dln-quote.js";

// ---- The real Mayan client. This package does not depend on @bark/venues, so its source is compiled here ----

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-bridge-select-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
mkdirSync(join(built, "node_modules/@bark"), { recursive: true });
symlinkSync(join(root, "packages/solana"), join(built, "node_modules/@bark/solana"));
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-ask", "bridge-trade", "mayan-swift-quote"]) {
  const source = readFileSync(join(root, "packages/venues/src/" + name + ".ts"), "utf8");
  writeFileSync(join(built, name + ".js"), ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true,
  } }).outputText);
}
type Get = (path: string, query: Readonly<Record<string, string>>, signal: AbortSignal) => Promise<{ status: number; body: string }>;
// Written loosely. The last test checks the true types.
const { requestMayanSwiftQuote } = await import(pathToFileURL(join(built, "mayan-swift-quote.js")).href) as {
  requestMayanSwiftQuote(trade: BridgeMayanTrade, options: BridgeQuoteOptions & { transport: { get: Get } }): Promise<BridgeMayanResult<BridgeMayanQuote>>;
};

// ---- One synthetic transfer from Base Sepolia to the BNB testnet ----

const evm = (byte: string): string => "0x" + byte.repeat(20);
const SPENT = evm("a1"), SENDER = evm("b2"), BOUGHT = evm("c3"), RECIPIENT = evm("d4"), ESCROW = evm("e5"), BARK = evm("f6");
const SOLANA_WALLET = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi", SOLANA_MINT = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const NOW = 1_798_000_000;
/** 2^53 + 1 units, which a JavaScript number would round. */
const AMOUNT = 9_007_199_254_740_993n;
const MAYAN_EXPECTED = 8_998_192_055_486_251n, MAYAN_LEAST = 8_989_184_856_231_509n;
/** More than Mayan's estimate, so a price ranking would pick deBridge. */
const DLN_PAYS = 8_999_994_936_488_981n;
const REQUEST: BridgeQuoteRequest = {
  from: { network: "eip155:84532", token: SPENT, decimals: 6 }, to: { network: "eip155:97", token: BOUGHT, decimals: 6 },
  amount: AMOUNT, sender: SENDER, recipient: RECIPIENT, acceptAtLeast: 1n, slippageBps: 50,
};
const TRADE: BridgeMayanTrade = {
  sourceChain: "base", sourceToken: SPENT, sourceDecimals: 6, destinationChain: "bnb", destinationToken: BOUGHT, destinationDecimals: 6,
  amount: AMOUNT, owner: SENDER, recipient: RECIPIENT, slippageBps: 50, minReceive: 1n,
};
type Changes = Readonly<Record<string, unknown>>;

/** What the real Mayan client gives for `swiftReply()`. */
const mayanQuote = (changes: Changes = {}, trade: BridgeMayanTrade = TRADE) => ({
  provider: "mayan-swift", trade, expectedReceive: MAYAN_EXPECTED, minReceive: MAYAN_LEAST, orderMinimum: MAYAN_LEAST,
  deadline: BigInt(NOW + 97), auctionMode: 2, protocolBps: 3, cancelFee: 9_147n, refundFee: 711n, barkFeeBps: 0,
  refundToken: null, recipientCheck: "not-reported", refundCheck: "not-verified-by-quote", signable: false, ...changes,
}) as unknown as BridgeMayanQuote;

const wire = (text: string): unknown => (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(text);
/** A reply in the shape of the example in Mayan's Quote API page. */
const swiftReply = (): { status: number; body: string } => ({ status: 200, body: JSON.stringify({ quotes: [{
  type: "SWIFT", swiftVersion: "V2", swiftAuctionMode: 2, gasless: false, gasDrop: 0, slippageBps: 50,
  effectiveAmountIn64: AMOUNT.toString(), fromChain: "base", toChain: "bsc",
  fromToken: { wChainId: 30, decimals: 6, contract: SPENT }, toToken: { wChainId: 4, decimals: 6, contract: BOUGHT },
  submitRelayerFee64: "0", referrerBps: 0, swiftMayanContract: "0x40fFE85A28DC9993541449464d7529a922142960",
  deadline64: String(NOW + 97), expectedAmountOut: wire("8998192055.486251"), minAmountOut: wire("8989184856.231509"),
  minReceived: wire("8989184856.231509"), protocolBps: 3, cancelRelayerFee64: "9147", refundRelayerFee64: "711",
}] }) });

const PIN = {
  kind: "dln-source", unfulfilledRefund: "full-input-and-fixed-fee", protocolFeeBps: "4", fixedNativeFee: "1000000000000000",
} as const;
const reserve = (decimals = 6) => ({ kind: "reserve", denomination: "synthetic-usd", decimals }) as const;
function accounts(chain: number, account: string): DeBridgeDlnAccount {
  const known: Record<string, DeBridgeDlnAccount> = {
    ["84532" + SPENT]: reserve(), ["84532" + SENDER]: "user", ["84532" + ESCROW]: PIN,
    ["97" + BOUGHT]: reserve(), ["97" + RECIPIENT]: "user", ["97" + BARK]: "bark",
  };
  return known[String(chain) + account] ?? "unknown";
}

// The standard ABI tuple of an unsigned order, encoded apart from the client's own offsets.
const word = (value: bigint | number | string): string => BigInt(value).toString(16).padStart(64, "0");
function tail(hex: string): { tail: string } {
  const raw = hex.slice(2);
  return { tail: word(raw.length / 2) + raw.padEnd(Math.ceil(raw.length / 64) * 64, "0") };
}
function tuple(...values: (string | { tail: string })[]): string {
  let rest = "";
  const head = values.map((value) => {
    if (typeof value === "string") return value;
    const offset = word(values.length * 32 + rest.length / 2);
    rest += value.tail;
    return offset;
  });
  return head.join("") + rest;
}

/** A reply in the shape of deBridge's "Response Example": string fees and units, optional display fields, a named taker. */
function dlnReply({ taker = "0x", beneficiary = SENDER, to = ESCROW } = {}) {
  const protocolFee = AMOUNT * 4n / 10_000n, afterFee = AMOUNT - protocolFee;
  const margin = afterFee * 4n / 10_000n, afterMargin = afterFee - margin, output = (afterMargin - 101n).toString();
  const step = (type: string, chain: string, token: string, amountIn: bigint, fee: bigint, more: Changes) => ({
    type, chain, tokenIn: token, tokenOut: token, amountIn: amountIn.toString(), amountOut: (amountIn - fee).toString(),
    payload: { feeAmount: fee.toString(), ...more },
  });
  const order = tuple(word(SPENT), word(AMOUNT), tail(BOUGHT), word(output), word(97), tail(RECIPIENT), word(SENDER),
    tail(RECIPIENT), tail(taker), tail("0x"), tail(beneficiary));
  return {
    estimation: {
      srcChainTokenIn: {
        chainId: 84532, address: SPENT, decimals: 6, name: "Synthetic USD", symbol: "SUSD", amount: AMOUNT.toString(),
        approximateOperatingExpense: "101", mutatedWithOperatingExpense: false,
        approximateUsdValue: 9007199254.74, originApproximateUsdValue: 9007199254.74,
      },
      dstChainTokenOut: {
        chainId: 97, address: BOUGHT, decimals: 6, name: "Synthetic USD", symbol: "SUSD", amount: output,
        recommendedAmount: output, maxTheoreticalAmount: AMOUNT.toString(), withoutAdditionalTakerRewardsAmount: output,
      },
      costsDetails: [
        step("DlnProtocolFee", "84532", SPENT, AMOUNT, protocolFee, { feeBps: "4", feeApproximateUsdValue: "3602879.701896" }),
        step("TakerMargin", "97", BOUGHT, afterFee, margin, { feeBps: "4", estimatedVolatilityBps: "35" }),
        step("EstimatedOperatingExpenses", "97", BOUGHT, afterMargin, 101n, {}),
      ],
    },
    protocolFee: protocolFee.toString(), fixFee: PIN.fixedNativeFee, protocolFeeApproximateUsdValue: "3602879.701896",
    userPoints: 12, integratorPoints: 0, actualUserPoints: 12, actualIntegratorPoints: 0,
    estimatedTransactionFee: {
      total: "600000000000000", approximateUsdValue: 1.5,
      details: { gasLimit: "200000", baseFee: "2000000000", maxFeePerGas: "3000000000", maxPriorityFeePerGas: "1000000000" },
    },
    orderId: "0x" + "ab".repeat(32), order: { salt: 42, metadata: "0x0102", approximateFulfillmentDelay: 3 },
    tx: { to, value: PIN.fixedNativeFee, data: "0xb9303701" + tuple({ tail: order }, word(42), tail("0x"), word(0), tail("0x"), tail("0x0102")) },
  };
}

// ---- The harness ----

const silent = (): Promise<never> => new Promise(() => {});
type Ask = BridgeQuoteSources["mayan"]["ask"];
type DlnCall = Parameters<BridgeQuoteSources["dln"]["transport"]["request"]>[0];

/** Both bridges answer well unless a part is replaced. It counts every ask and every escrow review. */
function setup(parts: {
  ask?: Ask; escrow?: BridgeQuoteSources["mayan"]["escrow"];
  lookup?: BridgeQuoteSources["dln"]["lookup"]; dln?: (call: DlnCall) => Promise<{ status: number; body: unknown }>;
} = {}) {
  const seen = {
    mayan: [] as { trade: BridgeMayanTrade; settings: Parameters<Ask>[1] }[], dln: [] as DlnCall[], reviewed: [] as BridgeMayanQuote[],
  };
  const { ask = async (trade) => ({ ok: true, quote: mayanQuote({}, trade) }), escrow = () => "user-recoverable" } = parts;
  const { lookup = accounts, dln = async () => ({ status: 200, body: dlnReply() }) } = parts;
  const sources: BridgeQuoteSources = {
    mayan: {
      ask: (trade, settings) => { seen.mayan.push({ trade, settings }); return ask(trade, settings); },
      escrow: (quote) => { seen.reviewed.push(quote); return escrow(quote); },
    },
    dln: { lookup, transport: { cluster: "devnet", request: (call) => { seen.dln.push(call); return dln(call); } } },
  };
  const select = (request: unknown = REQUEST, options: Changes = {}) => selectBridgeQuote(
    request as BridgeQuoteRequest, sources, { budgetMs: 5_000, nowSeconds: () => NOW, ...options });
  return { seen, sources, select };
}
const live = (get: Get): Ask => (trade, settings) => requestMayanSwiftQuote(trade, { ...settings, transport: { get } });
const refused = (reason: string): Ask => async () => ({ ok: false, reason, field: null });

/** The bridge that was picked, or the reason for none, and why each bridge was passed over. */
function outcome(choice: BridgeQuoteSelection): readonly unknown[] {
  return [choice.status === "indicative" ? choice.provider : choice.reason,
    ...choice.skipped.map(({ provider, reason, detail }) => [provider, reason, detail].join(" "))];
}
async function directDln(reply: unknown = dlnReply()) {
  const result = await quoteDeBridgeDln({
    srcChainId: 84532, srcChainTokenIn: SPENT, srcChainTokenInAmount: AMOUNT.toString(), srcChainOrderAuthorityAddress: SENDER,
    dstChainId: 97, dstChainTokenOut: BOUGHT, dstChainTokenOutRecipient: RECIPIENT,
  }, accounts, { cluster: "devnet", request: async () => ({ status: 200, body: reply }) });
  assert.equal(result.status, "indicative");
  return result.quote;
}

/** A clock and timers that move only when told. `busy` moves only the clock, and `early` only the timers. */
function frozenTime(t: TestContext) {
  let now = 1_000.25;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => now);
  const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
  return {
    settle,
    busy(ms: number) { now += ms; },
    async early(ms: number) { t.mock.timers.tick(ms); await settle(); },
    async pass(ms: number) { now += ms; t.mock.timers.tick(ms); await settle(); },
  };
}

// ---- The order of the bridges ----

test("Mayan Swift wins while deBridge would pay more", async () => {
  const { seen, select } = setup({ ask: live(async () => swiftReply()) });
  const choice = await select();
  assert.deepEqual(choice, { status: "indicative", provider: "mayan-swift", quote: mayanQuote(), skipped: [] });
  assert.equal(seen.dln.length, 0);
  assert.ok(Object.isFrozen(choice) && Object.isFrozen(choice.skipped));
  assert.ok(choice.status === "indicative" && Object.isFrozen(choice.quote));
  assert.deepEqual(seen.mayan.map(({ trade }) => trade), [TRADE]);

  const other = await directDln();
  assert.equal(other.dstChainTokenOutAmount, DLN_PAYS.toString());
  assert.ok(DLN_PAYS > MAYAN_EXPECTED);
});

test("each refusal of the real Mayan client leads to deBridge", async () => {
  const expected = await directDln();
  const replies: [string, Get][] = [
    ["busy", async () => ({ status: 429, body: "" })],
    ["no-route", async () => ({ status: 406, body: '{"code":"ROUTE_NOT_FOUND"}' })],
    ["no-route", async () => ({ status: 200, body: '{"quotes":[]}' })],
    ["amount-out-of-range", async () => ({ status: 406, body: '{"code":"AMOUNT_TOO_SMALL"}' })],
    ["provider-error", async () => ({ status: 503, body: "" })],
    ["malformed", async () => ({ status: 200, body: "not JSON" })],
    ["transport-failed", async () => { throw new Error(BARK); }],
  ];
  for (const [reason, get] of replies) {
    const { seen, select } = setup({ ask: live(get) });
    const choice = await select();
    assert.deepEqual(choice, {
      status: "indicative", provider: "debridge-dln", quote: expected,
      skipped: [{ provider: "mayan-swift", reason: "unavailable", detail: reason }],
    });
    assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 1]);
    assert.ok(Object.isFrozen(choice) && Object.isFrozen(choice.skipped) && choice.skipped.every(Object.isFrozen));
  }
});

test("the selector accepts the documented deBridge reply as its client does", async () => {
  const taker = evm("ab"), reply = dlnReply({ taker });
  assert.ok(reply.estimation.costsDetails.every(({ payload }) => typeof payload.feeAmount === "string"));
  const { seen, select } = setup({ ask: refused("no-route"), dln: async () => ({ status: 200, body: reply }) });
  const choice = await select();
  assert.ok(choice.status === "indicative" && choice.provider === "debridge-dln");
  assert.deepEqual(choice.quote, await directDln(reply));
  assert.equal(choice.quote.allowedTaker, taker);
  assert.equal(choice.quote.barkFeeBps, 0);
  assert.equal(choice.quote.protocolFee, "3602879701896");
  assert.equal(choice.quote.recovery.srcChainTokenRefund, AMOUNT.toString());
  assert.equal(seen.dln[0]?.query.srcChainTokenInAmount, "9007199254740993");
  assert.equal(seen.dln[0]?.query.srcAllowedCancelBeneficiary, SENDER);
});

test("no usable bridge is an explicit no-route result", async () => {
  const { seen, select } = setup({ ask: refused("busy"), dln: async () => ({ status: 503, body: dlnReply() }) });
  const choice = await select();
  assert.deepEqual(choice, { status: "unavailable", reason: "no-route", skipped: [
    { provider: "mayan-swift", reason: "unavailable", detail: "busy" },
    { provider: "debridge-dln", reason: "unavailable", detail: "http-error" },
  ] });
  assert.ok(Object.isFrozen(choice) && Object.isFrozen(choice.skipped));
  assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 1]);
});

// ---- Recovery by the user (BRIDGE1) ----

test("a Mayan quote without proven recovery is skipped", async () => {
  const cases: [string, Changes, unknown][] = [
    ["bark-escrow", {}, "bark"], ["escrow-unknown", {}, "unknown"], ["escrow-unknown", {}, undefined], ["escrow-unknown", {}, true],
    ["escrow-unknown", {}, Promise.resolve("user-recoverable")], ["escrow-unknown", {}, "User-Recoverable"],
    ["refund-cost-unknown", { cancelFee: null }, "user-recoverable"], ["refund-cost-unknown", { refundFee: null }, "user-recoverable"],
    ["refund-cost-unknown", { refundFee: 711 }, "user-recoverable"], ["refund-cost", { cancelFee: -1n }, "user-recoverable"],
    ["refund-cost", { cancelFee: AMOUNT - 711n }, "user-recoverable"], ["refund-cost", { refundFee: AMOUNT }, "user-recoverable"],
  ];
  for (const [detail, changes, finding] of cases) {
    const { seen, select } = setup({
      ask: async () => ({ ok: true, quote: mayanQuote(changes) }), escrow: () => finding as "unknown",
    });
    assert.deepEqual(outcome(await select()), ["debridge-dln", "mayan-swift not-recoverable " + detail]);
    assert.equal(seen.dln.length, 1);
  }
  const failed = setup({ escrow: () => { throw new Error(BARK); } });
  assert.deepEqual(outcome(await failed.select()), ["debridge-dln", "mayan-swift not-recoverable escrow-unknown"]);

  // One unit that comes back is enough, and the review sees the very quote that is returned.
  const edge = setup({ ask: async () => ({ ok: true, quote: mayanQuote({ cancelFee: AMOUNT - 712n }) }) });
  const choice = await edge.select();
  assert.ok(choice.status === "indicative" && choice.provider === "mayan-swift");
  assert.equal(edge.seen.reviewed.length, 1);
  assert.equal(edge.seen.reviewed[0], choice.quote);
});

test("a deBridge quote without proven recovery is never selected", async () => {
  const unsafe: [string, Parameters<typeof setup>[0]][] = [
    ["Bark gets the refund", { dln: async () => ({ status: 200, body: dlnReply({ beneficiary: BARK }) }) }],
    ["Bark holds the escrow", { dln: async () => ({ status: 200, body: dlnReply({ to: BARK }) }) }],
    ["the escrow is not reviewed", { lookup: (chain, account) => account === ESCROW ? "unknown" : accounts(chain, account) }],
    ["Bark is the only taker", { dln: async () => ({ status: 200, body: dlnReply({ taker: BARK }) }) }],
  ];
  for (const [label, parts] of unsafe) {
    const { select } = setup({ ...parts, escrow: () => "unknown" });
    assert.deepEqual(outcome(await select()), ["no-route",
      "mayan-swift not-recoverable escrow-unknown", "debridge-dln unavailable invalid-response"], label);
  }
  const wallet = setup({ ask: refused("busy"), lookup: (chain, account) => account === RECIPIENT ? "bark" : accounts(chain, account) });
  assert.deepEqual(outcome(await wallet.select()), ["no-route",
    "mayan-swift unavailable busy", "debridge-dln unavailable invalid-request"]);
  assert.equal(wallet.seen.dln.length, 0);
});

// ---- Quotes that do not fit the request ----

test("a Mayan quote that contradicts the request is not used", async () => {
  const otherTrades = Object.entries(TRADE).map(([name, value]): Changes => ({ trade: {
    ...TRADE, [name]: typeof value === "bigint" ? value + 1n : typeof value === "number" ? value + 1 : value + "0",
  } }));
  const wrong: unknown[] = [
    ...[...otherTrades, { trade: { ...TRADE, extra: 1 } }, { trade: null }, { trade: undefined },
      { provider: "debridge-dln" }, { barkFeeBps: 1 }, { barkFeeBps: undefined }, { barkFeeBps: "0" }, { signable: true },
      { minReceive: 0n }, { minReceive: Number(MAYAN_LEAST) }, { minReceive: MAYAN_EXPECTED + 1n }, { expectedReceive: null }, { expectedReceive: Number(MAYAN_EXPECTED) },
      { deadline: BigInt(NOW) }, { deadline: NOW + 97 }, { deadline: null },
    ].map((changes) => ({ ok: true, quote: mayanQuote(changes) })),
    { ok: true }, { ok: true, quote: null }, { ok: true, quote: [] }, { ok: "true", quote: mayanQuote() }, { quote: mayanQuote() },
    { ok: true, quote: mayanQuote(), signer: BARK }, Object.create({ ok: true, quote: mayanQuote() }), null, undefined, "quote",
  ];
  assert.equal(otherTrades.length, 11);
  for (const [at, answer] of wrong.entries()) {
    const { seen, select } = setup({ ask: async () => answer as BridgeMayanResult<BridgeMayanQuote> });
    assert.deepEqual(outcome(await select()), ["debridge-dln", "mayan-swift invalid-quote "], "answer " + at);
    assert.equal(seen.reviewed.length, 0);
  }
  for (const now of [NaN, -1, 1.5, "1798000000", 1_798_000_000n, null, undefined]) {
    assert.deepEqual(outcome(await setup().select(REQUEST, { nowSeconds: () => now })), ["debridge-dln", "mayan-swift invalid-quote "]);
  }
});

test("the floor of the user holds for both bridges", async () => {
  const ask = live(async () => swiftReply());
  const at = async (acceptAtLeast: bigint) => outcome(await setup({ ask }).select({ ...REQUEST, acceptAtLeast }));
  assert.deepEqual(await at(MAYAN_LEAST), ["mayan-swift"]);
  assert.deepEqual(await at(MAYAN_LEAST + 1n), ["debridge-dln", "mayan-swift unavailable below-floor"]);
  assert.deepEqual(await at(DLN_PAYS), ["debridge-dln", "mayan-swift unavailable below-floor"]);
  assert.deepEqual(await at(DLN_PAYS + 1n), ["no-route", "mayan-swift unavailable below-floor", "debridge-dln unavailable below-floor"]);
});

test("decimals that differ from the host's evidence stop deBridge", async () => {
  for (const side of ["from", "to"] as const) {
    const { seen, select } = setup({ ask: refused("trade-mismatch") });
    assert.deepEqual(outcome(await select({ ...REQUEST, [side]: { ...REQUEST[side], decimals: 18 } })), ["no-route",
      "mayan-swift unavailable trade-mismatch", "debridge-dln unavailable invalid-request"]);
    assert.equal(seen.dln.length, 0);
  }
});

test("a reason that is no code is never passed on", async () => {
  for (const reason of ["<b>Send again</b>", "Busy", "", "a".repeat(41), "busy\n", 7, null, undefined, { code: "busy" }]) {
    const choice = await setup({ ask: refused(reason as string) }).select();
    assert.deepEqual(choice.skipped, [{ provider: "mayan-swift", reason: "unavailable", detail: null }]);
  }
});

// ---- Requests that no bridge should see ----

test("a wrong request or setting reaches no bridge", async (t) => {
  // A busy machine could use up the 1 ms that Mayan gets from the smallest budget below.
  frozenTime(t);
  const getter = Object.defineProperty({ ...REQUEST }, "amount", { enumerable: true, get: () => AMOUNT });
  const requests: unknown[] = [
    null, undefined, [], "request", Object.create(REQUEST), getter, { ...REQUEST, refundTo: BARK },
    ...Object.keys(REQUEST).map((name) => ({ ...REQUEST, [name]: undefined })),
    ...["eip155:1", "eip155:56", "eip155:8453", "solana:mainnet", "solana", "toString", "__proto__", "", 97, null]
      .flatMap((network) => [{ ...REQUEST, from: { ...REQUEST.from, network } }, { ...REQUEST, to: { ...REQUEST.to, network } }]),
    { ...REQUEST, to: { ...REQUEST.to, network: "eip155:84532" } },
    { ...REQUEST, from: { ...REQUEST.from, network: "solana:devnet" }, to: { ...REQUEST.to, network: "solana:testnet" } },
    { ...REQUEST, amount: 0n }, { ...REQUEST, amount: -1n }, { ...REQUEST, amount: 1 }, { ...REQUEST, amount: "1" },
    { ...REQUEST, acceptAtLeast: 0n }, { ...REQUEST, acceptAtLeast: 1 }, { ...REQUEST, slippageBps: "50" },
    ...[NaN, -1, 0.5, 10_001].map((slippageBps) => ({ ...REQUEST, slippageBps })),
    { ...REQUEST, sender: "0x01" }, { ...REQUEST, recipient: evm("00") }, { ...REQUEST, from: { ...REQUEST.from, token: [SPENT] } },
    { ...REQUEST, from: { network: "solana:devnet", token: 7, decimals: 6 }, sender: SOLANA_WALLET },
    { ...REQUEST, from: { network: "solana:devnet", token: SOLANA_MINT, decimals: 6 }, sender: [SOLANA_WALLET] },
    { ...REQUEST, from: { ...REQUEST.from, decimals: 1.5 } }, { ...REQUEST, to: { ...REQUEST.to, decimals: -1 } },
  ];
  const settings: Changes[] = [
    ...[1, 0, -5, 1.5, 30_001, NaN, Infinity, "5000", 5_000n, undefined].map((budgetMs) => ({ budgetMs })),
    { nowSeconds: NOW }, { nowSeconds: undefined }, { signal: {} }, { signal: null }, { signal: Object.create(AbortSignal.prototype) }, { retries: 3 },
  ];
  const { seen, sources, select } = setup();
  const stopped = { status: "unavailable", reason: "invalid-request", skipped: [] };
  for (const request of requests.slice(1)) {
    if (request !== undefined) assert.deepEqual(await select(request), stopped);
  }
  for (const request of requests.slice(0, 2)) {
    assert.deepEqual(await selectBridgeQuote(request as BridgeQuoteRequest, sources, { budgetMs: 5_000, nowSeconds: () => NOW }), stopped);
  }
  for (const options of settings) assert.deepEqual(await select(REQUEST, options), stopped);
  for (const wiring of [null, {}, { ...sources, mayan: {} }, { ...sources, mayan: { ...sources.mayan, escrow: "user-recoverable" } },
    { ...sources, dln: undefined }, { ...sources, dln: { ...sources.dln, lookup: null } }, { ...sources, relay: sources.mayan }]) {
    assert.deepEqual(await selectBridgeQuote(REQUEST, wiring as BridgeQuoteSources, { budgetMs: 5_000, nowSeconds: () => NOW }), stopped);
  }
  assert.deepEqual([seen.mayan.length, seen.dln.length], [0, 0]);

  // The limits themselves are allowed. The Mayan client has a lower slippage limit of its own.
  for (const budgetMs of [2, 30_000]) assert.deepEqual(outcome(await select({ ...REQUEST, slippageBps: 10_000 }, { budgetMs })), ["mayan-swift"]);
  assert.equal(seen.mayan[0]?.trade.slippageBps, 10_000);
});

test("a trade that the Mayan client calls invalid goes to no other bridge", async () => {
  const { seen, select } = setup({ ask: live(async () => swiftReply()) });
  assert.deepEqual(await select({ ...REQUEST, slippageBps: 501 }), { status: "unavailable", reason: "invalid-request", skipped: [] });
  assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 0]);
});

test("later changes and accessors cannot alter the request or the quote", async () => {
  const request = { ...REQUEST, from: { ...REQUEST.from, token: "0x" + "A1".repeat(20) } };
  const quote = { ...mayanQuote() } as { minReceive: bigint } & BridgeMayanQuote;
  const given = setup({ ask: async () => ({ ok: true, quote }) });
  const pending = given.select(request);
  Object.assign(request, { amount: 1n, recipient: BARK });
  const choice = await pending;
  quote.minReceive = 1n;
  assert.deepEqual(choice, { status: "indicative", provider: "mayan-swift", quote: mayanQuote(), skipped: [] });

  const copied = { ...REQUEST };
  const second = setup({ ask: async () => { copied.recipient = BARK; return { ok: false, reason: "busy", field: null }; } });
  assert.deepEqual(outcome(await second.select(copied)), ["debridge-dln", "mayan-swift unavailable busy"]);
  assert.equal(second.seen.dln[0]?.query.dstChainTokenOutRecipient, RECIPIENT);

  let reads = 0;
  const trap = { enumerable: true, get() { reads += 1; return MAYAN_LEAST; } };
  const hidden = setup({ ask: async () => ({ ok: true, quote: Object.defineProperty({ ...mayanQuote() }, "minReceive", trap) }) });
  assert.deepEqual(outcome(await hidden.select()), ["debridge-dln", "mayan-swift invalid-quote "]);
  assert.equal(reads, 0);
});

// ---- Networks that deBridge does not connect ----

test("a transfer from Solana is asked at Mayan only, with the whole budget", async (t) => {
  const time = frozenTime(t);
  const request = { ...REQUEST, from: { network: "solana:devnet", token: SOLANA_MINT, decimals: 6 }, sender: SOLANA_WALLET };
  const good = setup();
  const choice = await good.select(request);
  assert.deepEqual(outcome(choice), ["mayan-swift"]);
  assert.deepEqual(good.seen.mayan[0]?.trade, { ...TRADE, sourceChain: "solana", sourceToken: SOLANA_MINT, owner: SOLANA_WALLET });
  assert.equal(good.seen.mayan[0]?.settings.budgetMs, 5_000);

  const { seen, select } = setup({ ask: silent });
  let result: BridgeQuoteSelection | undefined;
  void select(request).then((value) => { result = value; });
  await time.pass(4_999);
  assert.equal(result, undefined);
  await time.pass(1);
  assert.ok(result);
  assert.deepEqual(outcome(result), ["no-route", "mayan-swift timeout ", "debridge-dln unsupported-networks "]);
  assert.equal(seen.dln.length, 0);
});

// ---- One shared time budget ----

test("a silent Mayan leaves deBridge its share of the budget", async (t) => {
  const time = frozenTime(t);
  for (const [budgetMs, share] of [[5_000, 3_500], [3_000, 1_500], [2_999, 1_500], [1_000, 500], [3, 2], [2, 1]] as const) {
    const { seen, select } = setup({ ask: silent });
    let choice: BridgeQuoteSelection | undefined;
    void select(REQUEST, { budgetMs }).then((value) => { choice = value; });
    await time.pass(share - 1);
    assert.equal(seen.mayan[0]?.settings.budgetMs, share);
    assert.deepEqual([seen.mayan[0]?.settings.signal.aborted, seen.dln.length], [false, 0]);
    await time.pass(1);
    assert.deepEqual([seen.mayan[0]?.settings.signal.aborted, seen.dln.length], [true, 1]);
    assert.ok(choice);
    assert.deepEqual(outcome(choice), ["debridge-dln", "mayan-swift timeout "]);
  }
});

test("two silent bridges end exactly with the shared budget", async (t) => {
  const time = frozenTime(t);
  const caller = new AbortController();
  for (const budgetMs of [5_000, 1_000]) {
    const { seen, select } = setup({ ask: live(silent), dln: silent });
    let choice: BridgeQuoteSelection | undefined;
    void select(REQUEST, { budgetMs, signal: caller.signal }).then((value) => { choice = value; });
    const share = budgetMs === 5_000 ? 3_500 : 500;
    await time.pass(share);
    await time.pass(budgetMs - share - 1);
    assert.equal(choice, undefined);
    await time.pass(1);
    assert.ok(choice);
    assert.deepEqual(outcome(choice), ["no-route", "mayan-swift timeout ", "debridge-dln timeout "]);
    assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 1]);
    assert.equal(seen.dln[0]?.signal.aborted, true);
    assert.equal(getEventListeners(caller.signal, "abort").length, 0);
  }
});

test("a quick Mayan refusal hands its unused time to deBridge", async (t) => {
  const time = frozenTime(t);
  const { select } = setup({ ask: refused("busy"), dln: silent });
  let choice: BridgeQuoteSelection | undefined;
  void select(REQUEST, { budgetMs: 1_000 }).then((value) => { choice = value; });
  await time.settle();
  await time.pass(999);
  assert.equal(choice, undefined);
  await time.pass(1);
  assert.ok(choice);
  assert.deepEqual(outcome(choice), ["no-route", "mayan-swift unavailable busy", "debridge-dln timeout "]);
});

test("a time limit reported by a client is a timeout too", async (t) => {
  const time = frozenTime(t);
  const { seen, select } = setup({ ask: refused("timeout"), dln: silent });
  let choice: BridgeQuoteSelection | undefined;
  void select().then((value) => { choice = value; });
  await time.settle();
  await time.pass(1_499);
  assert.equal(choice, undefined);
  // The DLN client stops after 1,500 ms, long before the shared budget ends.
  await time.pass(1);
  assert.ok(choice);
  assert.deepEqual(outcome(choice), ["no-route", "mayan-swift timeout ", "debridge-dln timeout "]);
  assert.equal(seen.dln.length, 1);
});

test("a timer that fires before the clock gets there still counts", async (t) => {
  const time = frozenTime(t);
  const { select } = setup({ ask: silent });
  const pending = select();
  await time.early(3_500);
  assert.deepEqual(outcome(await pending), ["debridge-dln", "mayan-swift timeout "]);
});

test("no timer is left behind once a bridge has answered", async (t) => {
  const time = frozenTime(t);
  const caller = new AbortController();
  const { seen, select } = setup();
  assert.deepEqual(outcome(await select(REQUEST, { signal: caller.signal })), ["mayan-swift"]);
  assert.equal(getEventListeners(caller.signal, "abort").length, 0);
  await time.pass(60_000);
  caller.abort();
  assert.equal(seen.mayan[0]?.settings.signal.aborted, false);
});

test("a late Mayan quote never replaces the decision", async (t) => {
  const time = frozenTime(t);
  let arrive: (answer: BridgeMayanResult<BridgeMayanQuote>) => void = () => {};
  const { seen, select } = setup({ ask: () => new Promise((resolve) => { arrive = resolve; }) });
  const decisions: BridgeQuoteSelection[] = [];
  void select().then((value) => { decisions.push(value); });
  await time.pass(3_500);
  const before = structuredClone(decisions);
  assert.deepEqual(decisions.map(outcome), [["debridge-dln", "mayan-swift timeout "]]);
  arrive({ ok: true, quote: mayanQuote() });
  await time.pass(10_000);
  assert.deepEqual(decisions, before);
  assert.equal(seen.reviewed.length, 0);
  assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 1]);
});

test("the clock counts when a busy process holds the timers back", async (t) => {
  const time = frozenTime(t);
  const late = setup({ ask: async () => { time.busy(3_500); return { ok: true, quote: mayanQuote() }; } });
  assert.deepEqual(outcome(await late.select()), ["debridge-dln", "mayan-swift timeout "]);
  assert.equal(late.seen.reviewed.length, 0);
  assert.equal(late.seen.mayan[0]?.settings.signal.aborted, true);
  const inTime = setup({ ask: async () => { time.busy(3_499); return { ok: true, quote: mayanQuote() }; } });
  assert.deepEqual(outcome(await inTime.select()), ["mayan-swift"]);

  const slowReview = setup({ escrow: () => { time.busy(3_500); return "user-recoverable"; } });
  assert.deepEqual(outcome(await slowReview.select()), ["debridge-dln", "mayan-swift timeout "]);
  const spent = setup({ escrow: () => { time.busy(5_000); return "user-recoverable"; } });
  assert.deepEqual(outcome(await spent.select()), ["no-route", "mayan-swift timeout ", "debridge-dln timeout "]);
  assert.equal(spent.seen.dln.length, 0);
  const lateDln = setup({ ask: refused("busy"), dln: async () => { time.busy(1_000); return { status: 200, body: dlnReply() }; } });
  assert.deepEqual(outcome(await lateDln.select(REQUEST, { budgetMs: 1_000 })), ["no-route",
    "mayan-swift unavailable busy", "debridge-dln timeout "]);
});

// ---- Cancelling and failures ----

test("the caller can cancel at every point", async () => {
  const caller = new AbortController();
  const first = setup({ ask: silent });
  const pending = first.select(REQUEST, { signal: caller.signal });
  caller.abort(new Error(BARK));
  assert.deepEqual(await pending, { status: "unavailable", reason: "cancelled", skipped: [] });
  assert.equal(first.seen.mayan[0]?.settings.signal.aborted, true);
  assert.notEqual(first.seen.mayan[0]?.settings.signal.reason, caller.signal.reason);
  assert.equal(first.seen.dln.length, 0);
  assert.deepEqual(await first.select(REQUEST, { signal: caller.signal }), { status: "unavailable", reason: "cancelled", skipped: [] });
  assert.equal(first.seen.mayan.length, 1);
  assert.equal(getEventListeners(caller.signal, "abort").length, 0);

  const later = new AbortController();
  const second = setup({ ask: refused("busy"), dln: () => { later.abort(); return silent(); } });
  assert.deepEqual(outcome(await second.select(REQUEST, { signal: later.signal })), ["cancelled", "mayan-swift unavailable busy"]);
  assert.equal(second.seen.dln[0]?.signal.aborted, true);

  const during = new AbortController();
  const third = setup({ escrow: () => { during.abort(); return "user-recoverable"; } });
  assert.deepEqual(outcome(await third.select(REQUEST, { signal: during.signal })), ["cancelled"]);
  assert.equal(third.seen.dln.length, 0);
});

test("a failing client is asked once and its error stays private", async (t) => {
  const time = frozenTime(t);
  const unhandled: unknown[] = [];
  const note = (error: unknown): void => { unhandled.push(error); };
  process.on("unhandledRejection", note);
  t.after(() => { process.off("unhandledRejection", note); });
  const fails: Ask[] = [() => { throw new Error(BARK); }, () => Promise.reject(new Error(BARK)), () => undefined as never];
  for (const [at, ask] of fails.entries()) {
    const { seen, select } = setup({ ask });
    const choice = await select();
    assert.deepEqual(outcome(choice), ["debridge-dln", at === 2 ? "mayan-swift invalid-quote " : "mayan-swift unavailable "]);
    assert.deepEqual([seen.mayan.length, seen.dln.length], [1, 1]);
  }
  let fail: (error: Error) => void = () => {};
  const late = setup({ ask: () => new Promise((_, reject) => { fail = reject; }) });
  const pending = late.select();
  await time.pass(3_500);
  assert.deepEqual(outcome(await pending), ["debridge-dln", "mayan-swift timeout "]);
  fail(new Error(BARK));
  await time.settle();
  assert.deepEqual(unhandled, []);
});

test("the sources take the real Mayan client without a cast", () => {
  const file = join(root, "packages/quote/test/fit.ts");
  const source = `
    import type { MayanSwiftQuote, requestMayanSwiftQuote } from "../../venues/src/mayan-swift-quote.js";
    import type { BridgeTransport } from "../../venues/src/bridge-ask.js";
    import { selectBridgeQuote, type BridgeQuoteRequest, type BridgeQuoteSources } from "../src/bridge-quote-select.js";
    declare const mayan: typeof requestMayanSwiftQuote, transport: BridgeTransport, dln: BridgeQuoteSources["dln"];
    export const choose = async (request: BridgeQuoteRequest): Promise<MayanSwiftQuote | null> => {
      const choice = await selectBridgeQuote(request, {
        mayan: { ask: (trade, settings) => mayan(trade, { ...settings, transport }), escrow: (quote: MayanSwiftQuote) => "unknown" }, dln,
      }, { budgetMs: 5_000, nowSeconds: () => 1 });
      return choice.status === "indicative" && choice.provider === "mayan-swift" ? choice.quote : null;
    };
    export const wrong: BridgeQuoteRequest["amount"] = 5;`;
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, exactOptionalPropertyTypes: true, noEmit: true, skipLibCheck: true, types: ["node"], lib: ["lib.es2022.d.ts"],
  };
  const host = ts.createCompilerHost(options), { getSourceFile, fileExists } = host;
  host.fileExists = (name) => name === file || fileExists.call(host, name);
  host.getSourceFile = (name, ...rest) =>
    name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest);
  const program = ts.createProgram([file], options, host);
  const problems = program.getSemanticDiagnostics(program.getSourceFile(file));
  // The last line of the source is wrong on purpose. It proves that the check sees errors at all.
  assert.deepEqual(problems.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n")),
    ["Type 'number' is not assignable to type 'bigint'."]);
});
