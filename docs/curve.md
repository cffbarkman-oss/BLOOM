# Configuration A: planning contract and test harness

**Status: PREFERRED planning values, not final.** `@bark/curve` defines data,
strict planning-config validation, a typed engine contract, and a development-only
conformance harness. Every method on `StubCurveEngine` throws
`FrontierPendingError` (legacy export: `NotImplementedError`) with item F1 and message `TODO(frontier: F1)`. There is no production curve engine,
pricing, fee composition, provider deduction algorithm, fill, migration or execution code here.

## Planning values

The sole planning data source is [configuration-a.json](../config/configuration-a.json).
`loadConfigurationA()` reads it from the compiled workspace; an explicit file path/URL is
also supported. `parseConfigurationA(value)` validates untrusted JSON values, rejects unknown
or missing keys and invalid quantities, and verifies that sale plus net pool inventory is
fixed supply minus the **explicit** team allocation. This is the pre-deduction planning
allocation. It does not validate provider economics or choose a fee policy.
The file loader also rejects malformed UTF-8, duplicate JSON keys and numeric literals
that are not exact integers, even if `JSON.parse` would round them to valid-looking values.

Planning quantities are in whole tokens/quote-equivalent units, not on-chain base units;
the opening and terminal prices are decimal strings. The preferred model is a
virtual-reserve constant product whose terminal marginal price equals the opening
graduated-pool ratio. The supplied hand derivation is **derived, verify**: virtual quote
about 8,333.33 and virtual tokens about 1,066,666,667. These are neither rounded integer
reserves nor final parameters. Virtual quote is pricing arithmetic; only actual
quote reserve is backing.

Provider deductions come from gross pool inventory. Recalibration must raise gross
inventory when new deductions are reserved, preserve fixed supply, and never cut
net pool tokens to mask deductions. The preferred team allocation is explicitly zero
for this planning config; no missing team value is interpreted as zero. Fee rates
and the graduated-pool fee note are planning inputs, not an authoritative fee sheet.
The graduated pool and curve can have distinct fee policies. Referral funding, if
applicable, comes from the service contribution, not a new implied fee.

## Engine contract (for the frontier author)

Use the main barrel `@bark/curve` for `CurveEngine`, types and config.
Resolve the planning data into `CurveParams` explicitly before calling an engine:

- All token and quote amounts are bigint **base units**. Quote asset identity and
  both decimals are parameters (TODO(Q01)); no SOL, stablecoin, or default
  decimal convention is assumed. `netQuoteTarget` and exact rational opening/terminal
  prices require a chosen unit convention. No config-to-money conversion is provided.
- Separate the net delivered pool tokens from the gross reserved pool inventory.
  Gross allocation plus sale plus team must equal supply. `ProviderDeductions.poolTokens`
  represents an explicit additional deduction not previously reserved; unknown deductions
  cannot be passed as zero.
- `solve(params)` returns an opening state with zero sold tokens. Effective pricing
  reserves include virtual offsets; actual quote backing is an independent field.
- `priceAt(params, tokensSold)` represents a model marginal price for a sold position
  in the closed interval from zero to sale inventory, in quote base units per token
  base unit. Return a non-negative rational with a positive denominator.
- `quoteBuy` and `quoteSell` take exact-input hypothetical requests and return a
  gross consumed input, net output, exact unrounded net-output rational for that
  input and fee policy, individually recorded quote-unit fees (including total),
  and a next state. Buy input is quote, sell input is token. Floor-mode output
  may be zero for dust. Consumed input cannot exceed requested input; a valid
  round-trip sell must consume all tokens received on the buy. A quote is not a fill.
- `graduationThreshold(params, state)` returns the inclusive remaining gross quote
  input budget up to graduation. The harness samples floor-mode buys from 1 to this
  budget; the engine must support that domain, with inventory caps/dust explicit.
- `recalibrateForDeductions(params, deductions)` returns revised opening parameters;
  no provider-inventory or fee formulas are supplied here. The caller must provide
  an admissible deduction and the engine must preserve the allocation contract.
- `ProviderFillAdapter` is an interface only, for already-obtained final-fill
  evidence. TODO(Q01): provider, identity, integer/rounding conventions, actual
  deductions and final-fill observations. Unknown/unavailable evidence is explicit.
  TODO(Q03): applicable fee composition and graduated-pool schedule are undecided.

## Reusable property harness

The root-only MIT development dependency `fast-check` powers the
`@bark/curve/harness` subpath. The main barrel has no reference to fast-check; do not
import the harness in production code. In a frontier engine test, import:

```ts
import { runCurveProperties } from "@bark/curve/harness";
// engine implements CurveEngine; params is explicit, admissible CurveParams.
runCurveProperties(engine, params, 20261203);
```

For each parameter set the harness uses 100 runs per property group with
explicit boundary examples. The seed, counterexample and shrink path appear on
failure (the specific invariant appears in `Error.cause`). Every run starts from an immutable opening-state snapshot. Run it across
multiple explicit parameter sets and seeds when testing the real engine.

| Property | What the harness checks |
| --- | --- |
| Floored output | For floor-mode buy and sell, the received amount cannot exceed the exact unrounded net output witness. Cross-multiplication compares bigint rationals without floats. |
| Round trip | Buy, then sell all actually received tokens against the buy's next state; the net sale output cannot exceed the gross quote debit. |
| Monotonic price | Compare exact marginal prices at sorted sold positions, including opening and terminal endpoints. The later price cannot be lower, and equal positions must give equal rational prices. |
| Constant product | The product of effective pricing reserves cannot decrease on either buy or sell. Actual backing is not included in this product as if it were a virtual reserve. |
| Sale inventory | Opening, buy and sell sold positions are nonnegative and never exceed sale inventory. |
| Fee components | Every components' amount and total are explicit nonnegative bigint values; their sum equals the total on both sides. |
| Recalibration | For zero and structurally feasible positive incremental token deductions, fixed supply and team cannot change, net pool cannot decrease, gross-minus-net coverage must include the additional deduction, and revised allocations must conserve supply. |

The harness requires a structurally valid opening allocation, explicit unit-resolved
parameters (including in recalibrated results), positive buy budget, room for at least
one positive deduction, and at least one positive-debit, positive-output buy/sell round trip.
This avoids vacuous success from a no-op or all-dust implementation. The deduction
test range deliberately leaves a nonempty sale allocation; it is a structural domain,
not proof that any specific provider accepts those deduction sizes. When provider
constraints are decided, the frontier author should make the admissible range explicit.

The exact-rational helper compares **engine-reported witnesses**, not an independently
solved Configuration A formula. This is conformance evidence only; a wrong engine
that supplies coherent but wrong witnesses could still pass. The frontier work must
supply an independent exact-reference model, validate fee composition and terminal
pricing/backing, and test provider constraints, rounding and calibration. This package
implements none of those monetary algorithms.

## Verification and remaining work

The synthetic test double uses tiny scripted observations (not a curve algorithm).
A passing control and isolated faults exercise all seven properties, including
both trade directions where applicable and multiple recalibration faults. The
real-engine test is a `todo` executing the harness against the fail-closed stub
until the actual implementation and unit-resolved Configuration A parameters exist.
Replace the stub and fixture parameter arguments then remove the TODO only once
the real implementation passes; do not relax the invariants to make it pass.

Run `npm run build && npm test` at the workspace root. The results here distinguish
code written from tests passing; neither implies independent review or production
readiness. No on-chain operations, real keys, secrets or production money logic
are part of this package.
