import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspect } from "node:util";
import { ReadTransportError, type FetchLike } from "@bark/solana";
import { HeliusVenue } from "../src/helius.js";
import { VenueAuthRequiredError } from "../src/types.js";

type AdditionalReadMethod = "getAccountInfo" | "getMultipleAccounts" | "getTransaction"
  | "getSignaturesForAddress" | "getProgramAccounts" | "getTokenLargestAccounts"
  | "getTokenAccountBalance" | "getTokenSupply" | "getLatestBlockhash";

const fixtures = JSON.parse(readFileSync(new URL("../../test/fixtures/helius-read.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: true;
  getAssetBatch: { synthetic: true; result: unknown[] };
  getAssetsByOwner: { synthetic: true; result: { synthetic: true; items: unknown[] } };
  getSlot: { synthetic: true; result: number };
} & Record<AdditionalReadMethod, { synthetic: true; result: unknown }>;
const syntheticCredential = "synthetic +&?# fixture";
const mainnet = "https://mainnet.helius-rpc.com";
const devnet = "https://devnet.helius-rpc.com";

function fixtureFetch(origin: string): { fetch: FetchLike; requests: unknown[] } {
  const requests: unknown[] = [];
  return {
    requests,
    fetch: async (endpoint, init) => {
      const url = new URL(endpoint);
      assert.equal(url.origin, origin);
      assert.equal(url.pathname, "/");
      assert.equal(url.hash, "");
      assert.equal(url.username, "");
      assert.equal(url.password, "");
      assert.deepEqual([...url.searchParams], [["api-key", syntheticCredential]]);
      assert.equal(init?.method, "POST");
      assert.equal(init.redirect, "error");
      assert.equal(new Headers(init.headers).get("content-type"), "application/json");
      const request = JSON.parse(String(init.body)) as { method: string };
      requests.push(request);
      assert.ok(request.method !== "synthetic" && Object.hasOwn(fixtures, request.method));
      const method = request.method as Exclude<keyof typeof fixtures, "synthetic">;
      assert.equal(fixtures.synthetic, true);
      assert.equal(fixtures[method].synthetic, true);
      return Response.json(fixtures[method]);
    },
  };
}

test("S111 synthetic DAS getAssetBatch replays at the configured read origin", async () => {
  const { fetch, requests } = fixtureFetch(devnet);
  const venue = new HeliusVenue({ baseUrl: devnet + "/", apiKey: syntheticCredential, fetch });
  assert.deepEqual(await venue.getAssets([]), []);
  assert.deepEqual(requests, []);
  assert.deepEqual(await venue.getAssets(["synthetic-mint"]), fixtures.getAssetBatch.result);
  assert.deepEqual(requests, [{
    jsonrpc: "2.0", id: "bark-das", method: "getAssetBatch", params: { ids: ["synthetic-mint"] },
  }]);
});

test("S111 synthetic DAS getAssetsByOwner replays at the configured read origin", async () => {
  const { fetch, requests } = fixtureFetch(devnet);
  const venue = new HeliusVenue({ baseUrl: devnet, apiKey: syntheticCredential, fetch });
  assert.deepEqual(await venue.getAssetsByOwner("synthetic-owner", 7), fixtures.getAssetsByOwner.result.items);
  assert.deepEqual(requests, [{
    jsonrpc: "2.0", id: "bark-das-owner", method: "getAssetsByOwner",
    params: { ownerAddress: "synthetic-owner", page: 1, limit: 7 },
  }]);
});

test("S111 synthetic shared RPC getSlot uses the default or selected read host", async () => {
  for (const baseUrl of [undefined, mainnet, devnet + "/"]) {
    const { fetch, requests } = fixtureFetch(baseUrl?.replace(/\/$/, "") ?? devnet);
    const venue = new HeliusVenue({ baseUrl, apiKey: syntheticCredential, fetch });
    assert.equal(await venue.rpc.getSlot(), fixtures.getSlot.result);
    assert.deepEqual(requests, [{
      jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "confirmed" }],
    }]);
  }
});

