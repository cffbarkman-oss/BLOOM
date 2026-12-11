// Review test for CLAUDE-money-ledger-002 (medium).
// The history wrapper (the only replayable/checkpointed path into the F5 session)
// encodes bigint as {"integer":"-1"} and then refuses to decode a negative value, before
// the command reaches the session and before any frame is recorded. A delivery
// observation carrying a negative unexplained delta therefore throws out of append(),
// leaves no frame and no hold, while the same observation given to the session directly
// (or with a positive delta through the wrapper) quarantines the scope.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/money-ledger/CLAUDE-money-ledger-002.review.test.mjs
// Expected on 74c3c9a5: FAIL.
import assert from "node:assert/strict";
import test from "node:test";
import { openHistory } from "../../packages/frontier-ledger/dist/src/replay.js";
import {
  claim, collection, delivery, earning, grant, matrix, openSimulation, policy, price,
} from "../../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const negative = { ...delivery(3n), otherDeltas: [-1n] };

test("control: the session itself quarantines a delivery with a negative unexplained delta", () => {
  const s = openSimulation(policy(), () => 1n);
  s.accrue(earning(8n)); s.collect(collection(8n)); s.reserve(claim(3n), price, grant(claim(3n)));
  assert.throws(() => s.settle(negative), /unexplained delivery/);
  assert.equal(s.snapshot().held, true);
});

test("control: the history wrapper records and holds on a positive unexplained delta", () => {
  const h = openHistory(policy(), () => 1n, matrix);
  h.append({ kind: "accrue", args: [earning(8n)] });
  h.append({ kind: "collect", args: [collection(8n)] });
  h.append({ kind: "reserve", args: [claim(3n), price, grant(claim(3n))] });
  assert.equal(h.append({ kind: "settle", args: [{ ...delivery(3n), otherDeltas: [1n] }] }), "refused");
  assert.equal(h.snapshot().held, true);
});

test("the history wrapper records and holds on a negative unexplained delta", () => {
  const h = openHistory(policy(), () => 1n, matrix);
  h.append({ kind: "accrue", args: [earning(8n)] });
  h.append({ kind: "collect", args: [collection(8n)] });
  h.append({ kind: "reserve", args: [claim(3n), price, grant(claim(3n))] });
  const before = h.checkpoint().bytes.length;
  let outcome;
  try { outcome = h.append({ kind: "settle", args: [negative] }); } catch (error) { outcome = "threw " + error.message; }
  assert.equal(outcome, "refused", "append() did not return an outcome for the observation: " + outcome);
  assert.ok(h.checkpoint().bytes.length > before, "no frame was recorded for the contradictory observation");
  assert.equal(h.snapshot().held, true, "scope not held after a delivery with an unexplained negative delta");
});
