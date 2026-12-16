# Protected source changes: prot-02b-plan-binding-signature-slots

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/txbuilder/ | 3a0403f0ce7d25196dbeb1711bc86d66c44c0e4cc13dec78ea732e2edb82cf89 | self | prot-02b (rev-fable-pm-71-prot-02 H1, L1, round-0 nits 1, 3, 4): assertPlanOrder requires the reviewed params (missing, undefined or null throws; no self-derived fallback), so plans are compared with a plan regenerated from the reviewed params; assembleTransaction walks signature slots by index (an empty slot throws) and refuses a non-canonical or above-u16 key count; revert-checked tests; no fee amount, rate or split changed | frontier review: pending |
