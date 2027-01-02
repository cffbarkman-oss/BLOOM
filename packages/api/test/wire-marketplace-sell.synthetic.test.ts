import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { WIRE_SCHEMAS, type WireSchema } from "../src/index.js";
import {
  marketplaceSellSchemas, wireMarketplaceSell, type MarketplaceSellPreviewDto, type MarketplaceSellPreviewSource,
} from "../src/wire-marketplace-sell.js";

// Synthetic ids, mints and amounts. No RPC, no venue and no wallet.
const tokenMint = "SynthToken" + "1".repeat(33);
const quoteMint = "SynthQuote" + "2".repeat(33);
const U64_MAX = "18446744073709551615";
const QUOTED = 1_767_225_600, PREVIEWED = QUOTED + 2, EXPIRES = QUOTED + 30;
// Above 2^53 and one unit apart. Any trip through a JS number would change or merge them.
const quote = {
  state: "observed", quoteId: "quote-1", expectedOutput: "9007199254740995", worstOutput: "9007199254740994",
  quotedAt: QUOTED, expiresAt: EXPIRES,
} as const;
/** The fields of a `MarketSellPreview` (@bark/launch), in its order. */
const sell = {
  network: "devnet", side: "sell", requestId: "request-1", tokenMint, quoteMint, amount: "9007199254740993", barkFeeBps: 0,
  quote, previewedAt: PREVIEWED,
} as const satisfies MarketplaceSellPreviewSource;
const noAmounts = { expectedOutput: null, worstOutput: null };

/** Takes values that the types forbid. A host without type checks could pass them. */
const wire = (changes: Record<string, unknown> = {}, now: unknown = PREVIEWED): MarketplaceSellPreviewDto =>
  wireMarketplaceSell({ ...sell, ...changes } as unknown as MarketplaceSellPreviewSource, now as number);
const wireQuote = (changes: Record<string, unknown>, now: unknown = PREVIEWED) => wire({ quote: { ...quote, ...changes } }, now);
const without = (record: object, name: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));
const refuses = (run: () => unknown, problem: RegExp, label?: string) =>
  assert.throws(run, error => error instanceof TypeError && problem.test(error.message), label);

/** Reads the keywords that this contract uses. Any other keyword throws, so no rule is skipped. */
function admits(schema: WireSchema, value: unknown): boolean {
  const { type, properties, required = [], additionalProperties, anyOf, enum: allowed, pattern, minimum, description: _, ...rest } = schema;
  const { const: fixed, ...unread } = rest;
  assert.deepEqual(unread, {}, "keyword without a reader");
  const kind = value === null ? "null" : typeof value;
  if (type !== undefined && (type === "integer" ? !Number.isInteger(value) : kind !== type)) return false;
  if (Object.hasOwn(schema, "const") && value !== fixed) return false;
  if (allowed !== undefined && !allowed.some(entry => entry === value)) return false;
  if (pattern !== undefined && !new RegExp(pattern, "u").test(value as string)) return false;
  if (minimum !== undefined && (value as number) < minimum) return false;
  if (properties !== undefined) {
    const record = value as Record<string, unknown>;
    assert.equal(additionalProperties, false);
    if (!required.every(name => Object.hasOwn(record, name))) return false;
    if (!Object.entries(record).every(([name, field]) => Object.hasOwn(properties, name) && admits(properties[name]!, field))) return false;
  }
  return anyOf === undefined || anyOf.some(option => admits(option, value));
}
const schema = marketplaceSellSchemas.MarketplaceSellPreview;

test("a known sell preview serializes exact amounts", () => {
  const body = wireMarketplaceSell(sell, PREVIEWED);
  const expected = {
    network: "devnet", side: "sell", requestId: "request-1", tokenMint, quoteMint, state: "observed",
    amounts: { amount: "9007199254740993", expectedOutput: "9007199254740995", worstOutput: "9007199254740994" },
    fee: { barkFeeBps: 0, venueFee: null },
    previewedAt: PREVIEWED, quoteId: "quote-1", quotedAt: QUOTED, expiresAt: EXPIRES,
  };
  assert.deepEqual(body, expected);
  assert.deepEqual(JSON.parse(JSON.stringify(body)), expected);
  // The input can itself come from JSON.
  assert.deepEqual(wireMarketplaceSell(JSON.parse(JSON.stringify(sell)), PREVIEWED), expected);
  assert.equal(wire({ network: "localnet" }).network, "localnet");
});

