# Protected source changes: web-risk-panel-c-recreate

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | 85972facb400acedca61542ba39349b567852c270f94abbdf60bcda08ec4ce04 | self | web-risk-panel-c-recreate (recreated from #270 95c5d448 and #233 as one row, t345): token risk panel (risk-panel.tsx) renders plain risk facts with observed, unknown and unavailable as words, malformed readings as unknown, no rating and no safe wording; synthetic example (risk-panel.synthetic.tsx) on the project screen after the project facts, labelled as not read from the project; offline tests (test/risk-panel.test.ts) for malformed readings, unknown vs unavailable wording, the copied wording screen against neutralText and the synthetic rows; no network, no signing, no fee | frontier review: pending |
