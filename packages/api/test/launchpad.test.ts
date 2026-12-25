import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute } from "../src/index.js";

test("a legacy route carries no launchpad scope", () => {
  assert.equal(matchRoute("GET", "/orders/synthetic-order")?.route.launchpadScope, undefined);
});
