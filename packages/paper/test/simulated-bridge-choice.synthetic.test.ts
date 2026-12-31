/** Bridge practice on paper: offers, choice, delivery, delay, refund and the practice balance.
 *
 * Everything is synthetic and offline. The quotes have the shape of the results of the two real quote clients,
 * which the last test checks against their source. Every time is passed in, so no test reads a clock or waits. */
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import {
  comparePaperBridges, exportPaperRecords, PAPER_BRIDGE_OUTCOMES, PAPER_BRIDGE_PROVIDERS, PAPER_BRIDGE_QUOTE_MAX_AGE_MS,
  PaperBridgeError, PaperLedgerError, PaperRecords, PaperRecordsError, ReferenceSimulator, referenceDisclosure,
  type PaperAccountId, type PaperBridgeAsset, type PaperBridgeChoice, type PaperBridgeOffer, type PaperBridgeOutcome,
  type PaperBridgeProvider, type PaperBridgeQuotes, type PaperBridgeRefusal, type PaperBridgeTransfer,
  type PaperBridgeTransferId,
} from "../src/index.js";

const SEED = 42;
/** The simulated delay that this seed selects. */
const DELAY = 142;
const NOW = 1_798_000_000_000;
const SECOND = 1_000;
/** Ten minutes after NOW, in Unix seconds. */
const DEADLINE = 1_798_000_600n;
const DEADLINE_MS = 1_798_000_600_000;

const evm = (byte: string): string => "0x" + byte.repeat(20);
const OWNER = evm("b2"), RECIPIENT = evm("d4");
const FROM: PaperBridgeAsset = { network: "eip155:84532", token: evm("a1"), decimals: 6 };
const TO: PaperBridgeAsset = { network: "eip155:97", token: evm("c3"), decimals: 6 };
const COIN: PaperBridgeAsset = { network: "eip155:84532", token: "native", decimals: 18 };

/** 2^53 + 1 units, which a JavaScript number would round. */
const AMOUNT = 9_007_199_254_740_993n;
const OPENING = 20_000_000_000_000_001n;
const COINS = 5_000_000_000_000_000n;
const NATIVE_FEE = 1_000_000_000_000_001n;
const MAYAN_LEAST = 8_989_184_856_231_509n, MAYAN_EXPECTED = 8_998_192_055_486_251n;
const CANCEL_FEE = 9_147n, REFUND_FEE = 711n;
// Four parts that add up to AMOUNT, worked out by hand.
const DLN_FEE = 3_602_879_701_896n, DLN_MARGIN = 3_601_438_550_016n, DLN_EXPENSES = 101n;
const DLN_OUT = 8_999_994_936_488_980n;

type Changes = Readonly<Record<string, unknown>>;
const mayanQuote = (changes: Changes = {}, trade: Changes = {}) => ({
  provider: "mayan-swift",
  trade: {
    sourceChain: "base", destinationChain: "bnb", sourceToken: FROM.token, sourceDecimals: 6,
    destinationToken: TO.token, destinationDecimals: 6, amount: AMOUNT, owner: OWNER, recipient: RECIPIENT,
    slippageBps: 50, minReceive: 1n, ...trade,
  },
  expectedReceive: MAYAN_EXPECTED, minReceive: MAYAN_LEAST, orderMinimum: MAYAN_LEAST, deadline: DEADLINE, auctionMode: 2,
  protocolBps: 3, cancelFee: CANCEL_FEE, refundFee: REFUND_FEE, barkFeeBps: 0, refundToken: null,
  recipientCheck: "not-reported", refundCheck: "not-verified-by-quote", signable: false, ...changes,
});
const dlnQuote = (changes: Changes = {}, recovery: Changes = {}) => ({
  srcChainId: 84532, srcChainTokenIn: FROM.token, srcChainTokenInAmount: `${AMOUNT}`, srcChainOrderAuthorityAddress: OWNER,
  dstChainId: 97, dstChainTokenOut: TO.token, dstChainTokenOutRecipient: RECIPIENT, dstChainTokenOutAmount: `${DLN_OUT}`,
  allowedTaker: null, barkFeeBps: 0, protocolFee: `${DLN_FEE}`, fixedNativeFee: `${NATIVE_FEE}`,
  solverMargin: `${DLN_MARGIN}`, operatingExpenses: `${DLN_EXPENSES}`,
  recovery: {
    escrow: evm("e5"), dstChainOrderAuthorityAddress: RECIPIENT, srcAllowedCancelBeneficiary: OWNER,
    srcChainTokenRefund: `${AMOUNT}`, srcChainNativeRefund: `${NATIVE_FEE}`, ...recovery,
  },
  ...changes,
});
const mayanAnswer = (quote: unknown = mayanQuote(), askedAtMs: unknown = NOW) => ({ askedAtMs, result: { ok: true, quote } });
const dlnAnswer = (quote: unknown = dlnQuote(), askedAtMs: unknown = NOW) => ({ askedAtMs, result: { status: "indicative", quote } });
const quotes = (mayan: unknown = mayanAnswer(), dln: unknown = dlnAnswer()): PaperBridgeQuotes =>
  ({ "mayan-swift": mayan, "debridge-dln": dln }) as PaperBridgeQuotes;

const NOBODY: PaperAccountId = "paper:account:synthetic";
/** The casts in this file stand for an untyped caller. */
const choice = (accountId: PaperAccountId, changes: Changes = {}): PaperBridgeChoice => ({
  mode: "paper", accountId, requestId: "first", provider: "mayan-swift", from: FROM, to: TO, sourceUnits: AMOUNT,
  quotes: quotes(), atMs: NOW, ...changes,
}) as PaperBridgeChoice;

function setup(opened: readonly (readonly [PaperBridgeAsset, bigint])[] = [[FROM, OPENING], [COIN, COINS]]) {
  const records = new PaperRecords(SEED);
  const { id } = records.createAccount("synthetic-owner", NOW - 60 * SECOND);
  for (const [asset, units] of opened) {
    records.openBridgeBalance({ mode: "paper", accountId: id, asset, units, atMs: NOW - 50 * SECOND });
  }
  return {
    records, id,
    start: (changes: Changes = {}) => records.startBridge(choice(id, changes)),
    /** Token to [units, unsettled units]. */
    held: () => Object.fromEntries(records.bridgeBalance(id).assets.map(({ asset, units, unsettledUnits }) =>
      [asset.network + " " + asset.token, [units, unsettledUnits]])),
  };
}
const at = ({ network, token }: PaperBridgeAsset): string => network + " " + token;

