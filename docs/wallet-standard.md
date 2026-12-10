# Wallet Standard: declare, don't adapt

The alternative to a capability contract is an adapter per wallet, and an adapter per wallet is how
a product ends up supporting four wallets and refusing the fifth. Bark declares what it needs; a
wallet declares what it does; packages/wallet decides whether they match.

The module is about declarations, not connections - so the decision is testable without a browser
extension.

---

## What Bark requires

| Feature | Why |
| --- | --- |
| standard:connect | the wallet can be connected |
| standard:disconnect | the user can leave |
| standard:events | account and network changes are observable |
| solana:signTransaction | the only feature that matters for trading |

Optional, but flagged: **solana:signMessage**, without which Sign-In With Solana is unavailable. A
wallet that can trade but cannot sign a message still works; it just cannot use the login that keeps
Bark out of custody.

---

## Compatibility is two checks, not one

A wallet can advertise every feature and still have **no account on the chain Bark needs**. Capability
without an account is not compatibility, so checkCompatibility() verifies both and reports them
separately:

~~~ts
{ ok: boolean, missing: string[], usableAccounts: WalletAccount[], warnings: string[] }
~~~

The warnings are the useful part: "wallet has no account on solana:mainnet" and "cannot sign a
message" are different problems with different fixes.

---

## Selection is deterministic

Preference order: the wallet the user chose last time, then the wallet with the most optional
features, then alphabetical.

Alphabetical as the final tiebreak is deliberate. A selection that changes between renders is a bug
users notice and cannot explain, so the tiebreak is arbitrary but stable.

---

## Validation refuses nonsense early

A wallet with no name, no features, a malformed address or an account declaring no chains is
refused before it reaches a picker. Those four failures cover most of what a broken extension
advertises.

---

## What this does not do

- **Connect.** No provider calls. That is the host's job, and keeping it out is what lets this be
  tested offline.
- **Persist the preference.** Storage is an application concern; Bark should remember the user's
  choice, but not here.
- **Handle embedded wallets.** Those are not Standard wallets (F22); they need their own path and
  their own decision about who holds the key.

---

## Tests

Eight tests cover validation of all four failure modes, a missing required feature being named, a
wallet with every feature but no chain account being incompatible, message-signing absence being a
warning rather than a failure, preference for the previously chosen wallet, richest-then-alphabetical
fallback, and the null case when nothing is compatible.
