/** The route choice of a partner's embed: Mayan Swift, deBridge DLN or neither, and the recovery of an open transfer.
 *
 * Everything is synthetic and offline. Both quotes have every field of the two real quote clients. The last
 * test checks that against the source of the clients. No test reads a clock. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  BRIDGE_ROUTE_CHOICE_NOTICE, bridgeRouteChoiceEmbedView, bridgeStatusEmbedView, dlnRecoveryEmbedView, embedRenderState,
  signEmbed, verifyEmbed,
  type BridgeRoute, type BridgeRouteChoiceEmbedView, type BridgeRouteChoiceInput, type BridgeRouteGap, type BridgeRouteRequest,
  type BridgeStatusReading, type BridgeStatusTransfer, type DlnRecoveryReading,
} from "../src/index.js";

// ---- One request from Base Sepolia to the BNB testnet, and what both bridges answer ----

const NOW = 1_798_600_000;
const ASKED = NOW - 5;
const LIMIT = NOW + 600;
const PAYER = "0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2", RECIPIENT = "0xd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4";
const SENT = "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", BOUGHT = "0xc3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3";
const ESCROW = "0xe5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5", STRANGER = "0x7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const U64_MAX = 18_446_744_073_709_551_615n;
const U256_MAX = 115_792_089_237_316_195_423_570_985_008_687_907_853_269_984_665_640_564_039_457_584_007_913_129_639_935n;

const REQUEST: BridgeRouteRequest = {
  from: { network: "eip155:84532", token: SENT, decimals: 6 },
  to: { network: "eip155:97", token: BOUGHT, decimals: 6 },
  // 2^53 + 1, which a JavaScript number would round.
  amount: 9_007_199_254_740_993n,
};
/** Every field of a `MayanSwiftQuote`. */
export const MAYAN_QUOTE = {
  provider: "mayan-swift",
  trade: {
    sourceChain: "base", destinationChain: "bnb", sourceToken: SENT, sourceDecimals: 6, destinationToken: BOUGHT, destinationDecimals: 6,
    amount: 9_007_199_254_740_993n, owner: PAYER, recipient: RECIPIENT, slippageBps: 50, minReceive: 1n,
  },
  expectedReceive: 8_998_192_055_486_251n, minReceive: 8_989_184_856_231_509n, orderMinimum: 8_989_184_856_231_509n,
  deadline: 1_798_600_600n, auctionMode: 2, protocolBps: 3, cancelFee: 9_147n, refundFee: 711n, barkFeeBps: 0, refundToken: null,
  recipientCheck: "not-reported", refundCheck: "not-verified-by-quote", signable: false,
} as const;
/** Every field of a `DeBridgeDlnQuote`. */
export const DLN_QUOTE = {
  srcChainId: 84532, srcChainTokenIn: SENT, srcChainTokenInAmount: "9007199254740993", srcChainOrderAuthorityAddress: PAYER,
  dstChainId: 97, dstChainTokenOut: BOUGHT, dstChainTokenOutRecipient: RECIPIENT, dstChainTokenOutAmount: "8999994936488980",
  allowedTaker: null, barkFeeBps: 0, protocolFee: "3602879701896", fixedNativeFee: "1000000000000001",
  solverMargin: "3601438550016", operatingExpenses: "101",
  recovery: {
    escrow: ESCROW, dstChainOrderAuthorityAddress: RECIPIENT, srcAllowedCancelBeneficiary: PAYER,
    srcChainTokenRefund: "9007199254740993", srcChainNativeRefund: "1000000000000001",
  },
} as const;

type Changes = Readonly<Record<string, unknown>>;
type Provider = "mayan-swift" | "debridge-dln";
const mayan = (quote: Changes = {}, trade: Changes = {}, askedAt = ASKED) =>
  ({ askedAt, result: { ok: true, quote: { ...MAYAN_QUOTE, trade: { ...MAYAN_QUOTE.trade, ...trade }, ...quote } } });
const dln = (quote: Changes = {}, recovery: Changes = {}, askedAt = ASKED) =>
  ({ askedAt, result: { status: "indicative", quote: { ...DLN_QUOTE, recovery: { ...DLN_QUOTE.recovery, ...recovery }, ...quote } } });

interface Inputs {
  readonly mayan?: unknown;
  readonly dln?: unknown;
  readonly escrow?: unknown;
  readonly transfer?: unknown;
  readonly request?: Changes;
  readonly now?: unknown;
}
const VERIFIED = { "mayan-swift": "user-recoverable", "debridge-dln": "user-recoverable" };

/** The view after untyped changes, as hostile decoded data would arrive. */
function view(inputs: Inputs = {}): BridgeRouteChoiceEmbedView {
  // A spread keeps an explicit undefined, where a default parameter would replace it.
  const { escrow, transfer, request, now, ...answers } =
    { mayan: mayan(), dln: dln(), escrow: VERIFIED, transfer: null, request: {}, now: NOW, ...inputs };
  return bridgeRouteChoiceEmbedView(
    { quotes: { "mayan-swift": answers.mayan, "debridge-dln": answers.dln }, escrow, transfer } as BridgeRouteChoiceInput,
    { ...REQUEST, ...request } as BridgeRouteRequest, now as number);
}

type Preview = Extract<BridgeRouteChoiceEmbedView, { state: "preview" }>;
type Unavailable = Extract<BridgeRouteChoiceEmbedView, { state: "unavailable" }>;
function preview(result: BridgeRouteChoiceEmbedView, label = ""): Preview {
  assert.equal(result.state, "preview", label);
  return result as Preview;
}
function unavailable(reason: Unavailable["reason"], gaps: readonly BridgeRouteGap[] = []): BridgeRouteChoiceEmbedView {
  return { state: "unavailable", reason, message: "No bridge route is available.", gaps, transfer: null };
}

