import assert from "node:assert/strict";
import { test } from "node:test";
import { accountView, communityView, supportView, type R1Source,
  type CommunitySnapshot, type SupportSnapshot } from "../src/index.js";

const observedAt = "2026-12-04T00:00:00.000Z";
function source<T>(value: T, coverage: "observed" | "partial" | "truncated" | "unknown" = "observed"): R1Source<T> {
  return { synthetic: true, evidence: { state: "observed", value, observedAt, source: "synthetic-test", coverage } };
}

test("R1 account binding exposes no session or wallet proof, balance or eligibility inference", () => {
  const view = accountView("event", true);
  assert.equal(view.mode, "event");
  assert.equal(view.synthetic, true);
  assert.equal(view.state, "frontier-pending");
  assert.equal(view.action, "blocked");
  assert.equal(view.data?.binding, "authenticated-account");
  assert.deepEqual(view.data?.walletProof, { status: "frontier-pending", item: "F9" });
  assert.deepEqual(view.data?.balances, { status: "frontier-pending", item: "F9" });
  assert.deepEqual(view.data?.eligibility, { status: "frontier-pending", item: "F14" });
  assert.equal(view.data?.browserSession.status, "unavailable");
  assert.equal(view.data?.chain.status, "unavailable");
});

test("R1 community only advertises an empty scoped visible query with observed coverage", () => {
  const value: CommunitySnapshot = { announcements: [], chat: [], moderation: [], appeals: [], feed: [] };
  const absent = communityView("demo", "synthetic-project");
  assert.equal(absent.state, "partial");
  assert.equal(absent.data?.snapshot.evidence.state, "unavailable");
  const empty = communityView("demo", "synthetic-project", source(value));
  assert.equal(empty.state, "empty");
  assert.equal(empty.data?.snapshot.evidence.observedAt, observedAt);
  assert.equal(empty.action, "blocked");
  assert.equal(empty.freshness, "not-established");
  assert.equal(communityView("demo", "synthetic-project", source(value, "truncated")).state, "partial");
  assert.equal(communityView("demo", "synthetic-project", source(value, "unknown")).state, "partial");
  const { synthetic: _flag, ...unqualified } = source(value);
  assert.equal(communityView("demo", "synthetic-project", unqualified).data?.snapshot.evidence.state, "unavailable");
});

test("R1 support never equates an absent inbox with observed empty or payment eligibility", () => {
  const value: SupportSnapshot = { items: [] };
  const absent = supportView("demo");
  assert.equal(absent.state, "partial");
  assert.equal(absent.data?.snapshot.evidence.value, null);
  const empty = supportView("demo", source(value));
  assert.equal(empty.state, "empty");
  assert.equal(empty.data?.snapshot.evidence.observedAt, observedAt);
  assert.deepEqual(empty.data?.paymentAmount, { status: "frontier-pending", item: "F15" });
  assert.equal(empty.data?.responseTarget.status, "unavailable");
  assert.equal(supportView("demo", source(value, "partial")).state, "partial");
  const { synthetic: _flag, ...unqualified } = source(value);
  assert.equal(supportView("demo", unqualified).data?.snapshot.evidence.state, "unavailable");
});

test.todo("TODO(frontier: F9) — R1 account session, proof, balance and independent exit require approved identity binding");
test.todo("TODO(frontier: F14) — R1 community and support real read transport require scoped privacy/counsel approval");
test.todo("TODO(frontier: F15) — R1 support payment amount and settlement remain pending F4 qualified evidence");
