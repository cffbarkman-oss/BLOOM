import assert from "node:assert/strict";
import { test } from "node:test";
import { signEmbed, verifyEmbed } from "../src/index.js";
import {
  MARKET_TICKET_NOTICE,
  marketTicketEmbedView,
  type MarketTicket,
  type MarketTicketEmbedView,
  type MarketTicketQuote,
  type MarketTicketUnavailableReason,
} from "../src/market-ticket-embed.js";

// Synthetic and offline: every ticket, quote and time here is made up.
const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const QUOTE_ASSET = "So11111111111111111111111111111111111111112";
const OTHER_TOKEN = "11111111111111111111111111111111";
const NOW = 1_900_000_000;
const U64_MAX = "18446744073709551615";

const QUOTE: MarketTicketQuote = {
  state: "observed", expectedOutput: "2500000", worstOutput: "2475000", quotedAt: NOW - 5, expiresAt: NOW + 25,
};
const BUY: MarketTicket = {
  network: "devnet", side: "buy", tokenMint: TOKEN, quoteMint: QUOTE_ASSET, amount: "1000000000", barkFeeBps: 0, quote: QUOTE,
};
const SELL: MarketTicket = { ...BUY, side: "sell", amount: "2500000",
  quote: { ...QUOTE, expectedOutput: "998000000", worstOutput: "988020000" } };

/** The view of a ticket after untyped changes, as hostile decoded data would arrive. */
function view(changes: Record<string, unknown> = {}, quote: Record<string, unknown> = {}): MarketTicketEmbedView {
  return marketTicketEmbedView({ ...BUY, quote: { ...QUOTE, ...quote }, ...changes }, TOKEN, NOW);
}

function unavailable(reason: MarketTicketUnavailableReason): MarketTicketEmbedView {
  return { state: "unavailable", reason, message: "Ticket unavailable" };
}

function shown(result: MarketTicketEmbedView): Extract<MarketTicketEmbedView, { state: "ticket" }> {
  assert.equal(result.state, "ticket");
  return result as Extract<MarketTicketEmbedView, { state: "ticket" }>;
}

test("a buy ticket spends the quote asset and shows the token it would receive", () => {
  assert.deepEqual(marketTicketEmbedView(BUY, TOKEN, NOW), {
    state: "ticket",
    network: "devnet",
    side: "buy",
    tokenMint: TOKEN,
    amount: { mint: QUOTE_ASSET, units: "1000000000" },
    expectedOutput: { mint: TOKEN, units: "2500000" },
    worstOutput: { mint: TOKEN, units: "2475000" },
    barkFeeBps: 0,
    quotedAt: NOW - 5,
    quoteExpiresAt: NOW + 25,
    notice: "Devnet preview. Nothing is bought, sold or signed here. Bark adds no fee. Venue and network fees still apply.",
  });
});

test("a sell ticket spends the token and shows the quote asset it would receive", () => {
  assert.deepEqual(marketTicketEmbedView(SELL, TOKEN, NOW), {
    state: "ticket",
    network: "devnet",
    side: "sell",
    tokenMint: TOKEN,
    amount: { mint: TOKEN, units: "2500000" },
    expectedOutput: { mint: QUOTE_ASSET, units: "998000000" },
    worstOutput: { mint: QUOTE_ASSET, units: "988020000" },
    barkFeeBps: 0,
    quotedAt: NOW - 5,
    quoteExpiresAt: NOW + 25,
    notice: MARKET_TICKET_NOTICE,
  });
});

test("the view is frozen JSON data without any unnamed ticket field", () => {
  const extras = {
    confirm: () => assert.fail("a view must never run ticket code"),
    onSubmit: () => assert.fail("a view must never run ticket code"),
    transaction: "AQAAAA==", wallet: OTHER_TOKEN, href: "https://bark.example/sign", requestId: "ticket-1",
  };
  const ticket = { ...BUY, ...extras, quote: { ...QUOTE, ...extras } };
  const result = shown(marketTicketEmbedView(ticket, TOKEN, NOW));
  assert.deepEqual(result, marketTicketEmbedView(BUY, TOKEN, NOW));
  // Functions and bigints do not survive JSON, so an equal copy proves that the view holds neither.
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  for (const part of [result, result.amount, result.expectedOutput, result.worstOutput]) assert.ok(Object.isFrozen(part));
});

test("an unknown side is refused and never read as a buy or a sell", () => {
  for (const side of ["BUY", "Sell", " buy", "buy\n", "", "short", "swap", "constructor", 0, 1, true, null, undefined, ["buy"], { side: "buy" }]) {
    assert.deepEqual(view({ side }), unavailable("unknown-side"), String(side));
  }
});

test("a ticket is shown until the second before its quote expires", () => {
  const at = (now: number) => marketTicketEmbedView(BUY, TOKEN, now);
  assert.equal(at(NOW - 5).state, "ticket");
  assert.equal(at(NOW + 24).state, "ticket");
  assert.deepEqual(at(NOW + 25), unavailable("quote-expired"));
  assert.deepEqual(at(NOW + 26), unavailable("quote-expired"));
  assert.deepEqual(at(Number.MAX_SAFE_INTEGER), unavailable("quote-expired"));
});

