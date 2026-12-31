import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import {
  FileProductAnalyticsSink, InMemoryProductAnalyticsConsent, InMemoryProductAnalyticsSink, PRODUCT_ANALYTICS_METRICS,
  ProductAnalyticsPipeline, countProductAnalyticsMetrics, explainProductEventRefusal, validateProductAnalyticsInput,
  validateProductAnalyticsRecord, type ProductAnalyticsRecord,
} from "../src/index.js";

// The acceptance tests use only names that main already exports. On main they fail on behaviour, not on an import.
const subject = "synthetic-user:" + "a".repeat(32);
const wallet = "1".repeat(31) + "2";
const hour = "2026-12-31T13:00:00.000Z";
const window = { startHour: hour, endHour: "2026-12-31T14:00:00.000Z" };
const envelope = { schemaVersion: 1, synthetic: true, hour } as const;
const view = { kind: "page_view", page: "market" } as const;
const live = { status: "live", counts: { shown: 12, matching: 340 } } as const;
const message = "synthetic private message";
const balance = 987_654_321;

/** Private data in every place a caller could put it, beside the allowed fields. */
const secrets = {
  message, walletAddress: wallet, walletHash: "wallet:v1:" + "f".repeat(64), balance, screen: message, step: message,
  wallet: { address: wallet, balances: [{ mint: wallet, amount: balance }] }, [message]: message,
};
const dirtyPart = {
  ...secrets, status: "live", counts: { ...secrets, shown: 12, matching: 340, held: { amount: balance } },
  listing: { seller: { wallet, note: message, counts: { shown: balance } } },
};
const dirty = { ...secrets, synthetic: true, ...view, marketplace: dirtyPart };

/** One consenting pipeline for each kind of sink: memory, file and a sink that a host wrote itself. */
function sinks(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "bark-private-fields-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, "events.synthetic.jsonl");
  const memory = new InMemoryProductAnalyticsSink(), file = new FileProductAnalyticsSink(path);
  const received: unknown[] = [];
  const host = { append(record: ProductAnalyticsRecord): true { received.push(record); return true; } };
  const consent = new InMemoryProductAnalyticsConsent();
  consent.setConsent(subject, true);
  const pipelines = [memory, file, host].map(sink =>
    new ProductAnalyticsPipeline({ synthetic: true, consent, sink, now: () => Date.parse(hour) + 1 }));
  return {
    path, memory, file, consent,
    ingest: (input: unknown) => pipelines.map(pipeline => pipeline.ingest(subject, input)),
    stored: () => [
      memory.snapshot(),
      existsSync(path) ? readFileSync(path, "utf8").trimEnd().split("\n").map(line => JSON.parse(line) as unknown) : [],
      received,
    ],
  };
}

const accepted = ["accepted", "accepted", "accepted"];
const refused = ["invalid-event", "invalid-event", "invalid-event"];

test("nested private fields are removed before every sink", t => {
  const target = sinks(t);
  // No salt is set. A wallet that was kept would make the pipeline answer "unavailable".
  assert.deepEqual(target.ingest(dirty), accepted);
  const clean = { ...envelope, ...view, marketplace: live };
  for (const records of target.stored()) assert.deepEqual(records, [clean]);

  // A host that skips the pipeline and appends directly gets the same protection.
  const direct = { ...dirty, ...envelope } as unknown as ProductAnalyticsRecord;
  target.memory.append(direct);
  target.file.append(direct);
  assert.deepEqual(target.memory.snapshot(), [clean, clean]);
  const line = JSON.stringify(clean).length;
  const text = readFileSync(target.path, "utf8");
  assert.equal(text.length, 2 * (line + 1));
  for (const secret of [message, wallet, String(balance), "wallet"]) assert.ok(!text.includes(secret));
});

