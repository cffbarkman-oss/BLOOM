# ChatGPT history: owner decisions, specs and preferences

Ingest of Charlie's ChatGPT export (approved t96u, 7 Dec 2026 17:07 Europe/Stockholm). The export covers 10 Apr 2024 to 3 Dec 2026 (last message 3 Dec 2026 18:54). It is **history**. Binding rules live in [DECISIONS.md](DECISIONS.md). **On conflict, the newest dated owner decision wins** (owner rule, 7 Dec 2026 16:44). Every row below has already been checked against DECISIONS.md, the 6 Dec and 7 Dec owner decisions and the Dec 2026 `CLAUDE.md`. Statuses were updated at 7 Dec 2026 17:22 Europe/Stockholm after Charlie answered the conflict questions (H17 fee goal in pt101u, newer than the widget answer).

The raw export is personal data. It stays only on the T3 box under `/workspace/chatgpt-export/`. It is never put in git, on netcup or in shared context. This file holds only short owner quotes about Bark, with secrets, emails, local paths, wallet addresses and personal details removed. Archive sha256: `b9150b59419fc0afa59194c7468f6c25bff46f88666dbf4aca7981ae8a9887a5` (text parts only; the ~1,036 `.dat` attachments stayed on Charlie's Mac).

## Inventory

| Item | Finding |
| --- | --- |
| Conversations | 540, in `conversations-000.json` … `-005.json` (ChatGPT tree format: `mapping` nodes with `parent` links, `current_node` picks the active branch). Each one has a title and timestamps. |
| By month | 2024-04: 1 · 2025-04–07: 36 · 2025-08: 59 · 2025-09–12: 93 · 2026-01–06: 183 · 2026-07–12: 168 (Dec 2026: 2) |
| Keyword-matched for Bark | 28 (bark, bloom, launchpad, astrasol and related terms) |
| Bark-relevant (product or Bark engineering workflow) | 13: *Memecoin – Questions*, *Establish Bloom Foundation*, *Automate Coding Workflow*, *Parallelarbete med AI-agenter*, *Workflow Cost Comparison*, *Prompt help*, *Codex Projektarbete*, *Build Grok Trading Team*, *Bloom – Questions*, *Bark – QUESTIONS*, *LEARNING*, *Bark Development Server*, *Bark Roadmap Briefing* |
| Owner turns read | 243 owner messages with decision wording in those chats. Most long turns are pasted agent output, not owner text. |
| `sites/` (ChatGPT projects) | 3 hosted mini-apps (a supplier-CSV pilot, a studio portfolio site and a compliance-content desk), each with a git `.bundle`, deployment JSON and one D1 `.sql` schema. **None is Bark.** Not ingested. |
| Other files | `export_manifest.json` (1,110 logical files), `library_files.json` (815 library entries), `conversation_summaries.json` (6 ChatGPT memory summaries: personal, not ingested), `user_settings.json`, one `pages/` canvas, `index.html` viewer. |

Most detailed product decisions were made in Codex chats and are already in BLOOM history: `docs/DECISIONS.md`, `docs/OWNER_DIRECTION_2026-10-19.md`, `docs/bark/APPROVAL-2026-10-25.md`, `docs/product-decisions/2026-10-21/` and `docs/bark/knowledge/owner-decisions/`. The ChatGPT export adds the owner's own wording and dates.

Status key: **NEW**: not yet in the context pack (some appear in older history docs) · **CONSISTENT**: matches current rules · **SUPERSEDED**: a newer dated decision replaces it · **CONFLICT**: Charlie needs to confirm (newest-wins applied meanwhile).

## Vision and product

| # | Date | Conversation | Owner quote (short) | Status | Current rule / note |
| --- | --- | --- | --- | --- | --- |
| H01 | 2026-09-30 | Memecoin – Questions | "a Bloomberg for memecoins … discovery + smart-wallet tracking + developer reputation + bundle detection + social intelligence + AI research + risk analysis + execution + portfolio analytics … basically making this the HOME OF MEMECOINS" | CONSISTENT | Origin of VISION modules C/D; widened to Home of DeFi (H02). |
| H02 | 2026-10-19 | Prompt help | "The goal for Bloom in the future is to become the home of DeFi, not only crypto or memecoins. Starting with memecoins on the Solana Blockchain" | CONSISTENT | VISION one-paragraph vision. |
| H03 | 2026-10-19 | Prompt help | "top-of-the-market level market-, token-, wallet-, portfolio- and social intelligence" | CONSISTENT | Module D. 7 Dec 17:22: Bark owns the intelligence it ships; the AstraSol no-overlap rule is dropped. |
| H04 | 2026-10-19 | Prompt help | "profiles … status connected to it (gold, platinum, rookie etc) … pros that come with each rank … (merch, referral code, 0 trading fees etc)" | NEW | Detail for module F (later qualified stage). Perks are undecided ("figured out down the line"). |
| H05 | 2026-10-19 | Prompt help | "Every profile will also be able to, like in X, post thoughts and memes, directly on their profile" | CONSISTENT | Module E publishing. |
| H06 | 2026-10-19 | Prompt help | "For every coin/stock/whatever there will be a chat, where you dont need to own the coin to chat" (anti-spam: rank gates, message caps, "decisions need to be made here") | CONSISTENT | Module E ("need not hold an asset"). Anti-spam rules still open. |
| H07 | 2026-10-19 | Prompt help | "different groups on the app, like there are in discord or telegram … for your rank, … your country, … made by specific profiles" | CONSISTENT | Module E rooms/groups. |
| H08 | 2026-10-19 | Prompt help | AI intelligence "payed customers or … everyone (maybe worse intelligence using cheaper models for free, i dont know yet)"; AI trading bot "commison based, api based, monthly fee based etc" | SUPERSEDED (bot) / open (AI pricing) | 6 Dec #14 defers copy/sniper execution and perps. The launchpad's "optional free AI assistance" stays in VISION. Paid-tier pricing is not decided. |
| H09 | 2026-10-19 | Prompt help | "The launchpad should work on lots of different blockchains (btc, eth, sol, bnb, and also in the future BLOOM)" | SUPERSEDED | 7 Dec 17:22: Solana first, then Base and BNB. BTC and ETH go on the long-term roadmap. An own settlement chain stays a later go/no-go under VISION J. |
| H10 | 2026-10-19 | Prompt help | "we will create a project/coin for it on pump.fun, similarly to what UsePaid did … creator-fee split … between burning supply and keeping Bloom's servers up" | OPEN (later go/no-go) | 7 Dec 17:22: Charlie confirmed it stays a later go/no-go. Venue and creator-fee split remain open. |
| H11 | 2026-10-19 | Prompt help | "options, as in hooked and other new launchpads, to make your completely own design on a coin" | CONSISTENT | Module A visual studio. |
| H12 | 2026-10-19 22:07 | Prompt help | "Option B" = intelligence + social foundation (accounts/identity designed in from the start) | CONSISTENT | Intelligence + Social stays the connecting architecture; the shipping order changed to launchpad first (H25). |
| H13 | 2026-10-25 | Bloom – Questions | UI "should feel natural for trading, with darker look, green colours etc, however also have a funny, artistic, premium feel"; references "y00ts, Degods … especially their roadmaps" | CONSISTENT + SUPERSEDED (palette) | Dark, premium and artistic match 6 Dec #23 (accessible, dark-first, original art on key surfaces). The palette was settled later on 25 Oct: **Night Orchard** selected (Obsidian & Champagne recommended), and green is reserved for financial meaning (`docs/bark/phase-a/2026-10-25/OWNER-STYLE-*.md`). The y00ts/DeGods references are new to the pack. 7 Dec: UI comes after most backend work. |
| H14 | 2026-10-25 | Bloom – Questions | "the name is not Bloom any more - it is Bark, and a "Bloop" is now called a "Ruff"" | NEW (to pack) | Naming: product **Bark**, post unit **Ruff**. The repo stays `BLOOM`. |
| H15 | 2026-10-25 | Bloom – Questions | "set the whole system up for user data and analytics, so its visible how the users use Bloom" | CONSISTENT | Module I (with consent, export/deletion; legal inputs first). |
| H16 | 2026-10-25 | Bloom – Questions | animations "should give user enjoyment and dopamine … in line with the artwork … whilst not disturbing the performance … or the user friendliness, even for advanced traders" | NEW (to pack) | UI principle. Performance and usability win over animation. |
| H17 | 2026-10-25 | Bloom – Questions | "the launchpad should be completed post-launch … aswell as the end goal being 0 fee trading" | SUPERSEDED (order) / UPDATED (fees) | Launchpad-first (H18, same evening) still stands for shipping order. 7 Dec 17:22 (pt101u, newer than the widget answer): "We should work toward the zero-fee from day one, both for launchpads and trades." Zero fees are the product goal from day one; fee code and interfaces must support a 0% configuration from the start. The 6 Dec #5 residual and 0.68% gross fee are UNDER REVIEW (not removed). Do not change any fee code. |
| H18 | 2026-10-25 | Prompt help | "launchpad is now our no 1 priority … still build the infrastructure for all features as planned … marketplace following shortly after the launchpad" | CONSISTENT | VISION roadmap (launchpad first, marketplace second). |
| H19 | 2026-10-27 | Bark – QUESTIONS | "a VERY STRONG, cult-like community, like PEPE or DOGE"; a marketing bot making "videos like our launch video" | NEW (to pack) | Growth direction. The Grok Bot team exists (Culture Studio, Loop Design Lab, Growth, Token Radar, Research & Engineering Intelligence; 20 Nov). Its research is proposal evidence only. |
| H20 | 2026-11-08 / 11-24 | Bark – QUESTIONS / Bark Roadmap Briefing | wants every implementer to know "what I want Bark to be and to become"; "do not spare a single detail" | CONSISTENT | This pack plus `CLAUDE.md` imports. |

## Reuse, reverse engineering and licences

| # | Date | Conversation | Owner quote (short) | Status | Current rule / note |
| --- | --- | --- | --- | --- | --- |
| H21 | 2026-10-25 14:52 | Bloom – Questions | "Build originally where originality creates value. Reuse intelligently wherever existing solutions can achieve equal or better results faster." with "Respect applicable licenses, intellectual-property rights, access controls, and security boundaries." | CONSISTENT + NEW (to pack) | Reuse principle. Matches 6 Dec #6 (programme-specific licence clearance) and #11 (CC-BY factual reference with attribution). |
| H22 | 2026-10-25 16:05 | Bloom – Questions | an unpublished investor demo where "we won't respect applicable licenses, intellectual-property rights, access controls, and security boundaries" | SUPERSEDED (dropped for good) | 7 Dec 17:22: Charlie dropped the licence-ignoring demo for good. 6 Dec #6/#11 licence clearance stands. |
| H23 | 2026-10-25 | Bloom – Questions / Prompt help | REA reverse engineering for UI ("how the profile looks (maybe copy x) or how the agent types (maybe copy grokbot)"); Raydium CPMM docs; study other launchpads | CONSISTENT (with limits) | Study publicly observable behaviour only. No proprietary code or assets; licence recorded per 6 Dec #6/#11. |

## Priorities and project boundaries

| # | Date | Conversation | Owner quote (short) | Status | Current rule / note |
| --- | --- | --- | --- | --- | --- |
| H24 | 2026-10-01 / 10-17 / 10-19 | Memecoin – Questions / Build Grok Trading Team / Prompt help | "AstraSol remains the complete and utter no.1 priority" | SUPERSEDED | 25 Oct ("this project has full priority") and 7 Dec #1 ("Bark is prioritised FAR over AstraSol"). |
| H25 | 2026-10-01 / 10-25 | Memecoin – Questions / Bloom – Questions | "no work that has been done, is being done and is going to be done in AstraSol gets overlapped" | SUPERSEDED | 7 Dec 17:22: the no-overlap / no-duplication rule is dropped. Bark comes first (also 7 Dec 16:44 #1). Noted in the BLOOM rules audit. |
| H26 | 2026-10-25 | Bloom – Questions | "Link it also to everything that helps the coding (vercel, supabase etc etc)" | RESOLVED (evaluation only) | 7 Dec 17:22: approved for evaluation only. No spending, no sign-ups, no work now. Open item in DECISIONS.md. |

## Engineering workflow

| # | Date | Conversation | Owner quote (short) | Status | Current rule / note |
| --- | --- | --- | --- | --- | --- |
| H27 | 2026-10-25 | Bloom – Questions | "GPT and codex is the main engineer for this, no humans are doing this work"; "Sol 6.1 extra high fast mode as baseline" | SUPERSEDED | 7 Dec: one Claude Ultra plan, ChatGPT/Codex dropped. Charlie is the named human reviewer up to devnet. External audit before mainnet. |
| H28 | 2026-10-25 | Bloom – Questions | research "what EXACT models and reasoning are the best for every individual task … automatically change between models" | CONSISTENT | Per-seat models in `CLAUDE.md` (Opus for PROMPTS/CONTROL/Opus review, Sonnet for implementers/Sol seat). 7 Dec #3: Fable 5.2 for money/wallet/C programs. |
| H29 | 2026-10-25 | Bloom – Questions | add MCP/skills/plug-ins as needed, but "it shouldn't have any more than required, to get maximum efficiency" | NEW (to pack) | Least tooling per seat. |
| H30 | 2026-10-28 | Bark – QUESTIONS | "there must never be three artificial tasks simply to keep three tabs occupied, we should also use them to their max" | CONSISTENT | `bark-queue` runs only independent real tasks. |
| H31 | 2026-10-29 | Bark – QUESTIONS | "6 claude code, and 6 codex implementors (5 deepseek, and 1 sol driven …) … one Astra medium implementor" | SUPERSEDED | 2 Dec: "we're not using DeepSeek or OpenCode". 7 Dec: one Claude Ultra plan with 2–3 batch lanes plus the T3 loop. |
| H32 | 2026-10-29 | Bark – QUESTIONS | task labels "easy … for CONTROL, PROMPTS and the implementors … but also for me, perhaps 001, 002" | CONSISTENT | Short readable IDs (Task 004, CH03-DST). |
| H33 | 2026-10-29 / 11-20 | Bark – QUESTIONS / Bark Development Server | "PROMPTS is the hub of Bark development, where all decisions go through"; "PROMPTS … controls the roadmap … Control … reviews all works, prepares PRs and coordinates integration" | CONSISTENT | `CLAUDE.md` / ROLES.md. T3 orchestrates the seats (7 Dec). |
| H34 | 2026-10-29 | Bark – QUESTIONS | "I just dont want the chats to write between each other"; wanted a "(mainly) manual solution" | SUPERSEDED | r14 standing PROMPTS↔CONTROL communication. 2 Dec: wants the workflow to "require very little manual intervention". bark-pipeline@2 automates handoffs. |
| H35 | 2026-10-29 | Bark – QUESTIONS | "Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone." | CONSISTENT | Already in `docs/bark/workflow-v2/REVIEW-PROTOCOL.md`. Now also listed in DECISIONS.md. |
| H36 | 2026-10-29 / 12-03 | Bark – QUESTIONS / Bark Development Server | implementers must "first verify/review" their work; "are we making sure each worker is doing their own tests first?" | CONSISTENT | Implementer runs tests and waits for CI before review. |
| H37 | 2026-11-18 | Bark Development Server | an always-on environment "so that I can on my Mac or on my phone set up prompts … And having that on 24/7" | CONSISTENT | Netcup T3 is the primary environment. |
| H38 | 2026-11-20 | Bark Development Server | separate threads: "one for control, one for prompt, … implementers and one for sol review and one for an opus review" | CONSISTENT | bark-pipeline seats. |
| H39 | 2026-11-20 | Bark Development Server | "very important to me that all these have every single piece of decision, context and every single detail" | CONSISTENT | t70u context pack and this ingest. |
| H40 | 2026-12-02 | Bark Development Server | "This work is going to happen mainly on the HP … the rest of the implementors get added on the netcup server" | SUPERSEDED | Dec `CLAUDE.md` (merged by Charlie in #42/#43): netcup primary, HP backup only. |
| H41 | 2026-12-03 | Bark Development Server | "the priority is the setting up of the workflow inside t3 code, rather than the netcup environment" | CONSISTENT | T3 Code on netcup is the workflow. |
| H42 | 2026-12-03 | Bark Development Server | "Let's not do anything unnecessary or waste any more time … However, let's not cheap out or make it … less quality." | CONSISTENT + NEW (to pack) | Standing working preference. |
| H43 | 2026-10-14 | Codex Projektarbete | AstraSol direct-development protocol: scope/ownership check, isolated branch, "No GitHub writes", patch delivery, CONTROL reviews | SUPERSEDED (for Bark) | AstraSol only. Bark uses the implementer draft-PR flow. |

## Durable working preferences (all chats)

- Wants exact, copy-paste prompts and steps ("tell me EXACTLY what i should write").
- Wants high volume and speed without cutting quality ("top-of-the-market level", "without cheaping out").
- Asks to separate curiosity questions from decisions. Phrases like "just out of curiosity, not a planning decision" are **not** decisions.
- Writes in English and sometimes Swedish. Reports to him should be short and plain.

## Counts

43 history rows (H01–H43) plus 4 preferences. After Charlie's 7 Dec 17:22 answers, by first label: CONSISTENT 25 · SUPERSEDED 11 · NEW 5 · OPEN 1 (H10, later go/no-go) · RESOLVED 1 (H26, evaluation only). No remaining conflicts.
The 7 Dec 17:22 answers closed H09, H17 (fees), H22, H25 and H26. H10 stays a later go/no-go.

## Resolved by Charlie, 7 Dec 2026 17:22 Europe/Stockholm

1. **H09 chains:** Solana first, then Base and BNB. BTC and ETH go on the long-term roadmap.
2. **H17 fees** (pt101u, newer than the widget answer): "We should work toward the zero-fee from day one, both for launchpads and trades." Zero fees on launchpad and trading are the product goal from day one. Fee code and interfaces must support a 0% configuration from the start. The 6 Dec #5 residual and 0.68% gross fee are UNDER REVIEW (not removed). Do not change any fee code. Open item: a non-fee revenue alternative (e.g. creator fees, premium tiers); any money-path change needs Charlie's sign-off.
3. **H22 licence-ignoring demo:** dropped for good.
4. **H26 Vercel/Supabase:** approved for evaluation only, no spending or sign-ups, no work now (open item).
5. **H25 AstraSol no-overlap:** dropped. Bark comes first.

**H10 marketing coin** stays a later go/no-go (venue and creator-fee split still open). Still open, not from this list: pricing for AI intelligence (free vs paid tiers).
