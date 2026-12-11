import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFee, VENUE_ATTRIBUTION } from "../src/attribution.js";

test("Jupiter accepts a rate inside its range and reports the platform cut", () => {
  const result = checkFee("jupiter", 100);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.netBps, 80, "Jupiter keeps 20% of a 100 bps fee");
});

test("Jupiter refuses rates outside 50-255 bps", () => {
  const below = checkFee("jupiter", 10);
  const above = checkFee("jupiter", 300);
  assert.equal(below.ok, false);
  assert.equal(above.ok, false);
  if (!below.ok) assert.match(below.reason, /50-255/);
});

test("the boundaries are inclusive", () => {
  assert.equal(checkFee("jupiter", 50).ok, true);
  assert.equal(checkFee("jupiter", 255).ok, true);
});

test("a venue with no attribution field refuses any fee", () => {
  const result = checkFee("pumpfun", 100);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /no attribution field/);
});

test("a link venue pays one fixed rate, not a range", () => {
  assert.equal(checkFee("raydiumLaunchLab", 10).ok, true);
  const wrong = checkFee("raydiumLaunchLab", 50);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.reason, /fixed 10 bps/);
});

test("a vault has nothing to distribute at zero, and a builder fee needs approval", () => {
  assert.equal(checkFee("meteoraDbc", 0).ok, false);
  assert.equal(checkFee("meteoraDbc", 30).ok, true);
  assert.equal(checkFee("velocity", 0).ok, false);
  assert.equal(checkFee("velocity", 5).ok, true);
});

test("negative and non-integer fees are refused before the venue is consulted", () => {
  assert.equal(checkFee("jupiter", -1).ok, false);
  assert.equal(checkFee("jupiter", 10.5).ok, false);
});

test("an undeclared venue is an error, not a silent success", () => {
  const result = checkFee("unknown-venue", 100);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /no declared attribution/);
});

test("every declared mechanism is one of the five documented kinds", () => {
  const kinds = new Set(Object.values(VENUE_ATTRIBUTION).map((m) => m.kind));
  for (const kind of kinds) {
    assert.ok(["referral", "link", "vault", "builder", "none"].includes(kind));
  }
  assert.equal(Object.keys(VENUE_ATTRIBUTION).length, 5);
});
