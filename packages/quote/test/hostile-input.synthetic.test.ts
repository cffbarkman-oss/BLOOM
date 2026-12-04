import assert from "node:assert/strict";
import { test } from "node:test";
import { validateDisclosure, createDisclosure } from "../src/disclosure.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";
import { canonicalJson } from "../src/hash.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic disclosure validator and constructor reject malformed fields without economics", () => {
  const quote = syntheticQuote();
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...quote, ...synthetic.reserved },
    { ...quote, action: synthetic.huge },
    { ...quote, minimumReceipt: { ...quote.minimumReceipt, units: "-1" } },
    { ...quote, asset: { ...quote.asset, decimals: synthetic.unsafe } },
  ]) {
    assert.ok(validateDisclosure(input).length > 0);
    assert.throws(() => createDisclosure(input));
  }
  assert.deepEqual(createDisclosure(quote), quote);
});

test("canonical JSON retains arbitrary JSON object fields as data and emits signed amount strings exactly", () => {
  const data = { synthetic: true, ...synthetic.reserved, sample: [synthetic.huge, "-1", -1n, synthetic.unsafe] };
  assert.deepEqual(JSON.parse(canonicalJson(data)), { ...data, sample: [synthetic.huge, "-1", "-1", synthetic.unsafe] });
  assert.throws(() => canonicalJson({ synthetic: true, sample: Number.POSITIVE_INFINITY }));
});
