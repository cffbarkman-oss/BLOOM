import assert from "node:assert/strict";
import test from "node:test";
import { AstraSolContractClient } from "../src/astrasol.js";
import { ASTRA_SOL_CAPABILITIES, type AstraSolRequest } from "../src/astrasol-contract.js";
import { ASTRA_SOL_FAKE_MODES, astraSolFixture, createAstraSolContractFake } from "./fixtures/astrasol-contract.synthetic.js";

for (const capability of ASTRA_SOL_CAPABILITIES) {
  test(`synthetic AstraSol HTTP contract: ${capability} preserves every response mode`, async () => {
    const subject = capability === "smart-wallets" ? { kind: "developer", wallet: "synthetic-wallet" } as const
      : astraSolFixture.subject;
    const request: AstraSolRequest = { version: "v1", capability, subject };
    const expectedCoverage = {
      ok: { examined: 4, total: 4 }, partial: { examined: 2, total: 4 },
      degraded: { examined: null, total: null }, stale: { examined: 4, total: 4 }, error: { examined: null, total: null },
    };
    for (const mode of ASTRA_SOL_FAKE_MODES) {
      const fake = createAstraSolContractFake(mode);
      const client = new AstraSolContractClient(fake.transport, capability);
      const response = await client.readCapability(request);
      assert.deepEqual(fake.requests, [request]);
      assert.equal(response.synthetic, true);
      assert.equal(response.version, "v1");
      assert.equal(response.capability, capability);
      assert.deepEqual(response.subject, subject);
      assert.equal(response.status, mode);
      assert.deepEqual(response.coverage, expectedCoverage[mode]);
      assert.equal(response.modelVersion, "synthetic-v1");
      assert.equal(response.provenance.method, `astrasol.${capability}`);
      assert.ok(response.limitations.length > 0);
      if (mode === "ok" || mode === "partial") {
        assert.equal(response.provenance.observedAt, astraSolFixture.observedAt);
        assert.equal(response.provenance.source, "synthetic-corpus");
        assert.deepEqual(response.confidence, { basis: "source-reported", score: 0.5 });
        assert.notEqual(response.output.value, null);
      } else {
        assert.equal(response.output.value, null);
        assert.equal(response.confidence, null);
        if (mode === "stale") {
          assert.equal(response.provenance.source, "synthetic-corpus");
          assert.ok(response.provenance.observedAt !== null && response.provenance.observedAt < astraSolFixture.observedAt);
        } else {
          assert.equal(response.provenance.observedAt, null);
          assert.equal(response.provenance.source, null);
        }
      }
      // Neither the fake nor the client needs a listening socket.
      assert.equal(fake.server.listening, false);
    }
  });
}

const request: AstraSolRequest = { version: "v1", capability: "discovery", subject: astraSolFixture.subject };

for (const required of ["provenance", "coverage"] as const) {
  test(`AstraSol client rejects HTTP body missing ${required}`, async () => {
    const fake = createAstraSolContractFake("ok", response => {
      const { [required]: _, ...incomplete } = response;
      return incomplete;
    });
    const client = new AstraSolContractClient(fake.transport, request.capability);
    await assert.rejects(client.readCapability(request), TypeError);
    // The original Bark port must not bypass contract validation.
    await assert.rejects(client.read(request.subject), TypeError);
  });
}

test("AstraSol client rejects response identity or version mismatches", async () => {
  const fakeIdentity = createAstraSolContractFake("ok", response => ({ ...response, subject: { kind: "token", mint: "another-synthetic-token" } }));
  const wrongCapability = createAstraSolContractFake("ok", response => ({ ...response, capability: "risk" }));
  const wrongVersion = createAstraSolContractFake("ok", response => ({ ...response, version: "v2" }));
  for (const fake of [fakeIdentity, wrongCapability, wrongVersion]) {
    const client = new AstraSolContractClient(fake.transport, request.capability);
    await assert.rejects(client.readCapability(request), TypeError);
  }
});

test("AstraSol fake serves only the local contract path and valid requests", async () => {
  const fake = createAstraSolContractFake();
  const reply = await fake.request(request);
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.headers, { "content-type": "application/json", "cache-control": "no-store" });
  assert.equal((await fake.request(request, "GET")).status, 404);
  assert.equal((await fake.request(request, "POST", "/another-path")).status, 404);
  assert.equal((await fake.request({ ...request, version: "v2" })).status, 400);
  assert.equal((await fake.request({ version: "v1", capability: "discovery" })).status, 400);
  assert.deepEqual(fake.requests, [request]);
});
