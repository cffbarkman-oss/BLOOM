import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BackpackVenue, parseBackpackAssets, parseBackpackTicker, perpBasis,
  resolvePreferred, resolveToken, resolveWithOverrides,
} from "../src/backpack.js";
import { parseDexScreenerPairs, summariseDexVenues } from "../src/dexscreener-pairs.js";
import { GoPlusVenue, securityFactors } from "../src/goplus.js";
import { moonshotSold } from "../src/moonshot.js";
import { isStale, PythVenue } from "../src/pyth.js";
import { VenueUnavailableError } from "../src/types.js";

test("AUD-135: a Pyth observation requires complete, representable price and uncertainty", async () => {
  const valid = { price: "12345", conf: "0", expo: -2, publish_time: 1_000 };
  const venueFor = (price: unknown) => new PythVenue({
    fetch: async () => Response.json({ synthetic: true, parsed: [{ id: "abc", price }] }),
  });
  const [observed] = await venueFor(valid).latestPrices(["abc"]);
  assert.equal(observed.price, 123.45);
  assert.equal(observed.confidence, 0);
  assert.equal(isStale(observed, 60, 1_030), false);
  for (const change of [
    { conf: undefined }, { conf: "" }, { conf: "-1" }, { conf: 10 },
    { price: "" }, { price: "0" }, { price: "1.2" }, { price: 12345 },
    { expo: 309 }, { expo: -324 }, { expo: 0.5 }, { expo: undefined },
    { publish_time: undefined }, { publish_time: -1 }, { publish_time: 1.5 },
  ]) {
    await assert.rejects(venueFor({ ...valid, ...change }).latestPrices(["abc"]), VenueUnavailableError);
  }
});

test("AUD-136: agreeing prices from two venues measure zero spread", () => {
  const identity = { chainId: "solana", baseToken: { address: "A" }, quoteToken: { address: "B" } };
  const parsed = parseDexScreenerPairs([
    { synthetic: true, ...identity, dexId: "a", pairAddress: "p1", priceUsd: "10" },
    { synthetic: true, ...identity, dexId: "b", pairAddress: "p2", priceUsd: "10" },
  ]);
  const { spread } = summariseDexVenues(parsed.pairs);
  assert.deepEqual(spread, { low: 10, high: 10, lowVenue: "a", highVenue: "b", ratio: 1 });
  assert.equal(summariseDexVenues(parsed.pairs.slice(0, 1)).spread, null);
});

test("AUD-137: Moonshot's read-only sold-share report requires consistent inventory", () => {
  assert.deepEqual(moonshotSold({ totalSupply: 100n, curveAmount: 0n }), { soldBps: 10_000, soldPpm: 1_000_000 });
  assert.deepEqual(moonshotSold({ totalSupply: 100n, curveAmount: 100n }), { soldBps: 0, soldPpm: 0 });
  assert.throws(() => moonshotSold({ totalSupply: 0n, curveAmount: 0n }));
  assert.throws(() => moonshotSold({ totalSupply: 100n, curveAmount: 101n }), RangeError);
  assert.throws(() => moonshotSold({ totalSupply: 100n, curveAmount: -1n }), RangeError);
});

test("AUD-142: Backpack ticker identity must match both requested basis instruments", async () => {
  const spot = parseBackpackTicker({ synthetic: true, symbol: "ABC_USDC", lastPrice: "100" });
  const perp = parseBackpackTicker({ synthetic: true, symbol: "ABC_USDC_PERP", lastPrice: "100" });
  const base = "ABC";
  const quote = "USDC";
  const matching = new BackpackVenue({
    fetch: async (input) => Response.json(String(input).endsWith("ABC_USDC_PERP") ? perp : spot),
  });
  assert.equal((await matching.basis(base, quote)).basisBps, 0);
  assert.throws(() => perpBasis(spot.symbol, perp, perp.symbol, spot), VenueUnavailableError);
  const misrouted = new BackpackVenue({ fetch: async () => Response.json(spot) });
  await assert.rejects(misrouted.basis(base, quote), VenueUnavailableError);
  await assert.rejects(misrouted.ticker(perp.symbol), VenueUnavailableError);
});

