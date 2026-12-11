import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ROUTING_CATEGORIES, RoutingError, SupportRouting, replayRouting,
  type RoutingEvent, type SupportRoutingConfig,
} from "../src/routing.js";

const synthetic = true as const;
const at = "2026-12-05T10:00:00.000Z";
const later = "2026-12-05T10:01:00Z";
const earlier = "2026-12-05T09:59:00Z";
const actor = "agent-demo";
const config: SupportRoutingConfig = {
  synthetic,
  queues: ["general", "language-en-us", "claims-review", "account-review"],
  rules: [
    { category: "wallet", queueId: "general" },
    { category: "wallet", language: "en-US", queueId: "language-en-us" },
    { category: "fees", queueId: "general" },
    { category: "claims", queueId: "claims-review" },
    { category: "account", queueId: "account-review" },
  ],
};
function isError(code: RoutingError["code"]) {
  return (error: unknown) => error instanceof RoutingError && error.code === code;
}

test("exact language wins over category default", () => {
  const routing = new SupportRouting(config);
  const exact = routing.route("case-exact", "wallet", "en-US", actor, at, 0);
  assert.equal(exact.language, "en-us");
  assert.deepEqual(exact.assignment, { state: "assigned", queueId: "language-en-us" });
  assert.deepEqual(routing.route("case-default", "wallet", "sv", actor, at, 0).assignment,
    { state: "assigned", queueId: "general" });
  assert.deepEqual(routing.route("case-not-matched", "wallet", "en", actor, at, 0).assignment,
    { state: "assigned", queueId: "general" });
  assert.deepEqual(routing.get("case-exact"), replayRouting(exact.history));
});

test("all five routing categories remain explicit", () => {
  const routing = new SupportRouting(config);
  const expected = ["general", "general", "claims-review", "account-review", undefined];
  for (const [i, category] of ROUTING_CATEGORIES.entries()) {
    const routed = routing.route("case-" + category, category, "und", actor, at, 0);
    assert.equal(routed.category, category);
    assert.deepEqual(routed.assignment, expected[i] === undefined
      ? { state: "unavailable" } : { state: "assigned", queueId: expected[i] });
    assert.equal(routed.history[0].previous, null);
  }
  assert.equal(routing.get("case-missing"), undefined);
});

test("reassignment preserves actor time and prior queue", () => {
  const routing = new SupportRouting(config);
  const first = routing.route("case-demo", "wallet", "en-us", actor, at, 0);
  const updated = routing.reassign(first.caseId, "general", "reviewer-demo", later, 1);
  assert.equal(updated.version, 2);
  assert.deepEqual(updated.history, [first.history[0], {
    synthetic, caseId: first.caseId, version: 2, kind: "reassigned",
    actorId: "reviewer-demo", at: later, category: first.category, language: first.language,
    previous: first.assignment, assignment: { state: "assigned", queueId: "general" },
  }]);
  assert.deepEqual(routing.queue("language-en-us"), []);
  assert.deepEqual(routing.queue("general"), [updated]);
  assert.deepEqual(replayRouting(updated.history), updated);
});

test("unmatched assignment can receive a manual queue", () => {
  const routing = new SupportRouting(config);
  const initial = routing.route("case-demo", "abuse", "sv", actor, at, 0);
  const moved = routing.reassign(initial.caseId, "general", actor, later, 1);
  assert.deepEqual(moved.history[1].previous, { state: "unavailable" });
  assert.deepEqual(moved.assignment, { state: "assigned", queueId: "general" });
});

test("queue membership sorts by last assignment", () => {
  const routing = new SupportRouting(config);
  routing.route("case-z", "fees", "sv", actor, at, 0);
  routing.route("case-a", "fees", "sv", actor, at, 0);
  routing.route("case-transfer", "account", "sv", actor, earlier, 0);
  routing.reassign("case-transfer", "general", actor, later, 1);
  assert.deepEqual(routing.queue("general").map(row => row.caseId), ["case-a", "case-z", "case-transfer"]);
  assert.deepEqual(routing.queue("claims-review"), []);
  assert.deepEqual(routing.queueIds(), config.queues);
  assert.deepEqual(routing.all().map(row => row.caseId), ["case-a", "case-transfer", "case-z"]);
  assert.throws(() => routing.queue("unknown"), isError("invalid"));
});

test("stale revisions and malformed transfers change nothing", () => {
  const routing = new SupportRouting(config);
  const initial = routing.route("case-demo", "wallet", "sv", actor, at, 0);
  assert.throws(() => routing.route("case-demo", "wallet", "sv", actor, at, 0), isError("conflict"));
  assert.throws(() => routing.route("other-case", "wallet", "sv", actor, at, 1), isError("conflict"));
  assert.throws(() => routing.reassign("missing-case", "account-review", actor, later, 1), isError("conflict"));
  assert.throws(() => routing.reassign("case-demo", "account-review", actor, later, 0), isError("conflict"));
  assert.throws(() => routing.reassign("case-demo", "account-review", actor, earlier, 1), isError("invalid"));
  assert.throws(() => routing.reassign("case-demo", "general", actor, later, 1), isError("invalid"));
  assert.throws(() => routing.reassign("case-demo", "missing-queue", actor, later, 1), isError("invalid"));
  assert.throws(() => routing.route("other-case", "wallet", "sv", actor, at, -0), isError("invalid"));
  assert.deepEqual(routing.get("case-demo"), initial);
  assert.equal(routing.get("other-case"), undefined);
});