const LABELS = { "mayan-swift": { id: "mayan-swift", name: "Mayan Swift" }, "debridge-dln": { id: "debridge-dln", name: "deBridge DLN" } } as const;
const RECOVERABLE = "Escrowed funds are recoverable by you until they are delivered.";
const NOT_KNOWN = "It is unknown whether you can recover escrowed funds.";
const RULES = {
  "mayan-swift": "Mayan Swift refunds an undelivered order after its time limit.",
  "debridge-dln": "deBridge DLN does not refund by itself. You have to cancel the order there first.",
};
const ORDER_OF_PREFERENCE = "Bark prefers Mayan Swift over deBridge DLN. This is not a price ranking.";
const DLN_PAYS_MORE = "deBridge DLN quotes a higher minimum.";

const MAYAN_ROUTE: BridgeRoute = {
  usable: true, bridge: LABELS["mayan-swift"], expectedReceive: 8_998_192_055_486_251n, minimumReceive: 8_989_184_856_231_509n,
  timeLimit: LIMIT, nativeFee: null, refundCost: 9_858n, escrow: "user-recoverable", figures: "complete",
  details: [RECOVERABLE, RULES["mayan-swift"]], askedAt: ASKED,
};
const DLN_ROUTE: BridgeRoute = {
  usable: true, bridge: LABELS["debridge-dln"], expectedReceive: 8_999_994_936_488_980n, minimumReceive: 8_999_994_936_488_980n,
  timeLimit: null, nativeFee: 1_000_000_000_000_001n, refundCost: 0n, escrow: "user-recoverable", figures: "complete",
  details: [RECOVERABLE, RULES["debridge-dln"]], askedAt: ASKED,
};

/** The text that a user must see for each reason. */
const MESSAGES: Readonly<Record<BridgeRouteGap["reason"], (name: string) => string>> = {
  "no-answer": name => `${name} did not answer.`,
  "refused": name => `${name} gave no quote.`,
  "unreadable": name => `The answer of ${name} could not be read.`,
  "other-request": name => `The quote of ${name} is for another transfer.`,
  "bark-fee-not-zero": name => "The quote of " + name + " does not state a Bark fee of zero.",
  "bark-holds-escrow": name => `${name} is not offered, because Bark would hold the escrow.`,
  "time-unknown": name => `It is unknown when ${name} was asked.`,
  "stale": name => `The quote of ${name} is too old.`,
  "expired": name => `The time limit of the ${name} quote has passed.`,
};
const gap = (id: Provider, reason: BridgeRouteGap["reason"]): BridgeRouteGap =>
  ({ usable: false, bridge: LABELS[id], reason, message: MESSAGES[reason](LABELS[id].name) });

type Case = readonly [reason: BridgeRouteGap["reason"], inputs: Inputs];
const each = (reason: BridgeRouteGap["reason"], key: "mayan" | "dln", answers: readonly unknown[]): Case[] =>
  answers.map(answer => [reason, { [key]: answer }]);
const fields = (build: (changes: Changes) => unknown, names: readonly string[], values: readonly unknown[]): unknown[] =>
  names.flatMap(name => values.map(value => build({ [name]: value })));
const FEES = [1, 25, 68, -1, 0.5, 0n, 1n, "0", "", null, undefined, false, Number.NaN, [0]];
const TIMES = [NOW + 3, NOW * 1000, NOW - 0.5, -1, Number.NaN, Infinity, String(NOW), BigInt(NOW), null, undefined];
/** Never an amount for a client that gives bigint, nor for one that gives decimal text. */
const NO_AMOUNT = [-1n, 1.5, 1, Number.NaN, "", "1.0", "0x10", "-1", " 1", "1\n", "01", "1e3", true, undefined, [1n], {}];

