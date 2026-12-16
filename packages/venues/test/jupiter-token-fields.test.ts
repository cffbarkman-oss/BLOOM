import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM, encodeBase58 } from "@bark/solana";
import {
  JupiterTokenFieldError,
  JupiterVenue,
  hasJupiterTag,
  parseJupiterToken,
  type JupiterField,
  type JupiterTokenFields,
} from "../src/jupiter.js";

// Bodies follow the Tokens V2 search item shape recorded by res-safety-live-shape-verification
// (9 Dec 2026, lite-api.jup.ag). The raw payloads were not kept, so the values are synthetic except
// the BONK identity and market numbers captured in docs/venues.md (8 Nov 2026). Offline: every
// fetch is a stub.

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const DEV = encodeBase58(new Uint8Array(32).fill(7));
const POOL = encodeBase58(new Uint8Array(32).fill(9));
const CURVE_MINT = encodeBase58(new Uint8Array(32).fill(11));

function stats(): Record<string, number> {
  return {
    priceChange: -1.4, holderChange: 0.01, liquidityChange: 0.2, volumeChange: 3.1,
    buyVolume: 1_000, sellVolume: 900, buyOrganicVolume: 500, sellOrganicVolume: 400,
    numBuys: 10, numSells: 9, numTraders: 15, numOrganicBuyers: 5, numNetBuyers: 1,
  };
}

/** Full shape: a traded SPL Token mint with every key the live check saw. */
function fullRecord(): Record<string, unknown> {
  return {
    id: BONK,
    name: "Bonk",
    symbol: "Bonk",
    icon: "icon-bonk",
    decimals: 5,
    dev: DEV,
    circSupply: 87_994_262_088_037.05,
    totalSupply: 87_994_262_088_037.05,
    tokenProgram: SPL_TOKEN_PROGRAM.toBase58(),
    holderCount: 1_027_409,
    fdv: 243_652_745.93,
    mcap: 243_652_745.93,
    usdPrice: 2.7689605277859273e-6,
    priceBlockId: 386_123_456,
    liquidity: 5_896_757.83,
    stats5m: stats(),
    stats1h: stats(),
    stats6h: stats(),
    stats24h: stats(),
    firstPool: { id: POOL, createdAt: "2023-05-11T00:00:00Z" },
    audit: {
      mintAuthorityDisabled: true,
      freezeAuthorityDisabled: true,
      topHoldersPercentage: 31.4,
      devBalancePercentage: 0,
      devMints: 1,
    },
    organicScore: 79.76,
    organicScoreLabel: "high",
    isVerified: true,
    tags: ["community", "strict", "verified"],
    createdAt: "2024-06-07T00:00:00Z",
    updatedAt: "2026-12-09T00:29:43.123456Z",
  };
}

/** Partial shape: a fresh Token-2022 pump token on its curve (no holderCount, no top-holder share). */
function curveRecord(): Record<string, unknown> {
  return {
    id: CURVE_MINT,
    name: "Curve",
    symbol: "CRV",
    decimals: 6,
    dev: DEV,
    tokenProgram: TOKEN_2022_PROGRAM.toBase58(),
    usdPrice: 0.0000041,
    mcap: 4_100,
    fdv: 4_100,
    liquidity: 0,
    priceBlockId: 386_123_999,
    stats1h: stats(),
    audit: {
      mintAuthorityDisabled: true,
      freezeAuthorityDisabled: false,
      devBalancePercentage: 12.5,
      devMints: 3,
      devMigrations: 0,
    },
    organicScore: 0,
    organicScoreLabel: "low",
    isVerified: false,
    tags: ["token-2022"],
    launchpad: "pump.fun",
    createdAt: "2026-12-09T00:20:00Z",
    updatedAt: "2026-12-09T00:29:48+01:00",
  };
}

function venueFor(body: unknown, urls: string[] = []): JupiterVenue {
  return new JupiterVenue({
    fetch: async (input) => {
      urls.push(String(input));
      return Response.json(body);
    },
  });
}

function observed<T>(field: string, value: T): JupiterField<T> {
  return { status: "observed", field, value };
}

function unknown(field: string): JupiterField<never> {
  return { status: "unknown", field, reason: "field-missing" };
}

