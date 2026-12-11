import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { ApiClientError, BarkApiClient, type PrivacyBundleDto, type PrivacyRequestDto } from "../src/index.js";

const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const request: PrivacyRequestDto = { synthetic: true, id: "synthetic-request", kind: "export", status: "complete",
  createdAt: "1000", updatedAt: "1001", stores: [{ storeId: "synthetic-store", status: "exported" }] };
const rows = [{ ownLabel: "synthetic owner", ownExactValue: "900719925474099312345", available: true, missing: null }];
const manifest: PrivacyBundleDto["manifest"] = { requestId: request.id, createdAt: "1001", expiresAt: "1100",
  stores: [{ storeId: "synthetic-store", sha256: digest(rows), rowCount: rows.length }] };
const bundle: PrivacyBundleDto = { synthetic: true, schemaVersion: 1, manifest, manifestSha256: digest(manifest),
  stores: [{ storeId: "synthetic-store", rows }] };
const params = { requestId: request.id };
const response = (value: unknown, cache = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(cache ? { "cache-control": "no-store" } : {}) },
});

test("privacy client forwards metadata and owner bundle reads, not mutations", async () => {
  const values = [request, request, bundle];
  const paths: string[] = [];
  const client = new BarkApiClient("http://synthetic.invalid", async (url, init) => {
    assert.equal(init?.method, "GET");
    paths.push(new URL(String(url)).pathname);
    return response(values[paths.length - 1]);
  });
  assert.deepEqual(await client.request("GET /v1/privacy/requests/:requestId", { params }), request);
  assert.deepEqual(await client.request("GET /v1/privacy/admin/requests/:requestId", { params }), request);
  assert.deepEqual(await client.request("GET /v1/privacy/requests/:requestId/bundle", { params }), bundle);
  for (const operation of ["POST /v1/privacy/requests", "POST /v1/privacy/admin/requests/:requestId/run"])
    await assert.rejects(client.request(operation as never, {} as never), /operation is not available/);
  assert.deepEqual(paths, ["/v1/privacy/requests/" + request.id, "/v1/privacy/admin/requests/" + request.id,
    "/v1/privacy/requests/" + request.id + "/bundle"]);
});
test("privacy client rejects unknown fields and unavailable cache protection", async () => {
  for (const [value, cache] of [
    [{ ...request, subject: "synthetic subject" }, true],
    [request, false],
    [{ ...request, stores: [{ storeId: "synthetic-store", status: "review-required", reason: "arbitrary adapter error" }] }, true],
  ] as const) {
    const client = new BarkApiClient("http://synthetic.invalid", async () => response(value, cache));
    await assert.rejects(client.request("GET /v1/privacy/admin/requests/:requestId", { params }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
  const invalid = [
    { ...bundle, manifestSha256: "not-a-digest" },
    { ...bundle, stores: [{ storeId: "synthetic-store", rows: [{ arbitraryNested: { value: "not a scalar" } }] }] },
  ];
  for (const value of invalid) {
    const client = new BarkApiClient("http://synthetic.invalid", async () => response(value));
    await assert.rejects(client.request("GET /v1/privacy/requests/:requestId/bundle", { params }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
});
