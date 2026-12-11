# A67 · Launch conduct and corroboration

Date: 2026-12-07

Gate: G11 (F11)
Disposition: pass-with-limitations — The synthetic conduct preview enforces Q04 and links each action to Q07. Independent review is outstanding.
Assumptions-invoked: DECISION-Q04-CONDUCT
Commit: self

The five published categories and the exclusion for speed, wallet size and early buying are in [CONDUCT.md](../frontier/CONDUCT.md). The internal F11 preview matches evidence to the same decision, action and category. It accepts distinct observations with distinct original sources or a separately recorded verification of one observation. Duplicate deliveries, copied reports and conflicting origins cannot establish corroboration. Trade measurements and anti-snipe or MEV signals cannot contribute even with a reviewer reference.

Every accepted preview carries its decision reference and the Q07 interface name `ListingAppealModel`. This is a symbolic integration reference for wave4-160. The simulation assumes canonical original-source and item references supplied by the fixture and a separate trusted verification ledger. There is no live evidence intake or enforcement. The public package activation guard continues to throw.

blocked: G11 pending external reviewer. Obtain Sol’s review and a named human review of the enforcement rules, satisfying N7’s two-independent-reviewer and different-model-family requirements. Public release also requires explicit owner approval.

## Verification

| Suite | Before | After |
| --- | --- | --- |
| Workspace registered / pass / TODO / fail | 4232 / 4093 / 139 / 0 | 4237 / 4098 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

The deterministic synthetic fixtures use fixed opaque references and no random seed. Inputs and successful previews carry `synthetic: true`. Profile checks cover test, localnet and devnet plus refusal in production, mainnet and an unknown profile. All evidence is offline and exercises policy mechanics only.

Files include the [conduct evaluator](../../packages/frontier-solana/src/conduct.ts), [synthetic regression suite](../../packages/frontier-solana/test/conduct-policy.synthetic.test.ts), published conduct text, frontier assumption register generator, the privacy data map row for transient references, the protected-change digest, this handoff and generated registers. Existing test expectations are unchanged.

The A64 handoff gate identifier now matches its runner trailer, G7. Its pending external review remains recorded in its blocker.

Gates to register after rebase — the conduct policy suite runs under npm test. The runner owns post-commit verification.
