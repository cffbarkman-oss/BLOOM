import assert from "node:assert/strict";
import { test } from "node:test";
import { BirdeyeVenue } from "../src/birdeye.js";
import { FomoVenue } from "../src/fomo.js";
import { HeliusVenue } from "../src/helius.js";
import { PumpFunVenue } from "../src/pumpfun.js";
import { VenueAuthRequiredError, VenueUnavailableError } from "../src/types.js";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

test("read-only provider requests refuse absent and empty credentials before fetching", async (t) => {
  let calls = 0;
  const fetch = async (): Promise<Response> => {
    calls++;
    throw new Error("unexpected provider request");
  };
  for (const apiKey of [undefined, ""]) {
    const options = { apiKey, fetch };
    const birdeye = new BirdeyeVenue(options);
    const pump = new PumpFunVenue(options);
    const fomo = new FomoVenue(options);
    const requests = [
      () => birdeye.price("SyntheticMint"),
      () => birdeye.getMarket("SyntheticMint"),
      () => birdeye.getToken("SyntheticMint"),
      () => birdeye.search("synthetic"),
      () => pump.getMarket("SyntheticMint"),
      () => pump.getToken("SyntheticMint"),
      () => pump.search("synthetic"),
      () => fomo.getToken("SyntheticMint"),
      () => fomo.search("synthetic"),
    ];
    for (const request of requests) {
      await assert.rejects(request, VenueAuthRequiredError);
    }
    assert.throws(() => new HeliusVenue(options), VenueAuthRequiredError);
  }
  assert.equal(calls, 0);

  await t.test("decoders-020: a crafted id never reaches a keyed provider request", async () => {
    let sent = 0;
    const keyed = { apiKey: "synthetic-key", fetch: async (): Promise<Response> => {
      sent++;
      throw new Error("unexpected provider request");
    } };
    const birdeye = new BirdeyeVenue(keyed);
    const pump = new PumpFunVenue(keyed);
    const fomo = new FomoVenue(keyed);
    for (const id of ["", "x/../../v1/admin", "mint?x=1", "..", "%2e%2e", BONK + "#", " " + BONK, BONK + "1111"]) {
      for (const request of [
        () => birdeye.price(id), () => birdeye.getMarket(id), () => birdeye.getToken(id),
        () => pump.getMarket(id), () => pump.getToken(id), () => fomo.getToken(id),
      ]) {
        await assert.rejects(request, VenueUnavailableError, JSON.stringify(id));
      }
    }
    assert.equal(sent, 0, "no request, so no X-API-KEY or Authorization header, leaves for a rejected id");
  });

  await t.test("decoders-020: a valid mint keeps the same keyed request URL", async () => {
    const seen: Array<[string, string | null]> = [];
    const keyed = { apiKey: "synthetic-key", fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      seen.push([String(input), headers.get("authorization") ?? headers.get("x-api-key")]);
      return Response.json({ synthetic: true });
    } };
    await new BirdeyeVenue(keyed).price(BONK);
    await new PumpFunVenue(keyed).getToken(BONK);
    await new PumpFunVenue(keyed).getMarket(BONK);
    await new FomoVenue(keyed).getToken(BONK);
    assert.deepEqual(seen, [
      ["https://public-api.birdeye.so/defi/price?address=" + BONK, "synthetic-key"],
      ["https://frontend-api.pump.fun/coins/" + BONK, "Bearer synthetic-key"],
      ["https://frontend-api.pump.fun/coins/" + BONK, "Bearer synthetic-key"],
      ["https://evm-data.prod-edge.fomo.family/v1/tokens/" + BONK, "Bearer synthetic-key"],
    ]);
  });
});