function refused(run: () => unknown, reason: PaperBridgeRefusal, label = ""): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PaperBridgeError, label + " " + String(error));
    assert.equal(error.name, "PaperBridgeError");
    assert.equal(error.reason, reason, label + ": " + error.message);
    return true;
  }, label);
}
const offersOf = (changes: Changes = {}): readonly PaperBridgeOffer[] => comparePaperBridges(SEED, choice(NOBODY, changes)).offers;
const statuses = (transfer: PaperBridgeTransfer): string[] => transfer.transitions.map(({ status }) => status);

// ---- Balance ----

test("a simulated delivery takes the exact input and pays the exact minimum, not the higher estimate", () => {
  const { records, id, start, held } = setup();
  const sent = start();
  assert.equal(sent.status, "in-transit");
  assert.deepEqual(held(), { [at(FROM)]: [OPENING - AMOUNT, AMOUNT], [at(COIN)]: [COINS, 0n] });

  const done = records.simulateBridge(id, sent.id, "completed", NOW + 30 * SECOND);
  assert.equal(done.status, "completed");
  assert.equal(done.knownStatus, "completed");
  assert.deepEqual(done.transitions.at(-1)?.movements, [{ kind: "delivered", asset: TO, units: MAYAN_LEAST }]);
  assert.ok(MAYAN_LEAST < done.terms.expectedReceive);
  assert.deepEqual(records.bridgeBalance(id), {
    mode: "paper", disclosure: referenceDisclosure(SEED), accountId: id,
    assets: [
      { asset: FROM, openingUnits: OPENING, units: 10_992_800_745_259_008n, unsettledUnits: 0n },
      { asset: COIN, openingUnits: COINS, units: COINS, unsettledUnits: 0n },
      { asset: TO, openingUnits: 0n, units: 8_989_184_856_231_509n, unsettledUnits: 0n },
    ],
  });
});

test("a simulated Mayan refund returns the input less both refund costs", () => {
  const { records, id, start, held } = setup();
  const { id: transfer } = start();
  const back = records.simulateBridge(id, transfer, "refunded", DEADLINE_MS + SECOND);
  assert.equal(back.status, "refunded");
  assert.deepEqual(held(), { [at(FROM)]: [19_999_999_999_990_143n, 0n], [at(COIN)]: [COINS, 0n] });
  assert.equal(OPENING - 19_999_999_999_990_143n, CANCEL_FEE + REFUND_FEE);
});

test("DLN takes its fixed fee from the native coin, keeps it on delivery and returns it on a refund", () => {
  for (const [outcome, from, coin, to] of [
    ["completed", OPENING - AMOUNT, COINS - NATIVE_FEE, DLN_OUT], ["refunded", OPENING, COINS, undefined],
  ] as const) {
    const { records, id, start, held } = setup();
    const { id: transfer } = start({ provider: "debridge-dln" });
    assert.deepEqual(held(), {
      [at(FROM)]: [OPENING - AMOUNT, AMOUNT], [at(COIN)]: [4_000_000_000_000_000n - 1n, NATIVE_FEE],
    });
    records.simulateBridge(id, transfer, outcome, NOW + SECOND);
    assert.deepEqual(held(), {
      [at(FROM)]: [from, 0n], [at(COIN)]: [coin, 0n], ...(to === undefined ? {} : { [at(TO)]: [to, 0n] }),
    }, outcome);
  }
});

test("a delay moves nothing and settles nothing, and a delivery can still follow", () => {
  const { records, id, start, held } = setup();
  const { id: transfer } = start();
  const before = held();
  const late = records.simulateBridge(id, transfer, "delayed", NOW + 5 * SECOND);
  assert.deepEqual([late.status, late.knownStatus, late.updatedAtMs], ["delayed", "delayed", NOW + 5 * SECOND]);
  assert.deepEqual(late.transitions.at(-1)?.movements, []);
  assert.deepEqual(held(), before);
  const done = records.simulateBridge(id, transfer, "completed", NOW + 9 * SECOND);
  assert.deepEqual(statuses(done), ["in-transit", "delayed", "completed"]);
  assert.deepEqual(held()[at(TO)], [MAYAN_LEAST, 0n]);
});

test("a transfer needs its whole amount and fee, and a refused one takes nothing", () => {
  const exact = setup([[FROM, AMOUNT], [COIN, NATIVE_FEE]]);
  exact.start({ provider: "debridge-dln" });
  assert.deepEqual(exact.held(), { [at(FROM)]: [0n, AMOUNT], [at(COIN)]: [0n, NATIVE_FEE] });
  // What is on its way cannot be spent a second time.
  refused(() => exact.start({ requestId: "second" }), "insufficient-paper-balance");
  exact.records.simulateBridge(exact.id, exact.records.bridgeTransfers(exact.id)[0]!.id, "refunded", NOW + SECOND);
  exact.start({ requestId: "third", quotes: quotes(mayanAnswer(undefined, NOW + SECOND)), atMs: NOW + SECOND });

  for (const opened of [
    [[FROM, AMOUNT - 1n], [COIN, NATIVE_FEE]], [[FROM, AMOUNT], [COIN, NATIVE_FEE - 1n]], [[FROM, AMOUNT]], [[COIN, COINS]], [],
  ] as const) {
    const { records, id, start, held } = setup(opened);
    const before = held();
    refused(() => start({ provider: "debridge-dln" }), "insufficient-paper-balance", `${opened.length} openings`);
    assert.deepEqual(held(), before);
    assert.deepEqual(records.bridgeTransfers(id), []);
  }
});

test("delivered units can be bridged back", () => {
  const { records, id, start, held } = setup();
  records.simulateBridge(id, start().id, "completed", NOW + SECOND);
  const mayan = mayanAnswer(mayanQuote({ expectedReceive: 900n, minReceive: 800n }, {
    sourceChain: "bnb", destinationChain: "base", sourceToken: TO.token, destinationToken: FROM.token, amount: MAYAN_LEAST,
  }), NOW + SECOND);
  const back = start({ requestId: "back", from: TO, to: FROM, sourceUnits: MAYAN_LEAST, quotes: quotes(mayan, null), atMs: NOW + SECOND });
  records.simulateBridge(id, back.id, "completed", NOW + 2 * SECOND);
  assert.deepEqual(held(), { [at(FROM)]: [OPENING - AMOUNT + 800n, 0n], [at(COIN)]: [COINS, 0n], [at(TO)]: [0n, 0n] });
});

