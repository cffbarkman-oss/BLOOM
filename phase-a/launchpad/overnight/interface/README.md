# Durable local launchpad workspace

26 October 2026. New bounded overnight development window. Local synthetic study only: no provider, real wallet, signature, token creation, custody or production price.

This workspace reuses the accepted creator reducer and exact fee-preview arithmetic without changing their source or previous artifacts. Creator drafts/plans and unknown outcomes now persist through browser reload and server restart using the separately reviewed local journal. The new trader lane supplies two fictional projects, fixed illustrative prices, explicit buy/sell quote review, one pending attempt, reserved balances, unknown/reconciled outcomes and receipts. It is not an exchange adapter or an implementation of the complete first-release order suite.

For a local inspection with explicit synthetic storage:

```sh
node phase-a/launchpad/overnight/interface/server.mjs --directory /tmp/bark-local-study
```

The printed literal-loopback URL opens the study. The process stops after one hour or a signal. The explicit directory persists; no automatic reset occurs on corrupt/missing journal state. Use only a new or known synthetic directory. Do not supply real addresses, secrets or financial records. Starting without an explicit directory through the test API uses a disposable directory that closes with the harness.

Verification:

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs
node phase-a/launchpad/overnight/interface/check.mjs
```

`check.mjs --capture` additionally updates only this study's CHECKS.json and previews. Existing accepted captures remain unchanged. Native Chromium/CDP and Node built-ins are reused; no package installation, browser account or external asset fetch is needed. Every test closes its server/browser and temporary profile.

The browser presents explicit consent, invalidates confirmation after form edits, prevents a second attempt while an outcome is unknown, and blocks archive/reset until both creator and trader pending outcomes are reconciled. Completed archives remain in the journal. A fresh study's balances are fictional fixtures, not recovered assets. Export is a token-protected synthetic journal download, not a financial backup guarantee.

The creator fixture remains the historical 800m/200m zero-deduction model and includes its old 10% cashback test input; it is labelled and not Configuration A or a current rank award. Trader quotes use the unchanged fee helper with explicit Rookie 5% service-fee cashback. Buy/sell fixed-price arithmetic and quote clocks are artificial; real curve/pool pricing, finality, token-program behavior, wallet authority, distribution adapters, partial fills and conditional orders remain unqualified/unimplemented in this study.

The journal hash chain detects ordinary corruption; it is not authentication against an attacker controlling the filesystem or executable. No production Postgres integration, shared account system, deployment, security audit or full first-release acceptance follows.

[Rendered evidence](previews/index.html) · [Browser checks](CHECKS.json) · [Source receipt](EVIDENCE.json)