test("an unknown, unavailable or missing quote never becomes a ticket", () => {
  assert.deepEqual(view({ quote: null }), unavailable("quote-missing"));
  assert.deepEqual(view({ quote: undefined }), unavailable("quote-missing"));
  assert.deepEqual(view({}, { state: "unavailable" }), unavailable("quote-unavailable"));
  assert.deepEqual(view({ quote: { state: "unavailable" } }), unavailable("quote-unavailable"));
  for (const quote of ["observed", 1, true, [], {}]) assert.deepEqual(view({ quote }), unavailable("quote-unknown"));
  const unknown: ReadonlyArray<Record<string, unknown>> = [
    { state: "unknown" }, { state: "OBSERVED" }, { state: null }, { state: undefined },
    { expiresAt: null }, { expiresAt: undefined }, { expiresAt: String(NOW + 25) }, { expiresAt: NOW + 24.5 },
    { expiresAt: Number.NaN }, { expiresAt: Infinity }, { expiresAt: -1 }, { expiresAt: BigInt(NOW + 25) },
    { quotedAt: null }, { quotedAt: undefined }, { quotedAt: NOW - 0.5 }, { quotedAt: -1 },
    // A quote from the future, one that ends when it starts, and one timed in milliseconds.
    { quotedAt: NOW + 1 }, { quotedAt: NOW, expiresAt: NOW }, { quotedAt: NOW - 5, expiresAt: NOW - 6 },
    { quotedAt: (NOW - 5) * 1000, expiresAt: (NOW + 25) * 1000 },
  ];
  for (const quote of unknown) assert.deepEqual(view({}, quote), unavailable("quote-unknown"), Object.entries(quote).join());
});

test("only a positive whole number of base units within a u64 is an amount", () => {
  const refused: readonly unknown[] = [
    "1.5", "1.0", "1.", ".5", "1e6", "1,000", "1_000", "0x10", "-1", "+1", "", " ", " 1", "1 ", "1\n", "0", "00", "007", "NaN", "Infinity", "１",
    "18446744073709551616", "99999999999999999999", "100000000000000000000", "9".repeat(5_000),
    1, 1.5, 1n, null, undefined, true, ["1"], { toString: () => "1" },
  ];
  const place = (units: unknown): ReadonlyArray<readonly [string, MarketTicketEmbedView]> => [
    ["amount", view({ amount: units })],
    ["expectedOutput", view({}, { expectedOutput: units })],
    ["worstOutput", view({}, { worstOutput: units })],
  ];
  for (const units of refused) {
    for (const [field, result] of place(units)) {
      assert.deepEqual(result, unavailable("invalid-amount"), field + " " + String(units).slice(0, 30));
    }
  }
  // The last two are not exact as a JavaScript number, so any conversion would change their text.
  for (const units of ["1", "9", "10", "9007199254740993", U64_MAX]) {
    const result = shown(view({ amount: units }, { expectedOutput: units, worstOutput: units }));
    assert.deepEqual([result.amount.units, result.expectedOutput.units, result.worstOutput.units], [units, units, units]);
  }
});

test("a worst output above the expected output is refused at every digit length", () => {
  const samples = ["1", "2", "9", "10", "11", "99", "100", "2475000", "2500000", "9007199254740992", "9007199254740993",
    "9999999999999999999", "10000000000000000000", "18446744073709551614", U64_MAX];
  let tickets = 0;
  for (const worstOutput of samples) {
    for (const expectedOutput of samples) {
      const result = view({}, { worstOutput, expectedOutput });
      if (BigInt(worstOutput) <= BigInt(expectedOutput)) {
        const { worstOutput: worst, expectedOutput: expected } = shown(result);
        assert.deepEqual([worst.units, expected.units], [worstOutput, expectedOutput]);
        tickets += 1;
      } else {
        assert.deepEqual(result, unavailable("worst-output-above-expected"), worstOutput + " over " + expectedOutput);
      }
    }
  }
  assert.equal(tickets, samples.length * (samples.length + 1) / 2);
});

test("a non-zero Bark fee is refused and a missing one never reads as zero", () => {
  for (const barkFeeBps of [1, 25, 68, -1, 0.5, Number.MIN_VALUE, 1n, -1n, 10_000n]) {
    assert.deepEqual(view({ barkFeeBps }), unavailable("bark-fee-not-zero"), String(barkFeeBps));
  }
  for (const barkFeeBps of [undefined, null, "", "0", "25", false, Number.NaN, Infinity, [], [0], {}]) {
    assert.deepEqual(view({ barkFeeBps }), unavailable("bark-fee-unknown"), String(barkFeeBps));
  }
  for (const barkFeeBps of [0, -0, 0n]) assert.ok(Object.is(shown(view({ barkFeeBps })).barkFeeBps, 0));
});

