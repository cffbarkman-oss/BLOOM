import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  InMemoryEventLog, LIFECYCLE_EVENT_TYPES, lifecycleEventId,
  type LifecycleEvent, type LifecycleEventType, type LifecycleStepRecord, type LoggedLifecycleEvent,
} from "@bark/lifecycle";
import {
  LIFECYCLE_ALERT_COPY, LIFECYCLE_ALERT_KINDS, lifecycleAlertEvent, lifecycleAlertKind,
  type LaunchCreatorBinding, type LifecycleAlertKind,
} from "../src/lifecycle-kinds.js";
import { lifecycleNotificationEvent, type ProjectAudience } from "../src/sources.js";

const clock = "2026-12-19T10:00:00.000Z";
const at = Date.parse(clock) / 1000;
const synthetic = true as const;
const LAUNCH = "launch-a";
const CREATOR = "creator-a";
const unknown = { status: "unknown" } as const;
type Finality = LifecycleStepRecord["finality"];
// The finality observation is dated an hour before the log clock. Alert time must come from the log.
const finalized: Finality = {
  status: "observed", value: "finalized",
  evidence: { id: "finality-observation", source: "fixture", observedAt: "2026-12-19T09:00:00.000Z" },
};

function lifecycleEvent(type: LifecycleEventType, finality: Finality = unknown, key: string = type,
  launchId = LAUNCH): LifecycleEvent {
  return {
    type, launchId, idempotencyKey: "key-" + key, synthetic, evidenceRefs: [],
    step: {
      stepId: "step-" + key, actualStage: unknown, confirmation: unknown, finality, ownership: unknown,
      amountsSpent: { status: "observed", evidence: { id: "synthetic-private-receipt", source: "fixture", observedAt: clock },
        value: [{ asset: { kind: "chainAsset", assetId: "synthetic-asset", chain: "solana-devnet", decimals: 9 },
          units: 987654321234567890n }] },
      unusedReserves: unknown,
      receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
      permittedNextActions: unknown,
    },
  };
}

/** A record a host read from somewhere other than this log: the adapter gets no decoder guarantee. */
function detached(event: unknown): LoggedLifecycleEvent {
  const typed = event as LifecycleEvent;
  return { id: lifecycleEventId(typed), recordedAt: clock, event: typed };
}

const audience = (record: LoggedLifecycleEvent, ...recipientIds: string[]): ProjectAudience =>
  ({ synthetic, sourceEventId: record.id, recipientIds, projectId: record.event.launchId });
const creator = (overrides: Partial<LaunchCreatorBinding> = {}): LaunchCreatorBinding =>
  ({ synthetic, launchId: LAUNCH, creatorId: CREATOR, ...overrides });

/** SPEC 2.4 written out again, independently of the module's own table. */
const KIND_WITH_UNKNOWN_FINALITY: Readonly<Record<LifecycleEventType, LifecycleAlertKind | null>> = {
  "validation-recorded": null,
  "funding-started": null,
  "publication-observed": "launch-stage-recorded",
  "curve-trading-observed": "launch-stage-recorded",
  "graduation-pending-observed": "launch-stage-recorded",
  "migration-started": "launch-stage-recorded",
  "graduation-observed": "launch-stage-recorded",
  "direct-pool-observed": "launch-stage-recorded",
  "incomplete-recorded": "launch-needs-review",
  "creator-departure-recorded": null,
  "failure-recorded": "launch-needs-review",
  "reconciliation-required": "launch-needs-review",
};
const GRADUATION_TYPES: readonly LifecycleEventType[] = ["graduation-observed", "direct-pool-observed"];

