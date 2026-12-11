import assert from "node:assert/strict";
import { test } from "node:test";
import { frontierPending } from "../src/routes/launchpad/frontier.js";

test("frontier: separately validate and consume quote-specific consent before any financial effect", { todo: "TODO(frontier: F3)" });
test("frontier: request a claim only after authoritative eligibility and dedicated consent, replay pays once", { todo: "TODO(frontier: F5)" });
test("frontier: reconcile an uncertain financial effect without initiating a retry", { todo: "TODO(frontier: F4)" });
test("frontier: verify independent scoped wallet authority before financial effects", { todo: "TODO(frontier: F9)" });

test("unclassified frontier effect remains denied", () => {
  assert.deepEqual(frontierPending("/launchpad/projects/:projectId/unknown"), {
    status: 501, code: "frontier-pending", message: "TODO(frontier: F9): wallet authority is not implemented",
  });
});