/** Each way in which a Mayan answer is not usable. */
const MAYAN_GAPS: readonly Case[] = [
  ...each("no-answer", "mayan", [null, undefined]),
  ...["busy", "no-route", "expired", "below-floor", "<b>x</b>"].map((reason): Case =>
    ["refused", { mayan: { askedAt: ASKED, result: { ok: false, reason, field: null } } }]),
  ...each("other-request", "mayan", [
    ...["base", "ethereum", "solana", "BNB", "84532", undefined].map(destinationChain => mayan({}, { destinationChain })),
    ...["bnb", "ethereum", "Base", null].map(sourceChain => mayan({}, { sourceChain })),
    ...fields(changes => mayan({}, changes), ["sourceToken", "destinationToken"], [STRANGER, SENT + "00", MINT, "", null, undefined]),
    ...fields(changes => mayan({}, changes), ["sourceDecimals", "destinationDecimals"], [18, 5, "6", 6n, null, undefined]),
    ...[REQUEST.amount - 1n, REQUEST.amount + 1n, 0n, String(REQUEST.amount), Number(REQUEST.amount), undefined].map(amount => mayan({}, { amount })),
  ]),
  ...each("bark-fee-not-zero", "mayan", FEES.map(barkFeeBps => mayan({ barkFeeBps }))),
  ...each("unreadable", "mayan", [
    "a quote", 7, true, [], {}, { askedAt: ASKED }, { askedAt: ASKED, result: null }, { askedAt: ASKED, result: { ok: true } },
    { askedAt: ASKED, result: { ok: "true", quote: MAYAN_QUOTE } }, { askedAt: ASKED, result: { quote: MAYAN_QUOTE } }, dln(),
    mayan({ provider: "debridge-dln" }), mayan({ provider: undefined }), mayan({ trade: undefined }),
    ...fields(mayan, ["minReceive", "expectedReceive", "deadline"], [...NO_AMOUNT, 0n, null, U256_MAX + 1n]),
    ...fields(mayan, ["cancelFee", "refundFee"], [...NO_AMOUNT, REQUEST.amount, REQUEST.amount + 1n]),
    ...fields(mayan, ["protocolBps"], [-1, 0.5, 10_001, "3", 3n, Number.NaN, undefined]),
    // The estimate is below the minimum, and both refund costs together take everything.
    mayan({ expectedReceive: MAYAN_QUOTE.minReceive - 1n }), mayan({ cancelFee: REQUEST.amount - 1n, refundFee: 1n }),
    mayan({ deadline: 253_402_300_800n }),
  ]),
  ...each("time-unknown", "mayan", TIMES.map(askedAt => ({ ...mayan(), askedAt }))),
  ...each("expired", "mayan", [BigInt(NOW), BigInt(NOW - 1), 1n].map(deadline => mayan({ deadline }))),
  ...each("stale", "mayan", [NOW - 30, NOW - 31, 0].map(askedAt => mayan({}, {}, askedAt))),
  ["bark-holds-escrow", { escrow: { ...VERIFIED, "mayan-swift": "bark" } }],
];
/** Each way in which a DLN answer is not usable. */
const DLN_GAPS: readonly Case[] = [
  ...each("no-answer", "dln", [null, undefined]),
  ...["timeout", "http-error", "invalid-request"].map((reason): Case =>
    ["refused", { dln: { askedAt: ASKED, result: { status: "unavailable", reason } } }]),
  ...each("other-request", "dln", [
    ...[84532, 56, 1, 31338].map(dstChainId => dln({ dstChainId })), ...[97, 8453, 1].map(srcChainId => dln({ srcChainId })),
    ...fields(dln, ["srcChainTokenIn", "dstChainTokenOut"], [STRANGER, SENT + "00", MINT, "", null, undefined]),
    ...["9007199254740992", "9007199254740994", "0"].map(srcChainTokenInAmount => dln({ srcChainTokenInAmount })),
  ]),
  ...each("bark-fee-not-zero", "dln", FEES.map(barkFeeBps => dln({ barkFeeBps }))),
  ...each("unreadable", "dln", [
    "a quote", 7, {}, { askedAt: ASKED, result: { status: "indicative" } }, { askedAt: ASKED, result: { status: "open", quote: DLN_QUOTE } }, mayan(),
    ...fields(dln, ["srcChainId", "dstChainId"], ["84532", "97", 97n, null, undefined]),
    ...fields(dln, ["srcChainTokenInAmount", "dstChainTokenOutAmount", "fixedNativeFee"], [...NO_AMOUNT, 1n, null, String(U256_MAX + 1n), "9".repeat(79)]),
    // In one denomination nothing comes out for nothing, and no output or refund exceeds the input.
    dln({ dstChainTokenOutAmount: "0" }), dln({ dstChainTokenOutAmount: "9007199254740994" }), dln({ recovery: null }),
    ...["0", "9007199254740994", "", 1n, undefined].map(srcChainTokenRefund => dln({}, { srcChainTokenRefund })),
  ]),
  ...each("time-unknown", "dln", TIMES.map(askedAt => ({ ...dln(), askedAt }))),
  ...each("stale", "dln", [NOW - 30, NOW - 31, 0].map(askedAt => dln({}, {}, askedAt))),
  ["bark-holds-escrow", { escrow: { ...VERIFIED, "debridge-dln": "bark" } }],
];
const shownCase = (reason: string, inputs: Inputs): string =>
  reason + " " + JSON.stringify(inputs, (_, value: unknown) => typeof value === "bigint" ? value + "n" : value).slice(0, 700);

// ---- The choice ----

test("with two usable quotes the view prefers Mayan Swift and labels the choice", () => {
  assert.deepEqual(view(), {
    state: "preview",
    from: { network: "eip155:84532", networkName: "Base Sepolia", token: SENT, decimals: 6 },
    to: { network: "eip155:97", networkName: "BNB Smart Chain testnet", token: BOUGHT, decimals: 6 },
    amount: 9_007_199_254_740_993n,
    choice: "preferred",
    headline: "Preferred route: Mayan Swift.",
    reasons: [ORDER_OF_PREFERENCE, DLN_PAYS_MORE],
    route: MAYAN_ROUTE,
    other: DLN_ROUTE,
    staleAt: NOW + 25,
    transfer: null,
    notice: "Test network preview. Nothing is approved, signed or sent here. Bark adds no fee. Network fees come on top.",
  });
});

test("the preference is no price ranking, and a higher minimum elsewhere is never hidden", () => {
  const least = MAYAN_QUOTE.minReceive;
  for (const [output, reasons] of [
    [least + 1n, [ORDER_OF_PREFERENCE, DLN_PAYS_MORE]], [least, [ORDER_OF_PREFERENCE]], [least - 1n, [ORDER_OF_PREFERENCE]], [1n, [ORDER_OF_PREFERENCE]],
  ] as const) {
    const result = preview(view({ dln: dln({ dstChainTokenOutAmount: String(output) }) }));
    assert.deepEqual([result.route.bridge.id, result.choice, result.reasons], ["mayan-swift", "preferred", reasons], String(output));
    assert.ok(result.other.usable);
    assert.equal(result.other.minimumReceive, output);
  }
});

