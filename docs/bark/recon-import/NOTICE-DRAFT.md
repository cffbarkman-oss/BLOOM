# Draft root NOTICE: proposed wording for legal review

| | |
| --- | --- |
| Date | 9 Dec 2026 (Europe/Stockholm) |
| Status | **Draft only.** No root `NOTICE` exists and this item creates none. No licence text or retained excerpt was changed. |
| Queue item | `legal-01-mit-root-brief` |
| Read at | BLOOM `main` `2ec567a4`; bark-recon `97d64975` (local remote-tracking ref, read only) |
| Goes with | [LEGAL-BRIEF.md](LEGAL-BRIEF.md), questions Q1, Q7, Q10 and Q12 |
| Q8 and Q9 entries revised | 9 Dec 2026, queue item `legal-01c-notice-draft` (owner 9 Dec late Q1: merges before the legal pack is sent). The pump.fun entry and the four `public-docs/` entries now follow LEGAL-BRIEF.md Q8 and Q9 rows 4–7 as merged from BLOOM #93 (`b5d44c6d`). Evidence: [LICENCE-EVIDENCE.md](LICENCE-EVIDENCE.md) §1 rows D–H, §3 and §5 (read 9 Dec 2026). Re-checked for this revision on 9 Dec 2026 at 18:53 UTC (public `curl`, no keys): the Wayback snapshot returns HTTP 200, the `lalalune/pumpfun-source` repository API returns HTTP 404, and `resources/license.mdx` at docs-v1 `36823847` still states CC-BY-4.0 (:49) and the attribution request (:57-59). All other entries are unchanged. |
| Root licence revised | 10 Dec 2026, queue item `legal-03-pack-licence-openfour-regions`, for owner decisions t189-6 and Q26 A (live `/home/bark/bark-context/DECISIONS.md`, read 10 Dec 2026; see LEGAL-BRIEF.md, header and Q1). Changed: the first two lines and the scope section of the proposed wording, this header and the notes at the end. They now say that Bark's own work is all rights reserved and that each retained third-party item keeps its own licence. Unchanged: every third-party entry, the Q9 groups of `public-docs/` and the CC-BY-4.0 attribution placeholder. |
| Owner basis | 8 Dec I6: recon's root `LICENSE`, `README.md` and `package.json` are taken in the import. 10 Dec t189-6 replaces I6 for the root `LICENSE`, which reads exactly "Copyright (c) 2026 Bark. All rights reserved.", so a scope statement cannot go into it. 10 Dec Q26 A: every package manifest Bark owns says `"license": "UNLICENSED"` and `"private": true`, and recon's README licence line and `docs/licences.md` follow. 9 Dec O7: retained material is listed by path and licence. A separate `NOTICE` as the form of the scope statement is **new: needs Charlie** (LEGAL-BRIEF.md Part B, C1). |
| Review kind | Same-model (Claude) review only. Not an audit, not legal advice. Nothing here is cleared for real funds. |

## How it would be used

1. Legal approves or rewrites the wording below (LEGAL-BRIEF.md Q1, Q12).
2. A later reviewed item adds the approved text as a root `NOTICE` after the import, together with the "retained, not shipped" register (O7). Charlie merges it.
3. The lists follow legal's answers. If legal requires an item removed, its line goes too. If legal requires a text added (for example fancy-canvas, Q10), the line points to it.

Lines marked `[LEGAL: ...]` are placeholders for legal to fill in or approve. Upstream commits are short SHAs. The full SHAs are in the manifests named in LEGAL-BRIEF.md.

## Proposed wording

