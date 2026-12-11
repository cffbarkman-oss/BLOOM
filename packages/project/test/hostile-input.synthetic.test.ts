import assert from "node:assert/strict";
import { test } from "node:test";
import { quickPreset, validateProjectConfig } from "../src/validate.js";
import { fixture } from "./fixtures/project.synthetic.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic project validation rejects malformed JSON field types and unexpected keys", () => {
  const config = quickPreset({ identity: fixture.identity, fixedSupply: fixture.fixedSupply });
  for (const value of [
    null, synthetic.huge, synthetic.unsafe, "-1",
    { ...config, ...synthetic.reserved },
    { ...config, path: { ...config.path, kind: synthetic.huge } },
    { ...config, supply: { ...config.supply, fixedSupply: { ...fixture.fixedSupply, units: "-1" } } },
    { ...config, supply: { ...config.supply, fixedSupply: {
      ...fixture.fixedSupply, asset: { ...fixture.fixedSupply.asset, decimals: synthetic.unsafe },
    } } },
  ]) assert.ok(validateProjectConfig(value).length > 0);
  assert.deepEqual(validateProjectConfig(config), []);
});