test("without a usable Mayan Swift quote the view falls back to deBridge DLN and says why", () => {
  assert.deepEqual([...new Set(MAYAN_GAPS.map(([reason]) => reason))].sort(), Object.keys(MESSAGES).sort());
  for (const [reason, inputs] of MAYAN_GAPS) {
    const label = shownCase(reason, inputs), result = preview(view(inputs), label);
    assert.deepEqual([result.choice, result.headline, result.reasons], ["fallback", "Fallback route: deBridge DLN.", [MESSAGES[reason]("Mayan Swift")]], label);
    assert.deepEqual([result.route, result.other, result.staleAt], [DLN_ROUTE, gap("mayan-swift", reason), NOW + 25], label);
  }
});

test("a deBridge DLN quote without use leaves Mayan Swift preferred and gives the reason beside it", () => {
  // DLN sets no time limit, so that reason cannot occur.
  assert.deepEqual([...new Set(DLN_GAPS.map(([reason]) => reason))].sort(), Object.keys(MESSAGES).filter(reason => reason !== "expired").sort());
  for (const [reason, inputs] of DLN_GAPS) {
    const label = shownCase(reason, inputs), result = preview(view(inputs), label);
    assert.deepEqual([result.choice, result.reasons, result.route, result.other],
      ["preferred", [ORDER_OF_PREFERENCE], MAYAN_ROUTE, gap("debridge-dln", reason)], label);
  }
});

test("without any usable quote the view is unavailable and shows no made-up route", () => {
  for (const [mayanReason, first] of MAYAN_GAPS) {
    for (const [dlnReason, second] of [["no-answer", { dln: null }], ["stale", { dln: dln({}, {}, NOW - 30) }],
      ["other-request", { dln: dln({ dstChainId: 56 }) }]] as const) {
      const result = view({ ...first, ...second });
      assert.deepEqual(result, unavailable("no-usable-quote", [gap("mayan-swift", mayanReason), gap("debridge-dln", dlnReason)]), shownCase(mayanReason, first));
    }
  }
  assert.deepEqual(view({ escrow: { "mayan-swift": "bark", "debridge-dln": "bark" } }),
    unavailable("no-usable-quote", [gap("mayan-swift", "bark-holds-escrow"), gap("debridge-dln", "bark-holds-escrow")]));
});

// ---- Escrow and recovery ----

test("an escrow reads as recoverable by the user only on the exact finding of the host", () => {
  const findings = ["unknown", "User-Recoverable", "recoverable", "delivered", "complete", "", true, 1, null, undefined, ["user-recoverable"]];
  for (const finding of findings) {
    const label = String(finding);
    // Both unknown: the order of preference holds, and neither route claims a refund.
    const both = preview(view({ escrow: { "mayan-swift": finding, "debridge-dln": finding } }), label);
    assert.deepEqual([both.choice, both.reasons], ["preferred", [ORDER_OF_PREFERENCE, DLN_PAYS_MORE]], label);
    assert.deepEqual(both.route, { ...MAYAN_ROUTE, escrow: "unknown", details: [NOT_KNOWN] }, label);
    assert.deepEqual(both.other, { ...DLN_ROUTE, escrow: "unknown", details: [NOT_KNOWN] }, label);
    // Only Mayan Swift is verified, then only deBridge DLN. The verified one goes first (BRIDGE1).
    const first = preview(view({ escrow: { ...VERIFIED, "debridge-dln": finding } }), label);
    assert.deepEqual([first.choice, first.route, first.other.usable && first.other.escrow], ["preferred", MAYAN_ROUTE, "unknown"], label);
    const second = preview(view({ escrow: { ...VERIFIED, "mayan-swift": finding } }), label);
    assert.deepEqual([second.choice, second.headline, second.route], ["fallback", "Fallback route: deBridge DLN.", DLN_ROUTE], label);
    assert.deepEqual(second.reasons, ["It is unknown whether you can recover funds from Mayan Swift."], label);
    assert.deepEqual(second.other, { ...MAYAN_ROUTE, escrow: "unknown", details: [NOT_KNOWN] }, label);
  }
  for (const escrow of [undefined, null, "user-recoverable", ["user-recoverable", "user-recoverable"]]) {
    assert.equal(preview(view({ escrow })).route.escrow, "unknown");
  }
});

test("an unverified escrow never displaces the only usable quote", () => {
  const escrow = { "mayan-swift": "unknown", "debridge-dln": "unknown" };
  const mayanOnly = preview(view({ escrow, dln: null })), dlnOnly = preview(view({ escrow, mayan: null }));
  assert.deepEqual([mayanOnly.route.bridge.id, mayanOnly.route.escrow, mayanOnly.route.details], ["mayan-swift", "unknown", [NOT_KNOWN]]);
  assert.deepEqual([dlnOnly.route.bridge.id, dlnOnly.route.escrow, dlnOnly.reasons], ["debridge-dln", "unknown", ["Mayan Swift did not answer."]]);
});

const READ_AT = "2026-12-30T03:06:35Z";
const MAYAN_TRANSFER: BridgeStatusTransfer = {
  provider: "mayan-swift", transferId: "synthetic-order-1", sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532",
};
/** A timeline of `MAYAN_TRANSFER`, as @bark/lifecycle gives it. */
const timeline = (status: string, reason: string, changes: Changes = {}) => ({ escrow: "user-recoverable", ...changes, timeline: {
  transfer: { provider: "mayan-swift", transferId: "synthetic-order-1", sender: MINT, recipient: RECIPIENT,
    sent: { asset: { chain: "solana:devnet" } }, minimumReceived: { asset: { chain: "eip155:84532" } } },
  status, reason, refundShortfall: status === "refunded" ? 0n : null,
  steps: [0, 1, 2, 3].map(() => ({ evidence: { observedAt: "readAt" in changes ? changes.readAt : READ_AT } })),
} });
const ORDER = "0x" + "ab".repeat(32);
const DLN_TRANSFER: BridgeStatusTransfer = {
  provider: "debridge-dln", transferId: ORDER, sourceNetwork: "eip155:84532", destinationNetwork: "eip155:97",
};
/** A reading of `DLN_TRANSFER`, as the reader of @bark/quote gives it. */
const dlnReading = (status: string, providerStatus: string, changes: Changes = {}) => ({
  provider: "debridge-dln", request: { orderId: ORDER, quote: DLN_QUOTE }, observedAt: ASKED, escrow: "user-recoverable",
  status: { status, orderId: ORDER, providerStatus, canCancelAndRecover: status === "open" }, ...changes,
});

