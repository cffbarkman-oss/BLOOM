import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  createPaperHyperliquidPreview, exportPaperRecords, PAPER_HYPERLIQUID_PREVIEW_LIMIT, PaperHyperliquidPreviewError,
  PaperLedgerError, PaperRecords, PaperRecordsError, ReferenceSimulator, referenceDisclosure,
  type PaperAccountId, type PaperHyperliquidPreview, type PaperHyperliquidPreviewRecord,
  type PaperHyperliquidPreviewRefusal, type PaperHyperliquidPreviewRequest, type PaperOrder, type PaperOrderId,
  type PaperOrderIntent, type PaperQuoteInput,
} from "../src/index.js";

// Offline synthetic inputs only: no clock, network or environment reads.
const SEED = 42;
const OPENED = 1_000;
const NOW = 1_767_000_000_000;
const ACCOUNT: PaperAccountId = "paper:account:synthetic";
const FEE = { status: "estimated", taker: "0.675112", maker: "0.225037" } as const;
const PREVIEW: PaperHyperliquidPreview = {
  network: "testnet", coin: "ETH", side: "buy", size: "0.5", limitPrice: "3000.5", venueFee: FEE,
};

function request(preview: object = {}, rest: object = {}): PaperHyperliquidPreviewRequest {
  // The casts here stand for an untyped caller.
  return {
    mode: "paper", accountId: ACCOUNT, coin: "ETH", preview: { ...PREVIEW, ...preview }, recordedAtMs: NOW, ...rest,
  } as PaperHyperliquidPreviewRequest;
}

const create = (preview: object = {}, rest: object = {}): PaperHyperliquidPreviewRecord =>
  createPaperHyperliquidPreview(SEED, request(preview, rest));

function refused(run: () => unknown, reason: PaperHyperliquidPreviewRefusal, message: RegExp, label = ""): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PaperHyperliquidPreviewError, label + " " + String(error));
    assert.equal(error.name, "PaperHyperliquidPreviewError");
    assert.equal(error.reason, reason, label + " " + error.message);
    assert.match(error.message, message, label);
    return true;
  }, label);
}

const failsWith = (code: string) => (error: unknown): boolean =>
  (error instanceof PaperRecordsError || error instanceof PaperLedgerError) && error.code === code;

function setup() {
  const records = new PaperRecords(SEED);
  const { id } = records.createAccount("synthetic-creator", OPENED);
  const keep = (recordedAtMs: number, preview: object = {}, accountId = id) =>
    records.recordHyperliquidPreview(request(preview, { accountId, recordedAtMs }));
  return { records, id, keep };
}

function intent(accountId: PaperAccountId, createdAtMs: number): PaperOrderIntent {
  return {
    mode: "paper", simulator: "reference-naive", accountId, kind: "market", side: "buy", baseAssetId: "ETH",
    baseUnits: 10n, quoteRequestId: "synthetic-quote", createdAtMs, limitQuoteUnits: null,
  };
}

function fillOrder(records: PaperRecords, accountId: PaperAccountId) {
  const order = records.createOrder(intent(accountId, 2_000));
  return records.simulate(accountId, order.id, {
    status: "observed",
    value: {
      mode: "paper", accountId, orderId: order.id, requestId: "synthetic-quote", baseAssetId: "ETH", side: "buy",
      baseUnits: 10n, allInQuoteUnits: 100n, quotedAtMs: 2_100,
    },
  });
}

test("a preview made by order entry is recorded unchanged, on paper only", async () => {
  const { previewHyperliquidOrder } = await import(
    new URL("../../../orderentry/dist/src/hyperliquid-order-preview.js", import.meta.url).href
  ) as typeof import("../../orderentry/src/hyperliquid-order-preview.js");
  const preview = previewHyperliquidOrder({
    network: "testnet", market: { coin: "ETH", sizeDecimals: 4 }, side: "buy", size: "0.50", limitPrice: "3000.5",
    mark: { state: "observed", network: "testnet", coin: "ETH", price: "3001.27", receivedAtMs: NOW - 1_000 },
    feeRates: { status: "observed", takerRate: "0.00045", makerRate: "0.00015", referralDiscount: "0.0" },
  }, NOW);
  const { records, id } = setup();
  const record = records.recordHyperliquidPreview({ mode: "paper", accountId: id, coin: "ETH", preview, recordedAtMs: NOW });
  // This is the complete record. It has no signature, nonce, order ID or fill.
  assert.deepEqual(record, {
    mode: "paper", disclosure: referenceDisclosure(SEED), id: record.id, accountId: id, venue: "hyperliquid",
    status: "preview-only", network: "testnet", coin: "ETH", side: "buy", size: "0.5", limitPrice: "3000.5",
    venueFee: { status: "estimated", taker: "0.675112", maker: "0.225037" }, barkFeeBps: 0, recordedAtMs: NOW,
  });
  assert.match(record.id, /^paper:hyperliquid-preview:[0-9a-f-]{36}$/);
  assert.deepEqual(records.hyperliquidPreviews(id), [record]);
});

