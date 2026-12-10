import test from "node:test";
import assert from "node:assert/strict";
import { evidence } from "../src/index.js";
import { FakeAstraSolClient } from "./fixtures/astrasol.synthetic.js";
import { renderFixture as f } from "./fixtures/render.synthetic.js";

test("AstraSol local port fake returns distinct states without transport", async () => {
  const entries = [evidence("fact", "synthetic-source", { state: "observed", value: 12n })];
  for (const response of [
    { state: "unknown" } as const,
    { state: "unavailable" } as const,
    { state: "observed", value: entries } as const,
  ]) {
    const fake = new FakeAstraSolClient(response);
    assert.equal(fake.synthetic, true);
    assert.deepEqual(await fake.read(f.subject), response);
    assert.deepEqual(fake.requests, [f.subject]);
  }
});