test("the smallest and the largest amounts stay exact", () => {
  for (const amount of ["1", U64_MAX]) {
    const { amounts, state } = wire({ amount, quote: { ...quote, expectedOutput: amount, worstOutput: amount } });
    assert.deepEqual(amounts, { amount, expectedOutput: amount, worstOutput: amount });
    assert.equal(state, "observed");
  }
});

test("any u64 amounts survive JSON to the last unit", () => {
  const amount = fc.bigInt({ min: 1n, max: BigInt(U64_MAX) });
  fc.assert(fc.property(amount, amount, amount, (sold, one, two) => {
    const [worst, expected] = one <= two ? [one, two] : [two, one];
    const body = JSON.parse(JSON.stringify(wire({
      amount: String(sold), quote: { ...quote, expectedOutput: String(expected), worstOutput: String(worst) },
    }))) as MarketplaceSellPreviewDto;
    const { amounts } = body;
    assert.deepEqual([amounts.amount, amounts.expectedOutput, amounts.worstOutput].map(text => BigInt(text!)), [sold, expected, worst]);
    assert.ok(admits(schema, body));
  }), { seed: 71, numRuns: 200 });
});

test("unknown amounts serialize as null and never as zero", () => {
  const known = { amount: sell.amount, expectedOutput: quote.expectedOutput, worstOutput: quote.worstOutput };
  const cases: [Record<string, unknown>, object][] = [
    [{ amount: null }, { ...known, amount: null }],
    [{ quote: { ...quote, expectedOutput: null } }, { ...known, expectedOutput: null }],
    [{ quote: { ...quote, worstOutput: null } }, { ...known, worstOutput: null }],
    [{ amount: null, quote: { ...quote, ...noAmounts } }, { amount: null, ...noAmounts }],
  ];
  for (const [changes, amounts] of cases) {
    const body = wire(changes);
    assert.deepEqual(body.amounts, amounts);
    // One missing amount is enough to lose the label of a complete preview.
    assert.equal(body.state, "partial");
    assert.doesNotMatch(JSON.stringify(body.amounts), /"0"|:0/);
    assert.ok(admits(schema, JSON.parse(JSON.stringify(body))));
  }
});

test("without a quote, its outputs are null and the state is its own", () => {
  const cases = [[null, "unknown"], [{ state: "unknown" }, "unknown"], [{ state: "unavailable" }, "unavailable"]] as const;
  for (const [missing, state] of cases) {
    // Time does not turn a quote that never existed into an expired one.
    for (const now of [PREVIEWED, EXPIRES + 1]) {
      const body = wire({ quote: missing }, now);
      assert.deepEqual(body, {
        network: "devnet", side: "sell", requestId: "request-1", tokenMint, quoteMint, state,
        amounts: { amount: sell.amount, ...noAmounts }, fee: { barkFeeBps: 0, venueFee: null },
        previewedAt: PREVIEWED, quoteId: null, quotedAt: null, expiresAt: null,
      });
      assert.ok(admits(schema, body));
    }
    assert.equal(wire({ quote: missing, amount: null }).state, state);
  }
  // Amounts beside "unknown" contradict it. They are refused, not shown and not dropped.
  refuses(() => wireQuote({ state: "unknown" }), /not observed has other fields/);
  refuses(() => wire({ quote: { state: "unavailable", expectedOutput: "5" } }), /not observed has other fields/);
});

test("an expired quote is stale from its first invalid second on", () => {
  assert.equal(wire({}, EXPIRES - 1).state, "observed");
  for (const now of [EXPIRES, EXPIRES + 1, EXPIRES + 86_400]) {
    const body = wire({}, now);
    assert.equal(body.state, "stale");
    assert.deepEqual(body, { ...wire(), state: "stale" });
  }
  // A missing amount does not hide the expiry, and the amount stays null.
  const both = wireQuote({ worstOutput: null }, EXPIRES);
  assert.deepEqual([both.state, both.amounts.worstOutput], ["stale", null]);
});

test("a state that no sell preview has is refused, never relabelled", () => {
  for (const state of ["live", "confirmed", "complete", "stale", "partial", "expired", "Observed", "", 1, true, null, undefined]) {
    refuses(() => wireQuote({ state }), /quote is malformed/, String(state));
  }
  for (const value of [undefined, "observed", 1, [], {}]) refuses(() => wire({ quote: value }), /quote is malformed/, String(value));
});

test("a buy side is refused", () => {
  refuses(() => wire({ side: "buy" }), /side is not sell/);
  for (const side of ["Sell", "SELL", " sell", "unknown", "", null, undefined, 1, ["sell"]]) {
    refuses(() => wire({ side }), /side is not sell/, String(side));
  }
  refuses(() => wireMarketplaceSell(without(sell, "side") as unknown as MarketplaceSellPreviewSource, PREVIEWED), /side is not sell/);
  // The fields of a buy differ too. The side is what the error names.
  refuses(() => wire({ side: "buy", totalLamports: "5000" }), /side is not sell/);
});

