import test from "node:test";
import assert from "node:assert/strict";
import { evidence } from "../src/index.js";
import { FakeAstraSolClient } from "./fixtures/astrasol.synthetic.js";
import { renderFixture as f } from "./fixtures/render.synthetic.js";

test("AstraSol local port fake preserves distinct states and detached synthetic snapshots", async () => {
  const entries = [evidence("fact", "synthetic-source", { state: "observed", value: 12n })];
  for (const response of [
    { state: "unknown" } as const,
    { state: "unavailable" } as const,
    { state: "observed", value: entries } as const,
  ]) {
    const fake = new FakeAstraSolClient(response);
    assert.equal(fake.synthetic, true);
    const subject = { ...f.subject };
    const first = await fake.read(subject);
    const second = await fake.read(subject);
    assert.deepEqual(first, response);
    assert.deepEqual(first, second);
    assert.deepEqual(fake.requests, [subject, subject]);
    assert.notEqual(fake.requests[0], subject);
    if (first.state === "observed" && second.state === "observed") {
      assert.equal(first.value[0]?.value, 12n);
      assert.notEqual(first.value, second.value);
      assert.notEqual(first.value[0], entries[0]);
      assert.notEqual(first.value[0], second.value[0]);
    }
  }
});
