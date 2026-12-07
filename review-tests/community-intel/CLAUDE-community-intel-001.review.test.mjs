// CLAUDE-community-intel-001: the lexical "safe|clean|trusted|scam" filter is applied to opaque
// on-chain identifiers, so an address chosen by a token creator removes the evidence about the token.
// These assertions describe the required behaviour and FAIL on head 74c3c9a5.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createEvidenceBundle, evidence, holderDistribution,
} from "../../packages/evidence/dist/src/index.js";

// Well-formed base58 strings; the only difference between the two is four characters.
const ORDINARY = "7xKpQw3tQm3nVbT9aZs4uWc2RdYhJ6eLgNfPq8Do1iBk";
const VANITY = "7xKpSaFeQm3nVbT9aZs4uWc2RdYhJ6eLgNfPq8Do1iBk";

const meta = { source: "synthetic-projection", observedAt: "2026-12-01T00:00:00.000Z", commitment: "finalized" };
const snapshot = whale => ({
  ...meta, status: "observed",
  value: {
    snapshotReference: "synthetic-snapshot", truncated: false, coveredAccounts: 1,
    accounts: [{ address: whale, amount: 990n }],
    observedSupply: 990n,
    totalSupply: { ...meta, status: "observed", value: 1000n },
  },
});

test("control: a 99% holder at an ordinary address is reported", () => {
  assert.equal(holderDistribution(snapshot(ORDINARY)).state, "observed");
});

test("a 99% holder is still reported when its account address spells 'SaFe'", () => {
  const result = holderDistribution(snapshot(VANITY));
  assert.equal(result.state, "observed", "concentration evidence was suppressed by the holder's own address");
});

test("a token whose mint address spells 'SaFe' still gets an evidence bundle", () => {
  const entry = evidence("risk", "market-intel.assessRisk", { state: "observed", value: [{ id: "liquidity", severity: 1, weight: 0.15 }] });
  assert.doesNotThrow(() => createEvidenceBundle({ kind: "token", mint: VANITY }, [entry], 1_800_000_000));
});