test("a ticket is shown only for the token that the embed was signed for", () => {
  assert.deepEqual(marketTicketEmbedView({ ...BUY, tokenMint: OTHER_TOKEN }, TOKEN, NOW), unavailable("token-not-embedded"));
  // The embed was signed for the quote asset, which is no licence to show the token.
  assert.deepEqual(marketTicketEmbedView(BUY, QUOTE_ASSET, NOW), unavailable("token-not-embedded"));
  for (const embedMint of [undefined, null, "", TOKEN.toLowerCase(), TOKEN + " ", [TOKEN]]) {
    assert.deepEqual(marketTicketEmbedView(BUY, embedMint, NOW), unavailable("token-not-embedded"));
  }
});

test("a mint must be an address that the embed verifier accepts", () => {
  // The last three have a plausible length: a wrong alphabet, too many bytes and too few bytes.
  for (const mint of [undefined, null, "", 7, "SOL", "<b>SOL</b>", TOKEN + "\n", [TOKEN], "0".repeat(44), "z".repeat(44), "2".repeat(32)]) {
    // The same bad mint on both sides: agreement with the embed must not stand in for an address.
    assert.deepEqual(marketTicketEmbedView({ ...BUY, tokenMint: mint }, mint, NOW), unavailable("invalid-token"), String(mint));
    assert.deepEqual(view({ quoteMint: mint }), unavailable("invalid-token"), String(mint));
  }
  assert.deepEqual(view({ quoteMint: TOKEN }), unavailable("invalid-token"));
});

test("only a devnet ticket is shown", () => {
  for (const network of ["mainnet", "mainnet-beta", "localnet", "testnet", "Devnet", "", null, undefined]) {
    assert.deepEqual(view({ network }), unavailable("network-not-devnet"), String(network));
  }
});

test("a malformed ticket or clock gives a reason and never throws", () => {
  for (const ticket of [undefined, null, "buy", 1, true, () => BUY]) {
    assert.deepEqual(marketTicketEmbedView(ticket, TOKEN, NOW), unavailable("invalid-ticket"));
  }
  for (const now of [undefined, null, String(NOW), BigInt(NOW), NOW + 0.5, -1, Number.NaN, Infinity, 2 ** 53, new Date(0)]) {
    assert.deepEqual(marketTicketEmbedView(BUY, TOKEN, now), unavailable("invalid-clock"), String(now));
  }
});

test("no getter is run and no inherited field is read", () => {
  const good: Record<string, unknown> = { ...BUY };
  const quote: Record<string, unknown> = { ...QUOTE };
  for (const [record, key] of [...Object.keys(good).map((key) => [good, key] as const), ...Object.keys(quote).map((key) => [quote, key] as const)]) {
    const accessor = Object.defineProperty({ ...record }, key, {
      enumerable: true, get: () => assert.fail("getter run for " + key),
    });
    const { [key]: value, ...rest } = record;
    const inherited = Object.assign(Object.create({ [key]: value }), rest);
    for (const bent of [accessor, inherited]) {
      const ticket = record === good ? bent : { ...good, quote: bent };
      assert.equal(marketTicketEmbedView(ticket, TOKEN, NOW).state, "unavailable", key);
    }
  }
});

test("an unavailable view repeats no ticket value and is frozen", () => {
  const MARK = "marker-from-the-ticket";
  const results = [
    ...Object.keys(BUY).filter((key) => key !== "quote").map((key) => view({ [key]: MARK })),
    ...Object.keys(QUOTE).map((key) => view({}, { [key]: MARK })),
    marketTicketEmbedView(MARK, TOKEN, NOW), marketTicketEmbedView(BUY, MARK, NOW), marketTicketEmbedView(BUY, TOKEN, MARK),
  ];
  for (const result of results) {
    assert.deepEqual(Object.keys(result), ["state", "reason", "message"]);
    assert.equal(result.state, "unavailable");
    assert.ok(!JSON.stringify(result).includes(MARK));
    assert.ok(Object.isFrozen(result));
  }
});

test("a verified embed shows its own ticket and the verdict stays the same", () => {
  // A 32-byte test placeholder, never a real credential.
  const policy = { secret: "ticket-view-test-secret-".padEnd(32, "x"), partners: { "token-page": { enabled: true, origins: [] } } };
  const fields = { partnerId: "token-page", mint: TOKEN, theme: "dark" as const, expiresAt: NOW + 60 };
  const request = { ...fields, signature: signEmbed(fields, policy.secret) };
  assert.deepEqual(verifyEmbed(request, policy, NOW), { ok: true });
  assert.equal(shown(marketTicketEmbedView(BUY, request.mint, NOW)).side, "buy");
  assert.deepEqual(verifyEmbed(request, policy, NOW), { ok: true });
  // Pointing the signed URL at another token breaks its signature. The old mint refuses that token's ticket.
  assert.deepEqual(verifyEmbed({ ...request, mint: OTHER_TOKEN }, policy, NOW), { ok: false, reason: "bad-signature" });
  assert.deepEqual(marketTicketEmbedView({ ...BUY, tokenMint: OTHER_TOKEN }, request.mint, NOW), unavailable("token-not-embedded"));
});
