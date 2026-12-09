# EVM venue authority watcher (spec)

Status: **spec only.** No code, package, dependency, baseline value or fee value
changes with this document. It describes a venue-agnostic watcher that a later
item builds inside the EVM read package (B8), after the bark-recon → BLOOM
import.

- **Queue item:** `spec-evm-venue-authority-watch` (bark-recon, docs only).
- **Written:** 2026-12-09, against trunk `frontier/round3b-2026-12` at `97d64975`.
- **Companion spec:** `docs/venues/evm-read-adapters.md` (draft PR #60, branch
  `queue/spec-evm-venue-read-adapters-2026-12-09b`). Type names below are taken
  from that spec. If PR #60 changes them before it merges, this spec follows it.
- **Review:** CRITICAL spec (authority), two reviewers. Same-model review only.
  This is not an audit, and nothing here is cleared for real funds, mainnet
  sends, custody or trading.

## 1. Owner decisions this spec follows

Owner picks are cited by date and name. In `docs/`, the letter F followed by a
number is reserved for research-map findings, so the 8 Dec fee picks are
written as "fee pick 5". The Four.meme probe's finding IDs (FM1 to FM9) and its
pause triggers (P-1 to P-7) are cited as the probe report names them.

| Decision | What it means here |
| --- | --- |
| C1 (9 Dec morning picks) | Four.meme read-only coverage stays. Curve trading only with a pinned disclosure on every curve token (section 6.2), this pause-on-change watcher live, and the P8 net-receipt preview. First the probe passes CRITICAL review (fresh Opus plus Fable) and this spec is written. C1 settles option (a) of the probe's owner question Q-FM1, with the owner's own wording of the disclosure. |
| A8 (8 Dec evening) | On real mainnet-read data, a changed venue program pauses that venue and shows "unavailable: venue program changed" until a reviewed update. In tests and on test networks the change is counted and flagged. |
| 6 Dec #4 (N6) | Mainnet reads are public and read-only, keep the call identity, block, finality and observation time. A detected program change pauses that integration. |
| 6 Dec #2 | Upgrade keys and venue authorities are verified before integration. |
| P8 (9 Dec night) | Four.meme is read-only now. Trading needs the read-only authority probe and a net-receipt preview that pass CRITICAL review first. This spec does not open trading. |
| B1 (8 Dec evening) | Bark never uses a venue mode that takes custody of user funds. A venue whose admin can move pooled reserves is disclosed as such (section 6). |
| B5, B7, P9 | Existing venues only. Free, keyless data sources. No spend, no sign-ups. |
| B8 (8 Dec evening) | EVM code lives in one pinned, reviewed viem package after the import. It exports plain types; the money core never imports viem types. |
| Q8 (a) (7 Dec 23:15) | Mainnet reads need the explicit `BARK_MAINNET_READ` opt-in. Defaults are test networks. |
| Fee pick 5, fee picks all (8 Dec) | A fee the venue does not report is "unknown", never 0. No item changes a fee amount, rate or split without Charlie's sign-off. This spec changes none. |
| G1 (8 Dec) | A reviewed change is recorded as a disposition naming the merged PR, with Charlie's merge as sign-off, labelled "same-model review plus owner sign-off, not an outside audit". |
| 7 Dec 16:44 #2 | An outside security audit is required before mainnet or real funds. Nothing in this spec lifts that. |
| VISION principles | Missing evidence never implies safety. Authority and fee disclosures stay visible. Unknown, unavailable and observed stay separate states. |

Input: the queue report `res-fourmeme-authority-probe` (2026-12-09, kept under
`~/code/bark-queue/reports/2026-12-09/` on netcup), sections 1 to 6, plus the
Base and BNB venue dossiers of the same date. Every contract fact below comes
from those reports. Facts they mark unknown or unverified stay so here. The
probe itself still awaits its two CRITICAL reviews (P8); no value in it becomes
a baseline before both pass (section 5.2).

## 2. Scope

In scope:

1. What the watcher reads per venue contract, and how, keylessly, at a pinned
   finalized block (section 3).
2. When a change pauses a venue, flags it, or only triggers a re-read
   (section 4).
3. Baseline pinning, who approves a new baseline, staleness bounds and the
   exact user-facing states (section 5).
4. The pinned authority disclosure for Four.meme curve tokens (C1) and the
   template for the other venues (section 6).
5. TypeScript type sketches (section 7). They are illustrative and are not
   committed as code.
6. Acceptance tests for the implementing item (section 9).

Out of scope (each is its own item):

- Signing, transaction building, approvals and any send. The watcher has no
  wallet client.
- Event-log indexing of upgrade, ownership and role history (FM4). It needs a
  free, terms-clean log source (P9 research item `res-evm-free-log-sources`).
- Bytecode reading of the Four.meme implementations (FM3; research item
  `res-fourmeme-impl-bytecode`).
- The authority of quote assets (for example an upgradeable stablecoin proxy).
  Listed as an open point in section 10, never shown as "no admin".
- Fee values, Bark fee profiles and the revenue model.

### 2.1 How this meets the read adapters spec

The read adapters spec already compares, at every read session, each pinned
contract's runtime code and, for a proxy, its implementation slot and
implementation code (its section 3.3, `checkPins`). That check stays. The
watcher adds what a code comparison cannot see: who can change the code, the
configuration of the account that can, role holders and wiring between venue
contracts. Its output is one `VenueAuthorityStatus` per venue and chain
(section 7.4). The read adapter consumes it:

