# Synthetic SDK adapter terminal correction

26 October 2026. Successor to `eab2710cb7796dd6915eff7cd4bcd163e0c728fb`, requiring independent acceptance. The unchanged official-SDK/bwrap reviewer reproduction demonstrated that the fixture adapter still ignored a late synthetic fatal error after completion, despite the corrected model controller. `fixture-BEFORE.txt` preserves the failure; `fixture-AFTER.txt` records the same unmodified script passing with ordinary control freeze allowed and late error cancelled/unfreezeable.

The fixture adapter now uses the existing `attemptControl` and `consumeControlledStream` rather than a separate terminal loop. Those unchanged shared guards enforce safe event projection, known identity, durable cancellation before abort, terminal coherence and actual iterator closure. Progress is written to the fixture's existing controller-only directory, outside its writable task mount. No isolation, store, journal, SDK dependency, schema or real-model gate changed. Returned session/turn come from the journal's bound receipts. Missing terminal IDs remain unknown.

`NODE-RESULTS.txt` contains 15 controller plus seven synthetic SDK groups, all passing. The new fixture group covers a genuine completed event with valid supplied usage followed by a fatal synthetic error, plus a foreign terminal identity. The independent script has its own valid-usage normal control. `INTERMEDIATE-SDK-RESULTS.txt` and `INITIAL-NODE-RESULTS.txt` retain intermediate author checks before the final shared-controller adaptation and valid-usage refinement; only the final results bind this candidate. No model task or inference was performed, and the fictional named-host error contacts no host.

Original 187 and eab receipts are preserved. `verify.mjs` here composes their exact source layers with these two changed files, rather than claiming the old current-byte check still applies. Current command:

`node docs/bark/engineering/2026-10-26-ae-pilot/execution/review-correction-02/verify.mjs`

AE-PILOT-06 subsequently approved trusted CLI chatgpt.com:443 host egress, but root reported the actual managed host rule still absent/unapplied and no supported policy-apply tool. This supersedes earlier pending-owner wording only. No model retry, recovery request, endpoint probe, configuration or network-policy edit occurred. Real task completion/recovery/progression remain blocked by unapplied host capability and independent acceptance, not relabelled as fixture success.