test("allowed event names and counts pass unchanged", t => {
  const target = sinks(t);
  const counts = [{ shown: 0, matching: 0 }, { shown: 1, matching: 2 }, { shown: 50, matching: Number.MAX_SAFE_INTEGER }];
  const parts = ["live", "partial", "stale"].flatMap(status => counts.map(count => ({ status, counts: count })));
  const expected: unknown[] = [];
  for (const { source } of PRODUCT_ANALYTICS_METRICS) {
    for (const marketplace of parts) {
      assert.deepEqual(target.ingest({ synthetic: true, ...source, marketplace }), accepted);
      expected.push({ ...envelope, ...source, marketplace });
    }
  }
  assert.equal(expected.length, 18 * 9);
  for (const records of target.stored()) {
    assert.deepEqual(records, expected);
    // The count report still names and counts every event.
    const report = countProductAnalyticsMetrics({ synthetic: true, records, completeWindow: window }, window);
    assert.equal(report?.denominatorCount, 18 * 9);
    assert.deepEqual(report?.counts, PRODUCT_ANALYTICS_METRICS.map(({ name }) => ({ name, count: 9 })));
  }
});

test("unsupported event types are refused without reaching a sink", t => {
  const target = sinks(t);
  const cases: readonly (readonly [object, string])[] = [
    [{ kind: "wallet_balance" }, "unknown-event"], [{ kind: "listing_live" }, "unknown-event"], [{ kind: message }, "unknown-event"],
    [{ kind: undefined }, "unknown-event"], [{ kind: ["page_view"] }, "unknown-event"], [{ kind: "PAGE_VIEW" }, "unknown-event"],
    [{ page: "/market/" + wallet }, "unknown-event"], [{ page: { name: "market" } }, "unknown-event"],
    [{ kind: "trade_intent", step: "confirmed" }, "unknown-event"], [{ kind: "launch", step: "graduated" }, "unknown-event"],
    [{ synthetic: false }, "not-synthetic"], [{ synthetic: "true" }, "not-synthetic"],
  ];
  for (const [change, reason] of cases) {
    const input = { ...dirty, ...change };
    assert.deepEqual(target.ingest(input), refused);
    const refusal = explainProductEventRefusal(input);
    assert.equal(refusal?.reason, reason);
    for (const secret of [message, wallet, String(balance)]) assert.ok(!JSON.stringify(refusal).includes(secret));
    for (const sink of [target.memory, target.file]) {
      assert.throws(() => sink.append({ ...input, ...envelope, ...change } as unknown as ProductAnalyticsRecord),
        { message: "invalid product analytics record" });
    }
  }
  assert.deepEqual(target.stored(), [[], [], []]);
  assert.equal(existsSync(target.path), false);
  // The same payload with a supported type does arrive, so the refusals above are about the type.
  assert.deepEqual(target.ingest(dirty), accepted);
  target.consent.setConsent(subject, false);
  assert.deepEqual(target.ingest(dirty), ["no-consent", "no-consent", "no-consent"]);
  assert.deepEqual(target.stored().map(records => records.length), [1, 1, 1]);
});

test("unknown, stale and partial data keeps its label and never reads as live, complete or zero", t => {
  const none = { shown: null, matching: null };
  const cases: readonly (readonly [unknown, string, object])[] = [
    [{ ...live, status: "stale" }, "stale", live.counts],
    [{ ...live, status: "partial" }, "partial", live.counts],
    [{ ...live, status: "unknown" }, "unknown", live.counts],
    [{ ...live, status: "unavailable" }, "unavailable", live.counts],
    // A status that is missing or outside the list is unknown.
    [{ counts: live.counts }, "unknown", live.counts],
    ...["LIVE", "live ", "fresh", "complete", "graduated", message, true, 1, null, ["live"], { status: "live" }]
      .map(status => [{ ...live, status }, "unknown", live.counts] as const),
    // A read that failed reports zero listings. That is not an empty marketplace.
    [{ status: "unavailable", counts: { shown: 0, matching: 0 } }, "unavailable", none],
    [{ status: "unknown", counts: { shown: 0, matching: 7 } }, "unknown", { shown: null, matching: 7 }],
    [{ status: "error", counts: { shown: 0, matching: 0 } }, "unknown", none],
    // Live data with a gap in it is partial.
    [{ status: "live" }, "partial", none],
    [{ status: "live", counts: { shown: 12 } }, "partial", { shown: 12, matching: null }],
    [{ status: "live", counts: { matching: 0 } }, "partial", { shown: null, matching: 0 }],
    ...[-1, -0, 1.5, NaN, Infinity, 2 ** 53, 5n, "12", null, undefined, true, [12], { value: 12 }]
      .map(shown => [{ status: "live", counts: { shown, matching: 340 } }, "partial", { shown: null, matching: 340 }] as const),
    [{ status: "stale", counts: message }, "stale", none],
    // A part without any data still gives an event. Nothing is known about the marketplace then.
    ...[undefined, null, message, 12, [], {}, () => live].map(part => [part, "unknown", none] as const),
  ];
  const target = sinks(t);
  const expected = cases.map(([part, status, counts]) => {
    assert.deepEqual(target.ingest({ synthetic: true, ...view, marketplace: part }), accepted);
    return { ...envelope, ...view, marketplace: { status, counts } };
  });
  for (const records of target.stored()) assert.deepEqual(records, expected);
});

