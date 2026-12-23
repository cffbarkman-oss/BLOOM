# Protected source changes: w7-12-fgates-profile-policy-audit

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-gates/ | 59ab1b89afa23ed4d451dba42b3dffc3f8e314b998ce2e027290b87225ffb862 | self | w7-12-fgates-profile-policy-audit: pure summarizeGateProfilePolicy (src/profile-policy-audit.ts) mirrors parseProfile, requireCluster, requireDecision, requireAssumption, flagEnabled and the index.ts root rule for one explicit profile, flag map, genesis hash and parsed registers; it reads no environment, file or network; mainnet, unknown targets, public local pins, malformed profiles and unresolved assumptions refuse, every required decision stays pending; offline synthetic tests (test/profile-policy-audit.synthetic.test.ts) pin devnet and localnet passes and check parity with the real gates; read-only, no signing, no keys, no fee | frontier review: pending |