test("the recovery of an open transfer is the state of that exact transfer", () => {
  assert.equal(Date.parse(READ_AT) / 1000, NOW - 5);
  const mayanStates = [
    ["in-transit", "in-transit", "recoverable"], ["expired", "time-limit-passed", "recoverable"], ["awaiting-source", "source-not-seen", "unknown"],
    ["delivering", "delivery-unconfirmed", "unknown"], ["completed", "delivered-final", "delivered"], ["refunding", "refund-unconfirmed", "refunding"],
    ["refunded", "refunded-final", "refunded"], ["unknown", "evidence-missing", "unknown"], ["completed", "in-transit", "unknown"],
  ] as const;
  const dlnStates = [
    ["open", "Created", "recoverable"], ["claimable-by-user", "SentOrderCancel", "recoverable"], ["cancelled", "OrderCancelled", "unknown"],
    ["cancelled", "ClaimedOrderCancel", "refunding"], ["fulfilled", "Fulfilled", "delivered"], ["unknown", "Created", "unknown"],
  ] as const;
  const cases = [
    ...mayanStates.map(([status, reason, recovery]) => {
      const reading = timeline(status, reason) as unknown as BridgeStatusReading;
      return { transfer: { expected: MAYAN_TRANSFER, reading }, recovery, alone: bridgeStatusEmbedView(reading, MAYAN_TRANSFER, NOW) };
    }),
    ...dlnStates.map(([status, stage, recovery]) => {
      const reading = dlnReading(status, stage) as unknown as DlnRecoveryReading;
      return { transfer: { expected: DLN_TRANSFER, reading }, recovery, alone: dlnRecoveryEmbedView(reading, DLN_TRANSFER, NOW) };
    }),
  ];
  for (const { transfer, recovery, alone } of cases) {
    for (const inputs of [{}, { mayan: null, dln: null }, { request: { amount: 0n } }]) {
      // Funds in escrow stay visible when no route is, and the transfer changes nothing about the routes.
      const { transfer: shown, ...rest } = view({ ...inputs, transfer });
      assert.ok(shown?.state === "status");
      assert.deepEqual([shown.recovery, shown.bridge.id, shown.source.id], [recovery, transfer.expected.provider, transfer.expected.sourceNetwork]);
      assert.deepEqual(shown, alone);
      const { transfer: none, ...without } = view(inputs);
      assert.equal(none, null);
      assert.deepEqual(rest, without);
    }
  }
});

test("an unknown, old or foreign reading of a transfer is never recoverable or complete", () => {
  const lost = "Outcome unknown. Don't retry.";
  const unsettled: readonly unknown[] = [
    { expected: MAYAN_TRANSFER, reading: timeline("in-transit", "in-transit", { escrow: "unknown" }) },
    { expected: MAYAN_TRANSFER, reading: timeline("in-transit", "in-transit", { readAt: "2026-12-30T03:05:40Z" }) },
    { expected: MAYAN_TRANSFER, reading: timeline("completed", "delivered", { readAt: null }) },
    { expected: DLN_TRANSFER, reading: dlnReading("open", "Created", { escrow: "unknown" }) },
    { expected: DLN_TRANSFER, reading: dlnReading("open", "Created", { observedAt: NOW - 60 }) },
    { expected: DLN_TRANSFER, reading: dlnReading("fulfilled", "Fulfilled", { status: null }) },
  ];
  for (const transfer of unsettled) {
    const shown = view({ transfer }).transfer;
    assert.ok(shown?.state === "status");
    assert.deepEqual([shown.recovery, shown.headline], ["unknown", lost]);
  }
  // A reading of another order, bridge or network, and input that names no transfer. "None" needs an explicit null.
  const foreign: readonly unknown[] = [
    { expected: { ...MAYAN_TRANSFER, transferId: "synthetic-order-2" }, reading: timeline("in-transit", "in-transit") },
    { expected: DLN_TRANSFER, reading: timeline("completed", "delivered-final") },
    { expected: { ...DLN_TRANSFER, sourceNetwork: "eip155:421614" }, reading: dlnReading("open", "Created") },
    { expected: MAYAN_TRANSFER, reading: dlnReading("open", "Created") },
    { expected: MAYAN_TRANSFER, reading: timeline("in-transit", "in-transit", { escrow: "bark" }) },
    { expected: MAYAN_TRANSFER }, { reading: timeline("in-transit", "in-transit") }, {}, undefined, "none", 0, false,
  ];
  for (const transfer of foreign) {
    const shown = view({ transfer }).transfer;
    assert.ok(shown?.state === "unavailable", JSON.stringify(transfer, (_, value: unknown) => typeof value === "bigint" ? null : value));
    assert.equal(shown.message, "Bridge status unavailable. " + lost);
  }
});

// ---- Figures and times ----