test("an asset opens once, only on a test network, and never after a transfer has named it", () => {
  const { records, id, start } = setup();
  const open = (asset: unknown, changes: Changes = {}) => () => records.openBridgeBalance({
    mode: "paper", accountId: id, asset, units: 5n, atMs: NOW, ...changes,
  } as Parameters<PaperRecords["openBridgeBalance"]>[0]);
  refused(open(FROM), "already-opened");
  refused(open({ ...FROM, token: "0x" + "A1".repeat(20) }), "already-opened", "letter case");
  refused(open({ ...FROM, decimals: 18 }), "already-opened", "other decimals");
  start();
  refused(open(TO), "already-opened", "named by a transfer");
  for (const [label, asset, changes] of [
    ["mainnet", { network: "eip155:8453", token: evm("a1"), decimals: 6 }],
    ["Solana mainnet", { network: "solana:mainnet-beta", token: "native", decimals: 9 }],
    ["inherited name", { network: "toString", token: evm("a1"), decimals: 6 }],
    ["zero address", { ...TO, token: evm("00") }],
    ["Solana form on EVM", { ...TO, token: "S".repeat(44) }],
    ["coin with token decimals", { ...TO, token: "native", decimals: 6 }],
    ["fractional decimals", { ...TO, token: evm("99"), decimals: 6.5 }],
    ["zero units", { ...TO, token: evm("99") }, { units: 0n }],
    ["negative units", { ...TO, token: evm("99") }, { units: -1n }],
    ["number units", { ...TO, token: evm("99") }, { units: 5 }],
    ["above u64 on Solana", { network: "solana:devnet", token: "native", decimals: 9 }, { units: 2n ** 64n }],
    ["live mode", { ...TO, token: evm("99") }, { mode: "live" }],
    ["fractional time", { ...TO, token: evm("99") }, { atMs: NOW + 0.5 }],
    ["foreign id", { ...TO, token: evm("99") }, { accountId: "account" }],
  ] as readonly (readonly [string, unknown, Changes?])[]) refused(open(asset, changes), "invalid-input", label);
  open({ network: "solana:devnet", token: "native", decimals: 9 }, { units: 2n ** 64n - 1n })();
  open({ ...TO, token: evm("99") }, { units: 2n ** 256n - 1n })();
  assert.deepEqual(records.bridgeBalance(id).assets.slice(-2).map(({ units }) => units), [2n ** 64n - 1n, 2n ** 256n - 1n]);
});

// ---- Quotes ----

test("an expired or stale quote is refused at its exact limit without a record", () => {
  const edge = DEADLINE_MS - 10 * SECOND;
  for (const [provider, reason, askedAtMs, last] of [
    ["mayan-swift", "quote-expired", edge, DEADLINE_MS - 1],
    ["mayan-swift", "quote-stale", NOW, NOW + PAPER_BRIDGE_QUOTE_MAX_AGE_MS - 1],
    ["debridge-dln", "quote-stale", NOW, NOW + PAPER_BRIDGE_QUOTE_MAX_AGE_MS - 1],
  ] as const) {
    const { records, id, start, held } = setup();
    const before = held(), both = quotes(mayanAnswer(undefined, askedAtMs), dlnAnswer(undefined, askedAtMs));
    for (const atMs of [last + 1, last + 2, last + 3_600 * SECOND]) {
      const expected = provider === "mayan-swift" && atMs >= DEADLINE_MS ? "quote-expired" : reason;
      refused(() => start({ provider, quotes: both, atMs }), expected, `${provider} at ${atMs}`);
    }
    assert.deepEqual(records.bridgeTransfers(id), []);
    assert.deepEqual(held(), before);
    assert.equal(start({ provider, quotes: both, atMs: last }).status, "in-transit");
  }
  assert.equal(PAPER_BRIDGE_QUOTE_MAX_AGE_MS, 30_000);
});

test("every unusable answer keeps its own label, shows no figure as zero and starts no transfer", () => {
  const cases: readonly (readonly [string, PaperBridgeProvider, unknown, string, string, (string | null)?])[] = [
    ["not asked", "mayan-swift", null, "unknown", "no-answer"],
    ["left out", "debridge-dln", undefined, "unknown", "no-answer"],
    ["not an object", "mayan-swift", "busy", "unknown", "malformed"],
    ["no time", "mayan-swift", { result: mayanAnswer().result }, "unknown", "malformed"],
    ["no result", "debridge-dln", { askedAtMs: NOW }, "unknown", "malformed"],
    ["too deep", "mayan-swift", mayanAnswer(mayanQuote({ extra: { more: { most: {} } } })), "unknown", "malformed"],
    ["dated later", "mayan-swift", mayanAnswer(undefined, NOW + 1), "unknown", "asked-later"],
    ["dated later", "debridge-dln", dlnAnswer(undefined, NOW + 1), "unknown", "asked-later"],
    ["busy", "mayan-swift", { askedAtMs: NOW, result: { ok: false, reason: "busy", field: "status" } }, "unavailable", "refused", "busy"],
    ["timeout", "debridge-dln", { askedAtMs: NOW, result: { status: "unavailable", reason: "timeout" } }, "unavailable", "refused", "timeout"],
    ["free text", "mayan-swift", { askedAtMs: NOW, result: { ok: false, reason: "<b>Send again</b>" } }, "unavailable", "refused", null],
    ["other result word", "debridge-dln", { askedAtMs: NOW, result: { status: "live", quote: dlnQuote() } }, "unknown", "malformed"],
    ["expired", "mayan-swift", mayanAnswer(mayanQuote({ deadline: BigInt(NOW / SECOND) })), "expired", "deadline-reached"],
    ["too old", "mayan-swift", mayanAnswer(undefined, NOW - 30 * SECOND), "stale", "too-old"],
    ["too old", "debridge-dln", dlnAnswer(undefined, NOW - 30 * SECOND), "stale", "too-old"],
    ["Bark fee", "mayan-swift", mayanAnswer(mayanQuote({ barkFeeBps: 1 })), "unavailable", "bark-fee"],
    ["Bark fee", "debridge-dln", dlnAnswer(dlnQuote({ barkFeeBps: undefined })), "unavailable", "bark-fee"],
    ["no refund cost", "mayan-swift", mayanAnswer(mayanQuote({ refundFee: null })), "partial", "not-reported"],
    ["no cancel cost", "mayan-swift", mayanAnswer(mayanQuote({ cancelFee: null, protocolBps: null })), "partial", "not-reported"],
  ];
  for (const [label, provider, answer, status, reason, detail = null] of cases) {
    const both = provider === "mayan-swift" ? quotes(answer) : quotes(mayanAnswer(), answer);
    if (answer === undefined) delete (both as unknown as Record<string, unknown>)[provider];
    const offer = offersOf({ quotes: both }).find(row => row.provider === provider)!;
    assert.deepEqual([offer.status, offer.reason, offer.detail, offer.choosable], [status, reason, detail, false], label);
    assert.equal(offer.terms === null, status === "unknown" || status === "unavailable", label);
    // The other provider's offer does not suffer from it.
    assert.equal(offersOf({ quotes: both }).find(row => row.provider !== provider)?.status, "quoted", label);
    const { records, id, start, held } = setup();
    const before = held();
    refused(() => start({ provider, quotes: both }), `quote-${status}` as PaperBridgeRefusal, label);
    assert.deepEqual([held(), records.bridgeTransfers(id)], [before, []], label);
  }
});

