import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { CASE_CATEGORIES, PREFERRED_SUPPORT_POLICY, responseSla } from "../src/index.js";
import type { CaseEntry, SupportPolicy } from "../src/index.js";
import { timestamp } from "../src/validate.js";
import { baseEntry, opening } from "./fixtures/case.synthetic.js";

test("support first-response SLA matches the elapsed clock across generated policies, categories and response times", () => {
  fc.assert(fc.property(
    fc.constantFrom(...CASE_CATEGORIES),
    fc.integer({ min: 0, max: 365 * 86_400_000 }),
    fc.integer({ min: 1, max: 14 * 86_400_000 }),
    fc.integer({ min: 0, max: 15 * 86_400_000 }),
    fc.boolean(),
    (category, startOffset, target, responseOffset, hasResponse) => {
      const start = Date.UTC(2024, 0, 1) + startOffset;
      const iso = (ms: number) => new Date(ms).toISOString();
      const now = start + target + responseOffset;
      const policy: SupportPolicy = { ...PREFERRED_SUPPORT_POLICY, designation: "configured",
        responseTargetsMs: { ...PREFERRED_SUPPORT_POLICY.responseTargetsMs, [category]: target } };
      const entries: CaseEntry[] = [{ ...opening, category, at: iso(start) }];
      if (hasResponse) entries.push({ ...baseEntry, id: "response-demo", type: "response-recorded",
        text: "Review started.", at: iso(start + responseOffset) });
      const snapshot = responseSla(entries, policy, () => iso(now));
      assert.equal(snapshot.dueAt, iso(start + target));
      assert.equal(snapshot.targetMs, target);
      assert.equal(snapshot.evaluatedAt, iso(now));
      assert.equal(snapshot.state, hasResponse ? (responseOffset <= target ? "met" : "breached")
        : responseOffset === 0 ? "pending" : "breached");
      assert.deepEqual(snapshot.firstResponse, hasResponse
        ? { state: "observed", at: iso(start + responseOffset) } : { state: "unknown" });
    }), { seed: 501010, numRuns: 200 });
});

test("support SLA rejects invalid generated targets, selections and backward clocks", () => {
  fc.assert(fc.property(
    fc.integer({ min: -1000, max: 0 }), fc.constantFrom(...CASE_CATEGORIES), (invalidTarget, category) => {
      const entry = { ...opening, category };
      const invalidPolicy = { ...PREFERRED_SUPPORT_POLICY,
        responseTargetsMs: { ...PREFERRED_SUPPORT_POLICY.responseTargetsMs, [category]: invalidTarget } };
      assert.throws(() => responseSla([entry], invalidPolicy, () => opening.at), /Invalid support response targets/);
      assert.throws(() => responseSla([entry], { ...PREFERRED_SUPPORT_POLICY, tooling: { state: "observed", referenceId: " " } },
        () => opening.at), /Invalid support policy selection/);
      assert.throws(() => responseSla([entry], PREFERRED_SUPPORT_POLICY, () => "2025-12-31T23:59:59.999Z"), /precedes/);
    }), { seed: 501011, numRuns: 200 });
});

test("first-response SLA retains earliest response across later events", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 3 * 86_400_000 }), offset => {
    const start = Date.UTC(2026, 0, 1);
    const iso = (ms: number) => new Date(start + ms).toISOString();
    const first = { ...baseEntry, id: "first-demo", at: iso(offset), type: "response-recorded", text: "Review started." } as const;
    const later = { ...first, id: "later-demo", at: iso(offset + 1) };
    const waiting = { ...baseEntry, id: "waiting-demo", at: iso(offset + 2), type: "status-changed", status: "waiting-on-user" } as const;
    const resumed = { ...waiting, id: "resume-demo", at: iso(offset + 3), status: "in-progress" } as const;
    const now = () => iso(offset + 4);
    const initial = responseSla([opening, first], PREFERRED_SUPPORT_POLICY, now);
    const after = responseSla([opening, first, later, waiting, resumed], PREFERRED_SUPPORT_POLICY, now);
    assert.deepEqual(after, initial);
  }), { seed: 501012, numRuns: 200 });
});

test("support SLA is elapsed UTC time across leap-day, DST and year boundaries", () => {
  for (const [start, due] of [
    ["2024-02-28T12:00:00.000Z", "2024-02-29T12:00:00.000Z"],
    ["2024-02-29T12:00:00.000Z", "2024-03-01T12:00:00.000Z"],
    ["2026-03-28T12:00:00.000Z", "2026-03-29T12:00:00.000Z"],
    ["2026-10-24T12:00:00.000Z", "2026-10-25T12:00:00.000Z"],
    ["2026-12-31T12:00:00.000Z", "2027-01-01T12:00:00.000Z"],
  ]) {
    const entry = { ...opening, at: start };
    const onDeadline = responseSla([entry], PREFERRED_SUPPORT_POLICY, () => due);
    assert.equal(onDeadline.dueAt, due);
    assert.equal(onDeadline.state, "pending");
    const late = new Date(timestamp(due) + 1).toISOString();
    assert.equal(responseSla([entry], PREFERRED_SUPPORT_POLICY, () => late).state, "breached");
  }
});

test("support SLA rejects deadlines outside the supported UTC timestamp domain", () => {
  const entry = { ...opening, at: "9999-12-31T12:00:00.000Z" };
  assert.throws(() => responseSla([entry], PREFERRED_SUPPORT_POLICY, () => entry.at), /Support response target exceeds clock range/);
  const invalidPolicy = { ...PREFERRED_SUPPORT_POLICY,
    responseTargetsMs: { ...PREFERRED_SUPPORT_POLICY.responseTargetsMs, trading: Number.MAX_SAFE_INTEGER } };
  assert.throws(() => responseSla([opening], invalidPolicy, () => opening.at), /Support response target exceeds clock range/);
});