test("a figure that Mayan Swift left out makes its quote partial and never reads as zero", () => {
  const own = "Mayan Swift did not report its own fee.", refund = "Mayan Swift did not report what a refund costs.";
  for (const [changes, refundCost, missing] of [
    [{ protocolBps: null }, 9_858n, [own]], [{ cancelFee: null }, null, [refund]], [{ refundFee: null }, null, [refund]],
    [{ cancelFee: null, refundFee: null }, null, [refund]], [{ protocolBps: null, cancelFee: null }, null, [own, refund]],
    // A reported zero is a figure.
    [{ protocolBps: 0, cancelFee: 0n, refundFee: 0n }, 0n, []],
  ] as const) {
    const { route } = preview(view({ mayan: mayan(changes) }));
    assert.deepEqual(route, { ...MAYAN_ROUTE, refundCost, figures: missing.length === 0 ? "complete" : "partial",
      details: [...MAYAN_ROUTE.details, ...missing] });
  }
  assert.equal(preview(view({ mayan: null, dln: dln({ fixedNativeFee: "0" }) })).route.nativeFee, 0n);
  assert.equal(preview(view({ mayan: null, dln: dln({}, { srcChainTokenRefund: "9007199254740990" }) })).route.refundCost, 3n);
});

test("amounts stay exact up to the largest balance of each network", () => {
  // Both quotes give the same units as bigint and as text. A number would lose the last digits.
  for (const amount of [1n, 2n, 9_007_199_254_740_993n, U64_MAX, U64_MAX + 1n, U256_MAX - 1n, U256_MAX]) {
    const result = preview(view({
      request: { amount },
      mayan: mayan({ expectedReceive: amount, minReceive: amount, cancelFee: 0n, refundFee: 0n }, { amount }),
      dln: dln({ srcChainTokenInAmount: String(amount), dstChainTokenOutAmount: String(amount), fixedNativeFee: String(U256_MAX) }, { srcChainTokenRefund: String(amount) }),
    }), String(amount));
    assert.ok(result.other.usable);
    assert.deepEqual([result.amount, result.route.minimumReceive, result.other.minimumReceive, result.other.nativeFee], [amount, amount, amount, U256_MAX]);
    assert.deepEqual(result.reasons, [ORDER_OF_PREFERENCE]);
  }
  // A Solana balance ends at a u64, on either side.
  const solana = { network: "solana:devnet", token: MINT, decimals: 6 };
  const leaving = (amount: bigint) => view({ request: { from: solana, amount }, dln: null, mayan: mayan({}, { sourceChain: "solana", sourceToken: MINT, amount }) });
  assert.equal(preview(leaving(U64_MAX)).amount, U64_MAX);
  assert.deepEqual(leaving(U64_MAX + 1n), unavailable("invalid-request"));
  const arriving = (expectedReceive: bigint) => view({ request: { to: solana }, dln: null, mayan: mayan({ expectedReceive }, { destinationChain: "solana", destinationToken: MINT }) });
  assert.equal(preview(arriving(U64_MAX)).route.expectedReceive, U64_MAX);
  assert.deepEqual(arriving(U64_MAX + 1n), unavailable("no-usable-quote", [gap("mayan-swift", "unreadable"), gap("debridge-dln", "no-answer")]));
});

test("a quote counts for 30 seconds at most, and never past the time limit of its order", () => {
  const at = (now: number, inputs: Inputs = {}) => preview(view({ mayan: mayan({}, {}, NOW), dln: dln({}, {}, NOW), now, ...inputs }));
  assert.deepEqual([at(NOW + 29).choice, at(NOW + 29).staleAt], ["preferred", NOW + 30]);
  assert.deepEqual(view({ mayan: mayan({}, {}, NOW), dln: dln({}, {}, NOW), now: NOW + 30 }),
    unavailable("no-usable-quote", [gap("mayan-swift", "stale"), gap("debridge-dln", "stale")]));
  // Whichever quote runs out first ends the preview, even the one not shown first.
  assert.equal(at(NOW, { dln: dln({}, {}, NOW - 20) }).staleAt, NOW + 10);
  assert.equal(at(NOW, { mayan: mayan({}, {}, NOW - 20) }).staleAt, NOW + 10);
  assert.equal(at(NOW, { mayan: null, dln: dln({}, {}, NOW - 20) }).staleAt, NOW + 10);
  const short = { mayan: mayan({ deadline: BigInt(NOW + 7) }, {}, NOW) };
  assert.deepEqual([at(NOW + 6, short).choice, at(NOW + 6, short).staleAt], ["preferred", NOW + 7]);
  assert.deepEqual([at(NOW + 7, short).choice, at(NOW + 7, short).other], ["fallback", gap("mayan-swift", "expired")]);
  // Two clocks never agree exactly, so two seconds ahead still count.
  assert.equal(at(NOW - 2).choice, "preferred");
});

// ---- Input ----

test("only a transfer between two listed test networks is previewed", () => {
  for (const network of ["eip155:1", "eip155:56", "eip155:8453", "eip155:42161", "eip155:999", "solana:mainnet", "solana:mainnet-beta", "base",
    "constructor", "__proto__", "", 97, null, undefined, ["eip155:97"]]) {
    assert.deepEqual(view({ request: { from: { ...REQUEST.from, network } } }), unavailable("unsupported-network"), String(network));
    assert.deepEqual(view({ request: { to: { ...REQUEST.to, network } } }), unavailable("unsupported-network"), String(network));
  }
  assert.deepEqual(view({ request: { to: { ...REQUEST.to, network: "eip155:84532" } } }), unavailable("invalid-request"));
  const solana = (network: string) => ({ network, token: MINT, decimals: 6 });
  assert.deepEqual(view({ request: { from: solana("solana:devnet"), to: solana("solana:testnet") } }), unavailable("invalid-request"));
});

