import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import type { LaunchpadAmount, LaunchpadEvidence, Page } from "@bark/api";
import type { ClaimReceipt, ClaimStatus } from "@bark/ledger";
import {
  beneficiaryId, credential, draftInput, observed, projectId, receipt, scoped, startLaunchpad,
} from "./fixtures/launchpad.synthetic.js";

type Wire<T> = { mode: string; synthetic: true; evidence: LaunchpadEvidence<T> };
type ReceiptView = { id: string; amount: LaunchpadEvidence<LaunchpadAmount> };
type DiscoveryView = { id: string; commitment: string; facts: {
  stage: LaunchpadEvidence<string>;
  tokenId: LaunchpadEvidence<unknown>;
} };

const unknown = {
  state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown",
} as const;
const unavailable = { ...unknown, state: "unavailable" } as const;

function value<T>(record: Wire<T>): T {
  assert.equal(record.mode, "paper");
  assert.equal(record.synthetic, true);
  assert.ok(record.evidence.state === "observed");
  assert.equal(record.evidence.source, "synthetic-fixture");
  assert.equal(record.evidence.observedAt, "2023-11-14T22:13:20.000Z");
  return record.evidence.value;
}

test("discovery pages keep stable ID cursors and the selected observation coverage", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  const path = "/launchpad/discovery?mode=paper&commitment=finalized&limit=2";
  const first = await h.request<Wire<Page<DiscoveryView>>>(path);
  assert.equal(first.status, 200);
  const page = value(first.body);
  assert.deepEqual(page.items.map(item => item.id), [projectId, projectId + "-2"]);
  assert.equal(page.items[0]?.commitment, "finalized");
  assert.deepEqual(page.items[0]?.facts.stage, {
    state: "observed", value: "published", source: "synthetic-fixture", observedAt: "2023-11-14T22:13:20.000Z", coverage: "partial",
  });
  assert.deepEqual(page.items[0]?.facts.tokenId, unknown);
  assert.ok(page.nextCursor);
  const next = await h.request<Wire<Page<DiscoveryView>>>(path + "&cursor=" + encodeURIComponent(page.nextCursor));
  assert.equal(next.status, 200);
  assert.deepEqual(value(next.body).items.map(item => item.id), [projectId + "-3"]);
  assert.equal(value(next.body).nextCursor, undefined);
  const repeated = await h.request<Wire<Page<DiscoveryView>>>(path);
  assert.deepEqual(repeated.body, first.body);
});

test("receipt cursors remain exclusive when a newer synthetic record is prepended", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  const path = "/launchpad/projects/" + projectId + "/receipts?mode=paper&limit=2";
  const first = await h.request<Wire<Page<ReceiptView>>>(path);
  assert.equal(first.status, 200);
  const page = value(first.body);
  assert.deepEqual(page.items.map(item => item.id), ["synthetic-receipt-3", "synthetic-receipt-2"]);
  assert.deepEqual(page.items[1]?.amount, unknown);
  assert.ok(page.nextCursor);
  h.receipts.unshift(receipt(4, beneficiaryId));
  const next = await h.request<Wire<Page<ReceiptView>>>(path + "&cursor=" + encodeURIComponent(page.nextCursor));
  assert.equal(next.status, 200);
  assert.deepEqual(value(next.body).items.map(item => item.id), ["synthetic-receipt-1"]);
  assert.equal(value(next.body).nextCursor, undefined);
  assert.ok(!JSON.stringify(first.body).includes("synthetic-hidden-"));
});

test("malformed cursors fail with a typed 400 before reading either list", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  for (const path of [
    "/launchpad/discovery?mode=paper&commitment=finalized&cursor=%25",
    "/launchpad/projects/" + projectId + "/receipts?mode=paper&cursor=%25",
  ]) {
    const result = await h.request(path);
    assert.equal(result.status, 400);
    assert.equal(result.body.error?.code, "invalid_cursor");
    assert.equal(result.body.mode, "paper");
  }
  assert.equal(h.counters.listDiscovery, 0);
  assert.equal(h.counters.listReceipts, 0);
});

