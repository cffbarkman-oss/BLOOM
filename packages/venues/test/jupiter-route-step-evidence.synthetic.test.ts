import assert from "node:assert/strict";
import { test } from "node:test";
import { JupiterSwapVenue, parseQuote, type JupiterQuote } from "../src/jupiter-swap.js";
import { VenueUnavailableError } from "../src/types.js";

/** Offline. Every quote, address label, slot and amount here is synthetic, not a Jupiter response. */
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

type Fields = Record<string, unknown>;

function hop(inputMint: string, outputMint: string, step: Fields = {}, swapInfo: Fields = {}): Fields {
  return {
    swapInfo: {
      ammKey: "synthetic-pool", label: "Synthetic", inputMint, outputMint,
      inAmount: "1000", outAmount: "2000", updateContextSlot: "466974104", ...swapInfo,
    },
    percent: 100,
    ...step,
  };
}

function quoteOf(fields: Fields = {}): Fields {
  return {
    inputMint: SOL, outputMint: USDT, inAmount: "1000", outAmount: "2000", swapMode: "ExactIn", slippageBps: 50,
    routePlan: [hop(SOL, USDC), hop(USDC, USDT)], contextSlot: 466974104, timeTaken: 0.006, ...fields,
  };
}

/** The second hop is the varied one: checking only the first hop is not enough. */
const withStep = (step: Fields): Fields => quoteOf({ routePlan: [hop(SOL, USDC), hop(USDC, USDT, step)] });
const withSwapInfo = (info: Fields): Fields => quoteOf({ routePlan: [hop(SOL, USDC), hop(USDC, USDT, {}, info)] });
const without = (record: Fields, field: string): Fields =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== field));

const read = (raw: unknown): JupiterQuote => Reflect.apply(parseQuote, undefined, [raw]);

/** The whole message is pinned, so no part of a provider value can be in it. */
function refuses(raw: unknown, messages: readonly string[], shown: string): void {
  assert.throws(() => read(raw), (error: unknown) => {
    assert.ok(error instanceof VenueUnavailableError, shown);
    assert.equal(error.venue, "jupiter-swap", shown);
    assert.ok(messages.includes(error.message), shown + " gave: " + error.message);
    return true;
  }, shown);
}

const messagesFor = (field: string): readonly string[] => ["quote: invalid " + field, "quote: missing or invalid " + field];

test("a hop without a usable percent is refused, not read as a zero", () => {
  const messages = messagesFor("route step percent");
  refuses(quoteOf({ routePlan: [hop(SOL, USDC), without(hop(USDC, USDT), "percent")] }), messages, "missing");
  for (const percent of [
    undefined, null, "", " ", "abc", Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    -1, -0.01, 100.01, 100.5, "100.5", "-1", true, [], {}, [50],
  ]) {
    refuses(withStep({ percent }), messages, "percent " + String(percent));
  }
});

test("a reported percent is kept, an explicit zero included", () => {
  for (const [percent, kept] of [[0, 0], [33.3, 33.3], [100, 100], ["0", 0], ["33.3", 33.3]] as const) {
    assert.deepEqual(read(withStep({ percent })).routePlan.map((step) => step.percent), [100, kept]);
  }
});

const SLOTS: readonly { field: string; raw: (slot: unknown) => Fields; omitted: Fields; slot: (quote: JupiterQuote) => unknown }[] = [
  {
    field: "route step updateContextSlot",
    raw: (updateContextSlot) => withSwapInfo({ updateContextSlot }),
    omitted: withStep({ swapInfo: without(hop(USDC, USDT)["swapInfo"] as Fields, "updateContextSlot") }),
    slot: (quote) => quote.routePlan[1]?.updateContextSlot,
  },
  {
    field: "contextSlot",
    raw: (contextSlot) => quoteOf({ contextSlot }),
    omitted: without(quoteOf(), "contextSlot"),
    slot: (quote) => quote.contextSlot,
  },
];

test("an unreported slot is null, never zero", () => {
  for (const { field, raw, omitted, slot } of SLOTS) {
    assert.equal(slot(read(omitted)), null, field + " omitted");
    assert.equal(slot(read(raw(undefined))), null, field + " undefined");
    assert.equal(slot(read(raw(null))), null, field + " null");
  }
});

