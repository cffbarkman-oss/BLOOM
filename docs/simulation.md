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

- **sigReplace: true** - the simulation runs with a dummy signature, so no signer is needed and no
  key ever touches the path.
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
| err null | sellable | no | the sell path executed |
| InstructionError with Custom code | reverts | **yes** | the token program rejected the transfer |
| BlockhashNotFound | unknown | no | the test expired, not the token |
| InsufficientFundsForFee / ForRent | unknown | no | the test wallet cannot pay |
| AccountNotFound | unknown | no | a required account does not exist |
| anything else | unknown | no | reported with its shape, not guessed |

The distinction is between **evidence about the token** (a program-level rejection) and **evidence
about the test** (it never executed). Only the first is a honeypot.

---

## It surfaces as a risk factor, not a boolean

honeypotFactor() returns a severity and a sentence:

- sellable -> low, "a sell of this size simulated successfully"
- reverts -> high, "a sell of this size reverted in simulation"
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

Ten tests cover the request shape and its three deliberate config choices, refusal of an empty
transaction, the sellable case, the token-program rejection as the only honeypot verdict, three
distinct "unknown" causes (expired blockhash, unpayable fees, missing account), an unclassified
failure reported with its shape, a missing response value, and the capacity estimate.