test("SPEC 2.4: each lifecycle event type gives its listed kind, to the creator only (L1-L3 #1, #5)", () => {
  assert.deepEqual(Object.keys(KIND_WITH_UNKNOWN_FINALITY).sort(), [...LIFECYCLE_EVENT_TYPES].sort());
  const log = new InMemoryEventLog(() => clock);
  for (const type of LIFECYCLE_EVENT_TYPES) {
    for (const finality of [unknown, finalized] satisfies Finality[]) {
      const record = log.append(lifecycleEvent(type, finality, type + "-" + finality.status));
      const expected: LifecycleAlertKind | null = finality === finalized && GRADUATION_TYPES.includes(type)
        ? "launch-graduated" : KIND_WITH_UNKNOWN_FINALITY[type];
      assert.equal(lifecycleAlertKind(record.event), expected, type + " with " + finality.status + " finality");
      const alert = lifecycleAlertEvent(record, audience(record, "holder-1", CREATOR, "holder-2"), creator());
      if (expected === null) {
        assert.equal(alert, null, type);
        continue;
      }
      assert.deepEqual(alert, {
        synthetic, eventId: alert?.eventId, category: "lifecycle", kind: expected, subjectId: LAUNCH,
        recipientIds: [CREATOR], observedAt: at,
      }, type);
      assert.match(alert!.eventId, /^lifecycle:[0-9a-f]{64}$/);
    }
  }
});

test("graduation with finality unknown, unavailable or only confirmed gives L1, never L2 (L1-L3 #2)", () => {
  const log = new InMemoryEventLog(() => clock);
  const confirmed = { status: "observed", value: "confirmed",
    evidence: { id: "confirmation-observation", source: "fixture", observedAt: clock } } as const;
  for (const type of GRADUATION_TYPES) {
    const withUnknown = log.append(lifecycleEvent(type, unknown, type + "-unknown"));
    const withUnavailable = log.append(lifecycleEvent(type, { status: "unavailable", reason: "rpc timeout" }, type + "-unavailable"));
    const onlyConfirmed = lifecycleEvent(type, unknown, type + "-confirmed");
    const confirmedRecord = log.append({ ...onlyConfirmed, step: { ...onlyConfirmed.step, confirmation: confirmed } });
    for (const record of [withUnknown, withUnavailable, confirmedRecord]) {
      const alert = lifecycleAlertEvent(record, audience(record, CREATOR), creator());
      assert.equal(alert?.kind, "launch-stage-recorded", record.event.idempotencyKey);
      assert.doesNotMatch(LIFECYCLE_ALERT_COPY[alert!.kind].body, /finali[sz]ed|graduat/i);
    }
  }
});

test("graduation or direct pool with finality observed as finalized gives L2 (L1-L3 #3)", () => {
  const log = new InMemoryEventLog(() => clock);
  for (const type of GRADUATION_TYPES) {
    const record = log.append(lifecycleEvent(type, finalized));
    const alert = lifecycleAlertEvent(record, audience(record, CREATOR), creator());
    assert.equal(alert?.kind, "launch-graduated", type);
    assert.equal(alert?.observedAt, at, "the log clock, not the finality observation time");
  }
  assert.match(LIFECYCLE_ALERT_COPY["launch-graduated"].body, /is finalized on chain/);
});

test("finality that is malformed or lacks a source reference never upgrades to L2", () => {
  const reference = { id: "finality-observation", source: "fixture", observedAt: clock };
  const forged: unknown[] = [
    { status: "observed", value: "confirmed", evidence: reference },
    { status: "observed", value: "finalized" },
    { status: "observed", value: "finalized", evidence: null },
    { status: "observed", value: "finalized", evidence: { ...reference, id: "" } },
    { status: "observed", value: "finalized", evidence: { ...reference, source: 7 } },
    { status: "observed", value: "FINALIZED", evidence: reference },
    { status: "finalized" },
    "finalized",
    null,
  ];
  for (const [index, finality] of forged.entries()) {
    const base = lifecycleEvent("graduation-observed", unknown, "forged-" + index);
    const record = detached({ ...base, step: { ...base.step, finality } });
    assert.equal(lifecycleAlertEvent(record, audience(record, CREATOR), creator())?.kind, "launch-stage-recorded", String(index));
  }
  const noStep = detached({ ...lifecycleEvent("graduation-observed", finalized, "no-step"), step: null });
  assert.equal(lifecycleAlertKind(noStep.event), "launch-stage-recorded");
  assert.equal(lifecycleAlertEvent(noStep, audience(noStep, CREATOR), creator())?.kind, "launch-stage-recorded");
});

