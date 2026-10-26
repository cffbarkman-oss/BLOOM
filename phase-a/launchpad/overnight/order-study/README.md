# Manual synthetic order workbench

New bounded overnight engineering study, 26 October 2026. No live feed, timer-driven trading, provider SDK, signing, broker, custody or real assets. This is a separate application schema and directory from the creator/trader study.

The workbench adapts the admitted Node HTTP/journal and Chromium/CDP patterns and the approved Obsidian & Champagne styling. The pure `orders` module remains the owner of order, trigger, cumulative fill, reservation and linked-exposure rules. This adapter adds review/consent, explicit scenario presets, durable recording, an accessible desktop/mobile view and manual controls. It never submits a transaction.

```sh
node phase-a/launchpad/overnight/order-study/server.mjs --directory /tmp/bark-order-study
```

Use a new or existing **order-study** directory only. A creator-study journal has a different initial-state hash and is rejected; it is never overwritten or migrated silently. The explicit directory persists after exit. The command prints a literal-loopback URL and stops after one hour or a signal. Test API defaults are disposable and removed when the harness closes.

Workflow:

1. Choose buy/sell limit, buy/sell ladder, saved-reference percentage, circulating market-cap, or parent/linked exit scenario. Quantities are whole synthetic base units; prices have two decimal places. Preset percentages and sibling rules are visible test choices, not newly approved defaults.
2. Review exact conditions, per-order quantity, limit and reference, then explicitly consent. Reviewing alone adds no order. Editing invalidates consent.
3. Apply manual price/supply observations. Two qualified updates is the displayed default; explicit single-update simulation is separate. Replaying an observation cannot count twice. Deliberately stale data is rejected.
4. Inspect nonbroadcastable pending intent and reserved balances. Supply cumulative filled base and quote amounts with partial, unknown or reconciled outcome. Each incremental fill must satisfy the model's limit. Unknown remains reserved.
5. Request cancellation and reconcile any unknown outcome before confirming cancellation. Existing fills survive cancellation. Linked exits share only confirmed parent fills, and cancellation requests do not imply completed cancellation.

No fee component is modeled here; this does not mean real trading is free. No production price, supply, liquidity, slippage, confirmation/finality or capacity is established. Fixed input limits protect this local harness; there is no selected customer order cap or paid priority. Review the pure model's [rules and limitations](../orders/README.md).

```sh
node --test phase-a/launchpad/overnight/order-study/*.test.mjs
node phase-a/launchpad/overnight/order-study/check.mjs
```

`check.mjs --capture` also updates only this study's [screenshots](previews/index.html) and CHECKS.json. Browser tests use actual form interactions, consent, manual ticks, partial fills, unknown reload, cancellation, bracket exposure and server restart. Native accessibility-tree naming, keyboard focus, delayed-response controls and no horizontal page overflow are checked. Tests close temporary server/browser/profile/directory resources. These checks are finite local evidence, not complete accessibility/security or production acceptance.

[Source receipt](EVIDENCE.json) · [Browser checks](CHECKS.json)
