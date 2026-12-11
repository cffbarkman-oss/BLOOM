import test from "node:test";
import assert from "node:assert/strict";
import { FixtureReplaySource, discover, projectEvents, type Projection } from "../src/index.js";
import { pumpEvents, meteoraEvents } from "./fixtures/replay.synthetic.js";

test("discovery preserves synthetic replay provenance on populated pages and detached rows", () => {
  const projection = projectEvents(new FixtureReplaySource([pumpEvents[0]!, meteoraEvents[0]!]));
  assert.equal(projection.synthetic, true);
  const query = { commitment: "confirmed", sort: "projectId", limit: 1 } as const;
  const first = discover(projection, query);
  assert.ok(first.nextCursor);
  const second = discover(projection, { ...query, cursor: first.nextCursor });
  for (const page of [first, second]) {
    assert.equal(page.items.length, 1);
    assert.equal(page.synthetic, true);
    assert.equal(structuredClone(page.items[0]!).synthetic, true);
  }
  assert.equal(second.nextCursor, undefined);
});

test("discovery preserves synthetic replay provenance on empty and filtered-empty pages", () => {
  const empty = projectEvents(new FixtureReplaySource([]));
  const populated = projectEvents(new FixtureReplaySource(pumpEvents));
  for (const page of [discover(empty, { commitment: "finalized" }),
    discover(populated, { commitment: "confirmed", groups: [] })]) {
    assert.equal(page.items.length, 0);
    assert.equal(page.synthetic, true);
    assert.equal(page.nextCursor, undefined);
  }
});

test("discovery refuses a projection without explicit synthetic provenance", () => {
  const projection = projectEvents(new FixtureReplaySource([]));
  for (const synthetic of [undefined, false]) {
    const candidate = { ...projection, synthetic } as unknown as Projection;
    assert.throws(() => discover(candidate, { commitment: "confirmed" }), /synthetic/i);
  }
});
