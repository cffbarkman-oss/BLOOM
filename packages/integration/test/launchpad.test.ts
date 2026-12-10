import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { LaunchpadAmount, LaunchpadEvidence } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createServer } from "@bark/server";
import { at, bigUnits, createFixture, draft, now, projectId, token } from "./fixtures/launchpad.synthetic.js";

interface Envelope<T> {
  readonly mode: "paper";
  readonly synthetic: true;
  readonly evidence: LaunchpadEvidence<T>;
}

function value<T>(envelope: Envelope<T>): T {
  assert.equal(envelope.mode, "paper");
  assert.equal(envelope.synthetic, true);
  assert.ok(envelope.evidence.state === "observed");
  assert.equal(envelope.evidence.source, "synthetic-system-fixture");
  assert.equal(envelope.evidence.observedAt, at);
  return envelope.evidence.value;
}

test("launchpad system: draft, stored quote, lifecycle, discovery and claim records via local fakes", async t => {
  const fixture = createFixture();
  const dir = mkdtempSync(join(tmpdir(), "bark-launchpad-system-"));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    launchpad: fixture.launchpad,
    now: () => now,
  });
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/launchpad";

  async function call<T>(suffix: string, expected = 200, options?: RequestInit): Promise<Envelope<T>> {
    const response = await fetch(base + suffix + (suffix.includes("?") ? "&" : "?") + "mode=paper", {
      ...options,
      headers: { authorization: "Bearer " + token, ...options?.headers },
    });
    assert.equal(response.status, expected);
    const envelope = await response.json() as Envelope<T>;
    assert.equal(envelope.mode, "paper");
    assert.equal(envelope.synthetic, true);
    return envelope;
  }

  type Draft = { id: string; supply: { fixedSupply: LaunchpadAmount } };
  const create = {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": "synthetic-system-draft-key" },
    body: JSON.stringify(draft.body),
  };
  const created = await call<Draft>("/projects", 201, create);
  const requested = value(created);
  assert.equal(requested.id, projectId);
  assert.deepEqual(requested.supply.fixedSupply, {
    asset: { kind: "projectToken", projectId, chain: draft.body.chain, decimals: draft.body.fixedSupply.decimals },
    units: bigUnits.toString(),
  });
  assert.deepEqual(await call<Draft>("/projects", 201, create), created);
  assert.equal(fixture.drafts.history(projectId).length, 1);

  const path = "/projects/" + encodeURIComponent(requested.id);
  assert.deepEqual(await call<Draft>(path), created);

  const quote = value(await call<{
    minimumReceipt: LaunchpadAmount;
    waterfall: { service: LaunchpadEvidence<unknown> };
  }>(path + "/quote"));
  assert.deepEqual(quote.minimumReceipt, {
    asset: { kind: "chainAsset", assetId: "synthetic-system-asset", chain: draft.body.chain, decimals: 9 },
    units: bigUnits.toString(),
  });
  assert.deepEqual(quote.waterfall.service, {
    value: null, state: "unknown", source: null, observedAt: null, coverage: "unknown",
  });
  assert.ok(!JSON.stringify(quote).includes("synthetic-quote-recipient"));

  const lifecycle = value(await call<{
    state: string;
    step: { actualStage: LaunchpadEvidence<string>; finality: LaunchpadEvidence<string> };
  }>(path + "/lifecycle"));
  assert.equal(lifecycle.state, "validated");
  assert.equal(lifecycle.step.actualStage.value, "validated");
  assert.equal(lifecycle.step.finality.state, "unknown");
  assert.equal(lifecycle.step.finality.value, null);

  const discovery = value(await call<{
    items: Array<{ id: string; facts: { stage: LaunchpadEvidence<string> } }>;
  }>("/discovery?commitment=confirmed"));
  assert.equal(discovery.items.length, 1);
  assert.equal(discovery.items[0]?.id, projectId);
  assert.equal(discovery.items[0]?.facts.stage.value, "validated");
  assert.equal(discovery.items[0]?.facts.stage.coverage, "observed");

  type ClaimView = { id: string; kind: string; amount: LaunchpadEvidence<LaunchpadAmount> };
  const before = await call<{ facts: ClaimView[] }>(path + "/claim-status");
  assert.deepEqual(before.evidence, { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" });

  // Append a synthetic record externally: the API never requested or paid a claim.
  fixture.appendReceiptFixture();
  const claim = value(await call<{ facts: ClaimView[] }>(path + "/claim-status"));
  assert.equal(claim.facts.length, 1);
  const record = claim.facts[0]!;
  assert.equal(record.id, "synthetic-system-receipt");
  assert.equal(record.kind, "claimReceipt");
  assert.equal(record.amount.state, "observed");
  assert.equal(record.amount.value?.units, bigUnits.toString());
  assert.equal(record.amount.value?.asset.decimals, 9);
  assert.ok(!("claimable" in claim), "record presence is not an eligibility assertion");
  assert.ok(!JSON.stringify(claim).includes("synthetic-other-receipt"));

  const receipts = value(await call<{ items: ClaimView[] }>(path + "/receipts"));
  assert.deepEqual(receipts.items, claim.facts);
});
