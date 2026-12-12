# Preservation and engineering handoff

23 October 2026. Pack version 1. No implementation is authorized.

## Current authority and location

Read [the pack index](README.md), then the [approved decision ledger](../LAUNCHPAD-READINESS-REVIEW-2026-10-23.md). The ledger records approved product scope; this pack adds research, recommendations and explicit gaps. Earlier alternatives remain history. Provisional numerical settings remain provisional. Do not interpret a recommendation here as an owner decision.

Source directory: `/Users/charlesbarkman/Documents/Codex/2026-10-19/referenced-chatgpt-conversation-this-is-an/outputs/bloom-product-direction-2026-10-21/launchpad-feasibility-2026-10-23/`

Mirror directory: `/Users/charlesbarkman/Documents/Codex/BLOOM/docs/product-decisions/2026-10-21/launchpad-feasibility-2026-10-23/`

The local Bloom directory has no Git checkout marker; the prior readiness review also found it was not a Git checkout. Remote PRs #5/#6 and original cloud recovery records were not inspected in this pack. No remote commit or independent backup is claimed.

`MANIFEST.sha256` records the pack's Markdown files. `VALIDATION.json` records completed local consistency, relative-link and arithmetic checks. A dated snapshot archive of the product-direction folder is stored beside the output folder under `preservation/`, with a checksum and extraction/hash verification report. This protects against accidental local editing but remains on the same computer; it is not off-device durability.

## Exact bounded next work

1. Discuss architecture Option 2 and the control/supply trade-offs in [owner decisions](05_RISKS_AND_OWNER_DECISIONS.md). No need to reopen settled launchpad scope.
2. Pin exact candidate versions and inspect contract/configuration/license compatibility for Meteora versus Raydium, EVM curve/AMM adapters, and LayerZero versus NTT. Resolve contradictory documentation against actual source and deployment evidence. This is a read-only review, not a prototype.
3. Produce the fee-inclusive reference model, including protocol shares, base/quote migration deductions, optional team allocations, fixed native quotes, direct pools and fee bypass. Return a small number of coherent parameter alternatives.
4. Draft the authority map and recovery invariants. Identify actual provider and independent-review requirements, with requests prepared but not sent without authorization.
5. Reconcile the correct version-controlled Bloom repository and preserve the documentation handoff before implementation. Scope and budget authorization then becomes a concrete separate decision.

## Remote-preservation procedure — prepared, not executed

- Locate and authenticate the intended `cffbarkman-oss/BLOOM` repository through the user's available GitHub access; read its current branches, PR #5/#6 and applicable instructions. Do not assume their old draft/unmerged state is still current.
- Compare current owner-direction and recovery documents with this local product-decision folder. Preserve both versions; report genuine conflicts. Do not overwrite newer remote decisions with an older local snapshot.
- Use an appropriate documentation-only branch from the reconciled base. Import the pack, referenced decision documents needed for portable links, current approval trail and validation record. Do not import unrelated secrets, caches or private projects.
- Review the diff, validate references, commit and push. Create/attach a draft PR if authorized by the handoff request; do not merge. Verify the remote commit and file contents, then record the exact branch, SHA and PR.
- If access/base/ownership cannot be established, retain the local archive and report the precise gap. Do not initialize an unrelated repository or claim a local ZIP is a remote commit.

## Copy-paste handoff for Bloom — WORKING

Prepare the next read-only launchpad architecture review from the 23 October 2026 feasibility pack and its approved decision ledger. Preserve all eight target networks and the complete integrated milestone. Recommend existing infrastructure plus narrowly scoped Bloom contracts, but keep that recommendation distinct from owner approval. Compare exact Solana venue/bridge authority compatibility, EVM primary venues, quote assets, global-supply controls, protected-liquidity migration, fee-inclusive net reserves, and recovery behavior. Treat provider documentation as evidence to verify, not a passed integration. Resolve the Raydium authority-text inconsistency, Arc transfer-mode terminology, wallet billing questions and missing representative test routes. Keep stock-reward timing open for an explicit owner decision. Prepare concrete choices and evidence; do not start implementation, install packages, create accounts, spend, deploy, transfer funds or contact providers. Do not inspect, modify or consume AstraSol/CONTROL resources. Before engineering handoff, reconcile the intended Bloom GitHub repository and preserve the documentation in a verified documentation-only commit/PR without merging; report any access or source conflict rather than guessing. Use the full quality and attention required for Bloom.

This text is prepared for the user. It has not been sent to another chat.
