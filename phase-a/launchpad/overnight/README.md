# Bark offline prototype components

Separate owner-authorized local development window, 26 October 2026. No production service, wallet, SDK integration, financial qualification or new paid infrastructure.

Start the two durable studies together with one bounded process:

```sh
node phase-a/launchpad/overnight/launcher.mjs --directory /tmp/bark-offline-studies
```

It prints separate literal-loopback URLs, preserves each study in its own subdirectory, and closes both on Ctrl-C or after one hour. Supply `--chart-bundle /absolute/path/to/reviewed/lightweight-charts.standalone.production.js` to also start the chart study; the exact hash is verified and no download occurs. Without it charts are explicitly not started. Use only a directory intended for synthetic data. Startup failure closes already opened harnesses without deleting stored studies.

Add `--include-previews` to also print separate URLs for the accepted read-only beneficiary view and appearance-only creator studio. These do not share accounts, journals, tokens or balances with the creator/order studies. The studio previews appearance through its own loopback endpoint; appearance is not a submitted launch plan and this launcher does not enable studio journal saving. The flag is optional and adds no provider, package or background worker. All started views close together; charts still need the explicit reviewed bundle.

Add `--include-companions` for the optional read-only companion index and the existing fictional community, notification, progression, wallet-boundary, unfunded boost, supplied cash-statement and **prewritten fixture assistance** studies:

```sh
node phase-a/launchpad/overnight/launcher.mjs --directory /tmp/bark-offline-studies --include-companions --include-previews
```

Open the printed `index` URL. It lists only studies actually started by that run; a link is not a continuing health or readiness check. `--include-previews` and `--chart-bundle` retain their separate opt-in meanings. Without those options the companion index omits the beneficiary/studio previews and chart. The default command still starts only creator/trader and orders. No companion is an integrated account, and fixture assistance is not an AI service.

Creator, order, community, notification, wallet-boundary and boost journals use different subdirectories, origins and fresh tokens. The index transfers no tokens, account state or authority and embeds no other page. Static evidence views and the two appearance contexts remain independent. Every started handle shares the existing one-hour/Ctrl-C/SIGTERM cleanup lifecycle, including late-start failure; closing never deletes the study directories. The [index receipt](workspace-index/README.md) records new integration checks and outstanding acceptance separately from each original study.

- [Creator/trader workspace](interface/README.md): durable synthetic creation and buy/sell recovery.
- [Creator visual studio](creator-studio/README.md): independently reviewed appearance-only editor with fixed material disclosures.
- [Fictional community](community-study/README.md): local public discussion, creator announcements and private review; no real identities or service.
- [Supplied progression](progression-study/README.md): read-only fictional evidence and retained earned status; no scoring or awards.
- [Fixture assistance review](creation-assistance-study/README.md): prewritten appearance proposals and explicit confirmation; no AI inference.
- [Notification privacy](notification-study/README.md): fictional source/recipient delivery gates and safe previews; no external delivery.
- [Wallet boundaries](wallet-boundary-study/README.md): fictional account, session and recovery rules; no wallet connection or signing.
- [Unfunded nomination](boost-study/README.md): fictional eligibility evidence and review; no campaign or budget.
- [Supplied cash statement](cash-statement-study/README.md): read-only flow-neutral arithmetic with explicit unknowns; no real ledger or rank qualification.
- [Fictional case/appeal rehearsal](case-study/README.md): separate local canned-case workflow; no real intake, staffing or payments.
- [Journal](journal/README.md): bounded single-host persistence, replay and corruption handling.
- [Beneficiary activity](beneficiary-study/README.md): read-only synthetic entitlement/backing/pending/paid and prospective versions.
- [Conditional-order model](orders/README.md): pure manual synthetic conditions, intents and shared exposure.
- [Order workbench](order-study/README.md): durable review, manual observations and partial/unknown reconciliation.
- [Chart study](chart-study/README.md): explicit caller-supplied, previously reviewed renderer; local synthetic data only.
- [Rendered checkpoint](previews/index.html).

The [window register](../../../docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json) and independent review receipts define accepted candidates and outstanding findings. Historical core/UI/model artifacts remain separate. Do not use prototype files as production configuration, custody, exact settlement, pricing or security evidence. Each local server documents its temporary loopback lifecycle and prerequisites; none starts automatically.
