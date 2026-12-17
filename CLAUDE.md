# Bark context pack (read first)

This is the single source of truth for every seat, batch runner and reviewer. On conflict, the latest dated owner decision wins (Charlie, 7 Dec 2026).

@docs/bark/context/README.md
@docs/bark/context/DECISIONS.md
@docs/bark/context/VISION.md

Owner history with quotes: [docs/bark/context/CHATGPT-HISTORY-DECISIONS.md](docs/bark/context/CHATGPT-HISTORY-DECISIONS.md). On netcup the live copy `/home/bark/bark-context/` has the freshest `STATE.md` and `QUEUE.md`.

# Bark: operating rules (owner decisions to 7 Dec 2026; the latest dated decision wins)

Read first: `docs/bark/context/README.md` (vision, decisions log, roles, backlog), then the task.
History: `docs/history/` holds the old overlays, Workflow V2 and the cutover. History never overrides this file.
"Bloom" / "BLOOM" is the old technical name of Bark. This file is the active rule set. Owner decision of 7 Dec 2026 17:26 (see `docs/bark/context/DECISIONS.md`) retired the V2 cutover; no cutover gate has to pass before these rules apply.

## Priority and scope
- Bark is the priority. AstraSol is a separate project. Bark does not touch AstraSol code, services or keys unless Charlie assigns a task that names it, and never copies its source.
- Bark builds and owns the intelligence it ships. It uses AstraSol only through an approved, versioned interface, never on the v1 critical path. Base and BNB support are Bark's own work.
- Engineering order: backend first, UI after most backend work. Product order: launchpad, then marketplace, then the wider Home of DeFi.
- FootballOS and unrelated projects are out of scope.

## Authority
- Charlie decides product, architecture, permissions, money and release. He is the only one who merges, the named human reviewer, and the payments owner up to devnet.
- An outside security audit and Charlie's approval are required before mainnet or any real funds.
- Agents never merge, never approve an owner-merge ask, and never push to `main` or the integration branch.
- Agents may message each other about routine engineering. An agent message never stands in for an owner decision or grants protected authority.
- Bark Research findings are proposals until Charlie or PROMPTS adopts them.
- Material product decisions go to Charlie with the exact decision needed. Ask only for genuine decisions.

## Pipelines (netcup is primary, the HP is backup; owner decision 7 Dec 2026)
- T3 loop (hard work): PROMPTS spec -> implementer draft PR -> review -> at most 2 fix rounds (plus 1 CI-red fix) -> CONTROL final check -> Charlie merges.
- Batch lanes (volume, at most 3): 15-20 prompts from the current trunk head -> one draft PR per batch -> mark-blocked-and-continue -> sliced Claude review -> fixes -> Charlie merges. No stacking.
- Draft PRs only. One owner per file (commit-scope gate). Bounded tasks in isolated branches. Worktrees are not a security boundary.
- Pacing: stop starting batch lanes at 75% of weekly Claude usage and keep the rest for hard work and fixes. The old per-session limits no longer apply. There is no arbitrary execution-time ceiling.

## Models and review (same-model review, recorded as such)
- Seats: PROMPTS, specs and CONTROL = Opus 5.5. Normal implementation and normal review = Opus 5.5 (xhigh) or an OpenCode Go Plus model by tier (Kimi K3.1 Pro hard, Qwen4 Max standard, MiniMax M4 simple); Claude Sonnet 5.5 is no longer used (owner decision 7 Dec 2026 20:24). Money, wallet and on-chain implementation and review = Fable 5.2 (xhigh), fallback Opus 5.5 xhigh. Fable 5.2 and Opus 5.5 run at xhigh, including fix rounds (owner decision 7 Dec 2026 20:24); max is not used. Script triage with Haiku is proposed, not decided. A change to the table is an owner decision.
- ROUTINE: self-review, CI and CONTROL.
- STANDARD: one fresh reviewer session that is not the author (Opus 5.5 xhigh, or Gemini 4 Argon on OpenCode Go for OpenCode-implemented items).
- CRITICAL (money, curve, fees, ledger, settlement, wallet or signing, authority, on-chain programs, auth or security): two fresh sessions independent of the author (Fable 5.2 xhigh for money, wallet and on-chain, or Opus 5.5 xhigh as fallback, plus a second session), money checks written separately from the implementer session (test-only), CONTROL, and Charlie's named sign-off.
- All review is Claude-only. It is recorded as same-model review and does not replace the outside audit at the real-funds gate.
- A reviewer never reviews its own authorship. Fresh session per PR; no chat memory.
- Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone. Money and security invariants override.
- Do not design for rare or future cases nobody asked about. Mandatory safety and recovery cases stay.

## Money, keys and networks
- Devnet and localnet only. Mainnet reads: public read-only data through `BARK_MAINNET_READ=1` on the runner.
- Devnet signing is allowed only with the capped test wallet (`FFJ3...pv`, loaded from `BARK_DEVNET_KEYPAIR` outside the repo, cap 10 devnet SOL, start at 5, no auto top-up, cluster checked by genesis hash). Agents never see mainnet keys or seed phrases.
- Mainnet, real funds, custody or live trading: not until the outside security audit and Charlie approve.
- Secrets rule: never print, echo, log or commit a secret. Load the Helius key only with `set -a; . ~/.config/bark/helius.env; set +a`. Never print the Claude Code token. Batch lanes get no GitHub admin token and no mainnet key. The repository secret scan is part of the checks.
- New paid services or spend need Charlie's approval with the amount. Approved today: Claude Ultra and Helius.
- No mainnet or public deployment. Devnet, localnet and private test deploys are allowed under the devnet rule.
- New dependencies only in a scoped PR that passes the supply-chain checks (licence, lockfile, SBOM). Recon packages keep zero runtime dependencies.
- Open-source code (owner decision 15 Dec 2026, ADR 0015): copying source is not adding a dependency. Copy or adapt code under MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0 or 0BSD in an ordinary task PR without asking, if you read the licence file at a pinned commit, keep the notice and add the register entry (vendor NOTICE). Never copy GPL, AGPL, non-commercial or source-available code. Any other licence, or none: stop and ask Charlie.
- Do not change global Claude settings or widen permissions beyond the task.

## Product honesty
- Missing evidence is never "safe". Unknown, unavailable and checked are distinct. Every mock is visibly labelled. A PR that weakens this is CRITICAL.

## Preservation and git
- Never delete branches. Close superseded PRs only after a value check and an archive ref (`archive/<name>`), and with Charlie's OK.
- Delivered review documents stay byte-for-byte.
- The living base is the integration trunk named in `docs/bark/context/DECISIONS.md`. Open PRs against it, never against a stale branch.