test("S111 synthetic shared RPC replays every other typed read method", async () => {
  const mint = "synthetic-mint";
  const owner = "synthetic-owner";
  const confirmed = { commitment: "confirmed" };
  const accountConfig = { encoding: "base64", ...confirmed };
  const cases: ReadonlyArray<{
    method: AdditionalReadMethod;
    read: (venue: HeliusVenue) => Promise<unknown>;
    params: unknown[];
    expected: unknown;
  }> = [
    { method: "getAccountInfo", read: v => v.rpc.getAccountInfo(mint), params: [mint, accountConfig], expected: null },
    { method: "getMultipleAccounts", read: v => v.rpc.getMultipleAccounts([mint, owner]),
      params: [[mint, owner], accountConfig], expected: [null, null] },
    { method: "getTransaction", read: v => v.rpc.getTransaction("synthetic-signature"),
      params: ["synthetic-signature", { encoding: "jsonParsed", ...confirmed, maxSupportedTransactionVersion: 1 }],
      expected: null },
    { method: "getSignaturesForAddress", read: v => v.rpc.getSignaturesForAddress(mint, { limit: 2 }),
      params: [mint, { limit: 2 }], expected: [] },
    { method: "getProgramAccounts", read: v => v.rpc.getProgramAccounts(owner, accountConfig),
      params: [owner, accountConfig], expected: [] },
    { method: "getTokenLargestAccounts", read: v => v.rpc.getTokenLargestAccounts(mint),
      params: [mint, confirmed], expected: [] },
    { method: "getTokenAccountBalance", read: v => v.rpc.getTokenAccountBalance(mint),
      params: [mint, confirmed], expected: { synthetic: true, amount: "7", decimals: 0 } },
    { method: "getTokenSupply", read: v => v.rpc.getTokenSupply(mint), params: [mint, confirmed],
      expected: { synthetic: true, amount: "123", decimals: 0, uiAmount: 123, uiAmountString: "123" } },
    { method: "getLatestBlockhash", read: v => v.rpc.getLatestBlockhash(), params: [confirmed],
      expected: { synthetic: true, blockhash: "synthetic-blockhash", lastValidBlockHeight: 456 } },
  ];
  for (const { method, read, params, expected } of cases) {
    const { fetch, requests } = fixtureFetch(devnet);
    const venue = new HeliusVenue({ baseUrl: devnet, apiKey: syntheticCredential, fetch });
    // Each fixture represents a fresh client at request id 1.
    assert.deepEqual(await read(venue), expected, method);
    assert.deepEqual(requests, [{ jsonrpc: "2.0", id: 1, method, params }]);
  }
});

test("S111 whitespace-only credentials are refused before fetch", () => {
  let requests = 0;
  const fetch: FetchLike = async () => {
    requests++;
    throw new Error("unexpected synthetic fetch");
  };
  assert.throws(() => new HeliusVenue({ baseUrl: devnet, apiKey: "  ", fetch }), VenueAuthRequiredError);
  assert.equal(requests, 0);
});

test("S111 rejects Sender and other non-read URLs before fetch", () => {
  let requests = 0;
  const fetch: FetchLike = async () => {
    requests++;
    throw new Error("unexpected synthetic fetch");
  };
  const rejected = [
    "https://sender.helius-rpc.com",
    "https://sender.helius-rpc.com/fast",
    "https://sender-slc.helius-rpc.com/fast",
    "https://slc-sender.helius-rpc.com/fast",
    "https://api.helius.xyz/v0/transactions",
    "https://staked.helius-rpc.com",
    "https://beta.helius-rpc.com",
    mainnet + "/fast",
    mainnet + "/sendTransaction",
    devnet + "/sendTransaction",
    devnet + "/fast",
    devnet + "/unused/..",
    devnet + "/%2e",
    devnet + "//",
    devnet + "\\",
    devnet + "/ ",
    " " + devnet,
    devnet.toUpperCase(),
    devnet + "?method=sendTransaction",
    devnet + "?",
    devnet + "#sendTransaction",
    devnet + "#",
    "https://synthetic-user@" + new URL(devnet).host,
    "http://" + new URL(devnet).host,
    devnet + ":444",
    devnet + ":443",
    devnet + ".example.invalid",
    "https://example.invalid/",
    "not-a-url",
  ];
  for (const baseUrl of rejected) {
    assert.throws(() => new HeliusVenue({ baseUrl, apiKey: syntheticCredential, fetch }), Error, baseUrl);
  }
  assert.equal(requests, 0);
});

