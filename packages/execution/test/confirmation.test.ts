import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderConfirmationStore, type ProposedOrder } from "../src/confirmation.js";

const order: ProposedOrder = { chatId: "chat-1", wallet: "Wallet111", mint: "Mint111", side: "buy", amount: "0.5" };

test("a proposal must be confirmed with its token, and confirmation consumes it", () => {
  const store = new OrderConfirmationStore({ now: () => 1_700_000_000, token: () => "a".repeat(16) });
  const proposal = store.propose(order);
  assert.equal("token" in proposal, true);
  if (!("token" in proposal)) return;
  assert.match(proposal.summary, /buy 0.5 of Mint111 for wallet Wallet111/);
  assert.deepEqual(store.confirm("chat-1", proposal.token), { ok: true, order });
  assert.deepEqual(store.confirm("chat-1", proposal.token), { ok: false, reason: "no-proposal" });
});

test("a wrong token is refused and does not consume the proposal", () => {
  const store = new OrderConfirmationStore({ now: () => 1_700_000_000, token: () => "b".repeat(16) });
  const proposal = store.propose(order);
  assert.deepEqual(store.confirm("chat-1", "nope"), { ok: false, reason: "wrong-token" });
  if ("token" in proposal) assert.deepEqual(store.confirm("chat-1", proposal.token), { ok: true, order });
});

test("a proposal expires, and a new one replaces the old", () => {
  let clock = 1_700_000_000;
  let n = 0;
  const store = new OrderConfirmationStore({ now: () => clock, token: () => "t" + String(n++).padStart(15, "0"), ttlSeconds: 30 });
  const first = store.propose(order);
  const second = store.propose({ ...order, amount: "1" });
  if ("token" in first) assert.deepEqual(store.confirm("chat-1", first.token), { ok: false, reason: "wrong-token" });
  if ("token" in second) assert.deepEqual(store.confirm("chat-1", second.token), { ok: true, order: { ...order, amount: "1" } });
  const third = store.propose(order);
  clock += 31;
  if ("token" in third) assert.deepEqual(store.confirm("chat-1", third.token), { ok: false, reason: "expired" });
});

test("invalid orders are refused before a token is issued", () => {
  const store = new OrderConfirmationStore();
  assert.match((store.propose({ ...order, chatId: "" }) as { error: string }).error, /chatId/);
  assert.match((store.propose({ ...order, amount: "0" }) as { error: string }).error, /positive decimal/);
  assert.match((store.propose({ ...order, amount: "1.1234567891" }) as { error: string }).error, /9 places/);
});
