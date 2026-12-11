import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrder } from "@bark/venues";
import { renderOrder } from "../src/providers.js";

const fixture = { synthetic: true, profile: "test", lastValidBlockHeight: "42", otherAmountThreshold: "101",
  inputMint: "input", outputMint: "output" };

test("AUD-102 displays the inclusive validity boundary and unknown expiry", () => {
  const order = parseOrder(fixture);
  assert.match(renderOrder(order, 41n), /1 blocks left/);
  assert.match(renderOrder(order, 42n), /0 blocks left/);
  assert.match(renderOrder(order, 43n), /EXPIRED/);
  assert.match(renderOrder(parseOrder({}), 1n), /expiry +unknown/);
});

test("AUD-103 displays the threshold in its own mint for both modes", () => {
  assert.match(renderOrder(parseOrder(fixture), null), /min out +101 base units of output/);
  assert.match(renderOrder(parseOrder({ ...fixture, swapMode: "ExactOut" }), null), /max in +101 base units of input/);
});
