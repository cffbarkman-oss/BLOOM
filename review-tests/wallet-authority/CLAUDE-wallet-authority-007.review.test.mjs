// CLAUDE-wallet-authority-007: @bark/auth `isWalletAddress` decodes base58 with BigInt arithmetic
// before any length check, so the cost grows quadratically with the length of the supplied string.
// The string comes from the chat (TelegramBindingStore.issue(chatId, wallet)).
process.env.BARK_FRONTIER_PROFILE = "test";

import test from "node:test";
import assert from "node:assert/strict";

const { isWalletAddress, TelegramBindingStore } = await import("../../packages/auth/dist/src/index.js");

function timed(run) {
  const start = process.hrtime.bigint();
  const value = run();
  return { value, ms: Number(process.hrtime.bigint() - start) / 1e6 };
}

test("an over-long candidate address is rejected in bounded time", () => {
  const small = timed(() => isWalletAddress("2".repeat(44)));
  const large = timed(() => isWalletAddress("2".repeat(50_000)));
  assert.equal(large.value, false);
  // A 32-byte key is at most 44 base58 characters; rejecting on length costs microseconds.
  assert.ok(large.ms < 50, "50,000 characters took " + large.ms.toFixed(1) + " ms (44 characters: " + small.ms.toFixed(3) + " ms)");
});

test("the binding store does not spend that time on a chat-supplied string", () => {
  const store = new TelegramBindingStore();
  const run = timed(() => store.issue("chat", "2".repeat(50_000)));
  assert.equal(run.value.challenge, null);
  assert.ok(run.ms < 50, "issue() took " + run.ms.toFixed(1) + " ms");
});
