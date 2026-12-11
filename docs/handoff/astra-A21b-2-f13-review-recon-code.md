# A21b-2 · Independent F13 review of Sol recon code

Date: 2026-12-05

Disposition: pass — independent recon review delivered with two open findings and explicit gate verdicts.

| Round-1 STOP | Resolution |
| --- | --- |
| A21 stopped because Astra had authored code in the combined review scope. | Restricted the review to Sol recon waves 1–3 through prompt 79. Checked commit prefixes, excluded every Astra-touched path and documented the shared Git author identity. The separate frontier verdict belongs to A21b-1. |

## Steps and files

1. At `0f64a6a`, compared 87 Sol-prefix commits with 35 Astra prompt commits. The recon-package path intersection was empty. The review records the reproducible commands, five excluded recon paths and treatment of earlier FIX-REVIEW commits.
2. Traced the Sol 77 packet to quote and consent boundaries, ledger and lifecycle records, projection and discovery, launchpad auth and scopes, compliance, file and SQL stores, RPC ingest and decoders, and social privacy. Compared OPEN, the regression map, mutation evidence and relevant wave handoffs.
3. Recorded a medium synthetic-provenance finding and a low cursor-domain finding. Each has source locations, severity, money-moving classification, suggested remediation and a Markdown-only regression specification with its command. The F13 catalog was absent at the review head and was initialized with these two records. No regression specification was executed or added to test discovery.
4. Issued **G6 recon pass-with-conditions** and **G11 recon fail for release**. No STOP condition or owner decision blocked the recon review. Remediation and signer requirements remain open as described in the review. G8 still requires an external human or third-party review before funded use.

[Review and verdicts](../audit/F13-REVIEW-RECON.md) · [Finding catalog](../audit/F13-FINDINGS.json) · [Provenance regression](../audit/f13-repros/F13-RECON-001.repro.md) · [Cursor regression](../audit/f13-repros/F13-RECON-002.repro.md)

Generated the [handoff index](INDEX.md), [assumption register](../frontier/ASSUMPTIONS.md) and [frontier status](../frontier/STATUS.md) with the repository scripts. All changes are documentation. A22 sorts after this split prompt, so the index generator reserves the stable trailer for A22 and prints an unknown commit for A21b-2 before commit. When the runner supplies the prompt commit, regenerate both STATUS.md and INDEX.md in its metadata update to record the new hash. The assumption generator produced byte-identical output.

assumptions-invoked: none

Evidence consists of static source inspection and existing offline tests. The two specifications use the existing labelled synthetic replay fixture, profile `test`, deterministic inputs and no random seed. No new property seed was selected. No chain access, transactions or keys were needed. A fixture funding its own payout proves mechanics only. Synthetic evidence supplies no G7 or G8 qualification.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3860 / 3725 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| System (also included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Baseline from [A22](astra-A22-synthetic-e2e-composition.md). The focused test-profile run selected 447 existing tests, with 410 passing, 37 TODO and zero failing. No registrations changed.

```bash
BARK_FRONTIER_PROFILE=test node --test packages/{quote,ledger,lifecycle,projection,compliance}/dist/test/*.test.js packages/server/dist/test/launchpad*.test.js packages/community/dist/test/social-privacy.synthetic.test.js packages/messaging/dist/test/gates.synthetic.test.js
```

The first aggregate check overlapped a fresh dependency installation and failed during its repeated unit suite. The final verification used a fresh install and repeated the full command. Its standalone workspace and system totals appear above. All 19 offline E2E steps passed.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final full verification exited 0. All 58 repository checks passed.
