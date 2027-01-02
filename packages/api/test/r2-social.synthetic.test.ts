import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildR2Community, buildR2Moderation, buildR2Profile, missingSocialFact, observedSocialFact, socialTimestamp,
  type R2ModerationCases, type R2Preferences, type R2ProfileIdentity,
} from "../src/views/r2/social.js";

const time = 1796342400;
const projectId = "synthetic-project";
const emptyPreferences = observedSocialFact<R2Preferences>({ muted: [], blocked: [] }, "community.synthetic-preferences", time);
const identity = observedSocialFact<R2ProfileIdentity>({ handle: "synthetic", displayName: "Synthetic", bio: [] },
  "social.synthetic-profile", time);
const emptyCases = observedSocialFact<R2ModerationCases>({ actions: [], appeals: [] }, "social.synthetic-moderation", time);

test("R2 community distinguishes missing from observed empty", () => {
  assert.equal(buildR2Community("demo", projectId).state, "partial");
  const observed = observedSocialFact([], "community.synthetic-query", time);
  assert.equal(buildR2Community("demo", projectId, observed, observed).state, "empty");
  assert.equal(buildR2Community("demo", projectId, observed, missingSocialFact()).state, "partial");
  const truncated = observedSocialFact([], "community.synthetic-query", time, true);
  assert.equal(buildR2Community("demo", projectId, observed, truncated).state, "partial");
  assert.equal(buildR2Community("demo", projectId, observed, observed).data?.announcements.observedAt, "1796342400");
  assert.equal(observed.confidence, null);
  assert.equal(buildR2Community("demo", projectId, observed, observed).action, "blocked");
});

test("R2 social times floor a fraction and refuse an unusable time", () => {
  assert.equal(socialTimestamp(Number.MAX_SAFE_INTEGER), "9007199254740991");
  assert.equal(socialTimestamp(1.5), "1");
  for (const value of [NaN, Infinity, -1, -0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => socialTimestamp(value));
});

test("R2 profile preferences visible only to owner", () => {
  const facts = { identity, communityPreferences: emptyPreferences, socialPreferences: emptyPreferences };
  const own = buildR2Profile("demo", true, facts);
  assert.equal(own.state, "empty");
  assert.equal(own.data?.audience, "own");
  const other = buildR2Profile("demo", false, facts);
  assert.equal(other.state, "partial");
  assert.equal(other.data?.communityPreferences.value, null);
  assert.equal(other.data?.socialPreferences.value, null);
  assert.equal(other.data?.performance.status, "unavailable");
  assert.equal(other.action, "blocked");
  assert.equal(buildR2Profile("demo", true, { ...facts, identity: undefined }).state, "partial");
});

test("R2 missing profile cannot disclose independent records", () => {
  const result = buildR2Profile("demo", false, {
    reputation: observedSocialFact({
      meaning: "community-participation-only-not-safety",
      participationReference: "synthetic-ref", evidenceReference: "synthetic-evidence",
    }, "community.synthetic-reputation", time),
    subscription: observedSocialFact({ status: "subscribed", evidenceReference: "synthetic-subscription" },
      "community.synthetic-subscription", time),
  });
  assert.equal(result.data?.reputation.value, null);
  assert.equal(result.data?.subscription.value, null);
  assert.equal(result.data?.identity.state, "unknown");
});

test("R2 moderation never infers cases or authority", () => {
  const absent = buildR2Moderation("event", projectId);
  assert.equal(absent.state, "partial");
  assert.equal(absent.data?.social.value, null);
  const project = buildR2Moderation("event", projectId, emptyCases, emptyCases);
  assert.equal(project.state, "empty");
  const noProject = buildR2Moderation("event", null, emptyCases, emptyCases);
  assert.equal(noProject.data?.community.value, null);
  assert.equal(noProject.data?.audit.status, "unavailable");
  assert.equal(noProject.data?.reviewerQueue.status, "unavailable");
  assert.equal(noProject.action, "blocked");
});

test.todo("TODO(frontier: F14) — R2 social real-purpose privacy and identity approval");
