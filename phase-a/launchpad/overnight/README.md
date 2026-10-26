# Bark offline prototype components

Separate owner-authorized local development window, 26 October 2026. No production service, wallet, SDK integration, financial qualification or new paid infrastructure.

- [Creator/trader workspace](interface/README.md): durable synthetic creation and buy/sell recovery.
- [Journal](journal/README.md): bounded single-host persistence, replay and corruption handling.
- [Conditional-order model](orders/README.md): pure manual synthetic conditions, intents and shared exposure.
- [Order workbench](order-study/README.md): durable review, manual observations and partial/unknown reconciliation.
- [Chart study](chart-study/README.md): explicit caller-supplied, previously reviewed renderer; local synthetic data only.
- [Rendered checkpoint](previews/index.html).

The [window register](../../../docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json) and independent review receipts define accepted candidates and outstanding findings. Historical core/UI/model artifacts remain separate. Do not use prototype files as production configuration, custody, exact settlement, pricing or security evidence. Each local server documents its temporary loopback lifecycle and prerequisites; none starts automatically.