- While the status is not `observed`, every read adapter call that would feed a
  quote or a preview returns `unavailable` with reason `venue-paused` (the read
  adapters spec's closed reason set), and `previewReceipt` returns
  `executable: false` with the blocker `venue-paused`.
- Display reads (pool state, holdings, history) may still return, labelled with
  the venue status and its observation time.

## 3. What is watched

### 3.1 Reading rules (all items)

- **Keyless, read-only JSON-RPC only:** `eth_getStorageAt`, `eth_getCode`,
  `eth_call`, `eth_getBlockByNumber`, `eth_chainId`. JSON-RPC batching is
  allowed. An on-chain aggregator such as Multicall3 is used only if it is
  itself a pinned contract with its own code-hash watch item. No API keys, no
  paid providers, no sign-ups (B7).
- **One block per sweep, pinned by hash.** A sweep asks for the `finalized`
  block, records number, hash and timestamp (`BlockRef`), then pins every call
  of that sweep to that block with the EIP-1898 block object `{ blockHash }`.
  All values of one sweep therefore come from the same block.
- **No silent fallback to `latest`.** BSC's official endpoint sometimes refuses
  state at the `finalized` tag (`missing trie node`) while reads by number or
  hash work (FM7). The watcher retries by hash, then by number, with backoff.
  If it still fails, the sweep is incomplete (section 5.4). A `latest` read is
  allowed only in the early-warning sweep (section 4.3), which can pause but
  never clear a pause or confirm a baseline.
- **Chain check.** `eth_chainId` is compared with the expected CAIP-2 chain
  before the first sweep and on every reconnect. A mismatch is `unavailable`
  with reason `chain-mismatch` (read adapters spec section 3.1).
- **Mainnet opt-in.** Mainnet chain IDs (`eip155:56`, `eip155:8453`) are swept
  only with `BARK_MAINNET_READ` set (Q8 (a)). Without it, the status for those
  chains is `unavailable` with reason `mainnet-read-not-enabled`.
- **Code hashes are keccak256** of the `eth_getCode` bytes (the value
  `EXTCODEHASH` would give for a contract). The probe recorded sha256 only;
  baselines need keccak256 values read again at a finalized block.
- **Every read is recorded** as a `CallRecord` (contract, role, selector or
  slot, a digest of the call data, outcome) with the sweep's `BlockRef`, the
  local `observedAt` and the endpoint host. No full RPC URL with a query string
  is logged.

### 3.2 Watch surfaces

Each venue's baseline (section 5) lists watch items. An item is one value read
from one contract. The kinds below cover every venue in the read adapters spec.

| Surface | How it is read | Compared as |
| --- | --- | --- |
| EIP-1967 implementation slot | `eth_getStorageAt(proxy, 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc)` | 32-byte word, exact |
| EIP-1967 admin slot | `eth_getStorageAt(proxy, 0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103)` | 32-byte word, exact (zero for UUPS proxies) |
| EIP-1967 beacon slot | `eth_getStorageAt(proxy, 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50)` | 32-byte word, exact (zero unless a beacon proxy) |
| Beacon target | `eth_call(beacon, implementation())`, only when the beacon slot is non-zero in the baseline | address, exact |
| Runtime code hash | keccak256 of `eth_getCode` at the proxy, at the address in its implementation slot, and at the beacon target if any | 32 bytes, exact |
| Venue-declared storage slots | `eth_getStorageAt` at slots the baseline names (for example an initializer slot), each with its reason | 32-byte word, exact |
| Ownable owner | `eth_call(owner())` | address, exact |
| Pending owner (two-step transfer) | `eth_call(pendingOwner())`, only where the verified ABI has it | address; a non-zero value is a flag |
| Safe singleton | `eth_getStorageAt(safe, 0x0)` (the `masterCopy` slot) | address, exact |
| Safe version | `eth_call(VERSION())` | string, exact |
| Safe threshold | `eth_call(getThreshold())` | integer, exact |
| Safe owner set | `eth_call(getOwners())`, lowercased, sorted, then keccak256 of the concatenation | list and set digest, exact |
| Safe modules | `eth_call(getModulesPaginated(0x1, 20))`, repeated from the returned `next` until it is the sentinel `0x1` | list, exact (an empty list is the usual baseline) |
| Safe guard | `eth_getStorageAt(safe, 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8)` | 32-byte word, exact |
| Safe fallback handler | `eth_getStorageAt(safe, 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5)` | 32-byte word, exact |
| Safe nonce | `eth_call(nonce())` | integer; any increase triggers an immediate full re-sweep, not a pause by itself |
| Safe signer accounts | `eth_getCode` of each owner in the owner set | code hash; a change (for example a new EIP-7702 delegation `0xef0100…`) is a flag |
| Nested Safe | When a Safe owner is itself a Safe, its threshold, owner set, modules and guard, one level deep | as for the Safe, but as flags |
| Timelock | When the owner is a timelock: its minimum delay and its proposer, executor, canceller and admin roles | delay exact; a lower delay pauses |
| Access-control roles | `hasRole(role, account)` for every holder in the baseline; `getRoleAdmin(role)`; `getRoleMemberCount` and `getRoleMember` only when the contract is enumerable | per holder and admin, exact |
| Wiring getters | `eth_call` of venue-declared getters that name other contracts (manager, factory, router, fee controller, wrapped native token) | address, exact |
| Halt and pause getters | `eth_call` of venue-declared getters such as `paused()` or a trading-halt flag | value, exact |
| Disclosed parameters | Fee rate, fee recipient, signer and similar getters named in the baseline | value; a change is a flag and a re-disclosure, never a silent update |

Slot constants: the three EIP-1967 slots are
`keccak256("eip1967.proxy.<name>") - 1` for `implementation`, `admin` and
`beacon`. The two Safe slots are `keccak256("guard_manager.guard.address")` and
`keccak256("fallback_manager.handler.address")`. The implementing item
recomputes all five in a test (section 9, test 20) instead of trusting this
table.

Contracts that use another upgrade pattern are watched only after a review
names the slots that hold their logic address. A watch item list that cannot
name them leaves the venue `unknown`, never `observed`. A minimal clone (EIP-1167)
carries its target inside its code, so its code-hash item covers it.

Selectors of venue-specific getters are pinned from verified ABIs where they
exist. Where a name comes only from a public signature database (all Four.meme
implementation getters, FM3), the baseline marks it "signature-database match,
not verified source", and the disclosure never cites the name as verified.

### 3.3 What the watcher cannot see

These gaps stay visible as `unknown` coverage items (section 7.2), never as a
pass:

- **Non-enumerable roles.** Without event logs, the watcher can only check the
  holders it already knows. A new holder of a non-enumerable role is invisible
  until a log source exists (FM4).
- **Signatures collected off chain.** A Safe transaction that has enough
  signatures can execute in the next block. The watcher sees the result, never
  the intent. "No delay" in the disclosure states exactly that.
- **Changes between a sweep and a transaction's inclusion.** A no-delay upgrade
  can land after a quote and before inclusion. The quote-time check
  (section 4.4) narrows this window but cannot close it. The disclosure says so
  (section 6.1).
- **Implementation semantics.** A code hash proves the code is unchanged, not
  what it does. Closed implementations (Four.meme, FM3) stay labelled
  "unverified source".

## 4. Change classes and the pause rule

### 4.1 Classes

Each watch item carries one class, fixed in the baseline:

| Class | Effect |
| --- | --- |
| `pause` | A mismatch at a finalized block pauses the venue on that chain. The pause **latches**: it clears only through a merged baseline PR (section 5.2), even if the value later returns to the baseline. Text: "unavailable: venue program changed" (A8). |
| `halt` | A halt or pause flag set by the venue. The venue is `unavailable` with reason `venue-halted` for as long as the flag is set. It clears when a finalized sweep shows the flag cleared and every `pause` item matching; no PR is needed, because no authority or code changed. |
| `flag` | The status stays `observed`. The change is shown next to the disclosure with its block and time, counted, and queued for review. A changed fee rate or recipient re-renders the fee disclosure (read adapters spec section 7). |
| `resweep` | Starts a full sweep at the next finalized block. No user-visible effect by itself. |

Rules:

- **Any change of a `pause` item pauses, in either direction.** A higher Safe
  threshold, a removed module or a longer timelock delay also pause. The
  watcher does not judge whether a change is an improvement; the baseline PR
  does.
- A `pause` item whose read fails is not a mismatch. It makes the sweep
  incomplete (section 5.4). A `pause` item that returns a value that does not
  decode (wrong length, a revert where the baseline had a value) is a mismatch.
- On a test network (`eip155:97`, `eip155:84532`) a `pause` mismatch is
  flagged and counted with `pinDrift`, and the venue is not paused (A8).

### 4.2 Default classes by surface

| Surface | Class |
| --- | --- |
| Implementation, admin and beacon slots; beacon target | pause |
| Code hash at proxy, implementation or beacon target | pause |
| Owner; timelock minimum delay and timelock roles | pause |
| Owner Safe singleton, version, threshold, owner set, modules, guard, fallback handler | pause |
| Role admin of a role that can move funds, upgrade, or grant such roles; known holder of such a role losing or gaining it | pause |
| Wiring getters (manager, factory, router, fee controller, wrapped native token) | pause |
| Halt flags of the whole venue | halt |
| Pending owner set; signer account code change; nested Safe change | flag |
| Fee rate, fee recipient, referral settings, off-chain signer, launch-only switches | flag |
| Safe nonce; template or token counters | resweep |

A baseline may raise an item's class (flag to pause) with its reason. Lowering
a class below the default needs the same reviewed PR as a baseline change and
a written reason.

### 4.3 Early-warning sweep

On Base, `finalized` trails the head by about 20 minutes (read adapters spec
section 5.1). An upgrade could be live for that long before a finalized sweep
sees it. The watcher therefore also runs an early-warning sweep of the `pause`
and `halt` items only, at `safe` on Base and `latest` on BSC.

- A mismatch there pauses at once (fail closed), with the same user text, and
  records the unfinalized `BlockRef`.
- That pause is **provisional**. If a finalized sweep at a block at or past the
  recorded block matches the baseline (the change was reorged out), the
  provisional pause clears without a PR. If the finalized sweep confirms the
  change, the pause latches as in section 4.1.
- An early-warning read never clears a latched pause, never makes a status
  `observed` on its own, and never feeds a baseline.

### 4.4 Quote-time check

Any later trade path re-reads the `pause` and `halt` items of the venue at the
quote's own block (the block the read adapter pinned for the quote) before it
shows a preview. A mismatch there pauses the venue exactly as a sweep would.
A preview is never shown as executable from a sweep result alone, however
fresh.

### 4.5 Scope of a pause

A pause applies to one venue on one chain. Four.meme's pause stops quotes,
routing and executable previews for Four.meme curve tokens. Tokens that have
already graduated trade on their PancakeSwap v2 pair under that venue's own
status (probe section 4). A pause on a shared dependency (for example a pinned
Permit2 or a wrapped native token, if a baseline lists them) pauses every
venue whose baseline lists that dependency.

## 5. Baselines, staleness and user-facing states

### 5.1 What a baseline is

A baseline is a reviewed, committed record of the expected value of every
watch item of one venue on one chain, read at one finalized block. It lives in
reviewed source next to the watcher (BLOOM, after the import). Its canonical
JSON form has a digest, and every sweep records the digest of the baseline it
compared against.

A baseline holds, for every item: the contract and its role, the read, the
expected value, the class, and the reason (the probe trigger, for example P-1).
It also holds the coverage gaps (section 3.3), the staleness bounds
(section 5.3), the pinned disclosure (section 6) and its provenance (source
report, block, observation time, the PR that admitted it).

### 5.2 Who approves a baseline

- **Only a reviewed, merged PR changes a baseline.** The watcher never writes,
  proposes as active, or "accepts" a baseline at runtime. There is no admin
  endpoint, CLI command, environment variable or config file that overrides
  one. The loader accepts only the committed baseline file and refuses one
  whose digest does not match the digest committed next to it.
- **Review tier:** CRITICAL, two reviewers from different Claude models, and
  Charlie's merge is the sign-off. The disposition is recorded as "same-model
  review plus owner sign-off, not an outside audit" (G1).
- **Contents of a baseline PR:** the new values with their finalized
  `BlockRef`; what changed and when it was first observed; who executed the
  change if the chain shows it (for example the Safe transaction), else
  "unknown"; whether the new implementation is source-verified (if not, it is
  labelled "unverified" and the venue's trading gate under P8 stays closed);
  the updated disclosure text if the authority changed; and an independent
  re-read of every changed item at a newer finalized block by a reviewer.
- **The first Four.meme baseline** comes from the probe's values only after
  both CRITICAL reviews of the probe pass (P8), with keccak256 code hashes read
  again at a new finalized block.
- **Clearing a latched pause** needs a merged baseline PR (which may re-confirm
  the old values after review) and then one complete finalized sweep that
  matches the new baseline digest.
- A baseline for a test network may be generated by a script, but it is still
  committed through a reviewed PR and is never loaded for a mainnet chain.

### 5.3 Staleness bounds

The bounds are fields of the baseline, so changing them also needs a reviewed
PR. Proposed defaults, to be confirmed by the implementing item's review:

| Bound | BSC (`eip155:56`) | Base (`eip155:8453`) | Meaning |
| --- | --- | --- | --- |
| `sweepIntervalSeconds` | 60 | 60 | Target time between finalized sweeps, with jitter. About 45 calls per Four.meme sweep, well under the public BSC limit the probe cites. |
| `earlyWarningIntervalSeconds` | 15 | 15 | Early-warning sweep of `pause` and `halt` items. |
| `maxSweepAgeSeconds` | 900 | 900 | Wall-clock age of the last complete finalized sweep (the probe's 15-minute proposal, P-7). |
| `maxFinalizedLagSeconds` | 120 | 2700 | Age of the finalized block's timestamp versus the local clock. Larger means finality has stalled or the endpoint is behind. |

When either age bound is exceeded, the status is `unavailable` with reason
`authority-check-stale` or `finality-stalled`. These do not latch: the next
complete finalized sweep that matches the baseline returns the venue to
`observed`. A trade path additionally needs the quote-time check
(section 4.4), whatever the sweep age.

### 5.4 Incomplete sweeps

- A sweep is complete only when every watch item of the baseline returned a
  value at the same block.
- An incomplete sweep never produces `observed`. If an earlier complete sweep
  is within `maxSweepAgeSeconds`, the status stays as it was, and the failed
  items are counted. Otherwise the status becomes `unavailable`
  (`authority-check-stale`).
- An incomplete sweep in which some `pause` item already mismatches pauses at
  once. A mismatch is evidence enough; the missing items do not excuse it.
- A venue that has never had a complete sweep since start is `unknown`
  (`not-yet-checked`). A latched pause is persisted and survives a restart.

### 5.5 User-facing states

Exactly three states, from the shared `Evidence` vocabulary. The words
"safe", "secure", "trusted", "audited", "verified" and "protected" never
appear in watcher user text (section 9, test 14).

| State | Reason | User text (exact) | Effect |
| --- | --- | --- | --- |
| `observed` | none | "Venue authority checked at block {block} on {chain}, {age} ago. It matches Bark's reviewed record of {baselineDate}." followed by the venue disclosure (section 6) and any flags | Reads and display. Later trade paths may proceed only when every other gate also allows it (P8, outside audit). |
| `unknown` | `not-yet-checked` | "Venue authority: not checked yet." | Display reads with the label. No quotes, no routing, no executable preview. |
| `unknown` | `no-baseline` | "Venue authority: not reviewed yet." | As above. Every venue without a merged baseline is here. |
| `unavailable` | `venue-program-changed` | "unavailable: venue program changed" | Paused (latched). No quotes, no routing, no executable preview. Holdings and history stay visible with the last observation and its time. |
| `unavailable` | `venue-halted` | "unavailable: the venue has halted trading" | As above, but clears when the venue clears the halt (section 4.1). |
| `unavailable` | `authority-check-stale` | "unavailable: venue authority check is out of date" | As above; clears on the next matching complete sweep. |
| `unavailable` | `finality-stalled` | "unavailable: the network has not finalized recent blocks" | As above. |
| `unavailable` | `chain-mismatch`, `mainnet-read-not-enabled`, `rpc-error` | "unavailable: venue authority cannot be checked" | As above. |

`{age}` is measured from the block timestamp, not from the local clock (read
adapters spec section 5.1). Localised strings come from `packages/i18n` in the
implementing item; the English strings above are the reference.

## 6. Authority disclosure

### 6.1 Template

Every venue with a baseline has a pinned disclosure, shown on every token page
of that venue and in every pre-trade review, before consent (VISION). It has
these lines, in order:

1. **Authority line.** `Venue admin: {who} can {powers}{delayClause}`
   - `{who}` names the controller by kind and threshold ("a 3-of-7 multisig",
     "a single account", "Uniswap governance"). An unread holder is "an
     unidentified account (not checked yet)".
   - `{powers}` lists what the controller can do that touches the user's
     position: upgrade, withdraw pooled reserves, change fees, halt trading.
   - `{delayClause}` is ", with no delay", ", after a delay of {n} hours", or
     "; whether there is a delay is unknown".
2. **Operator line,** when a second authority tier exists. Example:
   "Venue operators can halt trading in this token."
3. **Coverage line,** for each `unknown` coverage gap that bears on the
   authority. Example: "Other accounts may hold operator powers. Bark cannot
   list them yet."
4. **Watch line.** "Checked at block {block} on {chain}, {age} ago. If the
   venue's code or admin changes, Bark pauses this venue until the change is
   reviewed."
5. **Timing line,** for any venue whose authority line contains "with no delay"
   or "whether there is a delay is unknown". "A change can take effect before
   your transaction is included."

Rules:

- The authority, operator and coverage lines are **literal text pinned in the
  baseline** (their digest is part of the baseline digest). They are not filled
  from live values. A change to the facts they describe is a `pause` or `flag`
  item, so the text cannot silently drift from the chain: a pause hides the
  text with the paused state, and a new text comes with the next baseline PR.
- Only `{block}`, `{chain}` and `{age}` in the watch line are filled at render
  time. A missing value means no disclosure is rendered, and the venue is
  shown `unavailable` (`authority-check-stale`) rather than with a default
  text.
- The disclosure states facts about the venue. It never rates risk, and it
  never says a venue is safe or unsafe.

### 6.2 Four.meme curve tokens (BNB, pinned by C1)

Authority line, verbatim from C1 (9 Dec morning picks). It replaces the
probe's earlier Q-FM1 wording, which C1 reworded:

> Venue admin: a 3-of-7 multisig can upgrade this contract and withdraw the BNB in the curve, with no delay

Companion lines (proposed wording; pinned when the first Four.meme baseline PR
merges):

- Operator line: "Venue operators can halt trading in this token and change
  the launch fee." (FM5; the probe simulated `suspendTrading` and
  `setLaunchFee` behind the operator role.)
- Coverage line: "Other accounts may hold operator powers. Bark cannot list
  them yet." (Roles are not enumerable and logs are not free, FM4.)
- Watch line and timing line as in section 6.1.

The authority line describes the owner Safe `0x161dd0cf…5b71` as the probe
read it: owner of TokenManager V1, TokenManager2, Helper3 and the
TRADING_FEES proxy; threshold 3 of 7 owners; no module, no guard, no timelock.
If any of those facts changes, the venue pauses (section 4.2) and the text is
re-reviewed with the new baseline. The text applies to curve tokens only.
A graduated token shows the PancakeSwap v2 disclosure.

### 6.3 Other venues (drafts, not pinned)

Each draft becomes pinned only after a read-only authority probe of that venue
passes review and its baseline PR merges (6 Dec #2). The facts come from the
2026-12-09 dossiers; holders marked unverified there stay unidentified.

| Venue | Draft authority line | Other lines | Holder status |
| --- | --- | --- | --- |
| Clanker v5 (Base, BNB) | "Venue admin: the Clanker factory owner can pause new launches and change terms for new launches. Existing pool terms are fixed." | Operator line: "The factory owner or the creator admin can withdraw this token's dividend assets in an emergency." (dossier D10) | Factory owner: unidentified. Contracts not upgradeable per the venue's docs; to confirm by probe (code hash and proxy slots). |
| Uniswap v4 (Base, BNB) | "Venue admin: Uniswap governance can change this pool's protocol fee, up to 0.1%, at any time. The pool contract cannot be upgraded." | Coverage line when a pool has an unpinned hook: "This pool uses hook code Bark has not reviewed." | Protocol fee controller holder: unverified (Base dossier). |
| PancakeSwap v2 (BNB) | "Venue admin: the factory's fee setter, an unidentified account (not checked yet), can switch the protocol share of the 0.25% swap fee on or off and choose who receives it. The swap fee itself is fixed." | none | `feeToSetter` holder: unverified (BNB dossier). Router upgradeability not checked. |
| PancakeSwap Infinity (BNB) | "Venue admin: the protocol fee controller owner, an unidentified account (not checked yet), can change this pool's protocol fee, up to 0.4%, at any time. The core contracts cannot be upgraded." | Coverage line for unpinned hooks, as for Uniswap v4 | Controller owner `0x75a9…8e` read as a config value; whether it is a multisig or timelock is unverified. |
| Aerodrome Slipstream (Base) | "Venue admin: the swap fee manager, an unidentified account (not checked yet), can change this pool's fee at any time, up to a 3% base fee with a 5% cap." | none | `swapFeeManager` holder: unverified (DV-07). |

The fee figures in these drafts are the venues' documented limits, quoted for
disclosure. They change no Bark fee and no fee code.

## 7. Interfaces (type sketches)

Types taken from the read adapters spec: `Caip2Evm`, `Hex`, `EvmAddress`,
`EvmVenueId`, `ContractPin`, `BlockRef`, `FinalityLabel`, `CallRecord`,
`Observation<T>`, `BlockSelector`. `Evidence<T>` is the existing three-state
type in `packages/project/src/types.ts`. Like the read package, the watcher
exports plain types (`bigint`, strings, the types below), never viem types.

### 7.1 Watch items

```ts
type ChangeClass = "pause" | "halt" | "flag" | "resweep";

type WatchRead =
  | { readonly kind: "storage"; readonly slot: Hex }
  | { readonly kind: "code-hash"; readonly at: "self" | { readonly addressFromItem: string } }
  | { readonly kind: "call"; readonly selector: Hex; readonly args: Hex; readonly returns: AbiReturn }
  | { readonly kind: "safe-owners" }                       // sorted set digest plus the list
  | { readonly kind: "safe-modules"; readonly pageSize: number }
  | { readonly kind: "has-role"; readonly role: Hex; readonly account: EvmAddress }
  | { readonly kind: "role-admin"; readonly role: Hex };

type AbiReturn = "address" | "bool" | "uint256" | "bytes32" | "string" | "address[]";

interface WatchItem {
  readonly id: string;                 // stable, e.g. "fourmeme/bsc/tm2/eip1967-implementation"
  readonly contract: EvmAddress;
  readonly role: string;               // "token-manager-2", "owner-safe", "helper3", ...
  readonly read: WatchRead;
  readonly expected: Hex;              // canonical encoding of the baseline value (32-byte word, keccak256 for sets and code)
  readonly class: ChangeClass;
  readonly reason: string;             // e.g. "P-1: UUPS upgrade takes effect at once"
  readonly nameSource: "verified-abi" | "signature-database" | "standard"; // FM3 labelling
}
```

`addressFromItem` makes the implementation code-hash item read the code at the
address that the implementation-slot item returned in the same sweep. If that
address differs from the baseline, both items mismatch.

### 7.2 Baseline

```ts
interface CoverageGap {
  readonly id: string;                 // e.g. "fourmeme/bsc/tm2/operator-set"
  readonly what: string;               // "ROLE_OPERATOR holders beyond the known ones"
  readonly status: "unknown";
  readonly closesWith: string;         // the item or source that would close it, e.g. a free log source (FM4)
}

interface StalenessBounds {
  readonly sweepIntervalSeconds: number;
  readonly earlyWarningIntervalSeconds: number;
  readonly maxSweepAgeSeconds: number;
  readonly maxFinalizedLagSeconds: number;
}

interface PinnedDisclosure {
  readonly authorityLine: string;      // literal; Four.meme: the C1 text
  readonly operatorLines: readonly string[];
  readonly coverageLines: readonly string[];
  readonly timingLine: boolean;        // section 6.1 line 5
}

interface AuthorityBaseline {
  readonly schema: 1;
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly readAt: BlockRef;           // finalized block the expected values were read at
  readonly sourceReport: string;       // e.g. "res-fourmeme-authority-probe (2026-12-09), reviewed by ..."
  readonly admittedBy: string;         // the merged PR, filled in by that PR
  readonly items: readonly WatchItem[];
  readonly coverageGaps: readonly CoverageGap[];
  readonly bounds: StalenessBounds;
  readonly disclosure: PinnedDisclosure;
}

// Committed next to the baseline file; the loader refuses a mismatch.
interface BaselineDigestPin {
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly digest: Hex;                // keccak256 of the canonical JSON of the AuthorityBaseline
}
```

### 7.3 Sweeps

```ts
type SweepKind = "finalized" | "early-warning" | "quote-time";

interface WatchResult {
  readonly itemId: string;
  readonly actual: Evidence<Hex>;      // unavailable with a reason when the read failed
  readonly matches: boolean | null;    // null when the read failed
  readonly call: CallRecord;
}

interface AuthoritySweep {
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly kind: SweepKind;
  readonly block: BlockRef | null;     // null only when no block could be pinned
  readonly baselineDigest: Hex;
  readonly results: readonly WatchResult[];
  readonly complete: boolean;          // every item returned a value at `block`
  readonly observedAt: string;         // local wall clock, ISO-8601 UTC
  readonly endpoint: string;           // host only
}
```

### 7.4 Status

```ts
type AuthorityUnavailableReason =
  | "venue-program-changed"            // A8 text; latched
  | "venue-halted"
  | "authority-check-stale"
  | "finality-stalled"
  | "chain-mismatch"
  | "mainnet-read-not-enabled"
  | "rpc-error";

interface ItemChange {
  readonly itemId: string;
  readonly expected: Hex;
  readonly actual: Hex;
  readonly firstSeen: BlockRef;
  readonly finality: "provisional" | "confirmed"; // early warning vs finalized
}

interface AuthorityFlag {
  readonly itemId: string;
  readonly expected: Hex;
  readonly actual: Hex;
  readonly firstSeen: BlockRef;
}

interface RenderedDisclosure {
  readonly lines: readonly string[];   // section 6.1 order
  readonly baselineDigest: Hex;
}

type VenueAuthorityStatus =
  | {
      readonly state: "observed";
      readonly venue: EvmVenueId;
      readonly chain: Caip2Evm;
      readonly block: BlockRef;        // last complete finalized sweep
      readonly baselineDigest: Hex;
      readonly flags: readonly AuthorityFlag[];
      readonly coverageGaps: readonly CoverageGap[];
      readonly disclosure: RenderedDisclosure;
    }
  | {
      readonly state: "unknown";
      readonly venue: EvmVenueId;
      readonly chain: Caip2Evm;
      readonly reason: "not-yet-checked" | "no-baseline";
    }
  | {
      readonly state: "unavailable";
      readonly venue: EvmVenueId;
      readonly chain: Caip2Evm;
      readonly reason: AuthorityUnavailableReason;
      readonly latched: boolean;       // true only for venue-program-changed confirmed at a finalized block
      readonly changes: readonly ItemChange[];
      readonly lastObserved: BlockRef | null;
      readonly userText: string;       // exactly the section 5.5 text for `reason`
    };
```

### 7.5 Watcher

```ts
interface EvmAuthorityWatcher {
  /** Runs one sweep of the committed baseline. Never writes a baseline. */
  sweep(venue: EvmVenueId, chain: Caip2Evm, kind: SweepKind, at: BlockSelector): Promise<AuthoritySweep>;

  /** Current status from the stored sweeps and the latch; pure over its inputs and `nowMs`. */
  status(venue: EvmVenueId, chain: Caip2Evm, nowMs: bigint): VenueAuthorityStatus;

  /** Section 4.4: pause and halt items at the quote's own block. */
  checkAtQuote(venue: EvmVenueId, chain: Caip2Evm, quoteBlock: BlockRef): Promise<VenueAuthorityStatus>;
}
```

There is deliberately no `acceptBaseline`, `clearPause` or `override` method.

## 8. Initial watch lists

### 8.1 Four.meme (BNB `eip155:56`)

From the probe's sections 3 and 4. Values are not repeated here; they enter
only through the first baseline PR (section 5.2). Contracts: TokenManager V1
`0xEC4549ca…bFbC`, TokenManager2 `0x5c952063…762b`, Helper3 `0xF251F83e…6034`,
TRADING_FEES `0x293ef544…a310`, owner Safe `0x161dd0cf…5b71`, factory
`0x8d369b8c…2953`.

| Items | Class | Probe trigger |
| --- | --- | --- |
| For TM1, TM2, Helper3 and TRADING_FEES: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | P-1, P-2, P-3 |
| Initializer slot 0 of each proxy and of each implementation (proxies 1, implementations `0xff` in the probe) | pause | P-2 (re-initialisation) |
| Owner Safe: singleton, `VERSION()`, threshold, owner set, modules, guard, fallback handler | pause | P-4 |
| Helper3 `TM`, `TM2`, `PANCAKE_FACTORY`, `PANCAKE_V3_FACTORY`, `WETH`; TM2 `WETH`, `TRADING_FEES`, `_tokenCreator` | pause | P-5 |
| Role admin of `ROLE_DEPLOYER` and `ROLE_OPERATOR` on TM2; `hasRole(ROLE_DEPLOYER, factory)` and `hasRole(ROLE_OPERATOR, factory)` | pause | FM5 (who can grant operators) |
| TM2 `_tradingHalt` | halt | P-6 |
| TM2 `_feeRecipient`, `_tradingFeeRate`, `_referralRewardKeeper`, `_referralRewardRate`, `signer()` | flag | probe section 4 re-disclose list, FM6 |
| Factory `owner()`; code of each Safe signer (EIP-7702 delegations); fee-recipient Safe threshold and owner set | flag | FM5 |
| Owner Safe `nonce()`; TM2 `_templateCount` | resweep | activity |

Coverage gaps: other holders of `ROLE_OPERATOR` and `ROLE_DEPLOYER`; upgrade
and ownership history; implementation source (FM3, FM4).

Per token, at quote time (not part of the sweep): `getTokenInfo` must name a
pinned manager (read adapters spec section 6.4), and the token's code hash must
equal the one first recorded for it. A change makes that token `unavailable`
with reason `venue-program-changed`.

### 8.2 Other venues (skeletons)

Each needs a read-only authority probe before its baseline. The skeleton below
says what that probe must read.

| Venue | Contracts | Pause items to read | Flags |
| --- | --- | --- | --- |
| Clanker v5 | factory, hook, FeeEscrow (per chain) | proxy slots and code hash of each (expected: no proxy); factory `owner()` | `pendingOwner()`, launch-creation switch, creator-admin appointments |
| Uniswap v4 | PoolManager, StateView, V4Quoter, Permit2; each pinned hook | code hash of each; PoolManager `owner()` and protocol fee controller getter (names pinned from the verified ABI); hook proxy slots and code hash | protocol fee controller's own owner |
| PancakeSwap v2 | factory, router | code hash of each; factory `feeToSetter()` | factory `feeTo()` |
| PancakeSwap Infinity | Vault, CL and Bin pool managers, quoters, Universal Router, PancakeSwap Permit2 | code hash of each; owner and protocol fee controller of each manager (names pinned from the GPL source as ABI reference, P7) | controller owner's account kind (multisig, timelock or single account) |
| Aerodrome Slipstream | pool factory, dynamic fee module, quoters | code hash of each; `swapFeeManager` holder getter; fee module pointer | fee module parameters |

## 9. Acceptance tests for the implementing item

Each test below is its own case in the implementing item. Chain data comes
from recorded fixtures of public read-only calls (with chain, block hash,
finality and observation time, 6 Dec #4), from a stub JSON-RPC server, from
`eth_call` state overrides, or from a local fork of public state. No test sends
a transaction to any public network.

1. **Simulated upgrade.** At block N the TM2 implementation slot holds the
   baseline address. At block N+1 the stub returns a different address (or a
   state override sets it). The finalized sweep at N+1 yields `unavailable`,
   `venue-program-changed`, `latched: true`, `userText` exactly
   "unavailable: venue program changed", and an `ItemChange` for the slot and
   for the implementation code hash. While paused, the read adapter refuses
   quotes with `venue-paused`, and `previewReceipt` returns
   `executable: false` with blocker `venue-paused`.
2. **Latch.** After test 1, the stub returns the baseline address again at
   N+2. The status stays latched. Loading a new committed baseline with its
   matching digest pin, followed by a complete matching finalized sweep,
   returns `observed`. The new baseline alone, without that sweep, does not.
3. **Safe threshold change.** The owner Safe's `getThreshold()` goes from 3 to
   2: pause and latch. A separate case raises it from 3 to 4: also pause and
   latch (no "improvement" exemption).
4. **Safe owner swap.** One owner replaced, threshold and count unchanged: the
   owner-set digest differs, so the venue pauses.
5. **Safe module, guard, fallback handler and singleton.** Each of: a module
   enabled, a guard set, the fallback handler changed, the singleton changed,
   pauses the venue. Module pagination follows `next` until the sentinel; a
   module on the second page is found.
6. **Code hash at an unchanged address.** The implementation slot is unchanged
   but `eth_getCode` at the implementation returns different bytes: pause.
7. **Admin or beacon slot set.** A zero admin or beacon slot becomes non-zero:
   pause.
8. **Owner change and pending owner.** `owner()` changes: pause. Only
   `pendingOwner()` becomes non-zero: status stays `observed` with a flag.
9. **Wiring.** Helper3 `TM2()` returns another address: pause.
10. **Flags.** `_tradingFeeRate` or `_feeRecipient` changes, or a Safe signer
    gains an EIP-7702 delegation: status stays `observed`, an `AuthorityFlag`
    is listed with its block, and the fee disclosure is re-rendered from the
    new read. No fee value is defaulted (fee pick 5).
11. **Halt.** `_tradingHalt` becomes non-zero: `unavailable`, `venue-halted`,
    not latched. When it returns to 0 and every pause item matches, the status
    returns to `observed` without a baseline change.
12. **Staleness and finality lag.** No complete finalized sweep for longer
    than `maxSweepAgeSeconds`: `authority-check-stale`. A finalized block older
    than `maxFinalizedLagSeconds`: `finality-stalled`. Neither latches; a
    matching complete sweep restores `observed`.
13. **No silent `latest`.** The stub answers `missing trie node` at the
    `finalized` tag. The watcher retries by hash and by number and never issues
    a `latest` read in a finalized sweep (asserted on the recorded calls). If
    all retries fail, the sweep is incomplete and never yields `observed`.
14. **Wording.** Every user string the watcher can produce matches section 5.5
    exactly, and none contains (case-insensitive, as a word) "safe", "secure",
    "trusted", "audited", "verified" or "protected".
15. **Four.meme disclosure.** For a Four.meme curve token, the rendered
    authority line equals the C1 text byte for byte. With `{age}` missing, no
    disclosure is rendered and the status is `unavailable`
    (`authority-check-stale`), never a default text. A graduated token shows
    the PancakeSwap v2 status and disclosure instead.
16. **Early warning.** A pause item mismatches at the early-warning tag at
    block M: provisional pause at once. (a) The finalized sweep at a block at or
    past M matches the baseline: the provisional pause clears without a
    baseline change. (b) It confirms the mismatch: the pause latches.
17. **Quote-time check.** The last finalized sweep is fresh and matching, but
    at the quote's block the implementation slot differs: the quote is refused
    and the venue pauses.
18. **Baseline immutability.** A baseline file whose digest does not match its
    committed digest pin is refused and the venue is `unknown`
    (`no-baseline`). No exported function writes or activates a baseline; an
    environment variable or config value cannot change one (checked by a
    forbidden-API list and by a test that sets candidate variables).
19. **Test networks and mainnet opt-in.** On `eip155:97` and `eip155:84532` a
    pause mismatch is counted and flagged with `pinDrift`, and the venue is not
    paused (A8). On `eip155:56` and `eip155:8453` without `BARK_MAINNET_READ`,
    no request is sent and the status is `unavailable`
    (`mainnet-read-not-enabled`).
20. **Slot constants.** The five slot constants of section 3.2 are recomputed
    from their defining strings in the test and compared with the values the
    watcher uses.
21. **Incomplete but mismatching.** A sweep in which one pause item fails to
    read and another mismatches pauses the venue.
22. **Coverage gaps shown.** A Four.meme `observed` status lists the operator
    coverage gap, and its disclosure includes the coverage line.
23. **No wallet code.** The watcher module imports no wallet client and no
    signing or sending function (same forbidden-import list as the read
    package).

## 10. Dependencies and open points

| Item | Needed for | Status |
| --- | --- | --- |
| Read adapters spec (draft PR #60) | Shared types, `checkPins`, `venue-paused` reason | Draft PR, not merged. |
| Two CRITICAL reviews of the Four.meme probe (`rev-fourmeme-authority-probe`, `rev-fable-fourmeme-authority-probe`) | The first Four.meme baseline (P8) | Queued. |
| `res-fourmeme-impl-bytecode` | Confirming the upgrade guard, `withdrawEth` and role-granting paths (FM3) | Queued research item. |
| `res-evm-free-log-sources` (P9) | Upgrade, ownership and role history; non-enumerable role holders (FM4) | Queued research item. Until it lands, those stay coverage gaps. |
| Authority probes for Clanker v5, Uniswap v4, PancakeSwap v2 and Infinity, Aerodrome | Their baselines and pinned disclosures (section 6.3) | Not queued. |
| Quote-asset authority (upgradeable stablecoins, wrapped native tokens) | Whether a quote asset's admin is disclosed | Open. Not shown as "no admin" in the meantime. |
| Inventory changes in the implementing item | `BARK_MAINNET_READ` in `docs/env.md`; the persisted latch in the privacy and attack-surface maps | For the implementing item. |
| Outside audit (7 Dec 16:44 #2) | Any mainnet trading or real funds | Unchanged. This spec opens no trading. |

## Appendix. Findings addressed by this spec

These are design dispositions only. Nothing is implemented, so no finding is
closed by this document.

| Finding | Source | Where addressed |
| --- | --- | --- |
| FM1 (3-of-7 Safe can withdraw curve reserves, no delay) | Four.meme probe | Section 6.2 (pinned C1 disclosure); owner question Q-FM1 settled by C1 |
| FM2 (instant UUPS upgrades; logic already changed once) | Four.meme probe | Sections 3, 4, 8.1 |
| FM5 (second authority tier; 7702-delegated owners) | Four.meme probe | Sections 4.2, 6.2, 8.1 |
| FM6 (fees mutable at any block) | Four.meme probe | Sections 4.1 (flag and re-disclose), 8.1 |
| FM7 (`missing trie node` at the `finalized` tag) | Four.meme probe | Section 3.1, test 13 |
| D3 (Four.meme upgradeable, admin unknown) | BNB dossier | Sections 3, 8.1 |
| D6 (protocol fees change at any time) | BNB dossier | Section 6.3 drafts; flags in section 8.2 |
| D10 (Clanker dividend emergency powers) | BNB dossier | Section 6.3 |
| DV-07, DV-20 (Aerodrome fee manager; Clanker factory owner) | Base dossier | Sections 6.3, 8.2 |

Left open: FM3 (implementation source), FM4 (history and role enumeration),
FM8 (off-chain launch signer; relevant only if Bark launches on Four.meme),
FM9 (file-only).
