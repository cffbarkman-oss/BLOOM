# A09 Raydium trade layout qualification

Date: 2026-12-04

**Disposition: STOP at step 1. No allow-listed source established the complete LaunchLab buy or sell account layout. Both planners are unqualified.**

At base `356ee6f` on 2026-12-04, both official release JSON files matched their published SHA-256 digests. The LaunchLab release describes the three u64 fields and 15 fixed accounts for each exact-input trade. It omits the remaining accounts. Raydium's trade reference requires additional accounts even with a zero share fee, including fee vaults that can incur rent on first use. Its documentation licence is CC-BY-4.0, outside A09's permitted layout sources. The other official IDL mirror lacks a verified licence. The CPMM release describes the base-input swap. Its availability cannot complete the LaunchLab interface or qualify either devnet deployment. [Source files, licences and hashes](../frontier/DEPENDENCIES.md#a09-raydium-instruction-layout-sources)

## Implementation and review evidence

The private frontier-solana workspace contains an internal discriminator and u64 argument decoder for the three operations, a synthetic fixture, offline tests and the archive licence notice. The disabled package root exports no values. Activating F06 or the Raydium devnet flag invokes `requireDecision("Q01")`. The workspace manifests, package and test registries, assumption register generator and handoff index include A09. Wave-2's pool and migration readers supply observational evidence only. A08 stopped at its own qualification step, so its shared candidate and footprint implementation is absent at this base. [A08 handoff](astra-A08-f6-meteora-plans.md)

| Threat or invariant | Evidence |
| --- | --- |
| Wrong discriminator, cluster-specific program ID or unexpected argument length produces a plausible decode | Tests substitute the other program, mutate the tag, truncate at every offset and append a byte. Each returns unsupported. |
| Parser rounds a wire amount or reverses its economic direction | Synthetic buy, sell and swap vectors check field order, little-endian u64 values above the safe-number limit, maximum u64 and a nonzero fee rate. Values are raw arguments. Mint identities, decimals and observed balance effects require separate evidence. |
| An identified trade grants planner access | Successful argument reads carry `unqualified`. The activation test requires `OwnerDecisionPending`. The decoder's only assumption is ASSUME-Q01-CANDIDATE-PATHS. Q01 remains unanswered. |
| Extra accounts redirect fees, add writable privileges or debit unquoted rent | Open. Resume only with a complete permitted layout and deployment parity, then independently verify every role, debit ceiling and credit minimum against the F3 quote and simulation. |

Steps 2–6 have no qualified manifest, unsigned plan, simulation, devnet transaction or cross-venue bounds result. Localnet and LiteSVM execution evidence is unavailable. The devnet keypair was never accessed. The runner reports 0 devnet SOL. There are no signatures or explorer links. The deterministic decoder tests use explicit vectors. No F6 property suite ran. The planned seeds are 20261203, 1, 42, 314159 and 2147483647.

G7 remains open for a different reviewer. Blocking items include F6-16/17 (deployment parity and licensed ABI), F6-3 (integer bounds and fees), F6-25/26 (local execution and artifact permissions), owner selection, F3 spend consent, footprint equality, F4 reconciliation and external review before funded use. An independent reviewer needs both localnet and devnet evidence for the approved scope. [Full F6 OPEN register and review logs](../frontier/meteora-raydium-transactions.md#8-open-items-and-sources)

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,639 / 2,553 / 86 / 0 | 2,642 / 2,556 / 86 / 0 |
| F6 Raydium item | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |

The runner verification sequence and the separate item command
`node --test packages/frontier-solana/dist/test/*.test.js` both exited 0.
All 44 system tests, 19 offline end-to-end steps and 46 repository checks
passed. The frontier package digest is recorded for pending independent
review in [protected changes](../audit/protected-changes.md).
