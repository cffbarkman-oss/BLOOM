# A01 frontier gates and package boundary

Date: 2026-12-04

Disposition: pass — Build @bark/frontier-gates: owner-decision and assumption gates, profile and clu

Base `c8878f5`. G6 is open. An independent F13 reviewer must assess the package and Charlie must confirm the assumption register before shared-branch integration.

## Implementation and review scope

The private workspace exposes guard functions through explicit subpaths. Its root exports TypeScript types. Import in an unsupported profile fails during initialization. An enabled item at the root reaches the unanswered Q08 gate. Feature switches accept their exact profile name, take effect at startup and default off. Later composition must call the startup cluster check on the provider it actually uses.

The wave-3 boundary already covers prospective and tracked source and dependency edges. A01 adds the register and environment check to the aggregate CI command, extends the handoff index generator, and registers the package in the lock, TypeScript build and offline suite. The digest-specific frontier package change is recorded against the runner's base commit in docs/audit/protected-changes.md.

## Threat model and offline evidence

| Risk | Invariant and evidence in packages/frontier-gates/test/guards.test.ts |
| --- | --- |
| Mistyped deployment or cross-profile enablement | Profile parsing checks exact strings, startup snapshot and invalid settings. The Unicode mutation property accepts 10,000 generated negatives and 10,000 variable-length Unicode strings with LCG seed 0xa501. Fresh child processes check disabled root imports across frontier implementation workspaces. |
| Mistaking a planning parameter for owner consent | Every decision denies while G6 is open. A scoped assumption returns a frozen record labelled assumed. Tests cover each permitted profile and an unknown ID. The CI checker requires direct registered literal calls and source citations. |
| Wrong network or unavailable evidence | Startup awaits the injected provider on every call. Offline comparisons cover full devnet and testnet hashes, an independently pinned local hash, wrong and absent pins, mainnet, malformed data and failed reads. Testnet comparison is confined to the test profile. The operator must supply the local pin from trusted validator bootstrap and control the RPC endpoint. Genesis comparison alone cannot authenticate a dishonest server. |
| Secret exposure or substitution | Tests verify ephemeral Ed25519 signatures in memory and public-only JSON. The devnet adapter opens the configured external regular file, rejects repo paths, symlinks at the leaf, hard links and denied identities. The isolated CLI receives an inherited descriptor path. A synthetic helper checks that path and emits a canary on discarded stderr. Tests cover denial, malformed identity, configuration mismatch, serialization, disposal and subsequent refusal. |
| Unreviewed imports or dependencies | Wave-3 boundary, dependency, lockfile, licence and protected-source gates apply. The adapter trusts the installed CLI, the operating-system account and exclusive control of the key file. The denylist uses public addresses. Key provenance comes from operator provisioning. |

## Assumptions and outstanding decisions

The generated [register](../frontier/ASSUMPTIONS.md) lists the exact IDs, source, replacement question and profiles, including the Option 3 qualification assumption for A05/A14. A01 exercises ASSUME-Q01-CONFIG-A and ASSUME-Q08-ACID-STORE. Runtime decisions Q01–Q17 remain unanswered. The register follows the batch README for questions with no named assumption.

All G1–G11 statuses are open. Outstanding work includes F13 independent review, Charlie's register confirmation, key provenance and denylist maintenance, route-specific startup composition and F9 consent-bound wallet qualification. The devnet CLI capability is limited to Solana off-chain messages. The test signer and flags convey no deployment approval.

A separate offline check using solana-keygen and Solana CLI 4.1.2 signed an off-chain challenge with a temporary ephemeral key. The local validator process could not start because the sandbox denies io_uring. Local genesis comparisons therefore use the injected provider.

Devnet transaction evidence is unavailable. The runner reported zero faucet SOL. There are no transaction signatures or explorer links.

## Verification

Baseline runtime counts come from the wave 3 prompt 43 handoff at the runner base. The runner sequence passed install, build, typecheck, workspace and system tests, and all 19 offline E2E steps.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,618 / 2,532 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |
| System (included above) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

The full runner command exited 0, including all 46 aggregate gates.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

All nine item tests passed. Reproduce with `node --test packages/frontier-gates/dist/test/*.test.js scripts/frontier-source-policy.test.mjs` and `node scripts/frontier-gates.mjs`.

## STOP notes

None.
