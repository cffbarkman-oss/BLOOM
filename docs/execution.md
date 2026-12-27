# Execution: from quote to settled trade

The report's recommendation was to "reconcile signing and settlement before chasing speed". This
is that boundary, implemented as a network-free state machine so it can be reasoned about and
tested before it is trusted with money.

---

## Why one "failed" state is not enough

A quote can expire before anything is signed. After signing, the poller tracks the signature until it has finalized evidence to resolve the order.

| State | Evidence | User action |
| --- | --- | --- |
| expired | Quote passed its validity height before it was signed or handed to a wallet | Request a fresh quote |
| rejected | Refused before anything was signed: by the sender, or a definite decline by the wallet | Inspect the refusal |
| unknown-pending-reconciliation | The outcome of a signed or handed-off order is not proven: a lookup returned no usable status, the height passed with no recorded send, a sender refused a signed transaction, or a wallet did not answer | "Outcome unknown. Don't retry." Keep polling the same signature and hold replacement |
| pending | Transaction observed at processed or confirmed commitment | Await finality, including after the height deadline |
| failed | Finalized execution error | Inspect the error |
| landed | Finalized success | Reconcile settlement |
| reconciled-absent | Both absence proofs of owner pick B2, read at finality and bound to the order's signature or, for a wallet that never answered, to the message handed over (synthetic test profile only) | A fresh priced consent before any new order |

The last valid block height bounds new inclusion. A lookup after that height can still reveal a transaction included earlier. Only finalized evidence closes an order that may be on chain: a confirmed block is one level below finality, so a confirmed landing or revert stays `pending` until a finalized status arrives.

