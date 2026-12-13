import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { previewConductAction, publishedConductCategories, type ConductEvidence } from "../src/conduct.js";

const item = { synthetic: true, decisionRef: "case-A", category: "spam", action: "warn",
  kind: "direct-conduct-observation", itemRef: "observation-A", sourceRef: "origin-A" } as const;
const second = { ...item, itemRef: "observation-B", sourceRef: "origin-B" };
const verification = { ...item, reviewerRef: "reviewer-A" };

describe("Q04 synthetic conduct decisions", () => {
  it("the published list matches the five policy categories", () => {
    const policy = Object.values(publishedConductCategories());
    assert.equal(policy.length, 5);
    const doc = readFileSync(new URL("../../../../docs/frontier/CONDUCT.md", import.meta.url), "utf8");
    assert.ok(doc.split("\n").includes(policy.join("; ") + "."));
  });

  it("each action needs distinct items and origins scoped to that decision", () => {
    for (const action of ["warn", "review", "block"] as const) {
      const proposal = { ...item, action };
      assert.deepEqual(previewConductAction(proposal, [proposal, { ...second, action }]), {
        synthetic: true, profile: "test", decisionRef: item.decisionRef, action, category: "spam",
        appeal: { procedure: "ListingAppealModel", decisionRef: item.decisionRef },
      });
      for (const other of [proposal, { ...second, action, sourceRef: item.sourceRef },
        { ...second, action, itemRef: item.itemRef }, { ...second, action, decisionRef: "case-B" },
        { ...second, action, category: "phishing" as const }]) {
        assert.equal(previewConductAction(proposal, [proposal, other]), null);
      }
      assert.equal(previewConductAction(proposal, [proposal]), null);
      // rev12-w-007: one item reported from two origins refuses the whole preview, so
      // rows A/origin-A, A/origin-B and B/origin-A never count as two independent sources.
      const rows = [proposal, { ...proposal, sourceRef: second.sourceRef }, { ...second, action, sourceRef: item.sourceRef }];
      for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
        assert.equal(previewConductAction(proposal, order.map(n => rows[n])), null);
      }
      assert.equal(previewConductAction(proposal, rows.slice(0, 2), [{ ...verification, action }]), null);
    }
    assert.equal(previewConductAction(item, [item, { ...second, action: "block" }]), null);
  });

  it("review verification names the exact observation and action", () => {
    assert.ok(previewConductAction(item, [item], [verification]));
    for (const record of [{ ...verification, itemRef: second.itemRef }, { ...verification, reviewerRef: "" },
      { ...verification, reviewerRef: item.sourceRef }, { ...verification, decisionRef: "case-B" },
      { ...verification, action: "block" as const }]) {
      assert.equal(previewConductAction(item, [item], [record]), null);
    }
  });

  it("fast, large and early trades and anti-snipe or MEV signals cannot support a finding", () => {
    const signals = ["trade-speed", "wallet-size", "early-buy", "anti-snipe", "mev"].map((kind, i) =>
      ({ ...item, kind, sourceRef: "origin-" + i, itemRef: "signal-" + i }) as unknown as ConductEvidence);
    for (const group of [...signals.map(signal => [signal]), signals]) {
      assert.equal(previewConductAction(item, group, group.map(signal => ({ ...signal, reviewerRef: "reviewer" }))), null);
      assert.equal(previewConductAction(item, [...group, item]), null);
    }
  });

  it("the internal preview accepts only the three research profiles", () => {
    const script = `
      import { previewConductAction } from "./packages/frontier-solana/dist/src/conduct.js";
      const item = ${JSON.stringify(item)};
      const result = previewConductAction(item, [item], [${JSON.stringify(verification)}]);
      console.log(result.profile);
    `;
    for (const profile of ["test", "localnet", "devnet", "production", "mainnet", "unknown"]) {
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script],
        { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
      if (["test", "localnet", "devnet"].includes(profile)) {
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout.trim(), profile);
      } else {
        assert.equal(run.status, 1);
        assert.match(run.stderr, /OwnerDecisionPending/);
      }
    }
  });
});
