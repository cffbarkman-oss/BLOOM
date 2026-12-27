# Protected source changes: w7-14-fsolana-conduct-provenance-audit

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-solana/ | 30841e0614a30d1194e2d41b64bb60058d54cd839a19c501cc5ef68c38b21075 | self | w7-14-fsolana-conduct-provenance-audit: new pure helper summarizeConductProvenanceAudit (src/conduct-provenance-audit.ts, not exported from index.ts) over the five conduct and provenance checks; refuses enabled, unknown or malformed planner options; refuses unpublished categories, lookalike objects included; refuses malformed proposals and conflicting decision refs; withholds uncorroborated previews; checks report provenance, and the window against the audit's own profile; 14 offline synthetic tests (test/conduct-provenance-audit.synthetic.test.ts); test, localnet and devnet profiles only; no keys, no signing, no network, no fee | frontier review: pending |