test("AUD-143: blank Backpack registry contracts cannot resolve as known addresses", () => {
  const payload = [
    { synthetic: true, symbol: "ABC", tokens: [
      { blockchain: "Solana", contractAddress: "" },
      { blockchain: " ", contractAddress: "address" },
      { blockchain: "Ethereum", contractAddress: "  " },
      { blockchain: "Base", contractAddress: "valid-address" },
    ] },
    { synthetic: true, symbol: "NATIVE", tokens: [] },
  ];
  const { assets, skipped } = parseBackpackAssets(payload);
  assert.equal(skipped, 3);
  assert.deepEqual(assets[0].tokens, [{ blockchain: "Base", contractAddress: "valid-address" }]);
  assert.equal(resolveToken(assets, "ABC", "solana").status, "missing");
  assert.equal(resolveToken(assets, "NATIVE", "solana").status, "missing");
  const preferred = resolvePreferred(assets, "ABC");
  assert.equal(preferred.status === "found" ? preferred.contractAddress : null, "valid-address");
  const override = resolveWithOverrides(assets, "ABC", undefined, { ABC: "solana" });
  assert.equal(override.status === "found" ? override.contractAddress : null, "valid-address");
  // The public helpers also accept assets directly, rather than only parsed registries.
  const direct = [{ symbol: "ABC", displayName: "ABC", coingeckoId: null, tokens: payload[0].tokens }];
  assert.equal(resolveToken(direct, "ABC", "solana").status, "missing");
  const preferredDirect = resolvePreferred(direct, "ABC");
  assert.equal(preferredDirect.status === "found" ? preferredDirect.contractAddress : null, "valid-address");
  const overrideDirect = resolveWithOverrides(direct, "ABC", undefined, { ABC: "solana" });
  assert.equal(overrideDirect.status === "found" ? overrideDirect.contractAddress : null, "valid-address");
});

test("AUD-144: GoPlus holder counts accept only nonnegative safe integers", async () => {
  for (const [input, expected] of [
    [null, null], [undefined, null], ["", null], [" ", null], [-1, null], [1.5, null], ["1.5", null],
    [2 ** 53, null], ["9007199254740992", null], ["1e2", null], ["10\n", null], [true, null],
    ["abc", null], [0, 0], ["0", 0], ["123", 123], [123, 123],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  ] as const) {
    const venue = new GoPlusVenue({
      fetch: async () => Response.json({ synthetic: true, result: { m: { holder_count: input } } }),
    });
    const result = await venue.tokenSecurity("m");
    assert.notEqual(result, null);
    assert.equal(result?.holderCount, expected, "holder_count " + String(input));
  }
  // CLAUDE-decoders-011: an absent or malformed transfer fee or hook is unknown (null).
  // Only an observed empty value means "none", and an observed value is kept as reported.
  const revoked = { status: "0", authority: [] };
  const read = async (fields: Record<string, unknown>) => {
    const venue = new GoPlusVenue({
      fetch: async () => Response.json({ synthetic: true, result: { m: {
        mintable: revoked, freezable: revoked, closable: revoked, balance_mutable_authority: revoked,
        trusted_token: 1, ...fields,
      } } }),
    });
    const result = await venue.tokenSecurity("m");
    assert.ok(result !== null && result !== undefined);
    return result;
  };
  const absent = await read({});
  assert.equal(absent.transferFee, null);
  assert.equal(absent.transferHook, null);
  for (const malformed of [null, "", "fee", 0, 1, true, []]) {
    assert.equal((await read({ transfer_fee: malformed })).transferFee, null, "transfer_fee " + JSON.stringify(malformed));
  }
  for (const malformed of [null, "", "hook", 0, 1, true, {}, { length: 1 }]) {
    assert.equal((await read({ transfer_hook: malformed })).transferHook, null, "transfer_hook " + JSON.stringify(malformed));
  }
  const none = await read({ transfer_fee: {}, transfer_hook: [] });
  assert.deepEqual(none.transferFee, {});
  assert.deepEqual(none.transferHook, []);
  assert.deepEqual(securityFactors(none).map(({ id, severity }) => [id, severity]), [
    ["mint-authority", 0], ["freeze-authority", 0], ["close-authority", 0], ["balance-authority", 0],
  ]);
  const fee = { synthetic: true, rate: "1" };
  const hook = [{ synthetic: true, address: "hook-program" }];
  const present = await read({ transfer_fee: fee, transfer_hook: hook });
  assert.deepEqual(present.transferFee, fee);
  assert.deepEqual(present.transferHook, hook);
  assert.deepEqual(securityFactors(present).slice(4).map(({ id, severity }) => [id, severity]), [
    ["transfer-fee", 0.5], ["transfer-hook", 0.7],
  ]);
});
