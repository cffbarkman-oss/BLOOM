import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfigurationA, parseConfigurationA } from "../src/config.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic planning config parser rejects malformed JSON types without computing a curve", () => {
  const config = loadConfigurationA();
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...config, ...synthetic.reserved },
    { ...config, status: synthetic.huge },
    { ...config, maxSupply: synthetic.unsafe },
    { ...config, openingPrice: "-1" },
  ]) assert.throws(() => parseConfigurationA(input));
  assert.deepEqual(parseConfigurationA(config), config);
});
