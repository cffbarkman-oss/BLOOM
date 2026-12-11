import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import {
  InMemoryProductAnalyticsConsent, InMemoryProductAnalyticsSink, ProductAnalyticsPipeline,
  FileProductAnalyticsSink, countProductAnalyticsMetrics,
  type ProductAnalyticsConsentSource, type ProductAnalyticsSink, type ProductAnalyticsRecord,
} from "../src/index.js";

const subjectA = "synthetic-user:" + "a".repeat(32);
const subjectB = "synthetic-user:" + "b".repeat(32);
const walletSaltEnv = "BARK_PRODUCT_ANALYTICS_WALLET_SALT";
const saltA = "synthetic-test-only-salt-a".repeat(2);
const saltB = "synthetic-test-only-salt-b".repeat(2);
const walletAddress = "1".repeat(31) + "2";
const now = () => Date.parse("2026-12-05T13:45:32.123Z");
const view = { synthetic: true, kind: "page_view", page: "home" } as const;

function withEnvironment(overrides: Record<string, string | undefined>, run: () => void): void {
  const prior = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function fixture(): {
  consent: InMemoryProductAnalyticsConsent;
  sink: InMemoryProductAnalyticsSink;
  pipeline: ProductAnalyticsPipeline;
} {
  const consent = new InMemoryProductAnalyticsConsent();
  const sink = new InMemoryProductAnalyticsSink();
  return { consent, sink, pipeline: new ProductAnalyticsPipeline({ synthetic: true, consent, sink, now }) };
}

test("product analytics consent defaults off, is subject-bound and revocation is immediate", () => {
  withEnvironment({ BARK_ENV: "test" }, () => {
    const { consent, sink, pipeline } = fixture();
    assert.equal(pipeline.ingest(subjectA, view), "no-consent");
    assert.deepEqual(sink.snapshot(), []);
    consent.setConsent(subjectA, true);
    assert.equal(pipeline.ingest(subjectB, view), "no-consent");
    assert.equal(pipeline.ingest(subjectA, view), "accepted");
    consent.setConsent(subjectA, false);
    assert.equal(pipeline.ingest(subjectA, view), "no-consent");
    consent.setConsent(subjectB, true);
    assert.equal(pipeline.ingest(subjectB, view), "accepted");
    assert.deepEqual(sink.snapshot(), [
      { schemaVersion: 1, synthetic: true, kind: "page_view", page: "home", hour: "2026-12-05T13:00:00.000Z" },
      { schemaVersion: 1, synthetic: true, kind: "page_view", page: "home", hour: "2026-12-05T13:00:00.000Z" },
    ]);
    assert.equal(new InMemoryProductAnalyticsConsent().isAllowed(subjectB), false);
    assert.throws(() => consent.setConsent(subjectB + "\n", true), /^Error: invalid analytics consent$/);
    assert.throws(() => consent.setConsent(subjectA, "true" as unknown as boolean));
    assert.throws(() => consent.setConsent("fake@example.invalid", true));
    assert.equal(pipeline.ingest(subjectB + "\n", view), "no-consent");
    assert.ok(!JSON.stringify(sink.snapshot()).includes(subjectA));
    assert.ok(!JSON.stringify(sink.snapshot()).includes(subjectB));
  });
});

test("missing, malformed or unavailable consent never reaches a sink or event accessor", () => {
  withEnvironment({ BARK_ENV: "test" }, () => {
    let examined = false;
    const raw = { get synthetic() { examined = true; return true; } };
    const sink = new InMemoryProductAnalyticsSink();
    for (const consent of [
      { isAllowed: () => undefined },
      { isAllowed: () => false },
      { isAllowed: () => "true" },
      { isAllowed: () => { throw new Error("synthetic host failure"); } },
    ]) {
      const pipeline = new ProductAnalyticsPipeline({
        synthetic: true, consent: consent as ProductAnalyticsConsentSource, sink, now,
      });
      assert.equal(pipeline.ingest(subjectA, raw), "no-consent");
      assert.equal(pipeline.ingest(subjectA, view), "no-consent");
    }
    assert.equal(examined, false);
    assert.deepEqual(sink.snapshot(), []);
  });
});

test("product analytics rechecks consent at append, and accepts wallet-free views without a salt", () => {
  withEnvironment({ BARK_ENV: "test", [walletSaltEnv]: undefined }, () => {
    const { consent, sink, pipeline } = fixture();
    consent.setConsent(subjectA, true);
    assert.equal(pipeline.ingest(subjectA, view), "accepted");
    const revokingClock = new ProductAnalyticsPipeline({
      synthetic: true, consent, sink,
      now: () => { consent.setConsent(subjectA, false); return now(); },
    });
    assert.equal(revokingClock.ingest(subjectA, view), "no-consent");
    assert.equal(sink.snapshot().length, 1);
  });
});

test("wallet association uses a domain-separated HMAC and the current environment salt", () => {
  withEnvironment({ BARK_ENV: "test", [walletSaltEnv]: saltA }, () => {
    const { consent, sink, pipeline } = fixture();
    consent.setConsent(subjectA, true);
    const event = { ...view, walletAddress };
    assert.equal(pipeline.ingest(subjectA, event), "accepted");
    assert.equal(pipeline.ingest(subjectA, event), "accepted");
    const expected = (salt: string) => "wallet:v1:" + createHmac("sha256", salt)
      .update("bark-product-analytics-wallet-v1\0").update(walletAddress).digest("hex");
    assert.equal(sink.snapshot()[0]!.walletHash, expected(saltA));
    assert.equal(sink.snapshot()[1]!.walletHash, expected(saltA));
    process.env[walletSaltEnv] = saltB;
    assert.equal(pipeline.ingest(subjectA, event), "accepted");
    assert.equal(sink.snapshot()[2]!.walletHash, expected(saltB));
    assert.notEqual(sink.snapshot()[0]!.walletHash, sink.snapshot()[2]!.walletHash);
    const json = JSON.stringify(sink.snapshot());
    for (const value of [subjectA, walletAddress, saltA, saltB, "walletAddress"]) assert.ok(!json.includes(value));
    for (const salt of [undefined, "", "short", " ".repeat(32), " " + saltA, "a".repeat(1025)]) {
      if (salt === undefined) delete process.env[walletSaltEnv];
      else process.env[walletSaltEnv] = salt;
      assert.equal(pipeline.ingest(subjectA, event), "unavailable");
    }
    assert.equal(sink.snapshot().length, 3);
  });
});

test("untrusted payloads cannot set consent, event time, version, amounts or wallet hashes", () => {
  withEnvironment({ BARK_ENV: "test" }, () => {
    const { consent, sink, pipeline } = fixture();
    assert.equal(pipeline.ingest(subjectA, { ...view, consent: true }), "no-consent");
    consent.setConsent(subjectA, true);
    for (const extra of [
      { consent: true }, { subject: subjectA }, { userId: subjectB },
      { amount: 10n }, { volume: 123 }, { revenue: "1" }, { price: 7 }, { fee: 1 },
      { hour: "2026-12-05T00:00:00.000Z" }, { schemaVersion: 1 },
      { walletHash: "wallet:v1:" + "a".repeat(64) },
      { metadata: { synthetic: true } }, { url: "/users/synthetic" },
    ]) assert.equal(pipeline.ingest(subjectA, { ...view, ...extra }), "invalid-event");
    assert.deepEqual(sink.snapshot(), []);
  });
});

test("generated synthetic emails, wallet addresses and names never flow to product analytics records", () => {
  withEnvironment({ BARK_ENV: "test", [walletSaltEnv]: saltA }, () => {
    const { consent, sink, pipeline } = fixture();
    consent.setConsent(subjectA, true);
    const suffix = fc.stringMatching(/^[a-z]{4,12}$/);
    const address = fc.integer({ min: 1, max: 57 }).map(digit =>
      "1".repeat(31) + "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[digit]!);
    fc.assert(fc.property(suffix, suffix, address, (first, last, generatedAddress) => {
      const pii = [first + "." + last + "@example.invalid", "Synthetic " + first + " " + last, generatedAddress];
      const before = sink.snapshot().length;
      for (const value of pii) {
        for (const event of [
          { ...view, page: value },
          { synthetic: true, kind: "screen_view", screen: value },
          { synthetic: true, kind: "launch", step: value },
          { synthetic: true, kind: "trade_intent", step: value },
          { synthetic: true, kind: "support", step: value },
          { ...view, kind: value }, { ...view, [value]: true },
          { ...view, email: value }, { ...view, name: value },
          { synthetic: true, kind: "claim_view", metadata: { value } },
        ]) assert.equal(pipeline.ingest(subjectA, event), "invalid-event");
        assert.equal(pipeline.ingest(value, view), "no-consent");
      }
      for (const value of pii.slice(0, 2)) {
        assert.equal(pipeline.ingest(subjectA, { ...view, walletAddress: value }), "invalid-event");
      }
      assert.equal(sink.snapshot().length, before);
      assert.equal(pipeline.ingest(subjectA, { ...view, walletAddress: generatedAddress }), "accepted");
      const emitted = JSON.stringify(sink.snapshot().at(-1));
      for (const value of [...pii, saltA, subjectA, "walletAddress"]) assert.ok(!emitted.includes(value));
      assert.match(sink.snapshot().at(-1)!.walletHash!, /^wallet:v1:[0-9a-f]{64}$/);
    }), { seed: 75, numRuns: 150 });
    assert.equal(sink.snapshot().length, 150);
  });
});

test("invalid clocks and sink failures do not acknowledge ingestion or log raw event data", async () => {
  const consent = new InMemoryProductAnalyticsConsent();
  consent.setConsent(subjectA, true);
  const sink = new InMemoryProductAnalyticsSink();
  withEnvironment({ BARK_ENV: "test" }, () => {
    for (const value of [NaN, Infinity, 1.1, 8.64e15 + 1]) {
      const pipeline = new ProductAnalyticsPipeline({ synthetic: true, consent, sink, now: () => value });
      assert.equal(pipeline.ingest(subjectA, view), "unavailable");
    }
    for (const append of [
      (_record: ProductAnalyticsRecord) => { throw new Error("synthetic private error"); },
      (_record: ProductAnalyticsRecord) => undefined,
      (_record: ProductAnalyticsRecord) => Promise.reject(new Error("synthetic private rejection")),
    ]) {
      const pipeline = new ProductAnalyticsPipeline({
        synthetic: true, consent, sink: { append } as unknown as ProductAnalyticsSink, now,
      });
      assert.equal(pipeline.ingest(subjectA, view), "unavailable");
    }
    assert.deepEqual(sink.snapshot(), []);
  });
  await new Promise<void>(resolve => setImmediate(resolve)); // rejected thenable is contained
});

test("product analytics rejects non-synthetic input/hosts and production even with explicit consent", () => {
  const { consent, sink, pipeline } = fixture();
  consent.setConsent(subjectA, true);
  const nonSynthetic = new ProductAnalyticsPipeline({
    synthetic: false as true, consent, sink, now,
  });
  withEnvironment({ BARK_ENV: "test" }, () => {
    assert.equal(nonSynthetic.ingest(subjectA, view), "disabled");
    assert.equal(pipeline.ingest(subjectA, { ...view, synthetic: false }), "invalid-event");
  });
  withEnvironment({ BARK_ENV: "production", [walletSaltEnv]: saltA }, () => {
    assert.equal(pipeline.ingest(subjectA, { ...view, walletAddress }), "disabled");
  });
  assert.deepEqual(sink.snapshot(), []);
});

test("both local sinks produce the same consented minimized observations and count-only report", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-analytics-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "analytics.synthetic.jsonl");
  withEnvironment({ BARK_ENV: "test", [walletSaltEnv]: saltA }, () => {
    const { consent, sink, pipeline } = fixture();
    const filePipeline = new ProductAnalyticsPipeline({
      synthetic: true, consent, sink: new FileProductAnalyticsSink(path), now,
    });
    for (const local of [pipeline, filePipeline]) assert.equal(local.ingest(subjectA, view), "no-consent");
    consent.setConsent(subjectA, true);
    for (const local of [pipeline, filePipeline]) {
      assert.equal(local.ingest(subjectA, { synthetic: true, kind: "launch", step: "started", walletAddress }), "accepted");
      assert.equal(local.ingest(subjectA, { synthetic: true, kind: "trade_intent", step: "review_viewed" }), "accepted");
      assert.equal(local.ingest(subjectA, { synthetic: true, kind: "claim_view" }), "accepted");
      assert.equal(local.ingest(subjectB, { synthetic: true, kind: "support", step: "opened" }), "no-consent");
      assert.equal(local.ingest(subjectA, { ...view, amount: 123n }), "invalid-event");
    }
    consent.setConsent(subjectA, false);
    for (const local of [pipeline, filePipeline]) assert.equal(local.ingest(subjectA, view), "no-consent");
    const raw = readFileSync(path, "utf8");
    for (const value of [walletAddress, subjectA, subjectB, saltA, "walletAddress", "amount"]) assert.ok(!raw.includes(value));
    const fileRecords: unknown[] = raw.trimEnd().split("\n").map(line => JSON.parse(line) as unknown);
    assert.deepEqual(fileRecords, sink.snapshot());
    const window = { startHour: "2026-12-05T13:00:00.000Z", endHour: "2026-12-05T14:00:00.000Z" };
    const report = countProductAnalyticsMetrics({ synthetic: true, records: fileRecords, completeWindow: window }, window);
    assert.ok(report);
    assert.equal(report.denominatorCount, 3);
    assert.deepEqual(report.counts.filter(metric => metric.count > 0), [
      { name: "launch.started", count: 1 },
      { name: "trade_intent.review_viewed", count: 1 },
      { name: "claim_view", count: 1 },
    ]);
    assert.equal(countProductAnalyticsMetrics({ synthetic: true, records: fileRecords, completeWindow: null }, window), null);
    assert.ok(!JSON.stringify(report).includes("wallet"));
  });
});

test.todo("TODO(frontier: F14) Q05 approved real analytics purpose, consent, subject binding, salt lifecycle and retention/erasure policy");