test("a quote for another transfer is never offered for this one", () => {
  const strangers: readonly (readonly [string, PaperBridgeProvider, unknown])[] = [
    ...Object.entries({
      sourceChain: "solana", destinationChain: "base", sourceToken: evm("77"), destinationToken: evm("77"),
      sourceDecimals: 18, destinationDecimals: 18, amount: AMOUNT + 1n,
    }).map(([name, value]) => [name, "mayan-swift", mayanAnswer(mayanQuote({}, { [name]: value }))] as const),
    ...Object.entries({
      srcChainId: 97, dstChainId: 84532, srcChainTokenIn: evm("77"), dstChainTokenOut: evm("77"),
      srcChainTokenInAmount: `${AMOUNT - 1n}`,
    }).map(([name, value]) => [name, "debridge-dln", dlnAnswer(dlnQuote({ [name]: value }))] as const),
  ];
  for (const [label, provider, answer] of strangers) {
    const offers = offersOf({ quotes: provider === "mayan-swift" ? quotes(answer) : quotes(null, answer) });
    const { status, reason, terms } = offers.find(row => row.provider === provider)!;
    assert.deepEqual([status, reason, terms], ["unavailable", "not-as-asked", null], label);
  }
  // DLN quotes only equal decimals, and says nothing about them.
  assert.equal(offersOf({ to: { ...TO, decimals: 18 } })[1]!.reason, "not-as-asked");
  // On a network without DLN, a quote without a chain id must fail too.
  const sepolia = { ...FROM, network: "eip155:11155111" };
  assert.equal(offersOf({ from: sepolia })[1]!.reason, "not-as-asked");
  assert.equal(offersOf({ from: sepolia, quotes: quotes(null, dlnAnswer(dlnQuote({ srcChainId: null }))) })[1]!.reason, "malformed");
});

test("a quote whose figures cannot be true is unknown", () => {
  const above = 2n ** 256n;
  for (const [name, value] of [
    ["provider", "wormhole"], ["trade", null], ["minReceive", 0n], ["minReceive", MAYAN_EXPECTED + 1n], ["minReceive", 5],
    ["minReceive", null], ["expectedReceive", above], ["expectedReceive", undefined], ["deadline", 0n], ["deadline", 1_798_000_600],
    ["deadline", 253_402_300_800n], ["protocolBps", -1], ["protocolBps", 10_001], ["protocolBps", 0.5], ["protocolBps", undefined],
    ["cancelFee", -1n], ["cancelFee", undefined], ["refundFee", AMOUNT - CANCEL_FEE], ["refundFee", AMOUNT + 1n],
  ] as const) {
    assert.equal(offersOf({ quotes: quotes(mayanAnswer(mayanQuote({ [name]: value }))) })[0]!.reason, "malformed", `${name} ${value}`);
  }
  const one = (value: bigint): string => `${value + 1n}`;
  for (const [label, quote] of [
    ["fee too high by 1", dlnQuote({ protocolFee: one(DLN_FEE) })], ["margin too high by 1", dlnQuote({ solverMargin: one(DLN_MARGIN) })],
    ["expenses too high by 1", dlnQuote({ operatingExpenses: one(DLN_EXPENSES) })],
    ["output too high by 1", dlnQuote({ dstChainTokenOutAmount: one(DLN_OUT) })],
    ["leading zero", dlnQuote({ fixedNativeFee: "01" })], ["hex", dlnQuote({ fixedNativeFee: "0x10" })],
    ["exponent", dlnQuote({ fixedNativeFee: "1e3" })], ["bigint", dlnQuote({ fixedNativeFee: 5n })],
    ["no fixed fee", dlnQuote({ fixedNativeFee: undefined })], ["no recovery", dlnQuote({ recovery: null })],
    ["refund above input", dlnQuote({}, { srcChainTokenRefund: one(AMOUNT) })],
    ["native refund above fee", dlnQuote({}, { srcChainNativeRefund: one(NATIVE_FEE) })],
    ["no refund", dlnQuote({}, { srcChainTokenRefund: undefined })],
  ] as const) assert.equal(offersOf({ quotes: quotes(null, dlnAnswer(quote)) })[1]!.reason, "malformed", label);
});

test("a partial quote keeps its label through a delivery, and a missing fee never turns into zero", () => {
  const { records, id, start } = setup();
  const sent = start({ quotes: quotes(mayanAnswer(mayanQuote({ protocolBps: null }))) });
  const done = records.simulateBridge(id, sent.id, "completed", NOW + SECOND);
  for (const { offer } of [sent, done]) {
    assert.deepEqual([offer.status, offer.reason, offer.missing, offer.choosable], ["partial", "not-reported", ["protocol-fee"], true]);
    assert.equal(offer.terms?.costs.protocolBps, null);
  }
  // Two unreported costs: the refund is unknown, not the full amount.
  const [offer] = offersOf({ quotes: quotes(mayanAnswer(mayanQuote({ cancelFee: null, protocolBps: null }))) });
  assert.deepEqual([offer!.missing, offer!.terms?.refund.units], [["protocol-fee", "refund-cost"], null]);
  // A cost that is reported as 0 is known.
  const [free] = offersOf({ quotes: quotes(mayanAnswer(mayanQuote({ cancelFee: 0n, refundFee: 0n, protocolBps: 0 }))) });
  assert.deepEqual([free!.status, free!.missing, free!.terms?.refund.units], ["quoted", [], AMOUNT]);
});

