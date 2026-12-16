# Protected source changes: prot-03b-split-key-message

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 531e78117f6a34aea93251e270a7ceb0809b83d8b84acc6e07751b3a344b57b4 | self | prot-03b (review nit of #155 at migration.ts:113; owner decision t228u of 13 Dec 2026: Bark charges zero fees, a 0 bps protocol share is the policy): the message of fee-key-split-without-platform-share now says what the rule checks, a creator surplus share above 0 bps, and that a 0 bps protocol share is valid; message text only, the code, the condition and every amount, rate and split are unchanged | frontier review: pending |
