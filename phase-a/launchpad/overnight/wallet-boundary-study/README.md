# Fictional account, wallet and recovery boundaries

Separate S01–S03 policy inspection using non-address wallet IDs and fixed evidence. No account, credential, email, key, recovery secret, hardware API, wallet SDK, provider, signing or financial operation exists. The actor selector is **not authentication**. A policy result never grants authority or executes anything.

```sh
node --test phase-a/launchpad/overnight/wallet-boundary-study/model.test.mjs phase-a/launchpad/overnight/wallet-boundary-study/server.test.mjs
node phase-a/launchpad/overnight/wallet-boundary-study/server.mjs --directory /absolute/path/to/synthetic-study-directory
node phase-a/launchpad/overnight/wallet-boundary-study/browser-check.mjs
```

CLI: literal loopback, explicit synthetic directory, 30-minute auto-stop. Browser tests create/remove their own temporary directories/profiles and close both server lifecycles. `--capture` updates only this study's separate PNGs/result receipt. [Captures](previews/index.html). The accepted journal blocks reopening damaged/uncertain state; no automatic reset, truncation or substitute journal is created.

## Scope and exact source rules

The existing wallet/session/recovery baseline and S01–S03 remain authority. Sign-in authenticates a profile only. Matching email is not account merge or wallet proof. Linked-wallet association needs current account context plus a fresh matched link-only proof fixture. Stale/wrong/consumed/context-changed proofs refuse. Linking never creates a session. Unlink revokes future linked access and preserves attributed/unresolved history and external assets.

Embedded user-root and externally linked fixtures remain distinct. The user-root requirement is explicit; implementation remains unqualified. One enrolled fast-session device requires supplied trusted-factor evidence and notice to existing trusted channels; this study sends none. A replacement device revokes the old manual session. One fast-session device is distinct from independent root-exit paths.

Approved session values: **480-minute/eight-hour default**, editable **15–1,440 minutes**; **five-minute mobile/fifteen-minute desktop inactivity lock**. Explicit chain/assets/actions/per-order cost/aggregate cost/expiry stay bound. The displayed 100/500 cost-unit inputs are editable invented fixture examples, not production limits or prices. Dry-run checks consume no budget, balances or activity time. Trade-only scopes never inherit withdrawal, new-recipient, arbitrary-approval, recovery/root-change or expansion rights. Unlock requires the enrolled-device factor and changes only last activity of the same still-valid envelope, never its expiry or scope. Expired/revoked/context-stale sessions cannot unlock.

The clock advances monotonically by explicit nonnegative safe-integer minutes, with overflow refusal. No rewind/reset endpoint exists. Manual expiry/revocation does not cancel the separately supplied valid **embedded** standing-mandate fixture. Unlinking the different linked wallet does not delete that unrelated mandate or unresolved history. Recovery pauses new delegated risk; no automatic resume/activation endpoint is provided.

A recovered-credential fixture has the approved **24-hour** restriction on newly enabling withdrawals/new recipients or expanding authority. It is not silently broadened into a blanket action freeze. Other selected actions need their separate grant/root review. A verified independent strong-factor fixture can satisfy the restriction exception; two credentials sharing the compromised email cannot. Unknown independence is not an exception. An elapsed timer or exception says only `RESTRICTION_SATISFIED_ONLY`, never signing permission.

Existing uncompromised independent exit remains separate from newly recovered authority, including during the restriction or profile sign-out. Unknown/shared-vendor paths stay unqualified. A supplied offline-kit + distinct second-hardware fixture demonstrates only this policy branch, never actual provider-independent recovery. Its result checks preservation of an existing exit, not authorization of an arbitrary selected action. **Every policy result has `authorityGranted: false` and execution unavailable.** No operator can waive factors, reconstruct a key, expand rights or sign. Wallet recovery does not decrypt messages.

## Evidence and limits

26 Node tests and 11 actual Chromium groups cover sign-in/proof separation, same-email/stale-context cases, scope/cost/expiry/inactivity, unlock immutability, monotonic clock and exact replay, unlink/history, narrow recovery restrictions, same-channel rejection, independent-factor/exit distinction, operator denial, safe projection, journal restart and corruption preservation. Browser coverage includes native Enter, named AX forms/review, changed-review consent invalidation, held response control disabling, focused mobile steps and real server/browser restart. Three captures were visually inspected.

Only safe actor projections leave the server; no raw journal export or source-model route exists. Operator projection omits private account, wallets, clock and history. Literal Host, same-origin action, per-run fixture token, actor/body binding, credentials rejection, strict fields/body size, CSP and static allowlisting reuse the admitted harness pattern. They do not establish production authentication. The mutable task source is pinned to its base Git blob in `EVIDENCE.json`, rather than assumed synchronized with future queue edits.

Actual wallets, independent exit, cryptographic factor verification, message recovery, production security, native devices/assistive technology and supplier selection remain unqualified. No Privy/Turnkey choice or new policy is made. No balances, transactions, economic targets or accepted journals are changed. Independent frozen-candidate review remains required.