test("the comparison shows both offers with exact terms, and the record says what the choice was worth", () => {
  const { records, id, start } = setup();
  const compared = records.compareBridges(choice(id));
  assert.deepEqual(compared, comparePaperBridges(SEED, choice(id)));
  assert.deepEqual([compared.comparedAtMs, compared.sourceUnits, compared.barkFeeBps], [NOW, AMOUNT, 0]);
  assert.deepEqual(records.bridgeTransfers(id), []);
  const plain = { status: "quoted", reason: null, detail: null, missing: [], choosable: true, askedAtMs: NOW, barkFeeBps: 0 };
  assert.deepEqual(compared.offers, [
    { provider: "mayan-swift", ...plain, terms: {
      expectedReceive: MAYAN_EXPECTED, minReceive: MAYAN_LEAST, deadline: DEADLINE,
      costs: { protocolFee: null, protocolBps: 3, nativeFee: null, solverMargin: null, operatingExpenses: null, networkFee: null },
      refund: { units: AMOUNT - CANCEL_FEE - REFUND_FEE, nativeUnits: null, opens: "after-deadline" },
    } },
    { provider: "debridge-dln", ...plain, terms: {
      expectedReceive: DLN_OUT, minReceive: DLN_OUT, deadline: null,
      costs: { protocolFee: DLN_FEE, protocolBps: null, nativeFee: NATIVE_FEE, solverMargin: DLN_MARGIN,
        operatingExpenses: DLN_EXPENSES, networkFee: null },
      refund: { units: AMOUNT, nativeUnits: NATIVE_FEE, opens: "any-time" },
    } },
  ]);

  const mayan = start();
  assert.deepEqual([mayan.offer, mayan.alternative], compared.offers);
  assert.equal(mayan.minReceiveDifference, MAYAN_LEAST - DLN_OUT);
  const dln = setup().start({ provider: "debridge-dln" });
  assert.deepEqual([dln.alternative, dln.offer], compared.offers);
  assert.equal(dln.minReceiveDifference, DLN_OUT - MAYAN_LEAST);
  // Without a second offer the difference is unknown, not 0.
  for (const other of [null, dlnAnswer(undefined, NOW - 30 * SECOND)]) {
    assert.equal(setup().start({ quotes: quotes(mayanAnswer(), other) }).minReceiveDifference, null);
  }
});

test("a Solana route works with Mayan, where letter case counts", () => {
  const mint = "So" + "x".repeat(41), from = { network: "solana:devnet", token: mint, decimals: 6 } as const;
  const trade = { sourceChain: "solana", sourceToken: mint };
  const { records, id, start, held } = setup([[from, AMOUNT]]);
  const other = mayanAnswer(mayanQuote({}, { ...trade, sourceToken: mint.replace("So", "SX") }));
  refused(() => start({ from, quotes: quotes(other) }), "quote-unavailable");
  const sent = start({ from, quotes: quotes(mayanAnswer(mayanQuote({}, trade))) });
  assert.deepEqual([sent.alternative.status, sent.alternative.reason], ["unavailable", "not-as-asked"]);
  records.simulateBridge(id, sent.id, "completed", NOW + SECOND);
  assert.deepEqual(held(), { [at(from)]: [0n, 0n], [at(TO)]: [MAYAN_LEAST, 0n] });
});

// ---- Replays ----

test("replaying the same transfer takes and pays once, also after its quote has expired", () => {
  const { records, id, start, held } = setup();
  const sent = start(), after = held();
  for (const atMs of [NOW, NOW + 60 * SECOND, DEADLINE_MS + SECOND, NOW - SECOND]) assert.deepEqual(start({ atMs }), sent);
  // Other letters for the same EVM address are the same choice.
  assert.deepEqual(start({ from: { ...FROM, token: "0x" + "A1".repeat(20) } }), sent);
  assert.deepEqual(held(), after);

  const done = records.simulateBridge(id, sent.id, "completed", NOW + SECOND), paid = held();
  assert.deepEqual(records.simulateBridge(id, sent.id, "completed", NOW + SECOND), done);
  assert.deepEqual(start(), done);
  assert.deepEqual(held(), paid);
  assert.deepEqual(records.bridgeTransfers(id), [done]);
});

test("a request id never carries a second, different choice", () => {
  const { records, id, start, held } = setup();
  const sent = start(), after = held();
  for (const [label, changes] of [
    ["provider", { provider: "debridge-dln" }], ["units", { sourceUnits: AMOUNT - 1n }], ["token", { to: { ...TO, token: evm("99") } }],
    ["better quote", { quotes: quotes(mayanAnswer(mayanQuote({ minReceive: MAYAN_LEAST + 1n }))) }],
    ["other time of asking", { quotes: quotes(mayanAnswer(undefined, NOW - 1)) }],
    ["other alternative", { quotes: quotes(mayanAnswer(), null) }],
  ] as readonly (readonly [string, Changes])[]) refused(() => start(changes), "request-id-reused", label);
  assert.deepEqual([records.bridgeTransfers(id), held()], [[sent], after]);
  assert.notEqual(start({ requestId: "second" }).id, sent.id);
  // Another account has its own request ids.
  const { id: neighbour } = records.createAccount("synthetic-neighbour", NOW);
  refused(() => records.startBridge(choice(neighbour)), "insufficient-paper-balance");
  refused(() => records.simulateBridge(neighbour, sent.id, "completed", NOW + SECOND), "unknown-transfer");
});

test("an ended transfer never changes, and a repeated older outcome moves nothing back", () => {
  for (const [end, atMs] of [["completed", NOW + 3 * SECOND], ["refunded", DEADLINE_MS + SECOND]] as const) {
    const { records, id, start, held } = setup();
    const { id: transfer } = start();
    records.simulateBridge(id, transfer, "delayed", NOW + SECOND);
    const unknown = records.simulateBridge(id, transfer, "unknown", NOW + 2 * SECOND);
    assert.deepEqual(records.simulateBridge(id, transfer, "delayed", NOW + SECOND), unknown);
    refused(() => records.simulateBridge(id, transfer, "delayed", NOW + 2 * SECOND - 1), "invalid-input", "older");
    const done = records.simulateBridge(id, transfer, end, atMs), paid = held();
    for (const outcome of PAPER_BRIDGE_OUTCOMES) {
      refused(() => records.simulateBridge(id, transfer, outcome, atMs + SECOND), "transfer-settled", `${end} then ${outcome}`);
    }
    assert.deepEqual(records.simulateBridge(id, transfer, "delayed", NOW + SECOND), done);
    assert.deepEqual([records.bridgeTransfers(id), held()], [[done], paid]);
  }
});

// ---- Outcomes ----

