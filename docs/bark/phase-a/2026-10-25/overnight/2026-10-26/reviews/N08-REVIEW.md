# N08 independent review — bounded local integration accepted

26 October 2026. Reviewed exact **d65e128ea15fca5cde08c0e4f7504829e34736a3** (parent N10 correction `9c55b525e6b3f7c1f66bef5382919ba1d0b63e36`) in a disposable checkout. No material finding. Acceptance covers runtime links between the existing isolated studies and derived order presentation; no shared account/wallet or complete production conditional-order workspace is implied.

Inspected navigation validation, both server changes, two launcher calls, renderer/CSS changes, derived exposure/reference/permission logic, test helper and source/claim receipts. Related-study values accept only the expected role and normalized literal `http://127.0.0.1:<port>` root. The setter is local to the harness; no browser mutation/redirect API exists. Navigation is runtime response metadata, not journal state. Creator/trader and order journals, balances, tokens and permission contexts remain separate. The N04 engine subtree is identical to accepted `5553fc1`, and N01 journal bytes are unchanged.

Actual checks:

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs phase-a/launchpad/overnight/order-study/*.test.mjs phase-a/launchpad/overnight/launcher.test.mjs phase-a/launchpad/overnight/workspace-integration.test.mjs
node phase-a/launchpad/overnight/interface/workspace-check.mjs --capture
node phase-a/launchpad/overnight/interface/check.mjs
node phase-a/launchpad/overnight/interface/discovery-check.mjs
node phase-a/launchpad/overnight/interface/discovery-route-check.mjs
node phase-a/launchpad/overnight/order-study/check.mjs
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n08-independent.mjs /tmp/bark-n08-review.lkzIPU
```

All **41** relevant Node tests, **7** new integration browser groups, existing **14+11+6+13** browser regressions and **7** independent groups pass. Source tests construct a real journal using frozen N05 `119509a`, reopen it unchanged, and also retain N10's actual prior-N02 compatibility. No schema reset/migration or financial reducer branch changed.

Independent controls verify same-parent groups counted once through partial fills and pending/confirmed cancellation, distinct parent separation, detached JSON-restored context/permission/order views, eight invalid navigation origins retaining the valid link/journal, cross-token rejection and actual native Enter navigation. A deliberately lost post-commit late-fill response produces one 50-filled/50-remaining transition after retry, while the creator journal stays byte-identical. Restart preserves that intent, revocation, pending cancellation and exposure; ports are absent from persisted state. Only final reconciled cancellation releases the reservation and removes contingent exposure, preserving the 50 filled units. An initial driver incorrectly expected a cancel request alone to remove an unreserved sibling's exposure; it was corrected to require explicit confirmation, consistent with the accepted contract, before recording this result.

The browser helper's two-origin restriction has an actual negative control: a third private temporary-loopback listener received **zero** requests because navigation was blocked before transport. That expected blocked navigation is separate from the legitimate browser session (20 page requests across the two admitted origins, no external request, unexpected block, runtime exception or console error). All temporary listeners, browser profiles and synthetic data closed/cleaned.

Directly inspected desktop remaining exposure and mobile pending cancellation PNGs. They separate confirmed holdings/current reservations from 50 unfilled base/500 remaining quote ceiling and visibly state the remainder may still execute. Review shows unavailable costs rather than zero, expiry/permission and explicit fixture/reference context. Help preserves manual authority, unknown/reconciliation and non-atomic linked-exit limits. Both new images/report regenerate byte-identically and have zero green pixels. All **3** reused input hashes, **21** extension file hashes/sizes and **13** historical screenshot hashes match. No historical preview was rewritten.

Order presentation SHA-256 `a8b62863dec2cdfc2718ebf01d2995b722edd4461e63ae23104532404d961e5e`; accepted engine `6b29441e2b266747868853c842f063d15119ffb2d385d4375f132060f060c34d`; journal `9a81d3e7183e4fb27b006a0bde0e0cdfb9d49073f6668712b013198ae88bec49`.

Independent [script](n08-independent.mjs) SHA-256 `16aeaabcf98aa1422846fb0c4e7e676e95fb3ee56d7cdc05ed3c509368785961`; [result](N08-INDEPENDENT-CHECKS.json) `abf99b7cec0aaa0ec611e6a1201ee690723be3f847649e3e65d555b7b571487c`.

Remaining limits: manual synthetic observations/outcomes only; “qualified” means locally admitted fixture input. No live feed, freshness/mcap methodology award, real quote/fee/slippage/finality, wallet/signing, standing worker, funds, provider/SDK, protection/holder/settlement, production capacity, security, native-device/localization or participant qualification. No guaranteed stop/atomic OCO, customer cap, paid priority, economic or permission change. Source scope does not silently cover N09/N11 or later features. No installation, source fetch, spend, protected access, agent or model/configuration change; effective settings unobservable.