test("quote and draft amounts preserve all base units and denominations; zero is not unknown", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  type QuoteView = {
    minimumReceipt: LaunchpadAmount; totalPotentialDebit: LaunchpadAmount[];
    waterfall: { service: LaunchpadEvidence<{ amount: LaunchpadAmount }>; creator: LaunchpadEvidence<LaunchpadAmount> };
    costs: { actualCost: LaunchpadEvidence<LaunchpadAmount[]> };
  };
  const q = await h.request<Wire<QuoteView>>("/launchpad/projects/" + projectId + "/quote?mode=paper");
  assert.equal(q.status, 200);
  const disclosure = value(q.body);
  assert.deepEqual(disclosure.minimumReceipt, {
    units: "9007199254740993",
    asset: { kind: "chainAsset", assetId: "synthetic-asset", decimals: 9, chain: "localnet" },
  });
  assert.deepEqual(disclosure.totalPotentialDebit, [disclosure.minimumReceipt]);
  assert.ok(disclosure.waterfall.service.state === "observed");
  assert.equal(disclosure.waterfall.service.value.amount.units, "0");
  assert.deepEqual(disclosure.waterfall.creator, unknown);
  assert.deepEqual(disclosure.costs.actualCost, unknown);
  assert.ok(!JSON.stringify(q.body).includes("synthetic-hidden-"));
  for (const field of ["recipient", "payer", "idempotencyKey", "orderEntryPreview"]) {
    assert.ok(!Object.hasOwn(disclosure, field), field);
  }
  const draft = await h.request<Wire<{ supply: { fixedSupply: LaunchpadAmount } }>>("/launchpad/projects/" + projectId + "?mode=paper");
  assert.equal(draft.status, 200);
  assert.deepEqual(value(draft.body).supply.fixedSupply, {
    units: draftInput.fixedSupply.units,
    asset: { kind: "projectToken", projectId, chain: "localnet", decimals: draftInput.fixedSupply.decimals },
  });
});

test("lifecycle reads distinguish unknown from unavailable and omit provider details", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  const result = await h.request<Wire<{ step: {
    confirmation: LaunchpadEvidence<string>;
    unusedReserves: LaunchpadEvidence<LaunchpadAmount[]>;
  } }>>("/launchpad/projects/" + projectId + "/lifecycle?mode=paper");
  assert.equal(result.status, 200);
  const step = value(result.body).step;
  assert.deepEqual(step.confirmation, unknown);
  assert.deepEqual(step.unusedReserves, unavailable);
  assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden-provider-payload"));
  assert.ok(!Object.hasOwn(step, "ownership"));
  assert.ok(!Object.hasOwn(step, "receipts"));
});

test("claim status and receipts expose only exact-project, exact-beneficiary facts", async t => {
  const owned = receipt(1, beneficiaryId);
  const other: ClaimReceipt[] = [
    { ...receipt(2, "synthetic-other-beneficiary"), id: "synthetic-other-beneficiary-record" },
    { ...receipt(3, beneficiaryId), projectId: "synthetic-other-project", id: "synthetic-other-project-record" },
  ];
  const all = [...other, owned];
  const h = await startLaunchpad({ overridePorts: {
    readClaimStatus: ctx => scoped(ctx, observed<ClaimStatus>({ status: "observed", facts: all })),
    listReceipts: ctx => scoped(ctx, observed(all)),
  } });
  t.after(() => h.close());
  const base = "/launchpad/projects/" + projectId;
  const result = await h.request<Wire<{ facts: ReceiptView[] }>>(base + "/claim-status?mode=paper");
  assert.equal(result.status, 200);
  assert.deepEqual(value(result.body).facts.map(fact => fact.id), [owned.id]);
  assert.ok(!JSON.stringify(result.body).includes("synthetic-other-"));
  assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden-"));
  assert.ok(!JSON.stringify(result.body).includes(beneficiaryId));
  const receipts = await h.request<Wire<Page<ReceiptView>>>(base + "/receipts?mode=paper");
  assert.equal(receipts.status, 200);
  assert.deepEqual(value(receipts.body).items.map(fact => fact.id), [owned.id]);
  assert.ok(!JSON.stringify(receipts.body).includes("synthetic-other-"));
  assert.ok(!JSON.stringify(receipts.body).includes(beneficiaryId));
});

