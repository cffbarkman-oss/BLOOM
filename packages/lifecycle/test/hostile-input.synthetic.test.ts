import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEvent, encodeJSON, evidence, record, text, timestamp } from "../src/codec.js";
import { parseLifecyclePolicy } from "../src/policy.js";
import { SYNTHETIC_TIME, syntheticEvent } from "./fixtures/event.synthetic.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic lifecycle parser checks closed structures and numeric types", () => {
  const event = syntheticEvent();
  const wire = JSON.parse(encodeJSON(event));
  for (const input of [
    null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...wire, ...synthetic.reserved },
    { ...wire, type: synthetic.huge },
    { ...wire, step: { ...wire.step, unusedReserves: {
      ...wire.step.unusedReserves, value: [{ asset: { ...wire.step.unusedReserves.value[0].asset, decimals: synthetic.unsafe }, units: "1" }],
    } } },
  ]) assert.throws(() => decodeEvent(input));
  assert.deepEqual(decodeEvent(wire), event);
  const signed = { ...wire, step: { ...wire.step, unusedReserves: {
    ...wire.step.unusedReserves, value: [{ ...wire.step.unusedReserves.value[0], units: "-9007199254740993" }],
  } } };
  // Signed wire units are exact observations, not an authorization or calculated amount.
  const decoded = decodeEvent(signed).step.unusedReserves;
  assert.equal(decoded.status, "observed");
  if (decoded.status === "observed") assert.equal(decoded.value[0].units, -9007199254740993n);
});

test("synthetic lifecycle primitives preserve strings but reject malformed shape", () => {
  for (const value of [null, [], synthetic.unsafe]) {
    assert.throws(() => text(value));
    assert.throws(() => timestamp(value));
    assert.throws(() => record(value, ["status"]));
    assert.throws(() => evidence(value, text));
  }
  assert.equal(text(synthetic.huge), synthetic.huge); // Free text has no declared length bound.
  assert.equal(text("-1"), "-1");
  assert.throws(() => timestamp(synthetic.huge));
  assert.throws(() => timestamp("-1"));
  assert.throws(() => record({ status: "unknown", ...synthetic.reserved }, ["status"]));
  assert.throws(() => evidence({ status: "unknown", ...synthetic.reserved }, text));
  assert.throws(() => evidence({ status: synthetic.huge }, text));
  assert.equal(timestamp(SYNTHETIC_TIME), SYNTHETIC_TIME);
});

test("synthetic lifecycle policy rejects hostile policy shapes", () => {
  const base = { synthetic: true, providerPolicies: { status: "unknown" } };
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...base, ...synthetic.reserved },
    { ...base, providerPolicies: { status: synthetic.huge } },
    { ...base, providerPolicies: { status: synthetic.unsafe } },
  ]) assert.throws(() => parseLifecyclePolicy(input));
  assert.deepEqual(parseLifecyclePolicy(base), base);
});

test("synthetic lifecycle JSON encoder preserves signed decimal observations and inert own keys", () => {
  const value = { synthetic: true, ...synthetic.reserved, sample: [synthetic.huge, -1n, synthetic.unsafe] };
  assert.deepEqual(JSON.parse(encodeJSON(value)), { ...value, sample: [synthetic.huge, "-1", synthetic.unsafe] });
});
