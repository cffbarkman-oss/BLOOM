import test from "node:test";
import assert from "node:assert/strict";
import { AstraSolContractClient, ASTRA_SOL_CAPABILITIES, createEvidenceBundle, mapAstraSolEvidence,
  modelCardForAstraSol, renderPlain, serializeBundle, type AstraSolRequest, type Evidence } from "../src/index.js";
import { astraSolFixture, syntheticAstraSolResponse } from "./fixtures/astrasol-contract.synthetic.js";

const subject = astraSolFixture.subject;
const request = (capability: AstraSolRequest["capability"]): AstraSolRequest => ({ version: "v1", capability, subject });

test("AstraSol maps each declared category with its own source, coverage and unqualified model card", () => {
  const kinds = new Set<string>();
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    const query = request(capability);
    const raw = syntheticAstraSolResponse(query, "ok");
    const entry = mapAstraSolEvidence(raw, query);
    assert.equal(entry.kind, raw.output.kind);
    kinds.add(entry.kind);
    assert.deepEqual(entry.coverage, raw.coverage);
    assert.equal(entry.source, raw.provenance.source);
    assert.equal(entry.observedAt, raw.provenance.observedAt);
    assert.equal(entry.method, `astrasol.${capability}.synthetic-v1`);
    assert.equal(entry.modelCard, null);
    assert.deepEqual(entry.astrasol.modelCard, modelCardForAstraSol(capability, raw.modelVersion));
    assert.equal(entry.astrasol.synthetic, true);
    assert.deepEqual(entry.astrasol.subject, subject);
    assert.equal(entry.astrasol.reportedMethod, raw.provenance.method);
    assert.deepEqual(entry.astrasol.limitations, raw.limitations);
    assert(Object.isFrozen(entry.astrasol.limitations));
    if (entry.kind === "prediction") {
      assert.equal(entry.state, "unavailable");
      assert.equal(entry.value, null);
      assert.equal(entry.confidence, null);
    } else {
      assert.equal(entry.state, "observed");
      assert.equal(entry.value, raw.output.value);
      assert.deepEqual(entry.confidence, raw.confidence);
    }
  }
  assert.deepEqual(kinds, new Set(["fact", "interpretation", "risk", "prediction"]));
});

test("AstraSol coverage and limitations remain separate for partial and unavailable observations", async () => {
  const query = request("risk");
  const statuses = ["ok", "partial", "stale", "degraded", "error"] as const;
  const entries = [];
  for (const status of statuses) {
    const raw = syntheticAstraSolResponse(query, status);
    const client = new AstraSolContractClient(async () => raw, query.capability);
    const batch = await client.read(query.subject);
    assert.equal(batch.state, "observed");
    if (batch.state !== "observed") assert.fail("Expected received envelope");
    const entry = batch.value[0]!;
    assert.equal(entry.astrasol.status, status);
    assert.deepEqual(entry.coverage, raw.coverage);
    assert.equal(entry.state, status === "ok" || status === "partial" ? "observed" : "unavailable");
    assert.equal(entry.value, raw.output.value);
    entries.push(entry);
  }
  const bundle = createEvidenceBundle(subject, entries, astraSolFixture.observedAt + 8);
  assert.deepEqual(bundle.grade.coverage.map(c => c.extent), ["complete", "partial", "complete", "unknown", "unknown"]);
  assert.deepEqual(bundle.grade.dataQuality, { observed: 2, unknown: 0, unavailable: 3 });
  assert.deepEqual(bundle.grade.freshness.map(f => f.ageSeconds), [8, 8, 100_000_008, null, null]);
  const displayed = renderPlain(bundle);
  assert.match(displayed, /Synthetic AstraSol contract: v1 \| risk \| partial/);
  assert.match(displayed, /Coverage: 2 of 4 \(partial\)/);
  assert.match(displayed, /Model version: synthetic-v1/);
  assert.match(displayed, /Model data window: unknown/);
  assert.match(displayed, /Limitation: Fixture status: stale/);
  assert.match(displayed, /Prohibited use: Automated economic decisions/);
  assert.deepEqual(JSON.parse(serializeBundle(bundle)).entries[2].astrasol, entries[2]!.astrasol);
});

