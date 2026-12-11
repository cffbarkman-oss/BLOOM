import assert from "node:assert/strict";
import test from "node:test";
import * as ledger from "@bark/ledger";

test("ledger does not expose the existing claim calculator or reward functions at runtime", () => {
  assert.equal("ClaimLedger" in ledger, false);
  assert.equal("routePayout" in ledger, false);
  assert.equal("splitReferral" in ledger, false);
});
