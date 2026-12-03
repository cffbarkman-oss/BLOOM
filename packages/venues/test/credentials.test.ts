import assert from "node:assert/strict";
import { test } from "node:test";
import { BirdeyeVenue } from "../src/birdeye.js";
import { FomoVenue } from "../src/fomo.js";
import { HeliusVenue } from "../src/helius.js";
import { PumpFunVenue } from "../src/pumpfun.js";
import { VenueAuthRequiredError } from "../src/types.js";

test("read-only provider requests refuse absent and empty credentials before fetching", async () => {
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
      () => birdeye.price("synthetic-mint"),
      () => birdeye.getMarket("synthetic-mint"),
      () => birdeye.getToken("synthetic-mint"),
      () => birdeye.search("synthetic"),
      () => pump.getMarket("synthetic-mint"),
      () => pump.getToken("synthetic-mint"),
      () => pump.search("synthetic"),
      () => fomo.getToken("synthetic-mint"),
      () => fomo.search("synthetic"),
    ];
    for (const request of requests) {
      await assert.rejects(request, VenueAuthRequiredError);
    }
    assert.throws(() => new HeliusVenue(options), VenueAuthRequiredError);
  }
  assert.equal(calls, 0);
});
