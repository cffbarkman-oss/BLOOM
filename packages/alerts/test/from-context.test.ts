import assert from "node:assert/strict";
import { test } from "node:test";
import { proposeRules, renderProposals } from "../src/from-context.js";

const MINT = "8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump";
const holder = (address: string, bps: number) => ({ address, shareBps: bps });

test("the token rule always comes first and is always proposed", () => {
  const { proposals } = proposeRules({ mint: MINT });
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]?.rule.source.kind, "token");
  assert.match(proposals[0]?.reason as string, /the token itself/);
});

test("holders below the share threshold are not proposed", () => {
  const { proposals, skipped } = proposeRules({ mint: MINT, holders: [holder("A".repeat(32), 100), holder("B".repeat(32), 1_500)] });
  assert.equal(proposals.length, 2);
  assert.equal(proposals[1]?.rule.source.kind, "wallet");
  assert.match(proposals[1]?.reason as string, /15\.00% of supply/);
});

test("the wallet cap keeps a token with thousands of holders readable", () => {
  const holders = Array.from({ length: 20 }, (_, index) => holder(String(index).padStart(32, "0"), 500));
  const { proposals, skipped } = proposeRules({ mint: MINT, holders, maxWalletRules: 3 });
  assert.equal(proposals.length, 4, "token plus three wallets");
  assert.equal(skipped.length, 17);
  assert.match(skipped[0]?.reason as string, /cap of 3/);
});

test("labels carry their source into the reason, and duplicates are skipped", () => {
  const { proposals, skipped } = proposeRules({
    mint: MINT,
    labels: [{ address: "C".repeat(32), kind: "deployer", source: "labels.jsonl" }, { address: "C".repeat(32), kind: "smart", source: "other" }],
  });
  assert.equal(proposals.length, 2);
  assert.match(proposals[1]?.reason as string, /label 'deployer' from labels\.jsonl/);
  assert.equal(skipped[0]?.reason, "already proposed from another label");
});

test("the render says these are proposals, not enablement", () => {
  const text = renderProposals(proposeRules({ mint: MINT }), MINT);
  assert.match(text, /proposed rules for/);
  assert.match(text, /nothing is enabled by writing these/);
});

test("AUD-119: proposals use full identities and repeated holder rows do not spend wallet capacity", () => {
  const addressA = "sameprefix-A";
  const addressB = "sameprefix-B";
  const { proposals, skipped } = proposeRules({
    mint: MINT,
    holders: [holder(addressA, 600), holder(addressB, 300), holder(addressA, 500)],
    maxWalletRules: 2,
  });
  assert.deepEqual(proposals.map(p => p.rule.id), ["token-" + MINT, "holder-" + addressA, "holder-" + addressB]);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0]?.subject, addressA);
  assert.match(skipped[0]!.reason, /already proposed/);
});
