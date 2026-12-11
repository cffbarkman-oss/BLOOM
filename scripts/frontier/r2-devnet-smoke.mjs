// The shared R1 smoke requires the devnet F12 flags and verifies the devnet genesis before fixture reads.
import "./r1-devnet-smoke.mjs";
import assert from "node:assert/strict";
import { BarkApiClient } from "@bark/api-client";
import { unwrapFixture } from "../../apps/web/dist/src/fixture-envelope.synthetic.js";
import { fixtureServer } from "../../apps/web/dist/src/preview.js";
const server=fixtureServer();
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
try {
  const client=new BarkApiClient("http://127.0.0.1:"+server.address().port, async (url, init) =>
    unwrapFixture(await fetch(url, init), new URL(url)));
  const catalog=await client.request("GET /market/discovery",{});
  assert.equal(catalog.state,"observed");
  assert.ok(catalog.results.length>0 && catalog.results.every(row=>row.listing.value?.admission.reason==="bark-origin-observed"));
  console.log("Devnet guard passed. Synthetic marketplace reads passed on loopback.");
} finally {
  await new Promise(resolve=>server.close(resolve));
}
