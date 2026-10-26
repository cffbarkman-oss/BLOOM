# Bark offline prototype components

Separate owner-authorized local development window, 26 October 2026. No production service, wallet, SDK integration, financial qualification or new paid infrastructure.

Start the two durable studies together with one bounded process:

```sh
node phase-a/launchpad/overnight/launcher.mjs --directory /tmp/bark-offline-studies
```

It prints separate literal-loopback URLs, preserves each study in its own subdirectory, and closes both on Ctrl-C or after one hour. Supply `--chart-bundle /absolute/path/to/reviewed/lightweight-charts.standalone.production.js` to also start the chart study; the exact hash is verified and no download occurs. Without it charts are explicitly not started. Use only a directory intended for synthetic data. Startup failure closes already opened harnesses without deleting stored studies.

- [Creator/trader workspace](interface/README.md): durable synthetic creation and buy/sell recovery.
- [Creator visual studio](creator-studio/README.md): appearance-only editor with fixed material disclosures; frozen candidate pending independent review.
- [Journal](journal/README.md): bounded single-host persistence, replay and corruption handling.
- [Beneficiary activity](beneficiary-study/README.md): read-only synthetic entitlement/backing/pending/paid and prospective versions.
- [Conditional-order model](orders/README.md): pure manual synthetic conditions, intents and shared exposure.
- [Order workbench](order-study/README.md): durable review, manual observations and partial/unknown reconciliation.
- [Chart study](chart-study/README.md): explicit caller-supplied, previously reviewed renderer; local synthetic data only.
- [Rendered checkpoint](previews/index.html).

The [window register](../../../docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json) and independent review receipts define accepted candidates and outstanding findings. Historical core/UI/model artifacts remain separate. Do not use prototype files as production configuration, custody, exact settlement, pricing or security evidence. Each local server documents its temporary loopback lifecycle and prerequisites; none starts automatically.
