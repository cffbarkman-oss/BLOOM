import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";

const paper = "/v1/paper/leaderboard";
const creator = "/v1/creators/rankings";

test("ranking routes are closed read-only contracts with distinct provenance", () => {
  for (const path of [paper, creator]) {
    const route = matchRoute("GET", path)?.route;
    assert.equal(route?.auth, "key");
    assert.equal(route?.complianceTag, "publication");
    assert.equal(matchRoute("POST", path), null);
    assert.equal(WIRE_ROUTES[path]?.body, undefined);
    assert.ok(WIRE_ROUTES[path]?.response);
  }
  assert.deepEqual(WIRE_ROUTES[paper]?.query?.period?.schema.enum, ["day", "week", "all-time"]);
  assert.equal(WIRE_ROUTES[paper]?.query?.period?.required, true);
  assert.equal(WIRE_SCHEMAS.PaperLeaderboardDto?.properties?.simulated?.const, true);
  assert.equal(WIRE_SCHEMAS.PaperLeaderboardRowDto?.properties?.simulated?.const, true);
  assert.equal(WIRE_SCHEMAS.CreatorRankingRowDto?.properties?.observed?.const, true);
});