test("unknown or unavailable claim status never becomes an observed empty or zero claim", async t => {
  let status: ClaimStatus = { status: "unknown" };
  const h = await startLaunchpad({ overridePorts: {
    readClaimStatus: ctx => scoped(ctx, observed(status)),
  } });
  t.after(() => h.close());
  const path = "/launchpad/projects/" + projectId + "/claim-status?mode=paper";
  const missing = await h.request(path);
  assert.equal(missing.status, 200);
  assert.deepEqual(missing.body.evidence, unknown);
  status = { status: "unavailable", reason: "synthetic-hidden-provider-payload" };
  const unavailableResult = await h.request(path);
  assert.equal(unavailableResult.status, 200);
  assert.deepEqual(unavailableResult.body.evidence, unavailable);
  assert.ok(!JSON.stringify(unavailableResult.body).includes(status.reason));
  status = { status: "observed", facts: [receipt(1, "synthetic-other-beneficiary")] };
  const other = await h.request(path);
  assert.equal(other.status, 200);
  assert.deepEqual(other.body.evidence, unknown);
});

test("read failures map to typed, request-correlated errors without provider payloads", async t => {
  const h = await startLaunchpad({ overridePorts: {
    readQuote() { throw new Error("synthetic-hidden-raw-provider-payload"); },
  } });
  t.after(() => h.close());
  const failure = await h.request("/launchpad/projects/" + projectId + "/quote?mode=paper");
  assert.equal(failure.status, 500);
  assert.equal(failure.body.mode, "paper");
  assert.equal(failure.body.error?.code, "internal");
  assert.equal(failure.body.error?.message, "request failed");
  assert.deepEqual(Object.keys(failure.body.error ?? {}).sort(), ["code", "message", "requestId"]);
  assert.ok(failure.body.error?.requestId);
  assert.ok(!JSON.stringify(failure.body).includes("synthetic-hidden-"));
  const missing = await h.request("/launchpad/projects/synthetic-missing?mode=paper");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error?.code, "not_found");
  assert.ok(missing.body.error?.requestId);
});

test("malformed project URI and invalid JSON are mapped without reflecting input", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  const malformed = await h.request("/launchpad/projects/%ZZ?mode=paper");
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error?.code, "bad_request");
  assert.equal(h.counters.readDraft, 0);
  const response = await fetch(h.base + "/launchpad/projects?mode=paper", {
    method: "POST", headers: {
      Authorization: "Bearer " + credential, "Content-Type": "application/json", "Idempotency-Key": "synthetic-request",
    },
    body: '{"synthetic":true,"field":',
  });
  assert.equal(response.status, 400);
  const result = await response.json() as { error: { code: string } };
  assert.equal(result.error.code, "bad_request");
  assert.equal(h.counters.createDraft, 0);
});

test("GET bodies cannot bypass secret field rejection or be passed to a read port", async t => {
  const h = await startLaunchpad();
  t.after(() => h.close());
  async function getWithBody(body: string) {
    return new Promise<{ status: number | undefined; body: { error: { code: string } } }>((resolve, reject) => {
      const req = httpRequest(h.base + "/launchpad/projects/" + projectId + "?mode=paper", {
        method: "GET",
        headers: {
          Authorization: "Bearer " + credential, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body),
        },
      }, response => {
        const chunks: Buffer[] = [];
        response.on("data", chunk => chunks.push(chunk));
        response.on("end", () => {
          try {
            resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
          } catch (error) { reject(error); }
        });
        response.on("error", reject);
      });
      req.on("error", reject);
      req.end(body);
    });
  }
  const benign = await getWithBody('{"synthetic":true}');
  assert.equal(benign.status, 400);
  assert.equal(benign.body.error.code, "bad_request");
  const forbidden = await getWithBody('{"synthetic":true,"seedPhrase":"synthetic-rejected-marker"}');
  assert.equal(forbidden.status, 400);
  assert.equal(forbidden.body.error.code, "secret-fields-forbidden");
  assert.ok(!JSON.stringify(forbidden.body).includes("synthetic-rejected-marker"));
  assert.equal(h.counters.readDraft, 0);
});
