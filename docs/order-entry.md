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
idle -> quoting -> quoted -> signing -> signed -> submitted
          |          |          |
          |          |          +-> cancelled (definitive wallet decline)
          |          +-> cancelled (cancel or expiry)
          +-> cancelled (cancel)

cancelled -> quoting (new request)
~~~

Pass the generation from `requestQuote()` to `receiveQuote(quote, generation)`.
A late response cannot fill a new request. Each delivery uses one snapshot.
`expectedOut`, `minOut` and `lastValidBlockHeight` must be positive u64 bigints.
The minimum cannot exceed the expected output. `totalLamports` is a u64 bigint and may be zero.

While `quoted`, call `previewQuote()` and display the returned preview.
Keep that object for `beginSigning(currentBlockHeight, shown)`.
Signing checks the state and height first.
An unavailable height leaves the quote ready for another check.
The last valid block still permits signing.
A later block cancels the entry even without a preview.

Cancellation before signing, expiry and definitive wallet decline discard both quote and preview.
A timeout leaves the entry in `signing`. Reconcile an unknown outcome before retrying.
Only `markSigned()` permits `markSubmitted()`.

---

## The preview states the worst case

`previewQuote()` returns one frozen object per accepted quote.
It uses the held expected output as the slippage baseline.
Repeated calls return the same object while `quoted`.
Signing rejects copies, standalone previews and previews from other entries.
Even an identical replacement needs its own preview.
A mismatch leaves the current quote and preview intact.

The object identifies which quote the caller displayed.
It cannot prove that the user saw it or consented.

The standalone helper `preview(quote, expectedOutAtQuote)` checks the u64 amounts first.
Like `receiveQuote`, it requires `0 < quote.minOut <= quote.expectedOut`.
The separate positive u64 baseline `expectedOutAtQuote` only measures slippage.
A valid minimum at or above that baseline yields zero slippage.
Loss rounds up to whole basis points using bigint arithmetic.
The sentence includes the minimum output and total wallet requirement.

> receive about 1000000, at least 970000 (up to 300 bps of slippage); wallet needs 3000000 lamports

That last clause matters more than it looks. A user whose wallet holds exactly the swap amount and
not the rent will fail the transaction and blame the product - F03 measured 2,976,880 lamports of
rent on a 1 SOL trade.

---

## What it deliberately does not do

- **Fetch quotes.** The caller supplies them; this module holds no network code.
- **Read a clock or an RPC.** The caller supplies the current block height to `beginSigning`.
- **Track the order after submission.** @bark/execution has the lifecycle and the settlement
  reconciliation; duplicating it here would create two sources of truth.
- **Render.** No components, no hotkeys. Those are a design decision, and the state machine is what
  a designer and an engineer can implement against together.

---

## Tests

The offline suites in `packages/orderentry/test/` cover the signing path.

- `entry.test.ts` covers submission, stale generations, cancellation and quote copies.
- `entry-preview-required.synthetic.test.ts` checks identity, expiry precedence, single reads and u64 bounds.
- `entry-preview-state-invariants.synthetic.test.ts` exercises every status, including preview after replacement.
- `entry-preview-lifecycle-edges.synthetic.test.ts` checks adjacent heights, rounding boundaries and fee disclosures.
- `preview-min-bound.synthetic.test.ts` checks the minimum against the quote across changing baselines.

Synthetic trades in `packages/harness/test/scenarios.test.ts` reuse the original preview.
The submitted state blocks a second signing attempt.
