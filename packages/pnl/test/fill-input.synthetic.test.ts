import assert from "node:assert/strict";
import { test } from "node:test";
import { computePosition, PnlError, type Fill } from "../src/pnl.js";

test("AUD-173: the position input boundary rejects an unsupported fill direction", () => {
  const buy: Fill & { synthetic: true } = {
    synthetic: true, id: "a", wallet: "synthetic-wallet", mint: "synthetic-mint",
    at: 10, side: "buy", baseSize: 1n, quoteSize: 100n,
  };
  const invalid = { ...buy, id: "b", at: 20, side: "unknown", quoteSize: 150n };
  // Simulate an untyped caller crossing the public input boundary.
  assert.throws(
    () => computePosition([buy, invalid as unknown as Fill], buy.wallet, buy.mint),
    (error: unknown) => error instanceof PnlError && /side/.test(error.message),
  );
});
