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

// --- Added with the fix (queue item rf-lexical-filter) ---
import {
  copyNeutral, parseAstraSolRequest, parseAstraSolResponse, renderPlain, serializeBundle,
} from "../../packages/evidence/dist/src/index.js";
import { matchRoute } from "../../packages/api/dist/src/index.js";
import { readIntel } from "../../packages/server/dist/src/routes/intel/read.js";

const observedValue = value => evidence("fact", "synthetic-reading", { state: "observed", value });

test("identifiers pass by format and come back unchanged", () => {
  const value = {
    projectId: "safe-dog", mint: VANITY, creatorAddress: VANITY, poolId: "pool:scam_coin.1", programId: VANITY,
    accounts: [{ address: VANITY, owner: "trusted-wallet-7" }], wallets: [VANITY, "clean-wallet"], snapshotReference: "slot-1:" + VANITY,
  };
  assert.deepEqual(copyNeutral(value), value);
  // An address or signature in a field that is not named as an identifier (an observation's value).
  assert.equal(observedValue(VANITY).value, VANITY);
  assert.equal(observedValue(VANITY + VANITY).value, VANITY + VANITY);
  // A record keyed by account address.
  assert.equal(observedValue({ [VANITY]: 1 }).state, "observed");
});

test("wording that Bark or a source authors keeps the full screen", () => {
  for (const term of ["safe", "clean", "trusted", "scam", "verified safe", "SafeDog", "ｓａｆｅ"]) {
    for (const value of [term, { claim: term }, { reasons: [term] }, { [term]: 1 }, { detail: { note: term } }]) {
      const entry = observedValue(value);
      assert.equal(entry.state, "unavailable", JSON.stringify(value));
      assert.equal(entry.value, null);
    }
    assert.equal(evidence("fact", term, { state: "unknown" }, { source: term, observedAt: null,
      coverage: { examined: null, total: null }, confidence: null }).source, null);
  }
});

test("an identifier field does not carry wording", () => {
  // Not one unbroken token, so it is judged as wording.
  for (const address of ["verified safe", "this token is safe", "safe​dog", "ｓａｆｅ-mint", "a".repeat(200) + "-safe"]) {
    assert.equal(observedValue({ address }).state, "unavailable", address);
  }
  // A value that is nothing but a listed term is a word, not an identifier.
  for (const mint of ["safe", "Clean", "TRUSTED", "scam"]) assert.equal(observedValue({ mint }).state, "unavailable", mint);
  // Only strings inherit the field's meaning: a record nested under an identifier field names its own fields.
  assert.equal(observedValue({ owner: { note: "trusted" } }).state, "unavailable");
});

test("holder rows and the bundle subject keep a vanity address verbatim", () => {
  const result = holderDistribution(snapshot(VANITY));
  assert.equal(result.value.accounts[0].address, VANITY);
  const bundle = createEvidenceBundle({ kind: "token", mint: VANITY }, [result], 1_800_000_000);
  assert.equal(bundle.subject.mint, VANITY);
  assert.ok(serializeBundle(bundle).includes(VANITY));
  assert.ok(renderPlain(bundle).includes(VANITY));
});

test("the AstraSol contract accepts a vanity subject and still screens its wording", () => {
  for (const subject of [{ kind: "token", mint: VANITY }, { kind: "developer", wallet: VANITY }]) {
    const request = { version: "v1", capability: "risk", subject };
    assert.deepEqual(parseAstraSolRequest(request), request);
    const response = { ...request, synthetic: true, status: "ok", modelVersion: "synthetic-model-1",
      provenance: { source: "synthetic-source", method: "synthetic-method", observedAt: 1 }, confidence: null,
      coverage: { examined: 1, total: 1 }, limitations: ["synthetic limitation"], output: { kind: "risk", value: "synthetic reading" } };
    assert.deepEqual(parseAstraSolResponse(response, request).subject, subject);
    assert.throws(() => parseAstraSolResponse({ ...response, limitations: ["guaranteed safe"] }, request));
  }
  for (const mint of ["safe", "verified safe", " "]) {
    assert.throws(() => parseAstraSolRequest({ version: "v1", capability: "risk", subject: { kind: "token", mint } }));
  }
});

function intel(path) {
  const distribution = holderDistribution(snapshot(VANITY), {}, 1_800_000_000);
  const reader = {
    historyMaximum: 3, chain: "solana-localnet", commitment: "finalized",
    history: () => evidence("fact", "projection.developerHistory", { state: "unknown" }),
    holders: () => distribution,
    token: mint => createEvidenceBundle({ kind: "token", mint }, [distribution], 1_800_000_000),
  };
  return readIntel({ reader }, new URL("http://localhost" + path), matchRoute("GET", path), 1_800_000_000, "synthetic-request");
}

test("the intel routes serve a vanity mint and its vanity holder, and still refuse a bare term", () => {
  const holders = intel("/intel/tokens/" + VANITY + "/holders");
  assert.equal(holders.status, 200);
  assert.equal(holders.body.subject.mint, VANITY);
  assert.equal(holders.body.holders.value.accounts[0].address, VANITY);
  const bundle = intel("/intel/tokens/" + VANITY + "/evidence");
  assert.equal(bundle.status, 200);
  assert.equal(bundle.body.bundle.subject.mint, VANITY);
  assert.equal(intel("/intel/creators/" + VANITY + "/history").status, 200);
  for (const word of ["safe", "clean", "trusted", "scam"]) assert.equal(intel("/intel/tokens/" + word + "/holders").status, 400);
});

test("the response backstop still refuses wording and accepts the server's own page cursor", () => {
  const reader = wording => ({
    historyMaximum: 3, chain: "solana-localnet", commitment: "finalized",
    history: () => evidence("fact", "projection.developerHistory", { state: "unknown" }),
    holders: () => ({ ...holderDistribution(snapshot(ORDINARY), {}, 1_800_000_000), source: wording }),
    token: () => { throw new Error("not used"); },
  });
  const path = "/intel/tokens/" + ORDINARY + "/holders";
  const read = wording => readIntel({ reader: reader(wording) }, new URL("http://localhost" + path), matchRoute("GET", path), 1_800_000_000, "synthetic-request");
  assert.equal(read("synthetic-projection").status, 200);
  assert.throws(() => read("a trusted source"), /Invalid research output/);
});
