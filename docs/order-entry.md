# Order entry: the guard rail between a prepared order and a signature

The bot advantage is not reaction speed. It is that the tap only signs because everything else was
prepared in advance (F34). That preparation has a failure mode the market mostly ignores: the user
signs a quote that has already expired, and the product reports "failed" for a trade that was never
attempted.

packages/orderentry owns the gap between a prepared order and a signature. Lifecycle after
submission belongs to @bark/execution; this layer ends at submission.

---

## The state machine

~~~text
idle -> quoting -> quoted -> signing -> submitted
            |         |
            |         +-> cancelled   (quote expired)
            +-> cancelled               (user backed out)
~~~

One rule does most of the work: **an expired quote cannot be signed**, however eager the user is.
Expiry is checked against lastValidBlockHeight, not a timer, because a timer and a blockchain
disagree exactly when it matters.

Pass the generation returned by `requestQuote()` to `receiveQuote(quote, generation)`. A delayed completion from a cancelled request cannot fill a later request.

When the quote has expired the entry cancels and discards the quote, so no later code path can sign
it. That invariant - a cancelled entry holds nothing signable - is what the tests check.

---

## The preview states the worst case

preview(quote, expectedOutAtQuote) returns expected output, minimum output, slippage in basis points,
and the total lamports the wallet needs. The maximum slippage rounds up to whole basis points. The sentence it produces is the confirmation text:

> receive about 1000000, at least 970000 (up to 300 bps of slippage); wallet needs 3000000 lamports

That last clause matters more than it looks. A user whose wallet holds exactly the swap amount and
not the rent will fail the transaction and blame the product - F03 measured 2,976,880 lamports of
rent on a 1 SOL trade.

---

## What it deliberately does not do

- **Fetch quotes.** The caller supplies them; this module holds no network code.
- **Read a clock or an RPC.** beginSigning(currentBlockHeight) takes the height as an argument, so
  the guard is testable and the module cannot silently disagree with the chain.
- **Track the order after submission.** @bark/execution has the lifecycle and the settlement
  reconciliation; duplicating it here would create two sources of truth.
- **Render.** No components, no hotkeys. Those are a design decision, and the state machine is what
  a designer and an engineer can implement against together.

---

## Tests

Tests cover the happy path, expiry blocking the signature and cancelling, signing at exactly
the expiry block, an unrequested quote, submission before signing, an impossible expiry, cancel and
reuse, the preview's slippage and cost sentence, a minimum above the quote not producing negative
slippage, a zero expectation being refused, stale responses in both delivery orders, and conservative slippage rounding.
