# Embedded wallets: requirements before providers

Three providers dominate this market (F22): **Dynamic appeared in six products** - 678 references in
Banana Gun alone - **Turnkey in Padre**, **Privy in Nansen and Aka**. All three describe themselves
as non-custodial, all three offer an export path, and all three ship a policy layer. Checked against
their own documentation on 2026-11-19:

| Provider | Own words | Export | Policy |
| --- | --- | --- | --- |
| Privy | "Self-custodial user wallets" | server-side export documented | create-policy, template variables |
| Turnkey | "Non-custodial key management", secure enclaves | "Export a wallet" reveals the seed | policy-based access controls |
| Dynamic | "MPC embedded wallets: architecture, policies, recovery" | embedded-wallet docs | policies |

So the decision is **not which is safest** - they all make the same claim. It is which one Bark can
commit to **without ever holding a key**, and whether that choice survives a provider change.

packages/embedded encodes the requirements so the argument happens once, in code, instead of every
sprint.

---

## What Bark requires

| Requirement | Hard? | Why |
| --- | --- | --- |
| custody is not custodial | **hard** | the claim ledger's premise (F44) is that Bark cannot redirect a lamport |
| exportable | **hard** | "non-custodial" without an exit is a nicer word for custody |
| Solana mainnet signing | **hard** | the product is Solana-first |
| a recovery path | **hard** | an account that cannot be recovered is a support queue |
| policy engine | soft | limits and allowlists enforced by the provider rather than by trust |

Two softer notes that still matter: a missing policy engine is a **warning**, not a rejection, and
**email recovery is allowed but flagged** - it makes an account as strong as the mailbox.

---

## Selection is deterministic

Compatible providers rank by **custody strength** (self > enclave > MPC > custodial), then policy
engine, then export, then name. The name tiebreak is arbitrary but stable, for the same reason as
the wallet picker: a selection that changes between builds is a bug someone has to debug.

describeFit() returns a sentence, not a score, so a decision record reads like a decision:
"Turnkey: acceptable (enclave, score 27)".

---

## What this does not decide

- **Price and volume terms.** All three are commercial and the numbers are not public in a
  comparable form; that is a procurement question, not a code one.
- **Policy language.** "Has a policy engine" is not "policy X is expressible". Before committing,
  Bark must express one real rule - a per-trade limit - in each provider's language and compare.
- **Recovery UX.** Passkey, email and social recovery fail differently, and the failure is the
  product. That needs a usability test, not a table.
- **The integration itself.** No SDK is wired here; this package is the criteria the integration
  must satisfy.

---

## Tests

Eleven tests cover the compliant case, custodial rejection, non-exportable rejection, missing
Solana, missing recovery, policy engine as a warning, email recovery flagged, custody-then-policy-
then-name selection, the null case, the decision sentence, and that the enforced requirements match
the documented ones.
