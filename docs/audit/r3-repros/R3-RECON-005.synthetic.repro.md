# R3-RECON-005 · Drift uses a tool-specific mainnet flag without the runner permission

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

The existing “mainnet requires exact opt-in and a separate endpoint” test records calls to both cluster stubs. The enabled case has no runner mainnet permission. No provider was contacted.

The checked-in inventory contains no mainnet rows. For an inventory that contains one, endpoint and drift-specific opt-ins are checked, but the canonical runner permission is not. A future inventory change can therefore alter the reachable read scope.

**Acceptance criterion.** With a synthetic dual-cluster inventory, require zero mainnet transport calls whenever the runner permission is absent. Preserve the separate root check, disabled behavior and denied-read handling.
