import assert from "node:assert/strict";
import test from "node:test";
import { PAPER_ROUTES, matchRoute } from "../src/routes.js";
import { WIRE_ROUTES, WIRE_SCHEMAS } from "../src/wire.js";

test("paper records route policy requires exact paper mode, bound read scope and write idempotency", () => {
  for (const route of PAPER_ROUTES) {
    assert.equal(route.auth, "key");
    const wire = WIRE_ROUTES[route.path]!;
    assert.ok(wire.response);
    assert.equal(matchRoute(route.method, route.path)?.route, route);
    if (route.method === "GET") {
      assert.equal(route.paperScope, "read");
      assert.equal(wire.query?.mode?.required, true);
      assert.deepEqual(wire.query?.mode?.schema, { const: "paper" });
      assert.equal(wire.body, undefined);
    } else {
      assert.equal(route.paperScope, "read+paper-write");
      assert.equal(route.idempotencyRequired, true);
      assert.ok(wire.body);
      assert.equal(wire.query, undefined);
    }
    assert.equal(/(?:simulate|fill|quote|review|leaderboard|competition)$/.test(route.path), false);
  }
});
test("intent wire schemas are exact decimal, closed shapes and deny quote/fill authority", () => {
  const intent = WIRE_SCHEMAS.PaperRecordIntentDto!;
  assert.equal(intent.oneOf?.length, 2);
  for (const branch of intent.oneOf ?? []) {
    assert.equal(branch.additionalProperties, false);
    assert.equal(branch.properties?.mode?.const, "paper");
    assert.equal(branch.properties?.baseUnits?.type, "string");
    assert.equal(branch.properties?.baseUnits?.maxLength, 128);
    assert.equal(branch.properties?.quoteUnits, undefined);
    assert.equal(branch.properties?.allInQuoteUnits, undefined);
    assert.equal(branch.properties?.fill, undefined);
  }
  const reset = WIRE_ROUTES["/v1/paper/accounts/:accountId/reset"]!.body!;
  assert.equal(reset.properties?.confirm?.const, true);
  const record = WIRE_SCHEMAS.PaperOrderRecordDto!;
  assert.equal(record.properties?.simulator?.const, "reference-naive");
  assert.equal(record.additionalProperties, false);
});