test("AstraSol missing denominators are reported as unknown, not zero or complete", () => {
  const query = request("historical");
  const raw = { ...syntheticAstraSolResponse(query, "partial"), coverage: { examined: 2, total: null } };
  const entry = mapAstraSolEvidence(raw, query);
  const bundle = createEvidenceBundle(subject, [entry], astraSolFixture.observedAt);
  assert.deepEqual(bundle.grade.coverage[0], { index: 0, counts: { examined: 2, total: null }, extent: "unknown" });
  assert.match(renderPlain(bundle), /Coverage: 2 of unknown \(unknown\)/);
});

test("AstraSol withholds even synthetic predictions from bundles and rendering", () => {
  const query = request("temporal");
  const entry = mapAstraSolEvidence(syntheticAstraSolResponse(query, "ok"), query);
  assert.equal(entry.kind, "prediction");
  assert.equal(entry.state, "unavailable");
  const bundle = createEvidenceBundle(subject, [entry], astraSolFixture.observedAt);
  assert.deepEqual(bundle.entries, []);
  assert(!renderPlain(bundle).includes("Synthetic temporal output"));
  assert(!serializeBundle(bundle).includes("Synthetic temporal output"));
});

test("AstraSol rejects unknown models, nonsynthetic packets and prohibited dynamic wording", async () => {
  const query = request("discovery");
  const raw = syntheticAstraSolResponse(query, "ok");
  for (const malformed of [
    { ...raw, modelVersion: "unregistered-v1" }, { ...raw, synthetic: false },
    { ...raw, output: { ...raw.output, value: "ＴＲＵＳＴＥＤ" } },
    { ...raw, limitations: ["safe"] }, { ...raw, provenance: { ...raw.provenance, method: "scam" } },
  ]) {
    const client = new AstraSolContractClient(async () => malformed, query.capability);
    await assert.rejects(client.read(query.subject), TypeError);
    assert.throws(() => mapAstraSolEvidence(malformed, query), TypeError);
  }
});

test("AstraSol bundles rebind model metadata and reject a different subject or inconsistent state", () => {
  const query = request("risk");
  const entry = mapAstraSolEvidence(syntheticAstraSolResponse(query, "ok"), query);
  const forgedCard = { ...entry, astrasol: { ...entry.astrasol, modelCard: { ...entry.astrasol.modelCard, purpose: "Forged purpose" } } };
  const bundle = createEvidenceBundle(subject, [forgedCard], astraSolFixture.observedAt);
  assert.deepEqual(bundle.entries[0]!.astrasol!.modelCard, entry.astrasol.modelCard);
  assert.throws(() => createEvidenceBundle({ kind: "token", mint: "other-synthetic-token" }, [entry], astraSolFixture.observedAt), TypeError);
  const changedMethod = { ...entry, method: "unrelated-method" };
  assert.throws(() => createEvidenceBundle(subject, [changedMethod], astraSolFixture.observedAt), TypeError);
  const changedStatus: Evidence<unknown> = { ...entry, astrasol: { ...entry.astrasol, status: "stale" } };
  assert.throws(() => createEvidenceBundle(subject, [changedStatus], astraSolFixture.observedAt), TypeError);
});

test("AstraSol transport failures reject without echoing transport details", async () => {
  const query = request("reasoning");
  const client = new AstraSolContractClient(async () => { throw new Error("Private transport detail"); }, query.capability);
  await assert.rejects(client.read(query.subject), { message: "AstraSol contract transport unavailable" });
  let calls = 0;
  const validating = new AstraSolContractClient(async () => { calls++; return null; }, query.capability);
  await assert.rejects(validating.read({ kind: "token", mint: "" }), TypeError);
  assert.equal(calls, 0);
});

test.todo("FRONTIER-WORK F15 / Q09: qualify provider fields, freshness, confidence thresholds and calibrated predictions before any live integration");
