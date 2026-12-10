import assert from "node:assert/strict";
import { test } from "node:test";
import { graduationSignal, graduationState, launchProgress } from "../src/launch-graduation.js";

test("progress is measured against the fund-raising target, not a price", () => {
  const progress = launchProgress({ realQuote: 1_968_421n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(progress.progressBps, 0);
  assert.equal(progress.progressPpm, 23);
  assert.equal(progress.eligible, false);
  assert.equal(graduationState(progress), "open");
});

test("the imminent band and eligibility are distinct states", () => {
  const near = launchProgress({ realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(near.eligible, false);
  assert.equal(graduationState(near), "imminent");
  const over = launchProgress({ realQuote: 90_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(over.eligible, true);
  assert.equal(over.progressBps, 10_000);
  assert.equal(graduationState(over), "eligible");
});

test("a zero target is refused rather than dividing by zero", () => {
  assert.throws(() => launchProgress({ realQuote: 1n, totalQuoteFundRaising: 0n }), /target is zero/);
});

test("alerts fire on transitions, not on every poll", () => {
  const near = launchProgress({ realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const first = graduationSignal(null, "imminent", near);
  assert.equal(first.fire, true);
  assert.equal(first.text?.includes("99.412%"), true);
  assert.equal(graduationSignal("imminent", "imminent", near).fire, false);
  const done = launchProgress({ realQuote: 85_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const escalated = graduationSignal("imminent", "eligible", done);
  assert.equal(escalated.fire, true);
  assert.equal(escalated.reason.includes("eligible for migration, not migrated"), true);
  assert.equal(graduationSignal("eligible", "eligible", done).fire, false);
  assert.equal(graduationSignal("eligible", "imminent", near).fire, false);
});

test("an open pool fires nothing, first sight or not", () => {
  const open = launchProgress({ realQuote: 1_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(graduationSignal(null, "open", open).fire, false);
  assert.equal(graduationSignal("open", "open", open).fire, false);
});

test("graduation observation text localizes exact raw lamports and distinguishes eligibility", () => {
  const progress = launchProgress({ realQuote: 9007199254740993123456789n, totalQuoteFundRaising: 9007199254740993123456789n });
  const english = graduationSignal("imminent", "eligible", progress);
  const swedish = graduationSignal("imminent", "eligible", progress, "sv");
  assert.equal(english.text, "funding 100.000% (1000000 ppm) - 9007199254740993123456789 of 9007199254740993123456789 lamports");
  assert.equal(swedish.text, "finansiering 100,000 % (1000000 ppm) - 9007199254740993123456789 av 9007199254740993123456789 lamports");
  assert.equal(swedish.reason, "finansieringsmålet uppnått; berättigad till migrering, inte migrerad");
  assert.deepEqual({ ...swedish, text: english.text, reason: english.reason }, english);
  assert.equal(graduationSignal("eligible", "eligible", progress, "sv").fire, false);
});
