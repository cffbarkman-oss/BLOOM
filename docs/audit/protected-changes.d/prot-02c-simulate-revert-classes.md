# Protected source changes: prot-02c-simulate-revert-classes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/simulate/src/honeypot.ts#classifySimulation | b7b7ce2a631f966ced2604cedfcfcdfefa423bd4f0f85dd4cd02c19776f4e24f | self | prot-02c Q28 A and N9: a successful sell simulation is ran-proceeds-unchecked (no honeypot verdict, slot sentence, needs logs whose root programs match the context); every InstructionError is a revert, unattributed unless the verified direct token failure | frontier review: pending |
| packages/simulate/src/honeypot.ts#honeypotFactor | 5bd250866cb05b354d84bd04b5fba65e86f9112366838370cab2c51b2dfb021a | self | prot-02c Q28 A and F7: no severity for a run with proceeds unchecked or an unknown; any revert sign is high; rated output fits RiskFactor | frontier review: pending |
| whole:packages/simulate/ | 803a331c42b89af554301ea261f84b14d4dce7de4d137abc7f64bf1074b05bf4 | self | prot-02c Q28 A and N9: verdict states and their revert-checked tests (built-in instruction errors, partial successes, inconsistent details) | frontier review: pending |
| whole:packages/simulate/ | fe3af704b85f116357fdc539284ec04940a5192da84bff7694e48eb41ed42f21 | self | prot-02c: keep the AUD-044 test title that docs/audit/regressions.json and docs/claims.json cite (N9 cases in its subtests); SellSimulationContext states the root-program rule | frontier review: pending |
