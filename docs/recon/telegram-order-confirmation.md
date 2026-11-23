# The confirmation step between a Telegram command and an order

**Confidence:** BUILT (store and tests). No bot and no sender exist.

## The flow this completes

1. `parseTelegramCommand` validates the text (amount string, 32-byte address, arity).
2. The bot resolves the chat's bound wallet (`TelegramBindingStore.walletFor`).
3. `OrderConfirmationStore.propose` returns a **token** and a **summary**: `buy 0.5 of <mint> for wallet <wallet>`.
4. The user confirms with the token; `confirm` returns the order and **consumes** it.
5. Only then would a real sender see an order. This repository has no sender.

## The rules the store enforces

- **One pending proposal per chat**; a new proposal replaces the old, so a stale token cannot confirm a newer order.
- **Short expiry** (120 seconds by default); an expired proposal is deleted at confirmation time.
- **A wrong token does not consume** the proposal, so a fat-fingered confirmation does not destroy the order.
- Four tests cover consumption, the wrong-token rule, replacement and expiry, and refused inputs.

## What this protects against, and what it does not

- It protects against **mistyped or mis-tapped commands** and against confirming an order the user has not just
  seen summarised.
- It does **not** make a compromised chat safe: a stolen chat can propose and confirm.
- It does **not** check price, slippage, liquidity or token risk. Those belong to the gates and the venue
  decoder, not to a confirmation token.
- It does **not** sign or send anything.

## What is still missing

- The transport: parse → binding → proposal is wired in `TelegramOrderFlow` (see
  [telegram-order-flow.md](telegram-order-flow.md)), but nothing receives a Telegram update or sends a reply.
- A price and fee estimate in the summary, so the user confirms an amount rather than a blind order.
- Persistence and the sender itself. Per-chat rate limiting exists separately
  ([telegram-rate-limit.md](telegram-rate-limit.md)) but is not wired into this store.