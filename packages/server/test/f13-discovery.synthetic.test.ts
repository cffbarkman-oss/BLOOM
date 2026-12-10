import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeCursor, MAX_CURSOR_LENGTH, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE, type LaunchpadEvidence } from "@bark/api";
import { discover, FixtureReplaySource, projectEvents, type FixtureEvent } from "@bark/projection";
import { eventId } from "@bark/stream";
import { observed, startLaunchpad } from "./fixtures/launchpad.synthetic.js";

const route = LAUNCHPAD_DISCOVERY_CURSOR_SCOPE;
const path = route + "?mode=paper&commitment=confirmed&sort=projectId";
const r1Scope = R1_DISCOVERY_CURSOR_SCOPE;
type DiscoveryPageWire = {
  synthetic: true;
  items: Array<{ id: string; synthetic: true }>;
  nextCursor?: string;
};
type Wire = { synthetic: true; evidence: LaunchpadEvidence<DiscoveryPageWire> };

function replayEvent(projectId: string, sequence: number): FixtureEvent {
  const signature = "synthetic-observation-" + sequence;
  return {
    synthetic: true, projectId, signature, index: 0,
    id: eventId(signature, 0, "bark", "launch"),
    kind: "launch", source: "bark",
    slot: sequence, blockTime: 1_700_000_000 + sequence,
    commitment: "confirmed", observedAt: "2023-11-14T22:13:20.000Z",
    chain: "localnet", mint: "synthetic-mint-" + sequence, programId: "synthetic-program",
    payload: { type: "stage", stage: "published" },
  };
}

function discoveryPort(events: FixtureEvent[]): Parameters<typeof startLaunchpad>[0] {
  return { overridePorts: { listDiscovery(context, query) {
    // The scoped record deliberately does not duplicate the actual discovery label.
    const page = discover(projectEvents(new FixtureReplaySource(events)), query);
    return { account: context.account, value: observed(page) };
  } } };
}

test("F13 discovery HTTP derives provenance of populated, filter-empty and replay-empty pages", async t => {
  for (const events of [[replayEvent("synthetic-project", 1)], []]) {
    const h = await startLaunchpad(discoveryPort(events));
    t.after(() => h.close());
    for (const suffix of ["", "&chain=other"]) {
      const response = await h.request<Wire>(path + suffix);
      assert.equal(response.status, 200);
      assert.equal(response.body.synthetic, true);
      assert.equal(response.body.evidence.state, "observed");
      if (response.body.evidence.state !== "observed") assert.fail("expected observed page");
      const page = response.body.evidence.value;
      assert.equal(page.synthetic, true);
      assert.equal(page.items.length, suffix === "" ? events.length : 0);
      assert.ok(page.items.every(row => row.synthetic === true));
    }
  }
});

test("F13 discovery HTTP serves boundary project IDs across pages and rejects inadmissible replay", async t => {
  // JSON for [version,scope,id] has a fixed overhead for ordinary ASCII IDs.
  // The longest discovery scope defines the admitted wire budget.
  const maxAsciiLength = MAX_CURSOR_LENGTH * 3 / 4 - Buffer.byteLength(JSON.stringify([1, r1Scope, ""]));
  const boundary = "a".repeat(maxAsciiLength);
  assert.equal(encodeCursor(boundary, r1Scope).length, MAX_CURSOR_LENGTH);
  const h = await startLaunchpad(discoveryPort([replayEvent(boundary, 1), replayEvent("z", 2)]));
  t.after(() => h.close());
  const first = await h.request<Wire>(path + "&limit=1");
  assert.equal(first.status, 200);
  assert.equal(first.body.evidence.state, "observed");
  if (first.body.evidence.state !== "observed") assert.fail("expected observed page");
  assert.deepEqual(first.body.evidence.value.items.map(row => row.id), [boundary]);
  const cursor = first.body.evidence.value.nextCursor;
  assert.equal(cursor, encodeCursor(boundary, route));
  const second = await h.request<Wire>(path + "&limit=1&cursor=" + encodeURIComponent(cursor!));
  assert.equal(second.status, 200);
  assert.equal(second.body.evidence.state, "observed");
  if (second.body.evidence.state !== "observed") assert.fail("expected observed page");
  assert.deepEqual(second.body.evidence.value.items.map(row => row.id), ["z"]);
  assert.equal(second.body.evidence.value.nextCursor, undefined);
  const invalid = await startLaunchpad(discoveryPort([replayEvent(boundary + "a", 1)]));
  t.after(() => invalid.close());
  const rejected = await invalid.request(path);
  assert.equal(rejected.status, 500);
  assert.equal(rejected.body.evidence, undefined);
});

test("F13 discovery HTTP refuses inconsistent page or detached row provenance", async t => {
  for (const invalid of ["empty-page", "false-page", "missing-row", "false-row", "sparse-row", "false-host"] as const) {
    const h = await startLaunchpad({ overridePorts: { listDiscovery(context, query) {
      const events = invalid === "empty-page" ? [] : [replayEvent("synthetic-project", 1)];
      const page = discover(projectEvents(new FixtureReplaySource(events)), query);
      const malformed = structuredClone(page) as unknown as {
        synthetic?: boolean;
        items: Array<{ synthetic?: boolean }>;
      };
      if (invalid === "empty-page") delete malformed.synthetic;
      if (invalid === "false-page") malformed.synthetic = false;
      if (invalid === "missing-row") delete malformed.items[0]!.synthetic;
      if (invalid === "false-row") malformed.items[0]!.synthetic = false;
      if (invalid === "sparse-row") delete malformed.items[0];
      const record = { account: context.account, value: observed(malformed),
        ...(invalid === "false-host" ? { synthetic: false } : {}) };
      // Model a malformed (untyped) injected port rather than change the replay source.
      return record as unknown as ReturnType<import("../src/index.js").LaunchpadPorts["listDiscovery"]>;
    } } });
    t.after(() => h.close());
    const response = await h.request(path);
    assert.equal(response.status, 500, invalid);
    assert.equal(response.body.evidence, undefined, invalid);
  }
});

test("F13 discovery HTTP leaves unavailable provenance unknown", async t => {
  for (const [value, hostLabel] of [
    [{ status: "unknown" }, undefined],
    [{ status: "unavailable", reason: "synthetic read unavailable" }, undefined],
    [{ status: "unknown" }, true],
  ] as const) {
    const h = await startLaunchpad({ overridePorts: { listDiscovery(context) {
      return { account: context.account, value, ...(hostLabel === true ? { synthetic: true as const } : {}) };
    } } });
    t.after(() => h.close());
    const response = await h.request(path);
    assert.equal(response.status, 200);
    assert.equal(response.body.synthetic, hostLabel);
    assert.equal(response.body.evidence?.state, value.status);
    assert.equal(response.body.evidence?.value, null);
  }
});
