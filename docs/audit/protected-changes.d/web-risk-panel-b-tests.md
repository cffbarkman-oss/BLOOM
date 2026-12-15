# Protected source changes: web-risk-panel-b-tests

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | c15d8ec8e4f905f42bf8b9b69e38ab2e7f6d1ad7858a0142aba6c6fb4c360459 | self | web-risk-panel-b-tests: offline tests for the token risk panel (test/risk-panel.test.ts): malformed readings render as unknown, never observed, present or not present; unknown and unavailable use different words; the copied wording screen agrees with neutralText from @bark/evidence; the synthetic example's fact rows render in order on the project screen only; test-only, no component change, no network, no signing, no fee | frontier review: pending |
| whole:apps/web/ | 85972facb400acedca61542ba39349b567852c270f94abbdf60bcda08ec4ce04 | self | web-risk-panel-b-tests: reword three test titles in test/risk-panel.test.ts so none reads as a seed-phrase-length sentence for the secret scan; no assertion and no component change | frontier review: pending |