```text
Bark
Copyright (c) 2026 Bark. All rights reserved.

SCOPE OF THE LICENSE FILE

The LICENSE file at the root of this repository reads "Copyright (c) 2026
Bark. All rights reserved." It applies only to original work by Bark. Bark's
own work is not licensed to anyone, and all rights in it are reserved. The
package manifests that Bark owns say the same: "license": "UNLICENSED" and
"private": true. The LICENSE file does not apply to the third-party
material listed below. Each listed item stays under its own
licence, as retained next to it or as stated here. Nothing in this
repository grants any licence to third-party material beyond what its own
licence grants.
[LEGAL: approve or replace this paragraph; see LEGAL-BRIEF.md Q1.]

Some listed items are kept only as research evidence. They are not part of
any Bark product, they are not built, linked or run, and Bark grants no
licence or sublicence for them.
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

pump.fun program excerpts: a third-party reconstruction
(lalalune/pumpfun-source, commit 507ac062; not an official pump.fun source)
  Path:    docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/
  Licence: MIT, Copyright (c) 2026 Shaw. The grant is from the person who
           rebuilt the code, not from pump.fun. Whether it gives any rights
           in code that reproduces pump.fun's deployed programs is not
           verified.
  Status:  reconstruction; MIT from the reconstructor; upstream returns 404
           (unavailable, checked 9 Dec 2026)
  Archive: http://web.archive.org/web/20261101041035/https://github.com/lalalune/pumpfun-source
           (Wayback Machine snapshot of the repository page, 1 Nov 2026;
           shows "MIT License"; a web page, not a copy of the code)
  [LEGAL: LEGAL-BRIEF.md Q8.]

Raydium documentation source files (raydium-io/raydium-docs-v1,
commit 36823847, the source of docs.raydium.io)
  Path:    phase-a/launchpad/research/public-docs/raydium-*.txt
           (14 files; not raydium-upgrade-notice.txt)
  Licence: Conflicting: MIT or CC-BY-4.0 (the upstream states both).
           LICENSE: MIT, Copyright (c) 2023 Mintlify.
           resources/license.mdx: Creative Commons Attribution 4.0
           (CC-BY-4.0).
  [LEGAL: PLACEHOLDER ONLY, not approved and not in force. CC-BY-4.0
   attribution for these 14 files, for legal to confirm, rewrite or drop
   (LEGAL-BRIEF.md Q9(c)). Raydium's licence page asks for visible
   attribution to "Raydium documentation" with a link back to
   docs.raydium.io. Proposed text:
     "Raydium documentation (https://docs.raydium.io), made available
     under Creative Commons Attribution 4.0 (CC-BY-4.0,
     https://creativecommons.org/licenses/by/4.0/). Files kept byte for
     byte as at raydium-io/raydium-docs-v1 commit 36823847."]

Raydium upgrade notice (raydium-io/raydium-docs, commit 09d705ff)
  Path:    phase-a/launchpad/research/public-docs/raydium-upgrade-notice.txt
  Licence: unknown (no licence file upstream; not verified). Raydium's
           CC-BY statement names "This documentation set", not this
           repository.
  [LEGAL: LEGAL-BRIEF.md Q9(a).]

Meteora documentation source file (MeteoraAg/docs, commit c4cf8143,
the source of docs.meteora.ag)
  Path:    phase-a/launchpad/research/public-docs/meteora-config-source.txt
  Licence: Restricted by the Meteora Terms of Service (no licence file
           upstream). The Terms of Service in the same repository give no
           right to "reproduce, distribute, or otherwise commercialise any
           elements of the Materials without our prior written consent".
           This is separate from the Meteora program licences above.
  [LEGAL: LEGAL-BRIEF.md Q9(d); keep, remove or obtain written consent.]

Solana documentation source files (solana-foundation/solana-com,
commit 82302aeb)
  Path:    phase-a/launchpad/research/public-docs/solana-authority-source.txt
           phase-a/launchpad/research/public-docs/solana-transactions-index-source.txt
  Licence: GPL-3.0 (copyleft). LICENSE at the pinned commit is the GNU GPL
           v3; the GPL text is not kept beside the two files.
  [LEGAL: LEGAL-BRIEF.md Q9(e); add the GPL-3.0 text if required.]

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

- Revised 10 Dec 2026. The root `LICENSE` text is fixed by t189-6 (bark-recon pull request #78, `lic-01`). Under Q26 A, `lic-02` sets every own manifest to `"license": "UNLICENSED"` and `"private": true` and brings recon's README licence line and `docs/licences.md` in line, before the import. The `NOTICE` must not contradict those files; the item that adds it checks them against the approved wording.
- Every path listed must match the "retained, not shipped" register (O7), so the gate and the `NOTICE` cannot drift apart. How to keep them in step is for the item that builds the register.
- Do not quote licence texts in the `NOTICE`. Point to the retained texts, which are hash-pinned (for example `phase-a/launchpad/research/CAPSULE-SHA256.json`).

Same-model review only; not an audit; nothing here is cleared for real funds.
