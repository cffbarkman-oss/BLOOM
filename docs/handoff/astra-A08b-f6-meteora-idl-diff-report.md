# A08b · Meteora deployment evidence for G7

Date: 2026-12-05

Disposition: pass-with-limitations — both finalized devnet comparisons completed. The full research brief was unavailable and the ABI binding awaits independent G7 review.

| Round-1 STOP | A08b handling |
| --- | --- |
| Published DBC 0.2.0 and DAMM v2 0.2.1 disagree with SDK IDLs 0.2.2 and 0.2.5. | Kept both SDK pins. Recorded all 78 instruction rows, including five SDK-only and four published-only. The other 69 are unknown. No transaction planner or binding was added. |

blocked: BR-2026-12-01-016 full text was unavailable in the supplied research and workspace files. Supply the owner-authorized brief to complete the source review. The recon prompt index identifies its SDK-only licensing restriction.

blocked: G7 ABI binding requires a different reviewer to reproduce the finalized reads and establish dispatch, argument and account layouts, external vault ownership and action-specific permissions. The report lists the precise questions. No SDK discriminator was observed verbatim. UnqualifiedDeployment stays in force.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS

## Implementation and evidence

1. The devnet-only probe validates the genesis hash, reads program, loader ProgramData and canonical IDL together, and records the deploy and read slots, public upgrade authority, executable digest and both IDL digests. Both tarball integrity and MIT notices passed.
2. The structured diff records both ordered instruction signatures, derived and declared discriminators, nested argument-type fingerprints and byte presence. The report includes one row per instruction.
3. The account comparison covers config, pool and position definitions and vault references. External token-account layouts are outside the venue IDLs. The DAMM v2 position delegate field and DBC transfer-fee config fields differ.
4. The [G7 report](../frontier/F6-METEORA-IDL-DIFF.md) records the method, limitations and review questions. The original qualification guard and planning exports are unchanged.
5. The recorded fixture replay and the separate test-profile synthetic mutation case run offline. The synthetic case exercises classification mechanics only and contributes zero G7/G8 evidence. No random seeds. No localnet execution or devnet transaction evidence. The runner reports 0 devnet SOL.

| Files | Role |
| --- | --- |
| `scripts/frontier/meteora-probe.mjs`, `scripts/frontier/meteora-diff.mjs`, `scripts/verify-meteora-idls.mjs` | Read-only observation, pure classifier and shared tarball provenance checks |
| `packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.2026-12-05.json` | Observed public devnet reads with recorded=true and synthetic=false. The fixture lives under the permitted frontier package. |
| `scripts/frontier/meteora-diff{,.synthetic}.test.mjs`, `package.json` | Offline tests and suite registration |
| `docs/frontier/F6-METEORA-IDL-DIFF.md`, `docs/privacy-data-map.md`, `docs/review/attack-surface.md`, `docs/audit/protected-changes.md` | Full instruction table, layout findings, script inventories and pending fixture digest review |
| `scripts/frontier-gates.mjs`, `docs/frontier/ASSUMPTIONS.md`, `docs/frontier/STATUS.md`, this handoff and `INDEX.md` | Generated-register inputs and outputs |

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,806 / 3,671 / 135 / 0 | 3,808 / 3,673 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Item command: `BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F06=devnet node scripts/frontier/meteora-probe.mjs /tmp/bark-meteora-idls` exited 0. The report provides the portable tarball acquisition command. Both focused offline tests passed. A test-profile invocation and a devnet invocation with F06 off each refused before RPC. The original tarball verifier passed for both archives.

Clean install, build, typecheck, workspace tests, system tests and all 19 offline end-to-end steps passed. The first aggregate check identified hex digest false positives in the secret scan. The report now uses Base64 SHA-256. A subsequent check required the new protected fixture digest to be recorded. With that pending-review row, the full `npm run check` exited 0.