test("a malformed slot is refused, not passed through as NaN", () => {
  for (const { field, raw } of SLOTS) {
    for (const value of [
      "", " ", "x", -1, "-1", 1.5, "1.5", 2 ** 53, "9007199254740992", "9007199254740993",
      Number.NaN, Number.POSITIVE_INFINITY, "Infinity", true, [], {},
    ]) {
      refuses(raw(value), messagesFor(field), field + " " + String(value));
    }
  }
});

test("a reported slot is kept as a number, from a number or numeric text", () => {
  for (const { field, raw, slot } of SLOTS) {
    for (const [value, kept] of [
      ["466974104", 466974104], [466974104, 466974104], [0, 0], ["0", 0],
      [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], ["9007199254740991", Number.MAX_SAFE_INTEGER],
    ] as const) {
      assert.equal(slot(read(raw(value))), kept, field + " " + String(value));
    }
  }
});

test("an unreported timeTaken is null, a malformed one is refused", () => {
  assert.equal(read(without(quoteOf(), "timeTaken")).timeTaken, null);
  for (const [timeTaken, kept] of [[undefined, null], [null, null], [0, 0], [0.006, 0.006], ["0.006", 0.006]] as const) {
    assert.equal(read(quoteOf({ timeTaken })).timeTaken, kept, String(timeTaken));
  }
  for (const timeTaken of [-1, -0.001, "-1", "x", "", Number.NaN, Number.POSITIVE_INFINITY, true, {}]) {
    refuses(quoteOf({ timeTaken }), messagesFor("timeTaken"), "timeTaken " + String(timeTaken));
  }
});

test("a refusal names the field and carries no provider value", () => {
  const hostile = "PROVIDER-TEXT-7731";
  for (const [field, raw] of [
    ["route step percent", withStep({ percent: hostile })],
    ["route step updateContextSlot", withSwapInfo({ updateContextSlot: hostile })],
    ["contextSlot", quoteOf({ contextSlot: hostile })],
    ["timeTaken", quoteOf({ timeTaken: hostile })],
    ["route step percent", withStep({ percent: 7731.5 })],
    ["route step updateContextSlot", withSwapInfo({ updateContextSlot: -7731 })],
    ["contextSlot", quoteOf({ contextSlot: 7731.5 })],
    ["timeTaken", quoteOf({ timeTaken: -7731 })],
  ] as const) {
    assert.throws(() => read(raw), (error: unknown) => {
      assert.ok(error instanceof VenueUnavailableError, field);
      assert.ok(error.message.endsWith(field), error.message);
      assert.doesNotMatch(error.message, /PROVIDER-TEXT|7731/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test("the quote client refuses malformed evidence in a JSON body", async () => {
  const body = JSON.stringify(quoteOf());
  const venue = (text: string) => new JupiterSwapVenue({
    fetch: async () => new Response(text, { status: 200, headers: { "content-type": "application/json" } }),
  });
  const request = { inputMint: SOL, outputMint: USDT, amount: 1000n };
  const quote = await venue(body).quote(request);
  assert.deepEqual([quote.contextSlot, quote.timeTaken], [466974104, 0.006]);
  assert.deepEqual(quote.routePlan.map((step) => [step.percent, step.updateContextSlot]), [[100, 466974104], [100, 466974104]]);

  // JSON has no NaN or Infinity, but 1e999 is valid JSON and is read as Infinity.
  for (const [from, to, field] of [
    ['"percent":100', '"share":100', "route step percent"],
    ['"percent":100', '"percent":1e999', "route step percent"],
    ['"updateContextSlot":"466974104"', '"updateContextSlot":""', "route step updateContextSlot"],
    ['"contextSlot":466974104', '"contextSlot":1e999', "contextSlot"],
    ['"timeTaken":0.006', '"timeTaken":-1', "timeTaken"],
  ] as const) {
    assert.ok(body.includes(from), from);
    await assert.rejects(venue(body.replace(from, to)).quote(request), (error: unknown) => {
      assert.ok(error instanceof VenueUnavailableError, to);
      assert.ok(messagesFor(field).includes(error.message), error.message);
      return true;
    });
  }
});