test("only a Bark fee of zero is served, and the venue fee stays unknown", () => {
  for (const barkFeeBps of [1, 25, -1, 0.5, NaN, Infinity, "0", "", 0n, 25n, false, null, undefined, [0], {}]) {
    refuses(() => wire({ barkFeeBps }), /Bark fee is not known to be 0/, String(barkFeeBps));
  }
  for (const changes of [{}, { quote: null }, { amount: null }]) {
    assert.equal(JSON.stringify(wire(changes).fee), '{"barkFeeBps":0,"venueFee":null}');
  }
});

test("an amount that is not null or positive whole u64 units is refused", () => {
  const bad = ["0", "00", "01", "-1", "+1", "1.5", "1e3", "0x10", " 1", "1 ", "1\n", "1_000", "1,000", "", "unknown", "\u0661",
    "18446744073709551616", "99999999999999999999", "100000000000000000000", 0, 1, 1n, NaN, false, undefined, ["1"], {}];
  for (const value of bad) {
    refuses(() => wire({ amount: value }), /amount is/, "amount " + String(value));
    refuses(() => wireQuote({ expectedOutput: value }), /amount is/, "expectedOutput " + String(value));
    refuses(() => wireQuote({ worstOutput: value }), /amount is/, "worstOutput " + String(value));
  }
});

test("a preview that contradicts itself is refused", () => {
  // One unit apart above 2^53. As doubles, the two would be equal.
  refuses(() => wireQuote({ expectedOutput: "9007199254740992", worstOutput: "9007199254740993" }), /worst output is above/);
  // As text, "9" sorts after "10".
  assert.equal(wireQuote({ expectedOutput: "10", worstOutput: "9" }).state, "observed");
  refuses(() => wireQuote({ expectedOutput: "9", worstOutput: "10" }), /worst output is above/);
  refuses(() => wireQuote({ quotedAt: PREVIEWED + 1 }), /times do not fit/);
  refuses(() => wireQuote({ expiresAt: PREVIEWED }), /times do not fit/);
  refuses(() => wire({ quoteMint: tokenMint }), /request or mints are malformed/);
});

test("without a usable clock or time, nothing is labelled", () => {
  for (const now of [PREVIEWED - 1, 0, -1, PREVIEWED + 0.5, NaN, Infinity, String(PREVIEWED), BigInt(PREVIEWED), null]) {
    refuses(() => wire({}, now), /age is unknown/, String(now));
  }
  refuses(() => wireMarketplaceSell(sell, undefined as unknown as number), /age is unknown/);
  for (const time of [-1, 0.5, NaN, Infinity, String(QUOTED), null, undefined]) {
    refuses(() => wire({ previewedAt: time }), /age is unknown/, String(time));
    refuses(() => wireQuote({ quotedAt: time }), /times do not fit/, String(time));
    refuses(() => wireQuote({ expiresAt: time }), /times do not fit/, String(time));
  }
});

test("mainnet and malformed ids are refused", () => {
  for (const network of ["mainnet-beta", "mainnet", "testnet", "Devnet", "", null, undefined, ["devnet"]]) {
    refuses(() => wire({ network }), /network is not devnet or localnet/, String(network));
  }
  for (const id of ["", " ", "-a", "a b", "a\n", "<b>", "a".repeat(129), 1, null, undefined]) {
    refuses(() => wire({ requestId: id }), /request or mints are malformed/, String(id));
    refuses(() => wireQuote({ quoteId: id }), /quote is malformed/, String(id));
  }
  for (const mint of ["", "short", tokenMint + "1".repeat(9), tokenMint.replace("S", "0"), tokenMint + "\n", 1, null]) {
    refuses(() => wire({ tokenMint: mint }), /request or mints are malformed/, String(mint));
    refuses(() => wire({ quoteMint: mint }), /request or mints are malformed/, String(mint));
  }
});

test("a missing or an extra field is refused", () => {
  const source = (value: unknown) => value as MarketplaceSellPreviewSource;
  for (const name of Object.keys(sell).filter(name => name !== "side")) {
    refuses(() => wireMarketplaceSell(source(without(sell, name)), PREVIEWED), /missing or unexpected/, name);
  }
  for (const name of Object.keys(quote)) refuses(() => wire({ quote: without(quote, name) }), /quote is malformed/, name);
  // A second fee would otherwise vanish behind the zero. A transaction or a signature has no place here.
  for (const name of ["platformFeeBps", "feeBps", "transaction", "signature", "unsigned"]) {
    refuses(() => wire({ [name]: 25 }), /missing or unexpected/, name);
  }
  refuses(() => wireQuote({ barkFeeBps: 25 }), /quote is malformed/);
  for (const value of [null, undefined, "sell", 1, [], () => sell]) {
    refuses(() => wireMarketplaceSell(source(value), PREVIEWED), /cannot be served/, String(value));
  }
});