test("finalized evidence does not turn a non-graduation event into L2", () => {
  const log = new InMemoryEventLog(() => clock);
  const expected: [LifecycleEventType, LifecycleAlertKind | null][] = [
    ["publication-observed", "launch-stage-recorded"], ["migration-started", "launch-stage-recorded"],
    ["reconciliation-required", "launch-needs-review"], ["failure-recorded", "launch-needs-review"],
    ["creator-departure-recorded", null], ["validation-recorded", null],
  ];
  for (const [type, kind] of expected) {
    const record = log.append(lifecycleEvent(type, finalized));
    assert.equal(lifecycleAlertEvent(record, audience(record, CREATOR), creator())?.kind ?? null, kind, type);
  }
});

test("reconciliation-required gives L3, whose body tells the creator not to retry (L1-L3 #4)", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycleEvent("reconciliation-required"));
  const alert = lifecycleAlertEvent(record, audience(record, CREATOR), creator());
  assert.equal(alert?.kind, "launch-needs-review");
  const copy = LIFECYCLE_ALERT_COPY[alert!.kind];
  assert.equal(copy.title, "Launch needs review");
  assert.ok(copy.body.includes("Do not retry it"));
});

test("alert copy matches SPEC 3.1 word for word and carries no number or action", () => {
  const spec = readFileSync(new URL("../../../../docs/bark/engineering/alerts/SPEC.md", import.meta.url), "utf8");
  const rows = new Map(spec.split("\n").map(line => /^\| (L[1-3]) \| ([^|]+) \| ([^|]+) \|$/.exec(line))
    .filter(match => match !== null).map(match => [match[1], { title: match[2], body: match[3] }]));
  assert.equal(rows.size, 3);
  assert.deepEqual([...LIFECYCLE_ALERT_KINDS], ["launch-stage-recorded", "launch-graduated", "launch-needs-review"]);
  assert.deepEqual(Object.keys(LIFECYCLE_ALERT_COPY), [...LIFECYCLE_ALERT_KINDS]);
  for (const [index, kind] of LIFECYCLE_ALERT_KINDS.entries()) {
    assert.deepEqual({ ...LIFECYCLE_ALERT_COPY[kind] }, rows.get("L" + (index + 1)), kind);
    const words = LIFECYCLE_ALERT_COPY[kind].title + " " + LIFECYCLE_ALERT_COPY[kind].body;
    assert.doesNotMatch(words, /\d/, kind);
    assert.doesNotMatch(words, /\b(sign|buy|sell|claim|retry now)\b/i, kind);
  }
  assert.ok(Object.isFrozen(LIFECYCLE_ALERT_COPY) && Object.isFrozen(LIFECYCLE_ALERT_COPY["launch-needs-review"]));
});

test("holders, followers and other audience members never receive a lifecycle alert (L1-L3 #5)", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycleEvent("graduation-observed", finalized));
  const crowd = audience(record, "holder-1", "holder-2", CREATOR, "follower-1");
  // The neutral adapter in sources.ts is unchanged: it still names everyone the host bound.
  assert.deepEqual(lifecycleNotificationEvent(record, crowd)?.recipientIds, ["creator-a", "follower-1", "holder-1", "holder-2"]);
  assert.deepEqual(lifecycleAlertEvent(record, crowd, creator())?.recipientIds, [CREATOR]);
  // A holder-only audience, or one the host narrowed to exclude the creator, gives nothing.
  assert.equal(lifecycleAlertEvent(record, audience(record, "holder-1", "holder-2"), creator()), null);
  // A binding for another launch, a malformed binding or another creator gives nothing.
  assert.equal(lifecycleAlertEvent(record, crowd, creator({ launchId: "launch-b" })), null);
  assert.equal(lifecycleAlertEvent(record, crowd, { ...creator(), synthetic: false } as unknown as LaunchCreatorBinding), null);
  assert.equal(lifecycleAlertEvent(record, crowd, undefined as unknown as LaunchCreatorBinding), null);
  assert.equal(lifecycleAlertEvent(record, crowd, creator({ creatorId: 7 as unknown as string })), null);
  assert.equal(lifecycleAlertEvent(record, crowd, creator({ creatorId: "creator-b" })), null);
});

