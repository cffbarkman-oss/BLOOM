# Protected source changes: web-risk-panel

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | c6ab6141914d30073aece22efef69a67846cedf005095230e253cb876312ca1c | self | web-risk-panel: token risk panel (risk-panel.tsx) renders plain risk facts with observed, unknown and unavailable as words, malformed readings as unknown, no rating and no safe wording; synthetic example (risk-panel.synthetic.tsx) shown on the project screen after the project facts, labelled as not read from the project; no network, no signing, no fee | frontier review: pending |
| whole:apps/web/ | 282f7bfcf31ca6eaf6a7243a473f263e960cded1cf16468541fca73d38ef3d2e | self | web-risk-panel: rename the risk evidence type to RiskEvidence so the privacy data map does not read a State-named type as storage; no behaviour change | frontier review: pending |
