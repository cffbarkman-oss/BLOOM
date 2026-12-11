import assert from "node:assert/strict";
import test from "node:test";
import { PREFERRED_SUPPORT_POLICY, responseSla } from "../src/index.js";
import type { CaseEntry, SupportPolicy } from "../src/index.js";
import { baseEntry, opening } from "./fixtures/case.synthetic.js";

const policy: SupportPolicy = {
  ...PREFERRED_SUPPORT_POLICY,
  designation: "configured",
  responseTargetsMs: { ...PREFERRED_SUPPORT_POLICY.responseTargetsMs, trading: 60_000 },
};

test("configured response target measures elapsed time with an injected clock", () => {
  let now = "2026-01-01T00:01:00.000Z";
  const clock = () => now;
  const onDeadline = responseSla([opening], policy, clock);
  assert.equal(onDeadline.state, "pending");
  assert.equal(onDeadline.basis, "target-not-guarantee");
  assert.equal(onDeadline.dueAt, now);
  assert.deepEqual(onDeadline.firstResponse, { state: "unknown" });
  now = "2026-01-01T00:01:00.001Z";
  assert.equal(responseSla([opening], policy, clock).state, "breached");
});

test("first explicit support response met at deadline stays met", () => {
  const responded: CaseEntry = { ...baseEntry, id: "entry-response", type: "response-recorded",
    at: "2026-01-01T00:01:00.000Z", text: "Review started." };
  const snapshot = responseSla([opening, responded], policy, () => "2026-01-02T00:00:00Z");
  assert.equal(snapshot.state, "met");
  assert.deepEqual(snapshot.firstResponse, { state: "observed", at: responded.at });
});

test("late support response remains breached; notes and waiting status do not count", () => {
  const note: CaseEntry = { ...baseEntry, id: "entry-note", type: "note", role: "system", text: "Received.",
    at: "2026-01-01T00:00:01Z" };
  const waiting: CaseEntry = { ...baseEntry, id: "entry-wait", type: "status-changed", status: "waiting-on-user",
    at: "2026-01-01T00:00:02Z" };
  const late: CaseEntry = { ...baseEntry, id: "entry-late", type: "response-recorded", text: "Review started." };
  const clock = () => baseEntry.at;
  assert.equal(responseSla([opening, note, waiting], policy, clock).state, "breached");
  assert.equal(responseSla([opening, note, waiting, late], policy, clock).state, "breached");
  assert.throws(() => responseSla([opening, { ...late, role: "system" }], policy, clock));
});

test("PREFERRED defaults are placeholders and malformed targets or stale clocks fail closed", () => {
  const snap = responseSla([opening], PREFERRED_SUPPORT_POLICY, () => opening.at);
  assert.equal(snap.designation, "PREFERRED");
  assert.equal(snap.dueAt, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(PREFERRED_SUPPORT_POLICY.tooling, { state: "unknown" });
  assert.throws(() => responseSla([opening], {
    ...policy, responseTargetsMs: { ...policy.responseTargetsMs, trading: 0 },
  }, () => opening.at), /Invalid support response targets/);
  assert.throws(() => responseSla([opening], policy, () => "2025-12-31T23:59:59Z"), /precedes/);
  assert.throws(() => responseSla([opening], policy, () => "invalid-clock"));
});