test("the record says whether it is for testnet, and mainnet is refused", () => {
  assert.equal(create({ network: "testnet" }).network, "testnet");
  assert.equal(create({ network: "paper" }).network, "paper");
  for (const network of ["mainnet", "mainnet-beta", "Mainnet", "TESTNET", "testnet ", "devnet", "", null, undefined, ["testnet"]]) {
    refused(() => create({ network }), "network-not-allowed", /only a testnet or paper preview/, String(network));
  }
});

test("an unknown size, price or fee keeps its reason and never becomes zero", () => {
  for (const status of ["unknown", "unavailable"] as const) {
    const gap = { status, reason: "synthetic: the feed was down" };
    for (const field of ["size", "limitPrice"] as const) {
      const record = create({ [field]: gap, venueFee: gap });
      assert.deepEqual(record[field], gap);
      assert.deepEqual(record.venueFee, gap);
      assert.equal(record[field === "size" ? "limitPrice" : "size"], PREVIEW[field === "size" ? "limitPrice" : "size"]);
      assert.equal(record.status, "preview-only");
      // A fee is a share of size times price, so an amount without both is made up.
      refused(() => create({ [field]: gap }), "invalid-input", /cannot be estimated without a size and a price/, field);
    }
    const feeOnly = create({ venueFee: gap });
    assert.deepEqual([feeOnly.size, feeOnly.limitPrice, feeOnly.venueFee], ["0.5", "3000.5", gap]);
  }
});

test("a figure that is just absent is refused, because its caller has to say why", () => {
  for (const field of ["size", "limitPrice", "venueFee"]) {
    for (const value of [undefined, null, {}, [], { status: "observed", value: "1" }, { status: "filled", reason: "x" }]) {
      assert.throws(() => create({ [field]: value }), PaperHyperliquidPreviewError, field + " " + JSON.stringify(value));
    }
    for (const reason of [undefined, "", "  \n", 7, "x".repeat(257)]) {
      refused(() => create({ venueFee: { status: "unknown", reason }, [field]: { status: "unknown", reason } }),
        "invalid-input", /needs a reason/, field + " " + String(reason).length);
    }
  }
  const reason = "x".repeat(256);
  assert.deepEqual(create({ venueFee: { status: "unknown", reason } }).venueFee, { status: "unknown", reason });
});

test("a preview of another coin is refused", () => {
  for (const [coin, previewCoin] of [["ETH", "BTC"], ["ETH", "eth"], ["kPEPE", "PEPE"], ["ETH", undefined], ["ETH", ["ETH"]]]) {
    refused(() => create({ coin: previewCoin }, { coin }), "coin-mismatch", new RegExp("not for " + String(coin)), String(previewCoin));
  }
  assert.equal(create({ coin: "kPEPE" }, { coin: "kPEPE" }).coin, "kPEPE");
  // Builder and spot markets have other rules, also when both names agree.
  for (const coin of ["", "dex:ETH", "PURR/USDC", "@107", "ETH ", "A".repeat(33), null, undefined, 1]) {
    refused(() => create({ coin }, { coin }), "invalid-input", /perpetual coin name/, String(coin));
  }
});

test("an invalid decimal is refused in every figure", () => {
  const bad = [
    "", " ", "abc", "NaN", "Infinity", "1e3", "0x10", "+1", "01", "00.5", ".5", "1.", "1,5", "1_000", " 1", "1 ", "1\n",
    "1.2.3", "--1", "١", "0.0000001", "1".repeat(41), "0." + "0".repeat(39), 0.5, 1n, true,
  ];
  for (const value of bad) {
    const label = typeof value + " " + String(value);
    refused(() => create({ size: value }), "invalid-decimal", /^the size must/, label);
    refused(() => create({ limitPrice: value }), "invalid-decimal", /^the limit price must/, label);
    refused(() => create({ venueFee: { ...FEE, taker: value } }), "invalid-decimal", /^the taker fee must/, label);
    refused(() => create({ venueFee: { ...FEE, maker: value } }), "invalid-decimal", /^the maker fee must/, label);
  }
});

