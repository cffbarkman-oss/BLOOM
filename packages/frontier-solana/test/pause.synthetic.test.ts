import assert from "node:assert/strict";
import test from "node:test";
import { pauseLayoutRegistry } from "../src/pause.synthetic.js";

test("unqualified synthetic action requires exact layout, account and fresh complete evidence", () => {
  const layout = { executableHash: "a".repeat(64), idlVersion: "synthetic-v1", account: "fixture-breaker",
    owner: "fixture-owner", length: 2, actionOffset: 1, discriminator: 17, actionMask: 4, maxAgeSlots: 2n };
  const evidence = { synthetic: true, profile: "test", ...layout, slot: 9n, bytes: Uint8Array.of(17, 4) } as const;
  const decode = pauseLayoutRegistry([layout]);
  assert.deepEqual(decode(evidence, 11n), { synthetic: true, profile: "test", label: "unqualified-synthetic", state: "paused" });
  assert.equal(decode({ ...evidence, bytes: Uint8Array.of(17, 0) }, 9n).state, "unpaused");
  assert.equal(pauseLayoutRegistry()(evidence, 9n).state, "pause-state-unknown");
  const next = { ...layout, idlVersion: "synthetic-v2", length: 3, actionOffset: 2 };
  assert.equal(pauseLayoutRegistry([layout, next])({ ...evidence, idlVersion: next.idlVersion,
    bytes: Uint8Array.of(17, 0, 4) }, 9n).state, "paused");
  assert.throws(() => pauseLayoutRegistry([layout, layout]));
  for (const change of [{ bytes: Uint8Array.of(17) }, { bytes: Uint8Array.of(17, 0, 0) },
    { bytes: Uint8Array.of(16, 0) }, { bytes: Uint8Array.of(17, 1) }, { executableHash: "b".repeat(64) },
    { idlVersion: "v2" }, { owner: "other" }, { account: "other" }, { slot: 8n }, { slot: 12n }]) {
    assert.equal(decode({ ...evidence, ...change }, 11n).state, "pause-state-unknown");
  }
});
