import assert from "node:assert/strict";
import test from "node:test";
import { attribute } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

test("Bark and X origin labels are distinct and never endorse or infer verified identity", () => {
  const actor = f.actor("synthetic-user");
  assert.deepEqual(attribute(actor, f.project, { origin: "bark" }), {
    origin: "bark", statement: "user-statement", verification: { state: "unknown" }, endorsement: "not-implied",
  });
  const source = { origin: "x" as const, post: { postId: "12345", claimedHandle: "synthetic" },
    verification: { state: "observed", evidenceReference: "untrusted" }, endorsement: true };
  assert.deepEqual(attribute(actor, f.project, source), {
    origin: "x", statement: "user-statement", verification: { state: "unknown" }, endorsement: "not-implied", post: source.post,
  });
});

test("creator's external claim remains explicitly a creator statement in their own project", () => {
  const creator = f.actor("synthetic-creator", [{ role: "creator", projectId: f.project }]);
  const source = { origin: "x" as const, post: { postId: "12345", claimedHandle: "synthetic" } };
  assert.equal(attribute(creator, f.project, source).statement, "creator-statement");
  assert.equal(attribute(creator, f.otherProject, source).statement, "user-statement");
});

test("external attribution is reference data, not arbitrary URLs, markup or lookalike handles", () => {
  const actor = f.actor("synthetic-user");
  for (const post of [
    { postId: "https://example.org", claimedHandle: "synthetic" },
    { postId: "12345", claimedHandle: "<script>" },
    { postId: "12345", claimedHandle: "synthеtic" },
  ]) assert.throws(() => attribute(actor, f.project, { origin: "x", post }), /Invalid external/);
});