test("code in a marketplace event never runs, and hidden or inherited data is ignored", t => {
  const target = sinks(t);
  const fail = (): never => assert.fail("caller code ran");
  const getter = (name: string, base: object = {}) => Object.defineProperty({ ...base }, name, { enumerable: true, get: fail });
  const trap = new Proxy({ ...live }, { get: fail, getOwnPropertyDescriptor: fail, getPrototypeOf: fail, has: fail, ownKeys: fail });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const cycle: Record<string, unknown> = { ...live };
  cycle.self = cycle;
  const none = { shown: null, matching: null };
  const event = { synthetic: true, ...view };
  const cases: readonly (readonly [object, object])[] = [
    [getter("message", { ...event, marketplace: live }), live],
    [getter("marketplace", event), { status: "unknown", counts: none }],
    [{ ...event, marketplace: getter("note", live) }, live],
    [{ ...event, marketplace: getter("status", live) }, { ...live, status: "unknown" }],
    [{ ...event, marketplace: getter("counts", live) }, { status: "partial", counts: none }],
    [{ ...event, marketplace: { ...live, counts: getter("shown", live.counts) } }, { status: "partial", counts: { ...live.counts, shown: null } }],
    [{ ...event, marketplace: trap }, { status: "unknown", counts: none }],
    [{ ...event, marketplace: revoked.proxy }, { status: "unknown", counts: none }],
    [{ ...event, marketplace: { ...live, counts: trap } }, { status: "partial", counts: none }],
    [{ ...event, marketplace: Object.create(live) }, { status: "unknown", counts: none }],
    [{ ...event, marketplace: Object.defineProperty({ counts: live.counts }, "status", { value: "live" }) }, { ...live, status: "unknown" }],
    [{ ...event, marketplace: { ...live, toJSON: fail } }, live],
    [{ ...event, marketplace: cycle, [Symbol(message)]: message }, live],
    [{ ...event, marketplace: live, ...Object.fromEntries(Array.from({ length: 500 }, (_, i) => ["extra" + i, message])) }, live],
    [Object.assign(Object.create(null) as object, event, { marketplace: live }), live],
  ];
  for (const [input] of cases) assert.deepEqual(target.ingest(input), accepted);
  for (const records of target.stored()) assert.deepEqual(records, cases.map(([, marketplace]) => ({ ...envelope, ...view, marketplace })));

  for (const input of [
    new Proxy({ ...dirty }, { getOwnPropertyDescriptor: fail, getPrototypeOf: fail, has: fail, ownKeys: fail }),
    getter("kind", dirty), getter("page", dirty), getter("synthetic", dirty),
    Object.assign([], dirty), Object.assign(new Error(message), dirty), Object.create(dirty) as object,
  ]) assert.deepEqual(target.ingest(input), refused);
  for (const records of target.stored()) assert.equal(records.length, cases.length);
});

test("a kept part is a frozen copy that later caller changes cannot reach", () => {
  const input = { synthetic: true, ...view, marketplace: { status: "stale", counts: { shown: 1, matching: 2 } } };
  const kept = validateProductAnalyticsInput(input)?.marketplace;
  const stored = validateProductAnalyticsRecord({ ...envelope, ...view, marketplace: input.marketplace })?.marketplace;
  input.marketplace.status = "live";
  input.marketplace.counts.shown = 99;
  for (const part of [kept, stored]) {
    assert.deepEqual(part, { status: "stale", counts: { shown: 1, matching: 2 } });
    assert.ok(Object.isFrozen(part) && Object.isFrozen(part?.counts));
  }
});