test("a request without an exact token, decimals or amount never gets a route", () => {
  for (const token of [SENT.slice(0, -1), SENT + "0", "0x" + "0".repeat(40), "0X" + SENT.slice(2), MINT, "", 1, null, undefined, [SENT]]) {
    assert.deepEqual(view({ request: { from: { ...REQUEST.from, token } } }), unavailable("invalid-request"), String(token));
    assert.deepEqual(view({ request: { to: { ...REQUEST.to, token } } }), unavailable("invalid-request"), String(token));
  }
  // The same bad mint in the quote: agreement must not stand in for an address.
  for (const token of ["z".repeat(44), "2".repeat(32), SENT, MINT + "\n"]) {
    assert.deepEqual(view({ request: { from: { network: "solana:devnet", token, decimals: 6 } }, mayan: mayan({}, { sourceChain: "solana", sourceToken: token }) }),
      unavailable("invalid-request"), token);
  }
  for (const decimals of [-1, 39, 6.5, "6", 6n, Number.NaN, null, undefined]) {
    assert.deepEqual(view({ request: { from: { ...REQUEST.from, decimals } } }), unavailable("invalid-request"), String(decimals));
  }
  for (const amount of [0n, -1n, U256_MAX + 1n, 1, 1.5, "1", null, undefined]) assert.deepEqual(view({ request: { amount } }), unavailable("invalid-request"), String(amount));
  // Letter case means nothing on an EVM chain, whoever wrote it.
  const upper = "0x" + SENT.slice(2).toUpperCase();
  assert.deepEqual(view({ request: { from: { ...REQUEST.from, token: upper } } }), view());
  assert.deepEqual(view({ mayan: mayan({}, { sourceToken: upper }), dln: dln({ srcChainTokenIn: upper }) }), view());
});

test("two tokens with unequal decimals have no deBridge DLN route", () => {
  const to = { ...REQUEST.to, decimals: 18 };
  const result = preview(view({ request: { to }, mayan: mayan({}, { destinationDecimals: 18 }) }));
  assert.deepEqual([result.to.decimals, result.other], [18, gap("debridge-dln", "other-request")]);
});

test("malformed input or an unusable clock gives a reason instead of an exception", () => {
  for (const value of [undefined, null, "input", 1, true, () => REQUEST, [], {}]) {
    assert.deepEqual(bridgeRouteChoiceEmbedView({ quotes: value, escrow: value, transfer: null } as unknown as BridgeRouteChoiceInput, REQUEST, NOW),
      unavailable("no-usable-quote", [gap("mayan-swift", "no-answer"), gap("debridge-dln", "no-answer")]), String(value));
    assert.equal(bridgeRouteChoiceEmbedView(value as unknown as BridgeRouteChoiceInput, REQUEST, NOW).state, "unavailable");
    assert.deepEqual(bridgeRouteChoiceEmbedView({ quotes: {}, escrow: {}, transfer: null } as unknown as BridgeRouteChoiceInput, value as unknown as BridgeRouteRequest, NOW),
      unavailable("unsupported-network"), String(value));
  }
  for (const now of [undefined, null, String(NOW), BigInt(NOW), NOW + 0.5, -1, Number.NaN, Infinity, 2 ** 53]) {
    assert.deepEqual(view({ now }), unavailable("invalid-clock"), String(now));
  }
});

test("no getter is run and no inherited field is read", () => {
  const paths = [
    ...["askedAt", "result", "result.ok", "result.quote", "result.quote.provider", "result.quote.minReceive", "result.quote.expectedReceive", "result.quote.deadline",
      "result.quote.protocolBps", "result.quote.cancelFee", "result.quote.refundFee", "result.quote.barkFeeBps", "result.quote.trade",
      ...["sourceChain", "destinationChain", "sourceToken", "destinationToken", "sourceDecimals", "destinationDecimals", "amount"].map(key => "result.quote.trade." + key),
    ].map(path => "quotes.mayan-swift." + path),
    ...["askedAt", "result", "result.status", "result.quote", ...["srcChainId", "dstChainId", "srcChainTokenIn", "dstChainTokenOut", "srcChainTokenInAmount",
      "dstChainTokenOutAmount", "fixedNativeFee", "barkFeeBps", "recovery", "recovery.srcChainTokenRefund"].map(key => "result.quote." + key),
    ].map(path => "quotes.debridge-dln." + path),
    "quotes", "quotes.mayan-swift", "quotes.debridge-dln", "escrow", "escrow.mayan-swift", "escrow.debridge-dln", "transfer",
    ...["from", "to"].flatMap(side => [side, ...["network", "token", "decimals"].map(key => side + "." + key)]).concat("amount").map(path => "request." + path),
  ];
  const good = view();
  for (const path of paths) {
    for (const bend of ["accessor", "inherited"]) {
      const input = structuredClone({ quotes: { "mayan-swift": mayan(), "debridge-dln": dln() }, escrow: VERIFIED, transfer: null, request: REQUEST });
      const parents = path.split("."), key = parents.pop() as string;
      const parent = parents.reduce<Record<string, unknown>>((part, name) => part[name] as Record<string, unknown>, input);
      const value = parent[key];
      delete parent[key];
      if (bend === "accessor") Object.defineProperty(parent, key, { enumerable: true, get: () => assert.fail("getter run for " + path) });
      else Object.setPrototypeOf(parent, { [key]: value });
      assert.notDeepEqual(bridgeRouteChoiceEmbedView(input as unknown as BridgeRouteChoiceInput, input.request, NOW), good, bend + " " + path);
    }
  }
});

// ---- What reaches a partner's page ----

