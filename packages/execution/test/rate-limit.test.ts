import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatRateLimiter } from "../src/rate-limit.js";

test("a chat is allowed up to the limit, then told how long to wait", () => {
  const limiter = new ChatRateLimiter({ maxPerMinute: 2 });
  assert.deepEqual(limiter.allow("chat-1", 1000), { ok: true, remaining: 1 });
  assert.deepEqual(limiter.allow("chat-1", 1001), { ok: true, remaining: 0 });
  assert.deepEqual(limiter.allow("chat-1", 1002), { ok: false, retryAfterSeconds: 58 });
});

test("the window slides: a hit a minute old no longer counts", () => {
  const limiter = new ChatRateLimiter({ maxPerMinute: 1 });
  assert.equal(limiter.allow("chat-1", 1000).ok, true);
  assert.equal(limiter.allow("chat-1", 1059).ok, false);
  assert.equal(limiter.allow("chat-1", 1060).ok, true);
});

test("chats are independent, and invalid input is refused", () => {
  const limiter = new ChatRateLimiter({ maxPerMinute: 1 });
  assert.equal(limiter.allow("chat-1", 10).ok, true);
  assert.equal(limiter.allow("chat-2", 10).ok, true);
  assert.equal(limiter.allow("chat-1", 11).ok, false);
  assert.throws(() => limiter.allow("", 10), /chatId/);
  assert.throws(() => limiter.allow("chat-1", -1), /now/);
  assert.throws(() => new ChatRateLimiter({ maxPerMinute: 0 }), /positive integer/);
});