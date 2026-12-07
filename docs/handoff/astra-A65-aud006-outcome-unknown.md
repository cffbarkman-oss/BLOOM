# A65 · Unknown order outcomes and fresh consent

Date: 2026-12-07

Gate: G11 (AUD-006)
Disposition: pass-with-limitations — The synthetic N1 recovery and consent regressions pass. Durable adapter qualification, documentation scope and external review remain open.
Assumptions-invoked: none

| Earlier result | A65 handling |
| --- | --- |
| A06 stopped at AUD-006 because expiry could not prove absence. A06b was skipped. A06c kept unseen signatures pollable while N1 was open. | Charlie's item 7 specifies both proofs. A submitted order with missing status displays “Outcome unknown. Don't retry.” and remains pollable. |
| G11 review found that a supplied write-only persister could silently start empty. | Construction requires affirmative completeness and a readable snapshot. The reconciler checks the snapshot again before publishing a change. |

The test profile binds finalized evidence to the registered accounts and the submitted signature. One finalized bank must report missing signature status and a height strictly beyond last validity. Its account histories must cover the original quote through that bank and report neither a matching payer debit nor a matching destination credit. A legacy order lacking original account and quantity terms stays held. A conclusive receipt retires the original order permanently. A new review displays its outstanding base-unit quantity and a current, expiring cost. Repricing and restarting invalidate outstanding consent challenges. Acceptance persists once. A submitted signature cannot be registered as the signature of a different order. The decision fence covers release, review and acceptance in every other profile.

The recovery regression first failed with a missing expected construction exception. The N1 tests then failed compilation against the old API. The AUD-006 test formerly expected the internal state name on null lookups at heights 19 and 21. It now expects outcome-unknown and checks the exact message while retaining the no-replacement and polling assertions. AUD-007 and AUD-157 use complete readable store fixtures with their original failure, idempotency and write-count assertions. Disk history keeps its compatible state names and records the recovery reason. Existing legacy expiry and restart tests still run.

blocked: scope grant docs/execution-gates.md (AUD-006). Grant this exact recon document to update the protected execution guide.
blocked: Finalized-history qualification requires independent evidence that the source covers the signature and both account histories through the same rooted bank.
blocked: Durable recovery qualification requires independent multi-writer, crash and acknowledgement evidence for the selected adapter.
blocked: G11 pending external reviewer. Obtain Sol cross-review and N7 independent review, including a non-GPT reviewer and a named qualified human for recovery.

Files include the two granted execution files, the scope and protected-change registers, Astra resolutions, the [qualification manifest](../frontier/AUD-006-QUALIFICATION.json), the frontier assumption document generator, this handoff, the generated recon-fence and attack-surface inventories, the privacy evidence digest and generated handoff and frontier registers. Commit: self.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4227 / 4088 / 139 / 0 | 4231 / 4092 / 139 / 0 |
| System | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline end-to-end steps | 19 / 19 / 0 / 0 | 19 / 19 / 0 / 0 |

Evidence is synthetic in the test profile. The file-store restart uses orders.synthetic.json. Consent challenges use independent UUIDs. No seeded random inputs or chain observations. The runner owns post-commit verification.

Gates to register after rebase — AUD-006 and R3-G11-001 recovery regressions run under npm test.
