# Read-only synthetic beneficiary and reward activity

PS01-B with integrated PS01-D help. Seven saved scenario cards show creator, holder and charity entitlement, backing, pending/unknown outcomes, confirmed payment, linked correction and prospective versions. The scenario selector is explicitly a study control. There is no claim button, mutation API, journal, balance-changing reducer, database/vault, signer or P1/P2 implementation.

The five-unit card records five owed, three available backing and two unfunded. The pending/unknown cards move the same three from available to reserved display, keeping five owed and zero paid. The confirmed-payment card shows three paid and two still owed. These are separately specified static examples, not an executable money transition. A first100 split60/40 and future100 split50/50 retain holder110/charity90 accrued rights; backing stays unknown where the card supplies none.

`model.mjs` is a minimal fixture display adapter and conservation validator. It deduplicates identical activity IDs, rejects conflicting duplicates and malformed visible totals, and returns detached views. It does not calculate fees, earned entitlements from trades, authentic funding or payouts. The accepted `phase-a/launchpad/entitlement/RESULTS.json` is read only after SHA-256 matches `a9960347148b03a820f4164a2d5d3ca6bc18aa8867c848f8ccd84edcae9e2882`. Its unchanged recorded figures appear in a separate panel with finite-model limits; no old model test is rerun and no model source is changed.

```sh
node --test phase-a/launchpad/overnight/beneficiary-study/model.test.mjs
node phase-a/launchpad/overnight/beneficiary-study/server.mjs
node phase-a/launchpad/overnight/beneficiary-study/browser-check.mjs
```

The read-only server binds literal loopback and auto-closes after15minutes through its CLI. Browser checks use the existing admitted CDP helper, close browser/server and remove temporary profiles. No package, service, network provider or account is introduced. All data and asset/recipient IDs are synthetic. Eligibility unknown is never a claim permission; backing cannot invent missing recipient rights. Creator-share versions do not redirect protected liquidity, cashback, referrals or ecosystem allocations.

Help uses existing reward/distribution/support/appeal wording, and an explicitly unsent local support draft links original/correction IDs. It never sends a message or grants wallet authority. TRACEABILITY.json maps J16/S35/S38 and C5/T6/H7/H8/H10/H11 to the prototype and its limits. Rank is separate from subscription; recorded cashback/referral figures remain model examples using the approved bases, not final prices.

The interface preserves Obsidian & Champagne. Green is used only for a positive confirmed synthetic paid amount; zero/unknown/backgrounds stay neutral. Browser evidence covers desktop/mobile, keyboard dialog/focus, AX labels, duplicate/error/unknown display and three screenshots. Native devices, real assistive-technology sessions,16locales, operators, production funding and participant gates remain unqualified. Pilot90%/95%/no unresolved critical financial/privacy defect/70% useful return and cumulative15/30/60 cohort criteria are preserved as NOT RUN.
