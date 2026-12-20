# Protected source changes: alpha-01-access-core

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | 823b7104fb82756aef4f744866a2187b3f1f205257a4ecff0ddf0180eb38b32a | self | alpha-01-access-core (B10, Q16 B) adds the private-alpha access core in alpha-access.ts, with tests. Codes are one-use, expire by integer seconds and are stored only as SHA-256 hashes. Only the owner and roster-named issuers issue, and every unlisted access transition is refused. Events form a hash chain that replay re-checks. Eligibility and the notice version are injected ports that fail closed. keys.ts, telegram-binding.ts and index.ts are unchanged | frontier review: pending |
