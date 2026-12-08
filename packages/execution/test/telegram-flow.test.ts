import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderConfirmationStore } from "../src/confirmation.js";
import { ChatRateLimiter } from "../src/rate-limit.js";
import { TelegramOrderFlow, type FlowResult } from "../src/telegram-flow.js";

const MINT = "AbCYsiWBRxk4JpU1mveQ231pUjE2YgTrqGxaRE5cpump";

function flow(options: { wallet?: string | null; maxPerMinute?: number } = {}) {
  let clock = 1_700_000_000;
  const bound = { wallet: options.wallet === undefined ? "Wallet111" : options.wallet };
  const deps = {
    bindings: { walletFor: (_chatId: string, userId: string) => userId === "user-1" ? bound.wallet : null },
    confirmations: new OrderConfirmationStore({ now: () => clock, token: () => "a".repeat(16) }),
    limiter: new ChatRateLimiter({ maxPerMinute: options.maxPerMinute ?? 20 }),
    now: () => clock,
  };
  return { flow: new TelegramOrderFlow(deps), bound, advance: (seconds: number) => { clock += seconds; } };
}

test("help and positions answer without trading, and an unbound chat cannot trade", () => {
  const bound = flow();
  assert.equal((bound.flow.handle("chat-1", "user-1", "/help") as { text: string }).text.includes("/buy"), true);
  assert.equal((bound.flow.handle("chat-1", "user-1", "/positions") as { text: string }).text.includes("Wallet111"), true);
  assert.equal(bound.flow.handle("chat-1", "", "/buy 0.5 " + MINT).type, "error");
  assert.match((bound.flow.handle("chat-1", "user-2", "/buy 0.5 " + MINT) as { message: string }).message, /no wallet binding/);
  const unbound = flow({ wallet: null });
  const result = unbound.flow.handle("chat-1", "user-1", "/buy 0.5 " + MINT);
  assert.equal(result.type, "error");
  assert.match((result as { message: string }).message, /no wallet binding/);
});

test("a bound buy proposes with a summary and confirms into the order", () => {
  const { flow: flowInstance, bound } = flow();
  const proposed = flowInstance.handle("chat-1", "user-1", "/buy 0.5 " + MINT);
  assert.equal(proposed.type, "proposed");
  assert.match((proposed as { summary: string }).summary, /buy 0.5 of /);
  const token = (proposed as { token: string }).token;
  // CLAUDE-execution-008: another chat member cannot confirm it, and the proposal survives that attempt.
  assert.deepEqual(flowInstance.confirm("chat-1", "user-2", token), { ok: false, reason: "no-proposal" });
  const confirmed = flowInstance.confirm("chat-1", "user-1", token);
  assert.equal(confirmed.ok, true);
  if (confirmed.ok) assert.equal(confirmed.order.wallet, "Wallet111");
  // Unbinding between proposal and confirmation cancels the order instead of confirming the old wallet.
  const again = flowInstance.handle("chat-1", "user-1", "/sell 1 " + MINT) as { token: string };
  bound.wallet = null;
  assert.deepEqual(flowInstance.confirm("chat-1", "user-1", again.token), { ok: false, reason: "binding-changed" });
});

test("the rate limit and the parser both answer through the flow", () => {
  const { flow: flowInstance } = flow({ maxPerMinute: 1 });
  assert.equal(flowInstance.handle("chat-1", "user-1", "/help").type, "reply");
  const limited = flowInstance.handle("chat-1", "user-1", "/help") as FlowResult;
  assert.equal(limited.type, "rate-limited");
  const other = flow({ maxPerMinute: 5 });
  const parsedError = other.flow.handle("chat-1", "user-1", "/rug " + MINT);
  assert.equal(parsedError.type, "error");
});
