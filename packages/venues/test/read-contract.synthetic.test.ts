import assert from "node:assert/strict";
import { test } from "node:test";
import { ReadTransportError } from "@bark/solana";
import { parseBackpackAssets, resolvePreferred, resolveToken, resolveWithOverrides } from "../src/backpack.js";
import { DexScreenerVenue } from "../src/dexscreener.js";
import { parseDexScreenerPairs } from "../src/dexscreener-pairs.js";
import { HeliusVenue } from "../src/helius.js";

test("AUD-120: repeated registry identities are one candidate across all resolvers", () => {
  const original = {
    synthetic: true, symbol: "EXAMPLE", coingeckoId: "example",
    tokens: [{ blockchain: "Solana", contractAddress: "A" }],
  };
  const { assets } = parseBackpackAssets([original, {
    ...original, tokens: [{ blockchain: "SOLANA", contractAddress: "A" }],
  }]);
  const results = [
    resolveToken(assets, original.symbol, "solana"),
    resolvePreferred(assets, original.symbol),
    resolveWithOverrides(assets, original.symbol, undefined, { EXAMPLE: "solana" }),
  ];
  for (const result of results) {
    assert.equal(result.status, "found");
    assert.equal(result.contractAddress, "A");
    assert.equal(result.coingeckoId, "example");
  }
});

test("AUD-120: distinct metadata is unknown while distinct contracts remain ambiguous", () => {
  const first = { synthetic: true, symbol: "EXAMPLE", coingeckoId: "example", tokens: [{ blockchain: "Solana", contractAddress: "A" }] };
  const same = { ...first, coingeckoId: "another-id" };
  const distinct = { ...first, tokens: [{ blockchain: "Solana", contractAddress: "B" }] };
  const resolveAll = (rows: unknown[]) => {
    const { assets } = parseBackpackAssets(rows);
    return [resolveToken(assets, first.symbol, "solana"), resolvePreferred(assets, first.symbol),
      resolveWithOverrides(assets, first.symbol, undefined, { EXAMPLE: "solana" })];
  };
  for (const result of resolveAll([same, first])) {
    assert.equal(result.status, "found");
    assert.equal(result.contractAddress, "A");
    assert.equal(result.coingeckoId, null);
  }
  for (const result of resolveAll([first, first, distinct])) {
    assert.equal(result.status, "ambiguous");
    assert.deepEqual(result.candidates, ["A", "B"]);
  }
});

test("AUD-122: both DexScreener reads and the offline parser accept explicit empty observations", async () => {
  for (const pairs of [null, []]) {
    const envelope = { synthetic: true, schemaVersion: "1", pairs };
    const venue = new DexScreenerVenue({ fetch: async () => Response.json(envelope) });
    assert.deepEqual(await venue.getPairs("MINT"), []);
    assert.deepEqual(await venue.search("SYMBOL"), []);
    assert.equal(await venue.getToken("MINT"), null);
    assert.deepEqual(parseDexScreenerPairs(envelope), { pairs: [], skipped: 0 });
  }
});

test("AUD-122: incompatible DexScreener envelopes are unavailable, not empty observations", async () => {
  for (const envelope of [{ synthetic: true, schemaVersion: "1" }, { synthetic: true, pairs: {} }]) {
    const venue = new DexScreenerVenue({ fetch: async () => Response.json(envelope) });
    await assert.rejects(venue.getPairs("MINT"), ReadTransportError);
    await assert.rejects(venue.search("SYMBOL"), ReadTransportError);
    assert.throws(() => parseDexScreenerPairs(envelope), /expected an array/);
  }
});

const host = "das.example.invalid";
const asset = {
  synthetic: true, id: "MINT", interface: "FungibleToken", authorities: [],
  ownership: { frozen: false, delegated: false },
  mutable: false, burnt: false,
};
const helius = (fetch: NonNullable<ConstructorParameters<typeof HeliusVenue>[0]>["fetch"]) =>
  new HeliusVenue({ baseUrl: "https://" + host, apiKey: "synthetic", fetch });

test("AUD-125: DAS distinguishes explicit empty and nonempty successful reads", async () => {
  for (const assets of [[], [asset]]) {
    const venue = helius(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string; id: string };
      return Response.json({
        synthetic: true, jsonrpc: "2.0", id: body.id,
        result: body.method === "getAssetBatch" ? assets : { items: assets },
      });
    });
    assert.deepEqual(await venue.getAssets(["MINT"]), assets);
    assert.deepEqual(await venue.getAssetsByOwner("OWNER"), assets);
  }
});

test("AUD-125/113: DAS HTTP failure is a typed shared diagnostic rather than an empty observation", async () => {
  const venue = helius(async () => Response.json({ synthetic: true, status: "unavailable" }, { status: 503 }));
  for (const read of [() => venue.getAssets(["MINT"]), () => venue.getAssetsByOwner("OWNER")]) {
    await assert.rejects(read, (error: unknown) => {
      assert.ok(error instanceof ReadTransportError);
      assert.deepEqual(error.toJSON(), { code: 503, status: 503, host });
      assert.equal(error.message, "HTTP failure (code=503, status=503, host=" + host + ")");
      assert.equal(error.debugDetail(), undefined);
      return true;
    });
  }
});

test("AUD-125: incomplete successful DAS response envelopes are protocol errors", async () => {
  const venue = helius(async () => Response.json({ synthetic: true, result: {} }));
  await assert.rejects(venue.getAssets(["MINT"]), ReadTransportError);
  await assert.rejects(venue.getAssetsByOwner("OWNER"), ReadTransportError);
});

test.todo("AUD-113 TODO(frontier: F16) FRONTIER-WORK F16: protected shared HTTP client and CLI diagnostics use the common sanitized error");