/** Every key and every text of a value, at any depth. */
function walk(value: unknown): { readonly keys: readonly string[]; readonly texts: readonly string[]; readonly frozen: boolean } {
  if (typeof value === "string") return { keys: [], texts: [value], frozen: true };
  if (value === null || typeof value !== "object") {
    assert.ok(value === null || ["number", "bigint", "boolean"].includes(typeof value), "only data reaches the page");
    return { keys: [], texts: [], frozen: true };
  }
  const parts = Object.values(value).map(walk);
  return { keys: [...(Array.isArray(value) ? [] : Object.keys(value)), ...parts.flatMap(({ keys }) => keys)],
    texts: parts.flatMap(({ texts }) => texts), frozen: Object.isFrozen(value) && parts.every(({ frozen }) => frozen) };
}

test("no signature, send request, Bark fee, wallet or contract ever reaches the page", () => {
  const mark = "<img src=x onerror=alert(1)>";
  const act = () => assert.fail("a view must never run code of a quote");
  const extras = { signature: mark, transaction: "AQAAAA==", tx: { to: ESCROW, data: mark }, send: act, onConfirm: act, href: "https://bridge.example/send",
    platformFeeBps: 25, barkFee: 25n, message: mark, reason: mark };
  const answers: Inputs = { mayan: { ...mayan(extras, extras), ...extras }, dln: { ...dln(extras, extras), ...extras }, request: extras };
  const open = { expected: { ...MAYAN_TRANSFER, ...extras }, reading: { ...timeline("in-transit", "in-transit"), ...extras } };
  const refused = { ...extras, askedAt: ASKED, result: { ...extras, ok: false, status: "unavailable" } };
  for (const [hostile, plain] of [
    [view({ ...answers, transfer: open }), view({ transfer: { expected: MAYAN_TRANSFER, reading: timeline("in-transit", "in-transit") } })],
    [view({ ...answers, mayan: refused }), view({ mayan: refused })],
    [view({ ...answers, mayan: refused, dln: refused }), unavailable("no-usable-quote", [gap("mayan-swift", "refused"), gap("debridge-dln", "refused")])],
  ] as const) {
    assert.deepEqual(hostile, plain);
    const { keys, texts, frozen } = walk(hostile);
    assert.ok(frozen);
    for (const key of keys) assert.doesNotMatch(key, /sign|send|sent|transaction|confirm|href|url|platform|bark|wallet|owner|recipient|authority/i);
    // The only fee is the bridge's own. The only addresses are the two tokens of the request.
    assert.ok(keys.filter(key => /fee/i.test(key)).every(key => key === "nativeFee"));
    for (const text of texts) {
      assert.ok(text === SENT || text === BOUGHT || !/0x|https?:|[<>=]/.test(text), text);
      for (const secret of [PAYER, RECIPIENT, ESCROW, MINT, ORDER, "synthetic-order-1"]) assert.ok(!text.includes(secret), text);
    }
  }
  assert.match(BRIDGE_ROUTE_CHOICE_NOTICE, /^Test network preview\. Nothing is approved, signed or sent here\. Bark adds no fee\./);
});

test("only a verified embed draws the preview, and a changed URL draws nothing", () => {
  // A 32-byte test placeholder, never a real credential.
  const policy = { secret: "route-view-test-secret-".padEnd(32, "x"), partners: { "token-page": { enabled: true, origins: [] } } };
  const signed = { partnerId: "token-page", mint: MINT, theme: "dark" as const, expiresAt: NOW + 60 };
  const url = { ...signed, signature: signEmbed(signed, policy.secret) };
  const draw = (request: unknown) => {
    const state = embedRenderState(verifyEmbed(request, policy, NOW));
    return state.state === "ready" ? view() : state;
  };
  assert.equal(preview(draw(url) as BridgeRouteChoiceEmbedView).headline, "Preferred route: Mayan Swift.");
  assert.deepEqual(draw({ ...url, theme: "light" }), { state: "unavailable", message: "Widget unavailable" });
});

test("the view takes the unchanged results of both quote clients without a cast", () => {
  const file = join(fileURLToPath(new URL("../../../../", import.meta.url)), "packages/embed/test/fit.ts");
  const source = `
    import type { MayanSwiftQuote, MayanSwiftResult } from "../../venues/src/mayan-swift-quote.js";
    import type { DeBridgeDlnQuote, DeBridgeDlnResult } from "../../quote/src/debridge-dln-quote.js";
    import type { BridgeRouteChoiceInput } from "../src/bridge-route-choice-embed.js";
    import type { DLN_QUOTE, MAYAN_QUOTE } from "./bridge-route-choice-embed.synthetic.test.js";
    declare const mayan: MayanSwiftResult, dln: DeBridgeDlnResult, fixtures: { mayan: typeof MAYAN_QUOTE; dln: typeof DLN_QUOTE };
    export const quotes: BridgeRouteChoiceInput["quotes"] = { "mayan-swift": { askedAt: 0, result: mayan }, "debridge-dln": { askedAt: 0, result: dln } };
    export const real: readonly [MayanSwiftQuote, DeBridgeDlnQuote] = [fixtures.mayan, fixtures.dln];
    export const wrong: number = fixtures.dln.fixedNativeFee;`;
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, types: ["node"], lib: ["lib.es2022.d.ts"],
  };
  const host = ts.createCompilerHost(options), { getSourceFile, fileExists } = host;
  host.fileExists = name => name === file || fileExists.call(host, name);
  host.getSourceFile = (name, ...rest) => name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest);
  const program = ts.createProgram([file], options, host);
  const errors = program.getSemanticDiagnostics(program.getSourceFile(file)).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n").split("\n")[0]);
  // The only error is the planted one. It proves that the check sees errors at all.
  assert.deepEqual(errors, ["Type 'string' is not assignable to type 'number'."]);
});
