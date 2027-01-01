# p4-m1-c3-gate-live-alert-rollback: live trades wait for finality before they can alert

No new kind of data. `seen-set.ts` gets one more bounded class, `BoundedHold`.

- **What it holds:** decoded devnet or localnet trades and graduations that are
  confirmed but not yet final. Each entry has the public transaction signature,
  its slot and block time, the token mint, the quote mint and the two amounts. It
  has no wallet address, and only tokens with an alert rule get in.
- **How long:** in process memory only. An entry leaves once it is final, rolled
  back, moved to another slot or too old. The host sets the largest
  number of entries, 1,000 by default. The oldest ones leave first.

The live alerts also return a memory that the host stores across a restart. It
names alert rules, tokens, observed prices and public transactions. It belongs
to the same `alerts` group, next to the stored rule state. A purge has to cover
it too. The stores, fields and retention key of the group are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `alerts` | `packages/alerts/src/seen-set.ts` | `4747584276a62ea1-23354aac621ee50f-f6152d826f3b93e6-1d37a09a1cba9d40` |