test("an unknown, stale or partial reading keeps that label and moves and settles nothing", () => {
  for (const outcome of ["unknown", "stale", "partial"] as const) {
    const { records, id, start, held } = setup();
    const { id: transfer } = start();
    const before = held();
    const read = records.simulateBridge(id, transfer, outcome, NOW);
    assert.equal(read.status, outcome);
    assert.equal(read.knownStatus, "in-transit");
    assert.match(read.message, /^Simulated\. .*Outcome unknown\. Don't retry\.$/);
    assert.deepEqual(read.transitions.at(-1)?.movements, []);
    assert.deepEqual(held(), before);
    assert.equal(before[at(FROM)]![1], AMOUNT);
    assert.equal(before[at(TO)], undefined);

    records.simulateBridge(id, transfer, "delayed", NOW + SECOND);
    assert.equal(records.simulateBridge(id, transfer, outcome, NOW + 2 * SECOND).knownStatus, "delayed");
    const done = records.simulateBridge(id, transfer, "completed", NOW + 3 * SECOND);
    assert.deepEqual(statuses(done), ["in-transit", outcome, "delayed", outcome, "completed"]);
    assert.deepEqual(held()[at(TO)], [MAYAN_LEAST, 0n]);
  }
});

test("the simulated delay and the deadline hold to the millisecond", () => {
  assert.equal(referenceDisclosure(SEED).latencyModel.delayMs, DELAY);
  const over = DEADLINE_MS + SECOND;
  for (const [provider, outcome, atMs, expected] of [
    ["mayan-swift", "completed", NOW + DELAY - 1, "too-early"], ["mayan-swift", "completed", NOW + DELAY, null],
    ["mayan-swift", "delayed", NOW + DELAY - 1, "too-early"], ["mayan-swift", "delayed", NOW + DELAY, null],
    // The deadline is a whole second that still counts.
    ["mayan-swift", "completed", over - 1, null], ["mayan-swift", "completed", over, "deadline-passed"],
    ["mayan-swift", "refunded", over - 1, "refund-not-open"], ["mayan-swift", "refunded", over, null],
    ["mayan-swift", "delayed", over, null],
    ["debridge-dln", "refunded", NOW + DELAY - 1, "too-early"], ["debridge-dln", "refunded", NOW + DELAY, null],
    ["debridge-dln", "completed", over + 3_600 * SECOND, null],
  ] as const) {
    const { records, id, start, held } = setup();
    const sent = start({ provider }), before = held(), label = `${provider} ${outcome} at ${atMs}`;
    const run = (): PaperBridgeTransfer => records.simulateBridge(id, sent.id, outcome, atMs);
    if (expected === null) assert.equal(run().status, outcome, label);
    else {
      refused(run, expected, label);
      assert.deepEqual([records.bridgeTransfers(id), held()], [[sent], before], label);
    }
  }
});

test("bad outcomes, ids and accounts are refused without a trace", () => {
  const { records, id, start } = setup();
  const sent = start();
  const act = (transfer: unknown, outcome: unknown, atMs: unknown, account: unknown = id) => () =>
    records.simulateBridge(account as PaperAccountId, transfer as PaperBridgeTransferId, outcome as PaperBridgeOutcome, atMs as number);
  for (const outcome of ["closed", "live", "", null, undefined, ["completed"]]) {
    refused(act(sent.id, outcome, NOW + SECOND), "invalid-input", String(outcome));
  }
  for (const atMs of [NOW - 1, NaN, Infinity, NOW + SECOND + 0.5, "5", undefined]) {
    refused(act(sent.id, "completed", atMs), "invalid-input", String(atMs));
  }
  for (const transfer of ["paper:bridge-transfer:none", "", undefined, sent.requestId]) {
    refused(act(transfer, "completed", NOW + SECOND), "unknown-transfer", String(transfer));
  }
  for (const run of [
    act(sent.id, "completed", NOW + SECOND, NOBODY), () => records.bridgeTransfers(NOBODY), () => records.bridgeBalance(NOBODY),
    () => records.compareBridges(choice(NOBODY)), () => records.startBridge(choice(NOBODY)),
  ]) assert.throws(run, (error: unknown) => error instanceof PaperLedgerError && error.code === "unknown-account");
  assert.deepEqual(records.bridgeTransfers(id), [sent]);
  // The simulator accepts only transfers with its own disclosure.
  assert.throws(() => new ReferenceSimulator(SEED + 1).simulateBridge(sent, "completed", NOW + SECOND), TypeError);
});

// ---- Input ----

test("malformed requests are refused and name the field, never its value", () => {
  const { records, id, start } = setup();
  for (const [name, value] of [
    ["mode", "live"], ["mode", undefined], ["accountId", "x"], ["from", null], ["from", { ...FROM, network: "eip155:8453" }],
    ["from", COIN], ["to", { ...TO, network: "eip155:1" }], ["to", { ...TO, token: "native", decimals: 18 }], ["to", { ...FROM, token: evm("99") }],
    ["sourceUnits", 0n], ["sourceUnits", -1n], ["sourceUnits", 5], ["sourceUnits", "5"], ["sourceUnits", 2n ** 256n], ["quotes", null],
    ["atMs", -1], ["atMs", 1.5], ["atMs", undefined], ["requestId", ""], ["requestId", " a"], ["requestId", "x".repeat(129)],
    ["requestId", 7], ["provider", "wormhole"], ["provider", undefined],
  ] as const) {
    const run = (): unknown => start({ [name]: value });
    refused(run, "invalid-input", `${name} ${String(value)}`);
    assert.throws(run, { message: "Invalid paper bridge input: " + name });
  }
  refused(() => records.startBridge(null as never), "invalid-input");
  refused(() => records.compareBridges(undefined as never), "invalid-input");
  assert.deepEqual(records.bridgeTransfers(id), []);
});

test("no accessor runs, nothing inherited counts, and later changes do not reach a record", () => {
  const { records, id, start } = setup();
  let runs = 0;
  const trap = (target: object, name: string): object =>
    Object.defineProperty(target, name, { enumerable: true, get: () => { runs += 1; return undefined; } });
  refused(() => records.startBridge(trap(choice(id), "sourceUnits") as PaperBridgeChoice), "invalid-input");
  refused(() => records.startBridge(Object.create(choice(id)) as PaperBridgeChoice), "invalid-input");
  refused(() => start({ quotes: quotes(mayanAnswer(trap(mayanQuote(), "minReceive"))) }), "quote-unknown");
  refused(() => start({ quotes: quotes(mayanAnswer(Object.create(mayanQuote()))) }), "quote-unknown");
  refused(() => start({ quotes: quotes(new Proxy({}, { ownKeys: () => { throw new Error("private"); } })) }), "quote-unknown");
  assert.equal(runs, 0);

  const quote = mayanQuote(), from = { ...FROM }, sent = start({ from, quotes: quotes(mayanAnswer(quote)) });
  quote.minReceive = 5n;
  quote.trade.amount = 5n;
  (from as { token: string }).token = evm("77");
  assert.deepEqual(records.bridgeTransfers(id), [sent]);
  assert.equal(sent.terms.minReceive, MAYAN_LEAST);
  const done = records.simulateBridge(id, sent.id, "completed", NOW + SECOND);
  const frozen = (value: unknown, path: string): void => {
    if (typeof value !== "object" || value === null) return;
    assert.ok(Object.isFrozen(value), path);
    for (const [name, inner] of Object.entries(value)) frozen(inner, path + "." + name);
  };
  frozen(done, "transfer");
  frozen(records.compareBridges(choice(id)), "comparison");
  (records.bridgeBalance(id).assets as unknown[]).length = 0;
  (records.bridgeTransfers(id) as unknown[]).length = 0;
  assert.equal(records.bridgeBalance(id).assets.length, 3);
  assert.deepEqual(records.bridgeTransfers(id), [done]);
});

test("one token keeps one number of decimals", () => {
  const { start } = setup();
  const wide = { ...TO, decimals: 8 }, other = mayanAnswer(mayanQuote({}, { destinationDecimals: 8 }));
  start();
  refused(() => start({ requestId: "wide", to: wide, quotes: quotes(other) }), "asset-mismatch");
  refused(() => start({
    requestId: "source", from: { ...FROM, decimals: 8 }, quotes: quotes(mayanAnswer(mayanQuote({}, { sourceDecimals: 8 }))),
  }), "asset-mismatch");
});

// ---- The rest of the paper account ----

test("every record is labelled simulated with a Bark fee of 0, and holds no wallet address", () => {
  const { records, id, start } = setup();
  const { id: transfer } = start();
  records.simulateBridge(id, transfer, "delayed", NOW + SECOND);
  const done = records.simulateBridge(id, transfer, "completed", NOW + 2 * SECOND);
  const disclosure = referenceDisclosure(SEED);
  assert.equal(disclosure.simulated, true);
  for (const part of [records.compareBridges(choice(id)), done, ...done.transitions, records.bridgeBalance(id)]) {
    assert.deepEqual([part.mode, part.disclosure], ["paper", disclosure]);
  }
  for (const part of [records.compareBridges(choice(id)), ...offersOf(), done, done.offer, done.alternative]) assert.equal(part.barkFeeBps, 0);
  const second = start({ requestId: "second", atMs: NOW + 2 * SECOND });
  for (const { message } of [done, second]) assert.match(message, /^Simulated\. /);
  const text = JSON.stringify([records.bridgeTransfers(id), records.bridgeBalance(id), records.compareBridges(choice(id))],
    (_name, value: unknown) => typeof value === "bigint" ? `${value}` : value);
  assert.ok(text.includes(FROM.token));
  for (const wallet of [OWNER, RECIPIENT, evm("e5")]) assert.ok(!text.includes(wallet), wallet);
});

test("a bridge transfer never enters the trades, the cash, the export or the clock of the orders", () => {
  const { records, id, start } = setup();
  const before = [records.snapshot(id), records.allRecords(id), exportPaperRecords(records, id, "json").content];
  const { id: transfer } = start();
  records.simulateBridge(id, transfer, "completed", NOW + 60 * SECOND);
  assert.deepEqual([records.snapshot(id), records.allRecords(id), exportPaperRecords(records, id, "json").content], before);
  // An order dated before the last bridge event can still open and fill.
  const order = records.createOrder({
    mode: "paper", simulator: "reference-naive", accountId: id, kind: "market", side: "buy", baseAssetId: "synthetic-base",
    baseUnits: 7n, quoteRequestId: "synthetic-quote", createdAtMs: NOW, limitQuoteUnits: null,
  });
  const filled = records.simulate(id, order.id, { status: "observed", value: {
    mode: "paper", accountId: id, orderId: order.id, requestId: order.quoteRequestId, baseAssetId: order.baseAssetId,
    side: "buy", baseUnits: 7n, allInQuoteUnits: 5n, quotedAtMs: NOW,
  } });
  assert.equal(filled.status, "filled");
  assert.equal(records.snapshot(id).balance.quoteUnits, 999_995n);
});

test("bridge events of one account keep their order", () => {
  const { records, id, start } = setup();
  const late = quotes(mayanAnswer(undefined, NOW + 5 * SECOND));
  const { id: first } = start();
  start({ requestId: "second", quotes: late, atMs: NOW + 5 * SECOND });
  refused(() => records.simulateBridge(id, first, "completed", NOW + 4 * SECOND), "invalid-input");
  refused(() => start({ requestId: "third", atMs: NOW + 4 * SECOND }), "invalid-input");
  assert.equal(records.simulateBridge(id, first, "completed", NOW + 5 * SECOND).status, "completed");
  assert.deepEqual(records.bridgeTransfers(id).map(row => row.requestId), ["second", "first"]);
  const fresh = new PaperRecords(SEED), account = fresh.createAccount("synthetic-late", NOW + 1);
  refused(() => fresh.openBridgeBalance({ mode: "paper", accountId: account.id, asset: FROM, units: 5n, atMs: NOW }), "invalid-input");
});

test("a reset closes open transfers as unknown and leaves ended ones as they were", () => {
  const { records, id, start, held } = setup();
  const ended = records.simulateBridge(id, start().id, "completed", NOW + SECOND);
  const { id: open } = start({ requestId: "open", provider: "debridge-dln", atMs: NOW + 2 * SECOND });
  records.simulateBridge(id, open, "delayed", NOW + 4 * SECOND);
  assert.throws(() => records.reset(id, NOW + 3 * SECOND),
    (error: unknown) => error instanceof PaperRecordsError && error.code === "invalid-input");
  assert.equal(records.snapshot(id).status, "active");

  const before = held(), { account } = records.reset(id, NOW + 5 * SECOND);
  const [closed, kept] = records.bridgeTransfers(id);
  assert.deepEqual(kept, ended);
  assert.deepEqual([closed!.status, closed!.knownStatus, closed!.updatedAtMs], ["closed", "delayed", NOW + 5 * SECOND]);
  assert.deepEqual(closed!.transitions.at(-1)?.movements, []);
  assert.match(closed!.message, /Its outcome stays unknown\.$/);
  // The units did not come back, and they do not count as spent.
  assert.deepEqual(held(), before);
  assert.deepEqual(before[at(FROM)], [OPENING - 2n * AMOUNT, AMOUNT]);
  for (const run of [
    () => records.simulateBridge(id, open, "completed", NOW + 6 * SECOND), () => start(), () => records.compareBridges(choice(id)),
    () => records.openBridgeBalance({ mode: "paper", accountId: id, asset: { ...TO, token: evm("99") }, units: 5n, atMs: NOW + 6 * SECOND }),
  ]) assert.throws(run, (error: unknown) => error instanceof PaperLedgerError && error.code === "retired-account");
  assert.deepEqual([records.bridgeTransfers(account.id), records.bridgeBalance(account.id).assets], [[], []]);
});

// ---- Any sequence ----

test("any sequence of choices and outcomes agrees with an independent count of the units", () => {
  const reached: Record<string, number> = {};
  const step = fc.record({
    act: fc.constantFrom("start", "start", ...PAPER_BRIDGE_OUTCOMES, "replay" as const),
    provider: fc.constantFrom(...PAPER_BRIDGE_PROVIDERS), pick: fc.nat(5), wait: fc.constantFrom(0, 1, 200, 5_000, 700_000),
    units: fc.bigInt({ min: 1_000n, max: 9_000n }),
  });
  fc.assert(fc.property(fc.array(step, { minLength: 5, maxLength: 30 }), steps => {
    const { records, id, held } = setup([[FROM, 20_000n], [COIN, 50n]]);
    const model = { from: 20_000n, coin: 50n, to: 0n };
    const open: { from: bigint; coin: bigint; to: bigint; back: bigint; id: PaperBridgeTransferId; ends: number }[] = [];
    const started: { input: PaperBridgeChoice; id: PaperBridgeTransferId }[] = [];
    let now = NOW;
    for (const [index, { act, provider, pick, wait, units }] of steps.entries()) {
      now += wait;
      if (act === "replay") {
        const { input, id: earlier } = started[pick % Math.max(1, started.length)] ?? {};
        if (input !== undefined) assert.equal(records.startBridge({ ...input, atMs: now }).id, earlier);
      } else if (act === "start") {
        const ends = Math.floor(now / 1_000) + 600, coin = provider === "debridge-dln" ? 7n : 0n;
        const input = choice(id, { requestId: `request-${index}`, provider, sourceUnits: units, atMs: now, quotes: quotes(
          mayanAnswer(mayanQuote({ expectedReceive: units, minReceive: units - 30n, deadline: BigInt(ends), cancelFee: 3n, refundFee: 2n },
            { amount: units }), now),
          dlnAnswer(dlnQuote({ srcChainTokenInAmount: `${units}`, protocolFee: "4", solverMargin: "5", operatingExpenses: "6",
            dstChainTokenOutAmount: `${units - 15n}`, fixedNativeFee: "7" },
          { srcChainTokenRefund: `${units}`, srcChainNativeRefund: "7" }), now)) });
        const run = (): PaperBridgeTransfer => records.startBridge(input);
        if (model.from < units || model.coin < coin) refused(run, "insufficient-paper-balance");
        else {
          const { id: transfer } = run();
          started.push({ input, id: transfer });
          open.push({ id: transfer, from: units, coin, to: units - (coin === 0n ? 30n : 15n), back: units - (coin === 0n ? 5n : 0n),
            ends: coin === 0n ? (ends + 1) * 1_000 : Infinity });
          model.from -= units;
          model.coin -= coin;
        }
      } else if (open.length > 0) {
        const at = pick % open.length, row = open[at]!, since = now - records.bridgeTransfers(id).find(t => t.id === row.id)!.startedAtMs;
        const loose = act === "unknown" || act === "stale" || act === "partial";
        const possible = loose || (since >= DELAY && (act === "delayed" || (act === "completed" ? now < row.ends
          : row.ends === Infinity || now >= row.ends)));
        try {
          records.simulateBridge(id, row.id, act, now);
          assert.ok(possible, act);
          reached[act] = (reached[act] ?? 0) + 1;
        } catch (error) {
          assert.ok(error instanceof PaperBridgeError, String(error));
          assert.ok(!possible, act + " " + error.reason);
          continue;
        }
        if (act !== "completed" && act !== "refunded") continue;
        open.splice(at, 1);
        if (act === "completed") model.to += row.to;
        else {
          model.from += row.back;
          model.coin += row.coin;
        }
      }
      const total = (name: "from" | "coin"): bigint => open.reduce((sum, row) => sum + row[name], 0n);
      assert.deepEqual({ [at(TO)]: [0n, 0n], ...held() }, {
        [at(FROM)]: [model.from, total("from")], [at(COIN)]: [model.coin, total("coin")], [at(TO)]: [model.to, 0n],
      });
    }
  }), { numRuns: 300, seed: 20_261_230 });
  for (const outcome of PAPER_BRIDGE_OUTCOMES) assert.ok((reached[outcome] ?? 0) >= 30, `${outcome}: ${reached[outcome]}`);
});

// ---- Types ----

test("the results of the real quote clients fit without a cast", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const file = join(root, "packages/paper/test/fit.ts");
  const source = `
    import type { MayanSwiftResult } from "../../venues/src/mayan-swift-quote.js";
    import type { DeBridgeDlnResult } from "../../quote/src/debridge-dln-quote.js";
    import type { PaperBridgeQuotes } from "../src/simulated-bridge-choice.js";
    declare const mayan: MayanSwiftResult, dln: DeBridgeDlnResult;
    export const quotes: PaperBridgeQuotes = {
      "mayan-swift": { askedAtMs: 1, result: mayan }, "debridge-dln": { askedAtMs: 1, result: dln },
    };
    export const wrong: PaperBridgeQuotes["mayan-swift"] = 5;`;
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, types: ["node"], lib: ["lib.es2022.d.ts"],
    baseUrl: root, paths: { "@bark/*": ["packages/*/src/index.ts"] },
  };
  const host = ts.createCompilerHost(options), { getSourceFile, fileExists } = host;
  host.fileExists = name => name === file || fileExists.call(host, name);
  host.getSourceFile = (name, ...rest) =>
    name === file ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest);
  const program = ts.createProgram([file], options, host);
  // The last line of the source proves that the check sees errors at all.
  assert.deepEqual(program.getSemanticDiagnostics(program.getSourceFile(file)).map(({ messageText }) =>
    ts.flattenDiagnosticMessageText(messageText, "\n").split("\n")[0]),
  ["Type 'number' is not assignable to type 'PaperBridgeAnswer<PaperBridgeMayanResult>'."]);
});
