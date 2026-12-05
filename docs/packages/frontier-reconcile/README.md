# @bark/frontier-reconcile

## Purpose

Reconcile a pinned synthetic transfer manifest against an independently supplied test ledger. The model tracks shared-effect fences, gross payer postings and recoverable lifecycle holds.

## Public API

The disabled test root exports only types. Enabling F04 or importing under a non-test profile calls `requireDecision("Q01")`. Test modules compose the internal journal with an A03b reservation store, a current-authority reader and a trusted synthetic proof reader. An observation request carries only an attempt ID and a lookup reference. All three ports belong to the simulation host.

## Stability

Test profile only. The journal and its latest writer are held in memory. A restart fences the old writer within the simulation. Cross-process storage, source qualification and funded execution remain open.

## Frontier markers

G4 review and G7 native custody evidence remain open. The migration-entry, graduation and direct-pool observation guards deny with `native-evidence-required (F6/F7)`. [Proof requirements](../../frontier/reconciliation.md)

## Tests

Build the workspace and run `node --test packages/frontier-reconcile/dist/test/*.test.js`. The suite includes the wave-2 model, the wave-3 contract kit and an A03b in-memory store integration.
