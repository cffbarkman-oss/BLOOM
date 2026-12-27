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

The result is one of three states, kept apart: observed run, observed revert, or unknown.

| Simulation result | Verdict | Honeypot | Why |
| --- | --- | --- | --- |
| err null, logs present, root programs match the context when one is given | ran-proceeds-unchecked | null (no verdict) | The sell ran at slot S; proceeds were not checked (Q28 A). |
| err null without a logs array, or logs that show no top-level program run | unknown | null | A partial reply is not evidence that the sell ran. |
| err null, root programs in the logs differ from the context's instruction programs | unknown | null | The simulated transaction is not the sell the caller described. |
| InstructionError with custom code 1 and verified direct token-program failure | unknown | null | Code 1 is InsufficientFunds. The probe's own transfer asked for more than its source holds. The test failed, not the token. Reason: "probe wallet short of tokens". |
| InstructionError with any other custom code and verified direct token-program failure | reverts | true | Runtime program, error code and top-level instruction index match the simulated transaction and mint owner. |
| any other InstructionError (custom code without that attribution, built-in error such as ProgramFailedToComplete or ComputationalBudgetExceeded, or a malformed payload) | reverts | unattributed | The runtime executed the sell and an instruction failed (N9). The failing program chooses its error, so the error kind never weakens the warning. |
| BlockhashNotFound | unknown | null | the test expired, not the token |
| InsufficientFundsForFee / ForRent | unknown | null | the test wallet cannot pay |
| AccountNotFound | unknown | null | a required account does not exist |
| any other error | unknown | null | no instruction failed (for example SanitizeFailure or AlreadyProcessed); reported with its shape, not guessed |

The RPC sends unit errors as bare strings (`"BlockhashNotFound"`) and the rest as single-key
objects (`{"InstructionError": [...]}`); both forms classify the same way.

A successful simulation does not check proceeds. `ran-proceeds-unchecked` means only that the
runtime did not reject the sell at this size at that slot; what the sale would return, its fees and
the resulting balances are not compared with anything. So it carries no honeypot verdict, no
severity and `sellable: false`, and its reason is the fact itself: "the sell ran in simulation at
slot S; proceeds not checked", with S from the reply's `context.slot` ("at an unknown slot" when the
reply gives no usable slot). The payout check is still open. Q28 A placed it in the sell-simulation
qualification item (`simulate-02`). That item shipped as a test-only qualification matrix (#245)
without it. On 18 Dec 2026 no queue item owns it.

`sellable` is true only for a sale shown to pay out, so no result sets it today. Both revert results
have high severity. `honeypot` is null whenever there is no honeypot verdict.

Attribution needs a direct top-level token-program failure, verified against the context. One code
is the probe's fault, not the token's. Code 1 is InsufficientFunds in SPL Token and Token-2022. The
probe's own transfer asked for more than its source holds. A delegate's short allowance gives the
same code. So that failure is `unknown` with the reason "probe wallet short of tokens", never a
honeypot. Code 1 anywhere else stays an unattributed revert (N9). In a venue sell the short account
may be the pool's. A transfer hook may choose code 1 for its own refusal. Without a context, nothing
shows which program failed. The error code and the runtime's own log lines decide. Program log text,
such as "insufficient funds", never does. Owner: `simulate-honeypot-probe-shortfall` (18 Dec 2026).
It closed this point, left open after the `simulate-02` review (#245).

---

## It surfaces as a risk factor only when it is rated

honeypotFactor() returns a severity and a sentence:

- attributed revert -> high, "a sell of this size reverted in simulation"
- unattributed revert -> high, "the sell simulation reverted for an unattributed reason"
- ran-proceeds-unchecked -> null severity, "the sell ran in simulation at slot S; proceeds not checked"
- unknown -> null severity, "the sell path could not be simulated: " plus the reason

A rated factor fits the token page's `RiskFactor`. A null severity means there is no rating: the run
did not check proceeds, or the check could not be performed. Reporting either as "safe" would be the
same lie as reporting it as "dangerous", so an unrated result is not a risk factor:
`composeTokenPage` refuses any risk without a severity of low, medium or high instead of sorting,
dropping or coercing it.

honeypotFactor() does not trust its input: a detail that says `reverts`, or carries
`honeypot: true` or `"unattributed"`, is high, and the attributed sentence needs both
`verdict: "reverts"` and `honeypot: true`.

---

## Cost is the constraint

Simulation is one RPC call per token. simulationCapacity() estimates the affordable rate at 20% of a
given requests-per-second budget, so the check can run on every token page at 10 rps (120/minute)
without starving the rest of the product. Below that, it runs on demand.

---

## What this cannot do, stated plainly

- **It needs a funded account and a recent blockhash.** The package builds and classifies; the
  caller needs a wallet with rent-exempt balances for the token accounts involved. That is the one
  thing this package cannot supply, and it is why the claim ledger marks the item partial. The
  wallet also needs enough tokens for the probe's size. A probe wallet short of tokens gets
  `unknown`, not a verdict.
- **It tests one size.** A token can permit a small sell and block a large one. The honest product
  runs the simulation at the user's intended size, not a dust amount.
- **It tests one moment.** A honeypot can be armed later. Simulation is a point-in-time check and
  should be re-run near signing, which is why the transaction preview is the natural home for it.

---

## Tests

The tests cover the request shape and its three deliberate config choices, refusal of an empty
transaction, the ran-proceeds-unchecked case with and without a slot, a success without logs or with
mismatched root programs as unknown, built-in and malformed instruction errors as unattributed
reverts, the token-program rejection as the only honeypot verdict, four distinct "unknown" causes
(expired blockhash, unpayable fees, missing account, a probe wallet short of tokens), token code 1
from anything else as an unattributed revert, other failures before execution reported with
their shape, a missing response value, honeypotFactor on inconsistent details, and the capacity
estimate. The qualification matrix (`sell-qualification.test.ts`) pins every outcome class, code 1
included. The token page tests show that an unrated result is refused as a risk factor. The e2e dry
run asserts the exact verdict, honeypot, sellability and severity for an unattributed revert, a
built-in instruction error, an attributed control, a run with proceeds unchecked and an expired
blockhash.