test("S111 does not allow generic RPC submission or unknown methods", async () => {
  let requests = 0;
  const fetch: FetchLike = async () => {
    requests++;
    return Response.json({ synthetic: true, jsonrpc: "2.0", id: 1, result: null });
  };
  const venue = new HeliusVenue({ baseUrl: devnet, apiKey: syntheticCredential, fetch });
  for (const method of ["sendTransaction", "sendRawTransaction", "simulateTransaction", "sendBundle", "requestAirdrop", "unknownMethod"]) {
    await assert.rejects(venue.rpc.call(method));
  }
  assert.equal(requests, 0);
});

test("S111 rejected endpoint configuration and provider errors redact credentials", async () => {
  const credentialMarker = "synthetic-fixture-marker";
  const fetch: FetchLike = async (_endpoint, init) => {
    const request = JSON.parse(String(init?.body)) as { method: string; id: unknown };
    if (request.method === "getSlot") {
      return Response.json({
        synthetic: true, jsonrpc: "2.0", id: request.id,
        error: { code: -32602, message: credentialMarker, data: { credential: credentialMarker } },
      });
    }
    if (request.method === "getTokenLargestAccounts") {
      // A result with no `value`: malformed, not "this mint has no holders".
      return Response.json({ synthetic: true, jsonrpc: "2.0", id: request.id, result: { credential: credentialMarker } });
    }
    return Response.json({ synthetic: true, credential: credentialMarker }, { status: 401 });
  };
  assert.throws(() => new HeliusVenue({
    baseUrl: devnet + "?fixture=" + credentialMarker, apiKey: credentialMarker, fetch,
  }), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!String(error).includes(credentialMarker));
    assert.ok(!JSON.stringify(error).includes(credentialMarker));
    assert.ok(!error.stack?.includes(credentialMarker));
    assert.equal(error.cause, undefined);
    return true;
  });
  const venue = new HeliusVenue({ baseUrl: devnet, apiKey: credentialMarker, fetch });
  // CLAUDE-decoders-016: the keyed endpoint is an ECMAScript private field in both the
  // venue and its RPC client, so serializing or inspecting either never prints the key.
  assert.equal(venue.rpc.host, new URL(devnet).host);
  for (const holder of [venue, venue.rpc]) {
    assert.equal((holder as unknown as { endpoint?: unknown }).endpoint, undefined);
    assert.ok(!JSON.stringify(holder).includes(credentialMarker));
    assert.ok(!inspect(holder, { depth: Infinity, showHidden: true }).includes(credentialMarker));
  }
  for (const read of [() => venue.getAssets(["synthetic-mint"]), () => venue.getAssetsByOwner("synthetic-owner")]) {
    await assert.rejects(read, (error: unknown) => {
      assert.ok(error instanceof ReadTransportError);
      assert.deepEqual(error.toJSON(), { status: 401, code: 401, host: new URL(devnet).host });
      assert.ok(!String(error).includes(credentialMarker));
      assert.ok(!JSON.stringify(error).includes(credentialMarker));
      assert.ok(!error.stack?.includes(credentialMarker));
      assert.equal(error.cause, undefined);
      assert.equal(error.debugDetail(), undefined);
      return true;
    });
  }
  await assert.rejects(venue.rpc.getSlot(), (error: unknown) => {
    assert.ok(error instanceof ReadTransportError);
    assert.deepEqual(error.toJSON(), { status: 200, code: -32602, host: new URL(devnet).host });
    assert.ok(!String(error).includes(credentialMarker));
    assert.ok(!JSON.stringify(error).includes(credentialMarker));
    assert.ok(!error.stack?.includes(credentialMarker));
    assert.equal(error.cause, undefined);
    assert.equal(error.debugDetail(), undefined);
    return true;
  });
  // CLAUDE-decoders-017: the shared RPC rejects a malformed result instead of returning [],
  // and the typed error carries neither the credential nor the provider body.
  await assert.rejects(venue.rpc.getTokenLargestAccounts("synthetic-mint"), (error: unknown) => {
    assert.ok(error instanceof ReadTransportError);
    assert.equal(error.message, "invalid response (code=0, status=unknown, host=" + new URL(devnet).host + ")");
    assert.deepEqual(error.toJSON(), { status: null, code: 0, host: new URL(devnet).host });
    assert.ok(!String(error).includes(credentialMarker));
    assert.ok(!JSON.stringify(error).includes(credentialMarker));
    assert.ok(!error.stack?.includes(credentialMarker));
    assert.equal(error.cause, undefined);
    assert.equal(error.debugDetail(), undefined);
    return true;
  });
});
