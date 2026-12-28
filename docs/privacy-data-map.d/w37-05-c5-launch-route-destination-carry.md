# Fee route snapshots and unpaid shares

Each call copies the recipients' wallet addresses or symbolic PDA seeds.
Payouts also hold each route's unpaid entitlement in a temporary map.
These values stay within the existing `launch-claims` group.
No new fields persist and retention stays unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `launch-claims` | `packages/launch/src/routes.ts` | `43e817504ff42964-d8410cea2336b34d-5f712dac2858a554-0b66c80859564673` |
