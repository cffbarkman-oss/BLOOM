import assert from "node:assert/strict";
import { test } from "node:test";
import { loadChatPolicy, parseChatPolicy, validXPost } from "../src/index.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic chat policy rejects JSON type and closed-field violations", () => {
  const base = loadChatPolicy();
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...base, ...synthetic.reserved },
    { ...base, maxChatLength: synthetic.unsafe },
    { ...base, maxChatLength: "-1" },
    { ...base, allowedHosts: [synthetic.huge] },
  ]) assert.throws(() => parseChatPolicy(input));
  assert.deepEqual(parseChatPolicy(base), base);
});

test("synthetic external post reference accepts only its declared own fields and bounded identifiers", () => {
  const valid = { postId: "12345", claimedHandle: "synthetic" };
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...valid, ...synthetic.reserved },
    { ...valid, postId: synthetic.unsafe },
    { ...valid, postId: "-1" },
    { ...valid, postId: "1".repeat(32_768) },
    { ...valid, claimedHandle: synthetic.huge },
    { ...valid, claimedHandle: "synthetic\n" },
  ]) assert.equal(validXPost(input), false);
  assert.equal(validXPost(valid), true);
});