The absence proofs are owner pick B2 (8 Dec 2026, building on DEC 6 Dec #7): the block height read at `finalized` commitment is past the order's height, so it can no longer land, and nothing matching it executed in the window. `reconcileAbsence` checks both against the order's signature, whether or not its submission was recorded. Outside the synthetic test profile it is refused by the N1 owner-decision fence.

A held order with no signature, a wallet hand-off that got no answer, is released by the same two proofs, bound to the message handed over (exec-06). `markHandedToWallet` takes the serialized message bytes, which the wallet signs, and keeps their SHA-256 as `handoff.messageSha256`. The evidence names that digest. Proof A is unchanged. Proof B reads the payer's address history over the whole validity window, from the quote's start slot to the finalized bank, and finds no transaction whose message is the one handed over (`matchingMessage: false`). Any signature, status or transfer match it names is a guess, and is refused. Expiry alone is refused too, and so are a read short of finalized and a window that starts after the quote's start slot. An order handed over without its bytes stays held until a signature turns up. The release writes the same receipt and history step as the signed path, so the fresh-consent and hold rules apply as they are. A late signature is still recorded on it (order-contract SPEC §1.4). The release stays its last step, so the order still reads as released. A chain status for that signature then contradicts the release (rev12-w-007). The incident is recorded and its holds apply, as on the signed path.

Open before the N1 fence may open (order-contract SPEC §7): Q1 asks when Bark knows the validity window if a wallet may change the transaction, and Q2 asks what counts as a matching transaction. This build follows the exact-message reading of its queue item. A wallet that changes the message before it signs (a new blockhash, an added fee) makes another transaction, which these proofs do not look for. Until Charlie answers, the SPEC applies the strict readings, and the unsigned release stays behind the fence.

---

## The lifecycle

~~~text
quoted -> expired or rejected
quoted -> handed to a wallet (still quoted) -> signed, rejected (definite decline), or unknown-pending-reconciliation (height passed)
signed -> submitted -> pending or unknown-pending-reconciliation
signed -> unknown-pending-reconciliation (a sender refused it, or its height passed)
submitted, pending or unknown-pending-reconciliation -> landed or failed (finalized status only)
unknown-pending-reconciliation -> reconciled-absent (both B2 proofs, test profile only; for the signature, or the message handed over)
~~~

Every transition is timestamped and kept in the record's history, because the useful production
question is "how long did it sit in pending" - which is a provider latency measurement disguised
as order state.

Three deliberate restrictions:

1. **Terminal states are final.** A landed or failed order cannot be re-marked. Reading a terminal
   order that has a signature again returns it unchanged, so a poller can run without side
   effects. A chain status for an order that was never signed is refused, before and after it
   closes: there is nothing on chain to look it up by.
2. **State order is enforced.** You cannot submit an unsigned order, and you cannot sign twice. A
   signature belongs to one order: a second order that tries to record it is refused.
   Cheap checks now, expensive incidents later.
3. **No closure without proof.** A signed transaction stays valid until its height passes and may
   be broadcast by the wallet or a sender, recorded or not. So a sender's refusal of a signed
   order, or a passed height, holds it as `unknown-pending-reconciliation` with `replaceable: false`
   instead of closing it, and a later chain status can still record a landing. The refusal reason
   is kept as the record's error; the history note is a fixed text.

### Wallet hand-off

`markHandedToWallet` records, before the transaction goes to a wallet, that the wallet may sign it.
The order stays `quoted` with a history note. A signature moves it to `signed` (`markSigned`); a
definite decline closes it as `rejected` (`markRejected`). A timeout or an unclear wallet error is
not a decline. With no answer by its height, `expireStale` holds it as
`unknown-pending-reconciliation` with no signature, never as `expired`. Such an order is not listed
by `inFlight()`, because a status lookup needs a signature. A signature that turns up later (a late
wallet answer, or found another way) is recorded on the held order with `markSigned`; the order
stays held until a finalized status or the absence proofs resolve it.

Pass the message bytes to `markHandedToWallet`. Without them, the absence proofs never release a
hand-off. The same hand-off again adds nothing. A repeat with other bytes, or with bytes where the
first had none, is refused, and one message belongs to just one order. A hand-off is never
`expired`. A stored history with an expired step after the hand-off is refused on load, like any
row the store cannot vouch for: the store reports itself incomplete.

---

## Settlement

"Landed" is not "did what you were told". reconcileSwap(intent, observed) compares the intent
against balance deltas and returns one of:

- **filled** - output met the minimum and input matched the intent
- **shortfall** - output below the minimum; a guarantee broken, never normal
- **partial** - less input consumed than requested
- **excess-input** - input debit exceeded the intent while output met the minimum
- **empty** - no balance movement in either mint
- **anomaly** - a delta of the wrong sign: the input mint grew or the output mint shrank

The report carries the excess input in base units even when the output also falls short.

The report also asks for realised slippage, so the result carries realisedFractionOfQuote when the
caller supplies the quoted output.

Inputs it cannot vouch for are refused with a `SettlementError`, never read as zero: a `minOut` or
`inAmount` that is not a positive bigint, and an `inputDelta` or `outputDelta` that is not a
bigint. A missing balance observation is unknown, not an observed zero.

---

## Priority fee and tip ceiling

`parsePolicy` (`packages/execution/src/policy.ts`) validates the order ticket's knobs: priority fee,
bribe (the tip), slippage and MEV mode. Fees are SOL amounts that must be whole lamports in the safe
integer range; slippage is an integer from 0 to 10,000 bps (owner pick N7).

The priority fee plus the tip has a per-transaction ceiling and a warn line, in integer lamports
(owner decision Money 15 A, 11 Dec 2026):

| Constant | Lamports | SOL | Effect |
| --- | --- | --- | --- |
| `MAX_PRIORITY_PLUS_TIP_LAMPORTS` | 10,000,000 | 0.01 | Above it the policy is refused with a `RangeError`; exactly 0.01 SOL is allowed |
| `WARN_PRIORITY_PLUS_TIP_LAMPORTS` | 1,000,000 | 0.001 | Above it the policy warns and states the total in SOL; exactly 0.001 SOL does not warn |

- The tip counts in every MEV mode, `off` included.
- Both limits bound network and Jito costs the user pays. They are not Bark fees: Bark fees stay 0,
  and a zero priority fee and zero tip stay valid (each with its own warning).
- Both are reviewed constants. Raising either needs Charlie's sign-off. They are revisited with
  private-alpha data.
- The default policy (0.001 SOL priority fee plus 0.001 SOL tip, 0.002 SOL in total) is above the warn
  line, so it warns. It is a model of a terminal's documented settings, not an approved Bark preset,
  and the ceiling does not change it.
- The signing gate `fee-above-limit` (`packages/execution/src/gates.ts`) is a separate check against
  a limit the caller supplies.

---

## What this does not do

- It does not poll. Callers feed it getSignatureStatuses results; that keeps the state machine
  usable in a browser, a worker, or a test, and lets Bark choose its own cadence.
- It does not hold keys. Signing happens in the wallet; this records that it happened.
- It does not claim settlement from a provider response. A Jupiter execute result is a status,
  not a fact about balances - which is exactly why reconciliation is separate.

---

## Restart

The single-writer file store restores orders and signatures into the reconciler before it accepts new requests. Duplicate request IDs remain reserved, and unresolved signatures return to the poller. [Order store](order-store.md)
