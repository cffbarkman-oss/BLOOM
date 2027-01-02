# Protected source changes: p5-m2-c3-launch-migration-readiness

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | be3d48f35f7d951dab6fefa7a0a99428400b5b979c705920821231afa917732c | self | A read-only view shows whether a launch is ready to migrate: verified graduation, config errors, and the exact plan from planMigration. migration.ts only re-exports it. No amount, split, fee or rate changes, and the view adds no Bark fee. Nothing builds, signs or sends a transaction. Devnet and localnet only. | frontier review: pending |