test("a size and a price must be above zero, but a fee may be zero or a rebate", () => {
  for (const value of ["0", "0.0", "-0", "-0.000000", "-1", "-0.5"]) {
    refused(() => create({ size: value }), "not-positive", /the size must be above zero/, value);
    refused(() => create({ limitPrice: value }), "not-positive", /the limit price must be above zero/, value);
  }
  assert.deepEqual(create({ venueFee: { status: "estimated", taker: "0", maker: "-0.046500" } }).venueFee,
    { status: "estimated", taker: "0", maker: "-0.0465" });
  assert.deepEqual(create({ venueFee: { status: "estimated", taker: "-0.0", maker: "-0" } }).venueFee,
    { status: "estimated", taker: "0", maker: "0" });
  refused(() => create({ venueFee: { ...FEE, taker: "-0.000001" } }), "invalid-input", /taker fee cannot be negative/);
});

test("every accepted decimal keeps its exact value and has one spelling", () => {
  const cases = fc.record({
    digits: fc.bigInt(1n, 10n ** 30n), places: fc.integer({ min: 0, max: 6 }), padding: fc.integer({ min: 0, max: 3 }),
  });
  fc.assert(fc.property(cases, ({ digits, places, padding }) => {
    const all = digits.toString().padStart(places + 1, "0"), cut = all.length - places;
    const text = all.slice(0, cut) + (places + padding > 0 ? "." + all.slice(cut) + "0".repeat(padding) : "");
    const { size, limitPrice } = create({ size: text, limitPrice: text });
    assert.ok(typeof size === "string" && size === limitPrice);
    const [whole = "", fraction = ""] = size.split(".");
    assert.equal(BigInt(whole + fraction.padEnd(6, "0")), digits * 10n ** BigInt(6 - places), text);
    assert.match(size, /^(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$/);
  }), { numRuns: 500, seed: 20261230 });
});

test("the rest of the request is checked too", () => {
  for (const mode of ["live", "demo", "event", "", undefined]) refused(() => create({}, { mode }), "invalid-input", /mode must be paper/);
  for (const accountId of ["live:account:1", "paper:account:", "paper:order:1", "", null]) {
    refused(() => create({}, { accountId }), "invalid-input", /paper account id/, String(accountId));
  }
  for (const recordedAtMs of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", 1n, undefined]) {
    refused(() => create({}, { recordedAtMs }), "invalid-input", /whole Unix milliseconds/, String(recordedAtMs));
  }
  for (const side of ["long", "short", "BUY", "", undefined]) refused(() => create({ side }), "invalid-input", /buy or sell/);
  for (const nothing of [null, undefined, "preview", 7]) {
    refused(() => create({}, { preview: nothing }), "invalid-input", /the preview is missing/);
    refused(() => createPaperHyperliquidPreview(SEED, nothing as never), "invalid-input", /the request is missing/);
  }
  assert.throws(() => createPaperHyperliquidPreview(-1, request()), RangeError);
});

test("a record is a frozen copy of values that were read once", () => {
  let reads = 0;
  const size = "0.5";
  const preview = { ...PREVIEW, get size() { reads += 1; return reads === 1 ? size : "999"; }, privateKey: "synthetic" };
  const record = createPaperHyperliquidPreview(SEED, { ...request(), preview });
  assert.equal(record.size, size);
  assert.equal(reads, 1);
  assert.ok(!("privateKey" in record));
  const gap = { status: "unknown" as const, reason: "synthetic gap" };
  const partial = create({ size: gap, venueFee: gap });
  gap.reason = "changed later";
  assert.deepEqual(partial.size, { status: "unknown", reason: "synthetic gap" });
  for (const part of [record, record.venueFee, record.disclosure, partial.size]) assert.ok(Object.isFrozen(part));
});

test("a recorded preview changes no balance, order or export", () => {
  const { records, id, keep } = setup();
  const state = () => [records.snapshot(id), records.allRecords(id), records.history(id), exportPaperRecords(records, id, "json")];
  const before = state();
  keep(NOW);
  keep(NOW, { size: { status: "unknown", reason: "synthetic" }, venueFee: { status: "unknown", reason: "synthetic" } });
  assert.deepEqual(state(), before);
});

test("a recorded preview can never be simulated, filled or cancelled", () => {
  const { records, id, keep } = setup();
  const record = keep(2_000);
  const orderId = record.id as unknown as PaperOrderId;
  const quote: PaperQuoteInput = {
    status: "observed",
    value: {
      mode: "paper", accountId: id, orderId, requestId: "synthetic-quote", baseAssetId: "ETH", side: "buy",
      baseUnits: 10n, allInQuoteUnits: 100n, quotedAtMs: 2_000,
    },
  };
  for (const run of [
    () => records.simulate(id, orderId, quote), () => records.cancel(id, orderId, 3_000), () => records.getOrder(id, orderId),
  ]) assert.throws(run, failsWith("invalid-input"));
  assert.throws(() => new ReferenceSimulator(SEED).simulate(record as unknown as PaperOrder, quote), /Invalid paper order/);
  assert.deepEqual(records.snapshot(id).fills, []);
  assert.deepEqual(records.hyperliquidPreviews(id), [record]);
});

test("a preview does not hold back an earlier order, fill or reset", () => {
  const { records, id, keep } = setup();
  const preview = keep(9_000);
  assert.equal(fillOrder(records, id).status, "filled");
  const { account } = records.reset(id, 3_000);
  assert.deepEqual(records.hyperliquidPreviews(id), [preview]);
  assert.deepEqual(records.hyperliquidPreviews(account.id), []);
  assert.throws(() => keep(9_500), failsWith("retired-account"));
  assert.equal(keep(3_000, {}, account.id).accountId, account.id);
});

test("a fill does not hold back a preview", () => {
  const { records, id, keep } = setup();
  // The simulated delay dates a fill a little ahead of its quote, and so ahead of the clock.
  const { fill } = fillOrder(records, id);
  assert.ok(fill !== null && fill.filledAtMs > 2_150);
  assert.equal(keep(2_150).recordedAtMs, 2_150);
});

test("previews are listed latest first for each account, in the order of their time", () => {
  const { records, id, keep } = setup();
  assert.deepEqual(records.hyperliquidPreviews(id), []);
  assert.throws(() => keep(OPENED - 1), failsWith("invalid-input"));
  const first = keep(OPENED), second = keep(OPENED + 5, { side: "sell" }), tied = keep(OPENED + 5, { size: "2" });
  assert.throws(() => keep(OPENED + 4), failsWith("invalid-input"));
  refused(() => keep(OPENED + 6, { network: "mainnet" }), "network-not-allowed", /testnet or paper/);
  const listed = records.hyperliquidPreviews(id);
  assert.deepEqual(listed, [tied, second, first]);
  assert.equal(new Set(listed.map(({ id: previewId }) => previewId)).size, 3);
  (listed as PaperHyperliquidPreviewRecord[]).pop();
  assert.equal(records.hyperliquidPreviews(id).length, 3);

  const { id: otherId } = records.createAccount("synthetic-other", OPENED);
  assert.deepEqual(records.hyperliquidPreviews(otherId), []);
  assert.throws(() => records.hyperliquidPreviews(ACCOUNT), failsWith("unknown-account"));
  assert.throws(() => keep(NOW, {}, ACCOUNT), failsWith("unknown-account"));
});

test("a full account refuses the next preview and keeps the old ones", () => {
  const { records, id, keep } = setup();
  const first = keep(OPENED);
  for (let count = 1; count < PAPER_HYPERLIQUID_PREVIEW_LIMIT; count += 1) keep(OPENED + count);
  const full = records.hyperliquidPreviews(id);
  assert.equal(full.length, 1_000);
  assert.throws(() => keep(NOW), failsWith("preview-limit"));
  assert.deepEqual(records.hyperliquidPreviews(id), full);
  assert.deepEqual(full.at(-1), first);
  const { id: otherId } = records.createAccount("synthetic-other", OPENED);
  assert.equal(keep(NOW, {}, otherId).accountId, otherId);
});

// This function is never invoked. The build fails if one of the two types starts to fit the other.
function previewIsNoOrder(records: PaperRecords, preview: PaperHyperliquidPreviewRecord, order: PaperOrder): void {
  // @ts-expect-error a preview is not a paper order
  const asOrder: PaperOrder = preview;
  // @ts-expect-error a paper order is not a preview
  const asPreview: PaperHyperliquidPreviewRecord = order;
  // @ts-expect-error the id of a preview is not the id of an order
  records.cancel(preview.accountId, preview.id, NOW);
  // @ts-expect-error mainnet is not a network of a preview
  const mainnet: PaperHyperliquidPreview = { ...preview, network: "mainnet" };
  void [asOrder, asPreview, mainnet];
}