test("identity: a replay is the same alert, a different kind or launch is a new one", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycleEvent("graduation-observed", finalized));
  const first = lifecycleAlertEvent(record, audience(record, CREATOR), creator())!;
  const replay = log.append(lifecycleEvent("graduation-observed", finalized));
  assert.deepEqual(lifecycleAlertEvent(replay, audience(replay, CREATOR), creator()), first);
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.recipientIds));

  // Two snapshots of one log ID that disagree on finality never mute each other (SPEC D5, H10).
  const stage = detached(lifecycleEvent("graduation-observed", unknown));
  assert.equal(stage.id, record.id);
  const l1 = lifecycleAlertEvent(stage, audience(stage, CREATOR), creator())!;
  assert.equal(l1.kind, "launch-stage-recorded");
  assert.notEqual(l1.eventId, first.eventId);
  assert.notEqual(first.eventId, lifecycleNotificationEvent(record, audience(record, CREATOR))?.eventId);

  const other = log.append(lifecycleEvent("graduation-observed", finalized, "graduation-observed", "launch-b"));
  const otherAlert = lifecycleAlertEvent(other, audience(other, CREATOR), creator({ launchId: "launch-b" }))!;
  assert.equal(otherAlert.subjectId, "launch-b");
  assert.notEqual(otherAlert.eventId, first.eventId);
});

test("no amount, receipt or evidence reference is copied into an alert", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycleEvent("failure-recorded", finalized));
  const alert = lifecycleAlertEvent(record, audience(record, CREATOR), creator())!;
  assert.deepEqual(Object.keys(alert).sort(),
    ["category", "eventId", "kind", "observedAt", "recipientIds", "subjectId", "synthetic"]);
  const serialized = JSON.stringify(alert);
  for (const leaked of ["987654321", "synthetic-private-receipt", "finality-observation", "step-", "key-", "fixture"]) {
    assert.ok(!serialized.includes(leaked), leaked);
  }
});

test("records the neutral adapter refuses, and any malformed input, give null without throwing", () => {
  const log = new InMemoryEventLog(() => clock);
  const record = log.append(lifecycleEvent("reconciliation-required"));
  const ok = audience(record, CREATOR);
  const refused: [LoggedLifecycleEvent, ProjectAudience][] = [
    [{ ...record, id: "other-id" }, { ...ok, sourceEventId: "other-id" }],
    [{ ...record, recordedAt: "2026-02-30T10:00:00Z" }, ok],
    [{ ...record, event: { ...record.event, synthetic: undefined } }, ok],
    [record, { ...ok, projectId: "launch-b" }],
    [record, { ...ok, sourceEventId: "other-id" }],
    [record, { ...ok, synthetic: false } as unknown as ProjectAudience],
    [detached({ ...record.event, type: "graduation-finalized" }), ok],
    [null as unknown as LoggedLifecycleEvent, ok],
    [{} as LoggedLifecycleEvent, ok],
  ];
  for (const [index, [input, bound]] of refused.entries()) {
    assert.equal(lifecycleAlertEvent(input, bound, creator()), null, String(index));
  }
  for (const value of [null, undefined, {}, { type: "__proto__" }, { type: "toString" }, { type: 7 }, "graduation-observed"]) {
    assert.equal(lifecycleAlertKind(value as unknown as LifecycleEvent), null, JSON.stringify(value) ?? "undefined");
  }
});