test("a saved marketplace record in any other form is refused and never counted", () => {
  const record = { ...envelope, ...view, marketplace: live };
  const report = (row: unknown) => countProductAnalyticsMetrics({ synthetic: true, records: [record, row], completeWindow: window }, window);
  assert.deepEqual(validateProductAnalyticsRecord(record), record);
  assert.equal(report(record)?.denominatorCount, 2);
  const parts: readonly unknown[] = [
    dirtyPart, { ...live, message }, { ...live, counts: { ...live.counts, balance } }, { ...live, [Symbol(message)]: 1 },
    { ...live, counts: Object.defineProperty({ ...live.counts }, "balance", { value: balance }) },
    { status: "live" }, { counts: live.counts }, { ...live, status: "LIVE" }, { ...live, counts: null }, { ...live, counts: { shown: 12 } },
    { status: "live", counts: { shown: null, matching: null } }, { status: "unavailable", counts: { shown: 0, matching: 0 } },
    { status: "stale", counts: { shown: -1, matching: 2 } }, { status: "stale", counts: { shown: 1, matching: "2" } },
    new Proxy({ ...live }, {}), { ...live, counts: new Proxy({ ...live.counts }, {}) }, undefined, null, message,
  ];
  const rows = [
    ...parts.map(marketplace => ({ ...record, marketplace })),
    { ...record, message }, { ...record, walletAddress: wallet }, { ...record, walletHash: secrets.walletHash },
    { ...envelope, kind: "claim_view", marketplace: live, walletHash: secrets.walletHash },
  ];
  for (const row of rows) {
    assert.equal(validateProductAnalyticsRecord(row), null);
    assert.equal(report(row), null);
  }
});

test("an event without a marketplace part keeps the strict rules", t => {
  const target = sinks(t);
  const { marketplace: _part, ...plain } = dirty;
  for (const input of [plain, { synthetic: true, ...view, message }, { synthetic: true, ...view, market: live }]) {
    assert.deepEqual(target.ingest(input), refused);
    assert.throws(() => target.memory.append({ ...input, ...envelope } as unknown as ProductAnalyticsRecord));
  }
  assert.deepEqual(target.stored(), [[], [], []]);
});

test("generated marketplace events store only allowed words and whole counts", () => {
  const names = ["status", "counts", "shown", "matching", "message", "wallet", "balance", "marketplace", "toJSON", "__proto__", "constructor"];
  const leaf = fc.oneof(
    fc.constantFrom<unknown>("live", "partial", "stale", "unknown", "unavailable", message, wallet, null, undefined, 0, -0, 7, 1.5, NaN, 5n, true),
    fc.constant({ shown: 7, matching: 9 }));
  const { node } = fc.letrec<{ node: unknown }>(tie => ({
    node: fc.oneof({ depthSize: "small" }, leaf, fc.dictionary(fc.constantFrom(...names), tie("node"), { maxKeys: 6 }), fc.array(tie("node"), { maxLength: 3 })),
  }));
  const part = fc.oneof(node, fc.record({ status: leaf, counts: node, message: node }, { requiredKeys: [] }));
  const seen = new Set<string>();
  fc.assert(fc.property(part, fc.dictionary(fc.constantFrom("message", "wallet", "walletAddress", "hour"), node), (marketplace, extra) => {
    const input = { ...extra, synthetic: true, ...view, marketplace };
    const event = validateProductAnalyticsInput(input);
    assert.ok(event?.marketplace);
    assert.equal(explainProductEventRefusal(input), null);
    const { status, counts } = event.marketplace;
    assert.deepEqual(Object.keys(event), ["synthetic", "kind", "page", "marketplace"]);
    assert.deepEqual([Object.keys(event.marketplace), Object.keys(counts)], [["status", "counts"], ["shown", "matching"]]);
    assert.ok(["live", "partial", "stale", "unknown", "unavailable"].includes(status));
    const values = [counts.shown, counts.matching];
    assert.ok(values.every(value => value === null || Number.isSafeInteger(value) && value >= 0));
    if (status === "live") assert.ok(!values.includes(null));
    if (status === "unknown" || status === "unavailable") assert.ok(!values.includes(0));
    // What was cleaned once is already in its stored form, so a second pass changes nothing.
    assert.deepEqual(validateProductAnalyticsInput(event), event);
    assert.deepEqual(validateProductAnalyticsRecord({ ...envelope, ...event }), { ...envelope, ...event });
    seen.add(status);
  }), { seed: 607_002, numRuns: 2_000 });
  assert.equal(seen.size, 5);
});
