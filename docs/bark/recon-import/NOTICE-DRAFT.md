# Draft root NOTICE: proposed wording for legal review

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm) |
| Status | **Draft only.** No root `NOTICE` exists and this item creates none. No licence text or retained excerpt was changed. |
| Queue item | `legal-01-mit-root-brief` |
| Read at | BLOOM `main` `2ec567a4`; bark-recon `97d64975` (local remote-tracking ref, read only) |
| Goes with | [LEGAL-BRIEF.md](LEGAL-BRIEF.md), questions Q1, Q7, Q10 and Q12 |
| Owner basis | 8 Dec I6: recon's root `LICENSE`, `README.md` and `package.json` stay unchanged, so any scope statement has to go in an added file. 9 Dec O7: retained material is listed by path and licence. A separate `NOTICE` as the form of that statement is **new: needs Charlie** (LEGAL-BRIEF.md Part B, C1). |
| Review kind | Same-model (Claude) review only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

## How it would be used

1. Legal approves or rewrites the wording below (LEGAL-BRIEF.md Q1, Q12).
2. A later reviewed item adds the approved text as a root `NOTICE` after the import, together with the "retained, not shipped" register (O7). Charlie merges it.
3. The lists follow legal's answers. If legal requires an item removed, its line goes too. If legal requires a text added (for example fancy-canvas, Q10), the line points to it.

Lines marked `[LEGAL: ...]` are placeholders for legal to fill in or approve. Upstream commits are short SHAs. The full SHAs are in the manifests named in LEGAL-BRIEF.md.

## Proposed wording

