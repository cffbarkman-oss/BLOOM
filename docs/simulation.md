# Honeypot detection by simulation

Every static check in this market can be faked. Authorities can be revoked and re-enabled, transfer
hooks can special-case addresses, and a token can permit buys while rejecting sells. The only check
that cannot be faked is asking the runtime to execute the sell and reading the answer.

packages/simulate builds that request and - more importantly - classifies the result honestly.

---

## The request

~~~ts
buildSellSimulation(transactionBase64, "confirmed")
~~~

Three choices in the config matter:

- **sigVerify: false** - signatures are not verified, so an unsigned probe (placeholder signatures)
  can be simulated: no signer is needed and no key ever touches the path. It is sent explicitly
  rather than left to the RPC default.
- **replaceRecentBlockhash: false** - the point is to test the transaction the user would actually
  send, not a repaired version of it.
- **encoding: base64** - the same bytes the wallet would sign.

---

## The classification, which is the hard part

A simulation that fails for an unrelated reason must never be reported as a honeypot. A false
accusation of theft is worse than no check at all, and it is also a defamation risk in the wrong
jurisdiction.

| Simulation result | Verdict | Honeypot | Why |
| --- | --- | --- | --- |
| err null | sellable | no | the sell path executed; proceeds were not checked |
| Custom error with verified direct token-program failure | reverts | true | Runtime program, error code and top-level instruction index match the simulated transaction and mint owner. |
| Custom error without that attribution | reverts | unattributed | The sell simulation reverted for an unattributed reason. |
| BlockhashNotFound | unknown | no | the test expired, not the token |
| InsufficientFundsForFee / ForRent | unknown | no | the test wallet cannot pay |
| AccountNotFound | unknown | no | a required account does not exist |
| anything else | unknown | no | reported with its shape, not guessed |

The RPC sends unit errors as bare strings (`"BlockhashNotFound"`) and the rest as single-key
objects (`{"InstructionError": [...]}`); both forms classify the same way.

A successful simulation does not check proceeds. `sellable` means only that the runtime did not
reject the sell at this size; what the sale would return, its fees and the resulting balances are
not compared with anything, so `sellable` is not evidence that the sale pays out.

Both revert results have `sellable: false` and high severity. Only the explicit sellable verdict has `sellable: true`.

---

## It surfaces as a risk factor, not a boolean

honeypotFactor() returns a severity and a sentence:

- sellable -> low, "a sell of this size simulated successfully; proceeds were not checked"
- attributed revert -> high, "a sell of this size reverted in simulation"
- unattributed revert -> high, "the sell simulation reverted for an unattributed reason"
- unknown -> null severity, with the reason included

A null severity means the check could not be performed. Reporting that as "safe" would be the same
lie as reporting it as "dangerous".

---

## Cost is the constraint

Simulation is one RPC call per token. simulationCapacity() estimates the affordable rate at 20% of a
given requests-per-second budget, so the check can run on every token page at 10 rps (120/minute)
without starving the rest of the product. Below that, it runs on demand.

---

## What this cannot do, stated plainly

- **It needs a funded account and a recent blockhash.** The package builds and classifies; the
  caller needs a wallet with rent-exempt balances for the token accounts involved. That is the one
  thing this package cannot supply, and it is why the claim ledger marks the item partial.
- **It tests one size.** A token can permit a small sell and block a large one. The honest product
  runs the simulation at the user's intended size, not a dust amount.
- **It tests one moment.** A honeypot can be armed later. Simulation is a point-in-time check and
  should be re-run near signing, which is why the transaction preview is the natural home for it.

---

## Tests

The tests cover the request shape and its three deliberate config choices, refusal of an empty
transaction, the sellable case, the token-program rejection as the only honeypot verdict, three
distinct "unknown" causes (expired blockhash, unpayable fees, missing account), an unclassified
failure reported with its shape, a missing response value, and the capacity estimate.
