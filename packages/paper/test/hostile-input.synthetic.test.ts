import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePaperConfig } from "../src/config.js";
import { nonempty, validId, validTime } from "../src/validation.js";
import { rankFixture } from "./fixtures/rank.synthetic.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic paper config rejects malformed rank records and base-unit spellings", () => {
  const config = rankFixture.config;
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...config, ...synthetic.reserved },
    { ...config, status: synthetic.huge },
    { ...config, foundingAllocationUnits: synthetic.unsafe },
    { ...config, foundingAllocationUnits: "-1" },
    { ...config, foundingAllocationUnits: "1\n" },
    { ...config, rankThresholds: [config.rankThresholds[0], , config.rankThresholds[1]] },
    { ...config, rankThresholds: [config.rankThresholds[0], { ...config.rankThresholds[1], ...synthetic.reserved }] },
  ]) assert.throws(() => parsePaperConfig(input));
  assert.equal(parsePaperConfig(config).foundingAllocationUnits, 1000000n);
});

test("synthetic paper primitive validation rejects wrong types and unsafe timestamps", () => {
  for (const input of [null, [], {}, synthetic.unsafe, synthetic.reserved]) {
    assert.equal(nonempty(input), false);
    assert.equal(validId(input, "paper:"), false);
    assert.equal(validTime(input), false);
  }
  assert.equal(validTime("-1"), false);
  assert.equal(validTime(synthetic.huge), false);
  assert.equal(validId(synthetic.huge, "paper:"), false);
  // Free text does not acquire an undocumented length cap.
  assert.equal(nonempty(synthetic.huge), true);
  assert.equal(validTime(0), true);
});