test("an inherited field does not stand in for a missing one", () => {
  // The fee has another name here, so the number of fields is right and only the inherited zero is wrong.
  const renamed = { ...without(sell, "barkFeeBps"), platformFeeBps: 25 };
  const inherited = Object.assign(Object.create({ barkFeeBps: 0 }), renamed);
  refuses(() => wireMarketplaceSell(inherited, PREVIEWED), /missing or unexpected/);
  const polluted = Object.prototype as { barkFeeBps?: unknown };
  const caught: unknown[] = [];
  for (const preview of [renamed, without(sell, "barkFeeBps")]) {
    try {
      polluted.barkFeeBps = 0;
      caught.push(wireMarketplaceSell(preview as unknown as MarketplaceSellPreviewSource, PREVIEWED));
    } catch (error) {
      caught.push(error);
    } finally {
      delete polluted.barkFeeBps;
    }
  }
  assert.equal(caught.length, 2);
  for (const error of caught) assert.match(String(error), /missing or unexpected/);
});

test("each field is read once, and an error repeats no value", () => {
  // Every second read would return another value.
  const reads: Record<string, number> = {};
  const shifty = (record: Record<string, unknown>, later: Record<string, unknown>) => Object.defineProperties({}, Object.fromEntries(
    Object.keys(record).map(name => [name, { enumerable: true, get: () => {
      reads[name] = (reads[name] ?? 0) + 1;
      return reads[name] === 1 ? record[name] : later[name];
    } }])));
  const later = { side: "buy", barkFeeBps: 25, amount: "0", expectedOutput: "0", worstOutput: "0", state: "unknown" };
  const preview = shifty({ ...sell, quote: shifty(quote, later) }, later) as MarketplaceSellPreviewSource;
  assert.deepEqual(wireMarketplaceSell(preview, PREVIEWED), wire());
  assert.deepEqual(reads, Object.fromEntries([...Object.keys(sell), ...Object.keys(quote)].map(name => [name, 1])));

  const failing = Object.defineProperty({ ...sell }, "amount", { enumerable: true, get() { throw new Error("private detail"); } });
  const text = "private detail";
  for (const attempt of [() => wireMarketplaceSell(failing, PREVIEWED), () => wire({ requestId: text }), () => wire({ amount: text })]) {
    refuses(attempt, /^This marketplace sell preview cannot be served: (?!.*private)/);
  }
});

test("the answer is frozen and independent of its input", () => {
  const input = { ...sell, quote: { ...quote } as Record<string, unknown> };
  const body = wireMarketplaceSell(input as unknown as MarketplaceSellPreviewSource, PREVIEWED);
  input.quote.expectedOutput = "1";
  assert.deepEqual(body, wire());
  for (const part of [body, body.amounts, body.fee]) assert.ok(Object.isFrozen(part));
});

test("the schema admits only what the function can return", () => {
  const body = JSON.parse(JSON.stringify(wire())) as Record<string, unknown>;
  for (const state of ["observed", "partial", "stale", "unknown", "unavailable"]) assert.ok(admits(schema, { ...body, state }));
  const amounts = body.amounts as object;
  const wrong = [
    { side: "buy" }, { network: "mainnet-beta" }, { state: "live" }, { state: "confirmed" }, { previewedAt: -1 }, { note: "extra" },
    { fee: { barkFeeBps: 25, venueFee: null } }, { fee: { barkFeeBps: 0, venueFee: "0" } }, { fee: { barkFeeBps: 0 } },
    { amounts: { ...amounts, amount: "0" } }, { amounts: { ...amounts, amount: 1 } }, { amounts: { ...amounts, worstOutput: "unknown" } },
    { amounts: without(amounts, "expectedOutput") },
  ];
  for (const changes of wrong) assert.equal(admits(schema, { ...body, ...changes }), false, JSON.stringify(changes));
  for (const name of Object.keys(body)) assert.equal(admits(schema, without(body, name)), false, name);
  // No route serves it yet, so the public contract does not list it.
  assert.equal(Object.hasOwn(WIRE_SCHEMAS, "MarketplaceSellPreview"), false);
});