```text
Bark
Copyright (c) 2026 Bark

SCOPE OF THE MIT LICENCE

The MIT licence in the LICENSE file at the root of this repository applies
only to original work by Bark. It does not apply to the third-party
material listed below. Each listed item stays under its own licence, as
retained next to it or as stated here. Nothing in this repository grants
any licence to third-party material beyond what its own licence grants.

Some listed items are kept only as research evidence. They are not part of
any Bark product, they are not built, linked or run, and Bark does not
distribute them under the MIT licence or sublicense them.
[LEGAL: approve or replace this paragraph.]

Where a licence below is marked "unknown", Bark has not verified the
licence of that material.
[LEGAL: confirm whether unknown items may stay; see LEGAL-BRIEF.md Q8, Q9.]

------------------------------------------------------------------------
1. Third-party material used by Bark code or tooling
------------------------------------------------------------------------

Meteora IDL layouts (from @meteora-ag/cp-amm-sdk 1.5.1 and
@meteora-ag/dynamic-bonding-curve-sdk 2.0.1)
  Path:    packages/bags/idl/  (see LICENSE and NOTICE there)
  Licence: MIT, Copyright (c) 2026 Meteora
  [LEGAL: LEGAL-BRIEF.md Q4(b).]

Raydium IDL layouts (raydium-io/raydium-docs-v1, commit 2d040c47)
  Path:    packages/venues/idl/  (see LICENSE.raydium-docs-v1 and NOTICE)
           packages/frontier-solana/LICENSE.raydium-docs-v1
  Licence: MIT, Copyright (c) 2023 Mintlify

TradingView Lightweight Charts 5.2.1
  Path:    phase-a/launchpad/overnight/chart-study/notices/
           phase-a/evaluation/a02/LIGHTWEIGHT-CHARTS-LICENSE.txt
           phase-a/evaluation/a02/LIGHTWEIGHT-CHARTS-NOTICE.txt
  Licence: Apache-2.0
  Notice:  TradingView Lightweight Charts(TM)
           Copyright (c) 2025 TradingView, Inc.
           https://www.tradingview.com/

fancy-canvas 2.1.0 (declared as embedded by Lightweight Charts)
  Path:    phase-a/launchpad/overnight/chart-study/notices/EMBEDDED-PACKAGE.json
  Licence: MIT (declared; licence text not retained)
  [LEGAL: LEGAL-BRIEF.md Q10; add the MIT text if required.]

OpenAI Codex SDK (@openai/codex-sdk 0.159.2)
  Path:    engineering/ae-pilot/LICENSE.codex-sdk
  Licence: Apache-2.0

------------------------------------------------------------------------
2. Third-party material retained as research evidence only
   (not built, linked, run or shipped)
------------------------------------------------------------------------

Meteora Dynamic Bonding Curve program (MeteoraAg/dynamic-bonding-curve,
commit 91e696ee)
  Path:    phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/
           phase-a/launchpad/qualification/source-excerpts/
  Licence: Meteora Non-commercial Licence (text retained as license.md.txt
           and license.md/1-54.txt)
  Required Notice: All underlying software code is subject to the licence
           set out at https://github.com/MeteoraAg/dynamic-bonding-curve
  Status:  held for legal review
  [LEGAL: LEGAL-BRIEF.md Q2; keep, remove or clear.]

Meteora DAMM v2 program (MeteoraAg/damm-v2, commit 5398b5c7)
  Path:    phase-a/launchpad/holder-comparison/source-excerpts/damm-v2/
  Licence: Meteora Noncommercial Licence (text retained as license.md/1-54.txt)
  Required Notice: All underlying software code is subject to the licence
           set out at https://github.com/MeteoraAg/damm-v2.
  Status:  held for legal review (pending Charlie, LEGAL-BRIEF.md C2)
  [LEGAL: LEGAL-BRIEF.md Q3; keep, remove or clear.]

Meteora cp-amm SDK (MeteoraAg/cp-amm-sdk, commit 7ba4162e)
  Path:    phase-a/launchpad/holder-comparison/source-excerpts/cp-amm-sdk/
  Licence: MIT, Copyright (c) 2026 Meteora

Squads Protocol v4 (Squads-Protocol/v4, commit af94153f)
  Path:    phase-a/launchpad/holder-comparison/source-excerpts/squads/
  Licence: GNU Affero General Public License v3.0 (text retained)
  [LEGAL: LEGAL-BRIEF.md Q5.]

Raydium SDK V2 (raydium-io/raydium-sdk-V2, commit e2e8bcd8)
  Path:    phase-a/launchpad/research/sources/raydium-io__raydium-sdk-V2/
  Licence: GNU General Public License v3.0 (text retained)
  [LEGAL: LEGAL-BRIEF.md Q6.]

Raydium SDK V2 demo (raydium-io/raydium-sdk-V2-demo, commit 003d9045)
  Path:    phase-a/launchpad/research/sources/raydium-io__raydium-sdk-V2-demo/
  Licence: GPL-3.0 (declared in package.json.txt; licence text not retained)
  [LEGAL: LEGAL-BRIEF.md Q6, Q9.]

Raydium CP-Swap program (raydium-io/raydium-cp-swap, commit f4b9b263)
  Path:    phase-a/launchpad/research/sources/raydium-io__raydium-cp-swap/
  Licence: Apache-2.0 (text retained)
  [LEGAL: LEGAL-BRIEF.md Q7.]

Raydium IDL (raydium-io/raydium-idl, commit e7e0c96f)
  Path:    phase-a/launchpad/research/sources/raydium-io__raydium-idl/
  Licence: unknown (not retained; not verified)
  [LEGAL: LEGAL-BRIEF.md Q9.]

pump.fun public docs (pump-fun/pump-public-docs, commit 639b87fb)
  Path:    phase-a/launchpad/research/sources/pump-fun__pump-public-docs/
  Licence: unknown (not retained; not verified)
  [LEGAL: LEGAL-BRIEF.md Q9.]

pump.fun program excerpts from a third-party mirror
(lalalune/pumpfun-source, commit 507ac062; not an official pump.fun source)
  Path:    docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/
  Licence: MIT, Copyright (c) 2026 Shaw, as declared by the mirror;
           the mirror's right to license this code is not verified
  [LEGAL: LEGAL-BRIEF.md Q8.]

Public documentation captures (Raydium, Meteora and Solana docs sites)
  Path:    phase-a/launchpad/research/public-docs/
  Licence: unknown (site terms not retained; not verified)
  [LEGAL: LEGAL-BRIEF.md Q9.]

dockview (dockview/dockview, commit c26490bf)
  Path:    docs/bark/workstreams/2026-10-26-ps10/reuse/dockview-c26490bf/source/
  Licence: dockview-core MIT, Copyright (c) 2021 mathuo; other packages of
           that monorepo may differ (see LICENCE.md.txt there)

OpenAI Codex sources (archived copy)
  Path:    docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/
           autonomous-engineering-2026-10-26/sources/openai__codex/
  Licence: Apache-2.0 (text retained)

OpenAI Codex SDK sources, release 0.164.0 (second archived copy)
  Path:    docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/
           autonomous-engineering-2026-10-26/sources/codex-release-0.164.0/
  Licence: Apache-2.0 (declared in sdk/typescript/package.json;
           licence text not retained in that folder)
  [LEGAL: LEGAL-BRIEF.md Q9, Q10; add the Apache-2.0 text if required.]

OpenAI Codex documentation captures (codex-sdk.md, models.md, speed.md)
  Path:    docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/
           autonomous-engineering-2026-10-26/sources/
  Licence: unknown (site terms not retained; not verified)
  [LEGAL: LEGAL-BRIEF.md Q9.]

OpenTerminal (quarantined evaluation)
  Path:    phase-a/evaluation/a02/quarantine/ErTasselli__OpenTerminal/
  Licence: MIT, Copyright (c) 2026 OpenTerminal contributors

blixtrade (quarantined evaluation)
  Path:    phase-a/evaluation/a02/quarantine/blixvip__blixtrade/
  Licence: MIT, Copyright (c) 2026 blixvip

------------------------------------------------------------------------
3. Third-party packages installed by CI (not stored in this repository)
------------------------------------------------------------------------

cryptography 50.0.2   Apache-2.0 OR BSD-3-Clause
                      [LEGAL: LEGAL-BRIEF.md Q11; record the choice.]
cffi 2.0.0            MIT
pycparser 3.0         BSD-3-Clause
typescript 5.9.3      Apache-2.0 (development only, phase-a/)
```

## Notes for the later item that adds the file

- The wording keeps recon's `LICENSE`, `README.md` and `package.json` byte-for-byte unchanged (I6). recon `README.md:295` ("MIT licensed. Built to be absorbed into Bark and then abandoned.") stays as it is. Whether to qualify it later is a normal follow-up after the import (`IMPORT-PLAN.md:420`).
- Every path listed must match the "retained, not shipped" register (O7), so the gate and the `NOTICE` cannot drift apart. How to keep them in step is for the item that builds the register.
- Do not quote licence texts in the `NOTICE`. Point to the retained texts, which are hash-pinned (for example `phase-a/launchpad/research/CAPSULE-SHA256.json`).

Same-model review only; not an audit; nothing here is cleared for real funds.