/** Every state-carrying field of a parsed record, by property name. */
function stateFields(token: JupiterTokenFields): [string, JupiterField<unknown>][] {
  const { mint: _mint, name: _name, symbol: _symbol, decimals: _decimals, ...rest } = token;
  return Object.entries(rest) as [string, JupiterField<unknown>][];
}

function refusedAt(field: string, expected: string) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof JupiterTokenFieldError, String(error));
    assert.equal(error.name, "JupiterTokenFieldError");
    assert.equal(error.field, field);
    assert.equal(error.expected, expected);
    assert.equal(error.message, "Jupiter token field " + field + ": expected " + expected);
    return true;
  };
}

describe("jupiter token fields", () => {
  test("a full recorded-shape record parses each key it carries", () => {
    const token = parseJupiterToken(fullRecord());
    assert.deepEqual(token, {
      mint: BONK,
      name: "Bonk",
      symbol: "Bonk",
      decimals: 5,
      icon: observed("icon", "icon-bonk"),
      tokenProgram: observed("tokenProgram", SPL_TOKEN_PROGRAM.toBase58()),
      isVerified: observed("isVerified", true),
      tags: observed("tags", ["community", "strict", "verified"]),
      organicScore: observed("organicScore", 79.76),
      organicScoreLabel: observed("organicScoreLabel", "high"),
      holderCount: observed("holderCount", 1_027_409),
      mintAuthorityDisabled: observed("audit.mintAuthorityDisabled", true),
      freezeAuthorityDisabled: observed("audit.freezeAuthorityDisabled", true),
      topHoldersPercentage: observed("audit.topHoldersPercentage", 31.4),
      devBalancePercentage: observed("audit.devBalancePercentage", 0),
      devMints: observed("audit.devMints", 1),
      devMigrations: unknown("audit.devMigrations"),
      dev: observed("dev", DEV),
      launchpad: unknown("launchpad"),
      graduatedPool: unknown("graduatedPool"),
      graduatedAt: unknown("graduatedAt"),
      createdAt: observed("createdAt", Date.UTC(2024, 5, 7)),
      updatedAt: observed("updatedAt", Date.UTC(2026, 11, 9, 0, 29, 43, 123)),
      priceBlockId: observed("priceBlockId", 386_123_456),
      usdPrice: observed("usdPrice", 2.7689605277859273e-6),
      mcap: observed("mcap", 243_652_745.93),
      fdv: observed("fdv", 243_652_745.93),
      liquidity: observed("liquidity", 5_896_757.83),
    });
    assert.deepEqual(hasJupiterTag(token, "strict"), observed("tags", true));
    assert.deepEqual(hasJupiterTag(token, "verified"), observed("tags", true));
    assert.deepEqual(hasJupiterTag(token, "token-2022"), observed("tags", false));
    // The tag list is a copy, frozen: a caller cannot rewrite what Jupiter sent.
    assert.ok(token.tags.status === "observed" && Object.isFrozen(token.tags.value));
  });

  test("a partial curve record keeps absent keys unknown", () => {
    const token = parseJupiterToken(curveRecord());
    assert.deepEqual(token.holderCount, unknown("holderCount"));
    assert.deepEqual(token.topHoldersPercentage, unknown("audit.topHoldersPercentage"));
    assert.deepEqual(token.icon, unknown("icon"));
    assert.deepEqual(token.graduatedPool, unknown("graduatedPool"));
    assert.deepEqual(token.graduatedAt, unknown("graduatedAt"));
    // Zeros and false values that Jupiter did send stay observed values, not unknown.
    assert.deepEqual(token.isVerified, observed("isVerified", false));
    assert.deepEqual(token.organicScore, observed("organicScore", 0));
    assert.deepEqual(token.devMigrations, observed("audit.devMigrations", 0));
    assert.deepEqual(token.liquidity, observed("liquidity", 0));
    assert.deepEqual(token.freezeAuthorityDisabled, observed("audit.freezeAuthorityDisabled", false));
    assert.deepEqual(token.launchpad, observed("launchpad", "pump.fun"));
    assert.deepEqual(token.updatedAt, observed("updatedAt", Date.UTC(2026, 11, 8, 23, 29, 48)));
    assert.deepEqual(hasJupiterTag(token, "strict"), observed("tags", false));
  });

  test("an identity-only record leaves every other field unknown", () => {
    const token = parseJupiterToken({ id: BONK, name: "Bonk", symbol: "Bonk", decimals: 5 });
    const fields = stateFields(token);
    assert.equal(fields.length, 24);
    for (const [name, value] of fields) {
      assert.equal(value.status, "unknown", name);
      assert.ok(value.status === "unknown" && value.reason === "field-missing", name);
    }
    // Unknown tags are never "not tagged".
    assert.deepEqual(hasJupiterTag(token, "strict"), unknown("tags"));
  });

  test("null values and a null audit are unknown, never disabled", () => {
    const record = fullRecord();
    record.isVerified = null;
    record.tags = null;
    record.organicScore = null;
    record.holderCount = null;
    record.audit = null;
    const token = parseJupiterToken(record);
    assert.deepEqual(token.isVerified, unknown("isVerified"));
    assert.deepEqual(token.tags, unknown("tags"));
    assert.deepEqual(token.organicScore, unknown("organicScore"));
    assert.deepEqual(token.holderCount, unknown("holderCount"));
    for (const name of ["mintAuthorityDisabled", "freezeAuthorityDisabled", "topHoldersPercentage"] as const) {
      assert.deepEqual(token[name], unknown("audit." + name));
    }

    const nullFlags = fullRecord();
    nullFlags.audit = { mintAuthorityDisabled: null, freezeAuthorityDisabled: null };
    const flags = parseJupiterToken(nullFlags);
    assert.deepEqual(flags.mintAuthorityDisabled, unknown("audit.mintAuthorityDisabled"));
    assert.deepEqual(flags.freezeAuthorityDisabled, unknown("audit.freezeAuthorityDisabled"));
  });

  test("empty audit and empty tags are distinct from absent ones", () => {
    const record = fullRecord();
    record.audit = {};
    record.tags = [];
    const token = parseJupiterToken(record);
    assert.deepEqual(token.mintAuthorityDisabled, unknown("audit.mintAuthorityDisabled"));
    assert.deepEqual(token.devMints, unknown("audit.devMints"));
    assert.deepEqual(token.tags, observed("tags", []));
    assert.deepEqual(hasJupiterTag(token, "verified"), observed("tags", false));
  });

  test("wrong types and out-of-range values are refused by key", () => {
    const cases: [string, (record: Record<string, unknown>) => void, string, string][] = [
      ["string verified flag", (r) => { r.isVerified = "false"; }, "isVerified", "a boolean"],
      ["numeric verified flag", (r) => { r.isVerified = 1; }, "isVerified", "a boolean"],
      ["tags as one string", (r) => { r.tags = "strict"; }, "tags", "an array of strings"],
      ["tags holding a number", (r) => { r.tags = ["strict", 1]; }, "tags", "an array of strings"],
      ["tags as an object", (r) => { r.tags = { 0: "strict" }; }, "tags", "an array of strings"],
      ["organic score as text", (r) => { r.organicScore = "79.76"; }, "organicScore", "a number from 0 to 100"],
      ["organic score above 100", (r) => { r.organicScore = 100.5; }, "organicScore", "a number from 0 to 100"],
      ["negative organic score", (r) => { r.organicScore = -1; }, "organicScore", "a number from 0 to 100"],
      ["infinite organic score", (r) => { r.organicScore = Infinity; }, "organicScore", "a number from 0 to 100"],
      ["organic label as number", (r) => { r.organicScoreLabel = 3; }, "organicScoreLabel", "a string"],
      ["fractional holder count", (r) => { r.holderCount = 1.5; }, "holderCount", "a non-negative safe integer"],
      ["negative holder count", (r) => { r.holderCount = -1; }, "holderCount", "a non-negative safe integer"],
      ["holder count as digits", (r) => { r.holderCount = "1027409"; }, "holderCount", "a non-negative safe integer"],
      ["audit as text", (r) => { r.audit = "none"; }, "audit", "an object or null"],
      ["audit as a list", (r) => { r.audit = []; }, "audit", "an object or null"],
      [
        "mint flag as text",
        (r) => { r.audit = { mintAuthorityDisabled: "true" }; },
        "audit.mintAuthorityDisabled",
        "a boolean",
      ],
      [
        "freeze flag as number",
        (r) => { r.audit = { freezeAuthorityDisabled: 0 }; },
        "audit.freezeAuthorityDisabled",
        "a boolean",
      ],
      [
        "top holders above 100",
        (r) => { r.audit = { topHoldersPercentage: 150 }; },
        "audit.topHoldersPercentage",
        "a number from 0 to 100",
      ],
      [
        "fractional dev mints",
        (r) => { r.audit = { devMints: 2.5 }; },
        "audit.devMints",
        "a non-negative safe integer",
      ],
      ["dev not an address", (r) => { r.dev = "1111"; }, "dev", "a base58 32-byte public key"],
      ["dev with a bad letter", (r) => { r.dev = "0" + DEV.slice(1); }, "dev", "a base58 32-byte public key"],
      ["program as number", (r) => { r.tokenProgram = 7; }, "tokenProgram", "a base58 32-byte public key"],
      ["pool too short", (r) => { r.graduatedPool = "11111111111111111111111111111"; }, "graduatedPool", "a base58 32-byte public key"],
      // Base58 text of the right length that decodes to 23 or 33 bytes is not a public key.
      ["pool of 23 bytes", (r) => { r.graduatedPool = "2".repeat(32); }, "graduatedPool", "a base58 32-byte public key"],
      ["dev of 33 bytes", (r) => { r.dev = "z".repeat(44); }, "dev", "a base58 32-byte public key"],
      ["launchpad as object", (r) => { r.launchpad = { name: "pump.fun" }; }, "launchpad", "a string"],
      ["price as text", (r) => { r.usdPrice = "0.0000027"; }, "usdPrice", "a finite non-negative number"],
      ["negative liquidity", (r) => { r.liquidity = -5; }, "liquidity", "a finite non-negative number"],
      ["price slot negative", (r) => { r.priceBlockId = -1; }, "priceBlockId", "a non-negative safe integer"],
      ["icon as number", (r) => { r.icon = 1; }, "icon", "a string"],
    ];
    for (const [label, mutate, field, expected] of cases) {
      const record = fullRecord();
      mutate(record);
      assert.throws(() => parseJupiterToken(record), refusedAt(field, expected), label);
    }
  });

  test("identity keys are required and strictly typed", () => {
    const cases: [string, (record: Record<string, unknown>) => void, string, string][] = [
      ["missing id", (r) => { delete r.id; }, "id", "a base58 32-byte public key"],
      ["id not a mint", (r) => { r.id = "not-a-mint"; }, "id", "a base58 32-byte public key"],
      ["null name", (r) => { r.name = null; }, "name", "a string"],
      ["missing symbol", (r) => { delete r.symbol; }, "symbol", "a string"],
      ["decimals as text", (r) => { r.decimals = "5"; }, "decimals", "an integer from 0 to 255"],
      ["decimals above u8", (r) => { r.decimals = 256; }, "decimals", "an integer from 0 to 255"],
      ["fractional decimals", (r) => { r.decimals = 5.5; }, "decimals", "an integer from 0 to 255"],
    ];
    for (const [label, mutate, field, expected] of cases) {
      const record = fullRecord();
      mutate(record);
      assert.throws(() => parseJupiterToken(record), refusedAt(field, expected), label);
    }
    for (const value of [{}, null, "token", 5, [fullRecord()]]) {
      const expected = value !== null && typeof value === "object" && !Array.isArray(value)
        ? refusedAt("id", "a base58 32-byte public key")
        : refusedAt("(record)", "an object");
      assert.throws(() => parseJupiterToken(value), expected, JSON.stringify(value));
    }
  });

  test("timestamps must be real ISO 8601 instants", () => {
    const at = (value: unknown): JupiterField<number> => {
      const record = fullRecord();
      record.updatedAt = value;
      return parseJupiterToken(record).updatedAt;
    };
    assert.deepEqual(at("2026-12-09T00:29:43Z"), observed("updatedAt", Date.UTC(2026, 11, 9, 0, 29, 43)));
    assert.deepEqual(at("2026-12-09T00:29:43.9Z"), observed("updatedAt", Date.UTC(2026, 11, 9, 0, 29, 43, 900)));
    assert.deepEqual(at("2026-12-09T00:29:43.123999999Z"), observed("updatedAt", Date.UTC(2026, 11, 9, 0, 29, 43, 123)));
    assert.deepEqual(at("2026-12-09T01:29:43-02:30"), observed("updatedAt", Date.UTC(2026, 11, 9, 3, 59, 43)));
    assert.deepEqual(at("2024-02-29T00:00:00Z"), observed("updatedAt", Date.UTC(2024, 1, 29)));
    for (const bad of [
      "2026-02-30T00:00:00Z",
      "2025-02-29T00:00:00Z",
      "2026-12-09T24:00:00Z",
      "2026-12-09T23:59:60Z",
      "2026-12-09T00:29:43",
      "2026-12-09",
      "1969-12-31T23:59:59Z",
      "2026-12-09T00:29:43+24:00",
      "yesterday",
      "",
      1_765_240_183_000,
    ]) {
      assert.throws(() => at(bad), refusedAt("updatedAt", "an ISO 8601 UTC or offset timestamp"), String(bad));
    }
  });

  test("the error names the key but never quotes the value", () => {
    const record = fullRecord();
    record.organicScoreLabel = { detail: "provider-private-text" };
    assert.throws(() => parseJupiterToken(record), (error: unknown) => {
      assert.ok(error instanceof JupiterTokenFieldError);
      assert.ok(!error.message.includes("provider-private-text"));
      return true;
    });
  });

  test("getToken refuses a string verified flag instead of passing it on", async () => {
    // Before this change getToken copied isVerified as sent, so "false" became a truthy badge value.
    const record = fullRecord();
    record.isVerified = "false";
    await assert.rejects(venueFor([record]).getToken(BONK), refusedAt("isVerified", "a boolean"));
    await assert.rejects(venueFor([record]).search("bonk"), refusedAt("isVerified", "a boolean"));
    await assert.rejects(venueFor([record]).getMarket(BONK), refusedAt("isVerified", "a boolean"));
  });

  test("a body that is not a token list is refused", async () => {
    for (const body of [{ code: 429, message: "Too many requests" }, null, "[]", 0]) {
      const venue = venueFor(body);
      await assert.rejects(venue.tokenFields(BONK), refusedAt("(body)", "an array of token records"), JSON.stringify(body));
      await assert.rejects(venue.search("bonk"), refusedAt("(body)", "an array of token records"), JSON.stringify(body));
    }
    await assert.rejects(venueFor([fullRecord(), 7]).tokenFields(BONK), refusedAt("[1]", "an object"));
    // An empty response body reaches the decoder as undefined: refused, never "no tokens".
    const empty = new JupiterVenue({ fetch: async () => new Response("") });
    await assert.rejects(empty.getToken(BONK), refusedAt("(body)", "an array of token records"));
  });

  test("an empty list is no provider record, not a safe token", async () => {
    const urls: string[] = [];
    const venue = venueFor([], urls);
    assert.equal(await venue.tokenFields(BONK), null);
    assert.equal(await venue.getToken(BONK), null);
    assert.equal(await venue.getMarket(BONK), null);
    assert.deepEqual(await venue.search("bonk"), []);
    assert.equal(urls.length, 4);
    assert.ok(urls.every((url) => url.startsWith("https://lite-api.jup.ag/tokens/v2/search?query=")));
  });

  test("tokenFields picks the record whose id is the mint", async () => {
    const other = curveRecord();
    const venue = venueFor([other, fullRecord()]);
    const token = await venue.tokenFields(BONK);
    assert.equal(token?.mint, BONK);
    assert.deepEqual(token?.holderCount, observed("holderCount", 1_027_409));
    assert.equal(await venue.tokenFields(POOL), null);
  });

  test("identity and market keep unknown values out", async () => {
    const venue = venueFor([fullRecord(), curveRecord()]);
    assert.deepEqual(await venue.getToken(BONK), {
      mint: BONK, symbol: "Bonk", name: "Bonk", decimals: 5, logoUri: "icon-bonk", verified: true,
    });
    const record = curveRecord();
    delete record.isVerified;
    delete record.usdPrice;
    const partial = venueFor([record]);
    // Unknown verification is left out of the identity, never written as false.
    assert.deepEqual(await partial.getToken(CURVE_MINT), {
      mint: CURVE_MINT, symbol: "CRV", name: "Curve", decimals: 6,
    });
    const market = await partial.getMarket(CURVE_MINT);
    assert.equal(market?.priceUsd, null);
    assert.equal(market?.marketCapUsd, 4_100);
    assert.equal(market?.liquidityUsd, 0);
    assert.equal(market?.source, "jupiter");
    assert.deepEqual(
      (await venue.search("bonk")).map((identity) => identity.verified),
      [true, false],
    );
  });
});
