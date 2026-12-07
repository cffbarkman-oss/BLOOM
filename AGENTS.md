# bark-recon: read the Bark context pack first

The Bark context pack is the single source of truth for all Bark work, including bark-recon frontier lanes, Claude reviews and batch runners. On conflict, the latest dated owner decision wins (Charlie, 7 Dec 2026).

- **On netcup** the pack loads automatically through the user-level `~/.claude/CLAUDE.md`, which imports `/home/bark/bark-context/{README,DECISIONS,VISION}.md`. For owner history with quotes, read `/home/bark/bark-context/CHATGPT-HISTORY-DECISIONS.md`.
- **Elsewhere**, read `docs/bark/context/` on BLOOM `workstreams/ps04-integration-2026-10-26` (https://github.com/cffbarkman-oss/BLOOM/tree/workstreams/ps04-integration-2026-10-26/docs/bark/context).

bark-recon specifics (see DECISIONS.md, 6–7 Dec 2026):
- Devnet/localnet only. Public read-only mainnet data only. No mainnet execution, real funds, custody, keys or seeds.
- An external security audit is required before mainnet or real funds.
- Claude review uses Fable 5.2 for money, wallet and C programs, and Opus 5.5 elsewhere (fresh sessions, separately written money checks).
- Draft PRs only. Agents never merge. Only Charlie merges.
- Work is reviewed and merged here first, then consolidated into BLOOM.
- Never print or copy credentials.