test("configuration rejects ambiguous and unknown rules", () => {
  for (const rules of [
    [...config.rules, { category: "wallet", language: "EN-us", queueId: "general" }],
    [...config.rules, { category: "wallet", queueId: "general" }],
    [...config.rules, { category: "abuse", queueId: "missing" }],
    [{ category: "unknown", queueId: "general" }],
    [{ category: "wallet", language: "", queueId: "general" }],
    [{ category: "wallet", queueId: "general", arbitrary: true }],
  ]) {
    assert.throws(() => new SupportRouting({ ...config, rules } as SupportRoutingConfig), isError("invalid"));
  }
  assert.throws(() => new SupportRouting({ ...config, queues: [...config.queues, config.queues[0]] }), isError("invalid"));
  assert.throws(() => new SupportRouting({ ...config, synthetic: false } as unknown as SupportRoutingConfig), isError("invalid"));
});

test("invalid inputs are rejected without retained data", () => {
  const routing = new SupportRouting(config);
  for (const language of ["", "en_US", "en-abcdefghijk", "en-中文", null]) {
    assert.throws(() => routing.route("case-demo", "wallet", language as string, actor, at, 0), isError("invalid"));
  }
  assert.throws(() => routing.route("case-demo", "wallet", "en", actor, "bad-time", 0), isError("invalid"));
  assert.throws(() => routing.route("case demo", "wallet", "en", actor, at, 0), isError("invalid"));
  // An inert labelled marker must not be echoed or retained in any field.
  const marker = "password:" + "fictional-sample";
  assert.throws(() => routing.route("case-demo", "wallet", "en", marker, at, 0), (error: unknown) =>
    isError("invalid")(error) && error instanceof Error && !error.message.includes(marker));
  assert.equal(routing.get("case-demo"), undefined);
});

test("replay rejects malformed reassignment histories", () => {
  const routing = new SupportRouting(config);
  const first = routing.route("case-demo", "wallet", "sv", actor, at, 0).history[0];
  const next = routing.reassign(first.caseId, "claims-review", actor, later, 1).history[1];
  const invalidEvents: readonly (readonly RoutingEvent[])[] = [
    [], [next], [first, { ...next, caseId: "other-case" }], [first, { ...next, version: 3 }],
    [first, { ...next, previous: { state: "unavailable" } }], [first, { ...next, at: earlier }],
    [first, { ...next, category: "abuse" }], [first, { ...next, language: "en" }],
    [first, { ...next, assignment: first.assignment }],
    [first, { ...next, assignment: { state: "unavailable" } }],
  ];
  for (const events of invalidEvents) assert.throws(() => replayRouting(events), isError("invalid"));
  assert.deepEqual(routing.get(first.caseId)?.history, [first, next]);
});

test("routing config and reads are detached snapshots", () => {
  const mutable = structuredClone(config) as unknown as { synthetic: true; queues: string[]; rules: { queueId: string }[] };
  const routing = new SupportRouting(mutable as unknown as SupportRoutingConfig);
  mutable.queues.length = 0;
  mutable.rules[0].queueId = "changed";
  const snapshot = routing.route("case-demo", "wallet", "sv", actor, at, 0);
  const expected = structuredClone(snapshot);
  (snapshot.assignment as { queueId: string }).queueId = "changed";
  (snapshot.history[0].assignment as { queueId: string }).queueId = "changed";
  assert.deepEqual(routing.get(snapshot.caseId), expected);
  const ids = routing.queueIds();
  (ids as string[]).length = 0;
  assert.deepEqual(routing.queueIds(), config.queues);
  const all = routing.all();
  (all[0].assignment as { queueId: string }).queueId = "changed";
  assert.deepEqual(routing.get(snapshot.caseId), expected);
  const queue = routing.queue("general");
  (queue[0].assignment as { queueId: string }).queueId = "changed";
  assert.deepEqual(routing.get(snapshot.caseId), expected);
});

test("history capacity fails without partial append", () => {
  const routing = new SupportRouting(config);
  let record = routing.route("case-demo", "wallet", "sv", actor, at, 0);
  for (let version = 1; version < 128; version++) {
    record = routing.reassign(record.caseId, version % 2 === 0 ? "general" : "claims-review", actor, later, version);
  }
  assert.equal(record.version, 128);
  assert.throws(() => routing.reassign(record.caseId, "general", actor, later, 128), isError("unavailable"));
  assert.deepEqual(routing.get(record.caseId), record);
});
