# EVM venue authority watcher (spec)

Status: **spec only.** No code, package, dependency, baseline value or fee value
changes with this document. It describes a venue-agnostic watcher that a later
item builds inside the EVM read package (B8), after the bark-recon → BLOOM
import.

- **Queue item:** `spec-evm-venue-authority-watch` (bark-recon, docs only).
- **Written:** 2026-12-09, against trunk `frontier/round3b-2026-12` at `97d64975`.
  Updated the same day for D1 and D2 (9 Dec evening picks), the bytecode
  reading's watch-list additions and the probe review's batch and state-window
  limits (R3). Updated again for the bytecode review's R1 to R5, the
  log-source report's L1 and L2, and D1's rule for Safe-executed upgrades
  (section 4.6). Updated on 2026-12-10 for the second CRITICAL reviews of the
  probe and of the bytecode reading (per-token suspension, TM1's fee setters,
  the reviews' status), the Safe history's SN5 and SN6, a structural P-8
  decode rule, and the P-8 nonce item's class and saved cursor. Updated again
  on 2026-12-10 for Money 3 (A) of 10 Dec (the new pinned Four.meme and
  OpenFour text, and Charlie's condition that the watcher reads the halt state
  directly) and for rev-night-61 M3, settled the same day (OpenFour is read
  only through code hashes, its published interfaces and simulation).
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
pause triggers (P-1 to P-7) are cited as the probe report names them. This
spec adds P-8 (section 4.6). The bytecode reading `res-fourmeme-impl-bytecode`
proposes triggers that it also numbers P-8 to P-10, plus a flag list F-x; to
avoid the clash they are cited here as BC-P8 (trade gate), BC-P9 (hard-wired
dependency proxies), BC-P10 (fixed libraries and lockers) and BC-Fx (its flag
list). Its findings keep their names (BC1 to BC8). Its first CRITICAL review
`rev-fourmeme-impl-bytecode` is cited as "bytecode review", and its findings
R1 to R8 and proposed triggers P-11 to P-13 as "bytecode review R1" and so on,
to keep them apart from the probe review's R1 to R4. The owner picks D1 and D2
of 9 Dec evening are always written with their date; a bare D number elsewhere
in this spec is a BNB dossier finding. The second CRITICAL review of the probe,
`rev-fable-fourmeme-authority-probe`, is cited as "probe review 2", and the
second review of the bytecode reading, `rev-fable-fourmeme-impl-bytecode`, as
"bytecode review 2". Their findings always carry that prefix ("probe review 2
RV1", "probe review 2 G4", "bytecode review 2 N3"), because the bare names
clash with owner picks: G1 of 8 Dec, the 8 Dec N picks, and 6 Dec #4, which is
also written N6. The owner decisions of 9 Dec 22:28 and 23:26, which the
decision log numbers R1 to R8, are written with their date and time, for
example "R7 of 9 Dec 23:26". The owner answers of 10 Dec are written with
their question name and date, for example "Money 3 (A) of 10 Dec". The night
review of this spec, `rev-night-61-b1f526fc`, is cited as "rev-night-61", and
its finding M3 always as "rev-night-61 M3", because owner pick M3 of 9 Dec
night also exists.

| Decision | What it means here |
| --- | --- |
| C1 (9 Dec morning picks) | Four.meme read-only coverage stays. Curve trading only with a pinned disclosure on every curve token (section 6.2), this pause-on-change watcher live, and the P8 net-receipt preview. First the probe passes CRITICAL review (fresh Opus plus Fable) and this spec is written. C1 settles option (a) of the probe's owner question Q-FM1. Its disclosure wording was replaced by K4, K4's by D2 (9 Dec evening), and D2's by Money 3 (A) of 10 Dec. Its other gates still apply. |
| K4 (9 Dec afternoon picks) | Replaced the C1 wording ("withdraw the BNB in the curve") with "Venue admin: a 3-of-7 multisig can upgrade this contract and withdraw the BNB and tokens held by the curve, with no delay." and answered the probe review's wording question Q-R1. **Itself replaced by D2 (9 Dec evening)**; kept here for history only. |
| D2 (9 Dec evening picks) | Replaced the K4 wording, for Four.meme and OpenFour, with "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells, with no delay." **Itself replaced by Money 3 (A) of 10 Dec**; kept here for history only. |
| Money 3 (A) of 10 Dec | Charlie, 10 Dec 2026 about 13:05, answered on its own (9 Dec 21:04 rule). The pinned Four.meme and OpenFour disclosure is now: "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells. A single venue key can also stop buys and sells. None of this has a delay." It replaces D2 for the disclosure text everywhere in this spec (sections 6.2, 6.2b, 7.2, test 15). C1's other gates still apply (and K3's for OpenFour): curve trading opens only after CRITICAL review, with this watcher live, the P8 net-receipt preview and a halt check at every quote. Charlie's condition, verbatim: "The authority watcher must check the halt state directly, because the single-key halt emits no event." (sections 4.1, 4.3, 4.4, 8.1, 8.2). It answers Q-RV1 and the disclosure part of Q-R2 (section 10). |
| D1 (9 Dec evening picks) | After a detected upgrade of Four.meme or any EVM venue, read-only data (prices, charts, history) resumes right away with the banner "upgraded at {time}, under review" (D1 writes the placeholder as `<time>`). Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. An authority change (owner, Safe owners or threshold, roles) pauses read-only coverage too. Section 4.8 splits the pause into these two kinds, section 4.6 says when a Safe-executed upgrade of Four.meme or OpenFour counts as an upgrade, and section 5.2 sets what the re-baseline must contain. The 9 Dec night settled list confirms that Four.meme follows D1 after an upgrade. |
| K3 (9 Dec afternoon picks) | OpenFour (Four.meme's newer product) gets the same gates as C1: read-only now; trading only with a pinned authority disclosure on each token, this pause-on-change watcher and the P8 net-receipt preview, after CRITICAL review. Its contracts are in the watch set (section 8.2); addresses not yet read are marked "addresses to be verified", never invented. |
| rev-night-61 M3, settled 10 Dec | Settled under "Settled without you" in the doc "Bark owner decisions: 10 Dec"; Charlie did not object. OpenFour's AGENTS.md line 31 says: "Do not compile, decompile, or copy Core / Registry / FeeRouter / CreateDeployer implementations. Use `contracts/interfaces/` only." Until the legal answer (the question is in BLOOM item `legal-03`, for the B9 pack), Bark reads OpenFour only through code hashes, its published `contracts/interfaces/` and simulation. OpenFour is never listed in `plainUpgradeProxies`, so every OpenFour upgrade is an `authority` pause, and for OpenFour a code-hash diff plus re-simulation replaces the bytecode and selector diff (sections 4.6, 4.7, 5.2, 8.2, tests 18, 24 (l)). This only tightens the spec. OpenFour stays read-only under K3. |
| A8 (8 Dec evening) | On real mainnet-read data, a changed venue program pauses that venue and shows "unavailable: venue program changed" until a reviewed update. In tests and on test networks the change is counted and flagged. D1 (9 Dec evening) refines which reads stop (section 4.8). |
| 6 Dec #4 (N6) | Mainnet reads are public and read-only, keep the call identity, block, finality and observation time. A detected program change pauses that integration. |
| 6 Dec #2 | Upgrade keys and venue authorities are verified before integration. |
| P8 (9 Dec night) | Four.meme is read-only now. Trading needs the read-only authority probe and a net-receipt preview that pass CRITICAL review first. This spec does not open trading. |
| R7 of 9 Dec 23:26 | The rev-fable review rows run on Opus 5.5 high and count. Both second reviews (probe review 2 and bytecode review 2) ran on Opus under it, so they count as C1's second CRITICAL reviews; this answers probe review 2's question Q-RV2 (section 10). |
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
Base and BNB venue dossiers of the same date. Also from that folder: the first
CRITICAL review of the probe (`rev-fourmeme-authority-probe`, its facts X1 to X7,
watch-list gaps W1 to W6 and probe findings R1 to R4, cited here as "probe
review W1" and so on), its second CRITICAL review
`rev-fable-fourmeme-authority-probe` ("probe review 2": findings RV1 to RV6,
watch-list gaps G1 to G8, owner questions Q-RV1 and Q-RV2), the bytecode
reading `res-fourmeme-impl-bytecode` and its first CRITICAL review
`rev-fourmeme-impl-bytecode` (the "bytecode review"; bytecode reading plus
simulation, not source verification), its second review
`rev-fable-fourmeme-impl-bytecode` ("bytecode review 2": findings N1 to N8 and
the flag list F-z), the log-source report `res-evm-free-log-sources` (its
findings cited as L1 and so on), the Safe history
`res-fourmeme-safe-nonce-history` (findings SN1 and so on) and the OpenFour
report `res-openfour-terms`. Every contract fact below comes from those
reports. Facts they mark unknown or unverified stay so here. Both CRITICAL
reviews of the probe have run. The second ran on Opus on 2026-12-09 and counts
under R7 of 9 Dec 23:26; it returned blocking 2. Its RV1 became owner
question Q-RV1, asked together with Q-R2; Money 3 (A) of 10 Dec answers both
(section 10). Its RV2 gaps G1 to G6 are folded into this spec (the appendix
says where). Section 5.2 says when a probe value may become a baseline.

## 2. Scope

In scope:

1. What the watcher reads per venue contract, and how, keylessly, at a pinned
   finalized block (section 3).
2. When a change pauses a venue, flags it, or only triggers a re-read
   (section 4).
3. Baseline pinning, who approves a new baseline, staleness bounds and the
   exact user-facing states (section 5).
4. The pinned authority disclosure for Four.meme curve tokens (C1, with the
   text of Money 3 (A) of 10 Dec), the OpenFour disclosure (K3, Money 3 (A))
   and the template for the other venues (section 6).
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
- While the venue is `observed` but a token's creator id or the token itself
  is halted, or has a failed halt read (`scopedHalts`, sections 4.1 and 7.4),
  the same holds for that token's quotes and previews.
- Display reads (prices, charts, pool and curve state, trade history) depend
  on the status (D1 of 9 Dec evening, section 4.8):
  - `venue-program-changed` with pause kind `upgrade`: display reads continue,
    each labelled with the banner "upgraded at {time}, under review"
    (section 5.5).
  - `venue-program-changed` with pause kind `authority`: display reads also
    return `unavailable` with reason `venue-paused`. Only the paused text and
    the time of the last observation are shown.
  - Every other status: display reads continue, labelled with the venue status
    and its observation time.

## 3. What is watched

### 3.1 Reading rules (all items)

- **Keyless, read-only JSON-RPC only:** `eth_getStorageAt`, `eth_getCode`,
  `eth_call`, `eth_getBlockByNumber`, `eth_chainId`, and `eth_getLogs` only
  against a host qualified as a log source under the next rule (today only for
  the P-8 decode, section 4.6). An on-chain aggregator such as Multicall3 is
  used only if it is itself a pinned contract with its own code-hash watch
  item. No API keys, no paid providers, no sign-ups (B7).
- **Log reads and empty answers (`res-evm-free-log-sources` L1).** Several
  free endpoints answer `eth_getLogs` beyond their history window with an
  empty list instead of an error: PublicNode BSC past about 336k blocks (about
  42 h), FastNode, and on Base Daybreak, BaseAzul and DegenProtocol. A host is
  therefore sent `eth_getLogs` only when its `EndpointBounds` carry log bounds
  (section 7.2): a verified log window in blocks behind the head, measured
  against an archive reference by the qualifying item and re-measured by each
  baseline PR, and a canary query, a filter that is non-empty in practically
  every block (for example the wrapped native token's `Transfer` events), sent
  for a block near the window's edge. The canary runs in the same sweep before
  any empty answer from that host is used. Then:
  - A `[]` for a block outside the host's verified log window, or from a host
    whose canary has not passed in that sweep, is `unavailable`, never
    "no event".
  - A `[]` for a block in which a state read shows a change (for P-8, the
    block in which the Safe nonce moved) is never trusted, canary or not:
    Pocket answered `[]` for 7 of 171 such one-block reads inside its window
    (`res-fourmeme-safe-nonce-history` SN2). For P-8 the step is undecodable
    (section 4.6).
  - Logs are secondary to finalized state reads. State reads are the trigger;
    a log can only explain a change they show. A `[]` never clears a pause,
    confirms a baseline, resolves a provisional pause or makes a P-8 step a
    flag.
  - A host without log bounds is never sent `eth_getLogs`.
- **Bounded batches (probe review R3).** JSON-RPC batching is allowed only
  within the per-endpoint bounds of section 5.3: at most `maxBatchSize` calls
  per batch (default 10) and at least `minBatchSpacingMs` between two batches
  to the same host (default 1,100 ms). The official BSC endpoint refused a
  44-call batch (`-32005 ... batch triggered rate limit`), while batches of 10
  sent at least 1.1 s apart passed. A sweep is sent as several such batches,
  every one pinned to the sweep's one block. A refused batch is never re-sent
  at a larger size, and only a reviewed baseline PR with a measured endpoint
  check raises `maxBatchSize` or lowers `minBatchSpacingMs`. A host that is not
  listed in the bounds is not used.
- **One block per sweep, pinned by hash.** A sweep asks for the `finalized`
  block, records number, hash and timestamp (`BlockRef`), then pins every call
  of that sweep to that block with the EIP-1898 block object `{ blockHash }`.
  All values of one sweep therefore come from the same block.
- **State window (probe review R3, probe review 2 RV3, FM7).** Public
  endpoints serve state only for recent blocks. The official BSC endpoint
  `bsc-dataseed.bnbchain.org` kept the state of a pinned finalized block for
  only about one minute: 41 single reads 1.1 s apart succeeded, then every read
  returned `missing trie node` (probe review 2 RV3; `res-fourmeme-impl-bytecode`
  section 1 saw the same about 3 minutes after pinning). It also sometimes
  refuses state at the `finalized` tag itself while reads of the same block by
  number or hash work (FM7). Each listed host has a
  `stateWindowSeconds` bound (section 5.3), measured by the implementing item
  with a canary read near the window's edge and re-measured by each baseline
  PR. Then:
  - A sweep sends all its reads right after pinning its block, and they must
    finish inside the window, measured from the pinned block's timestamp.
    Backoff after a rate-limit error never stretches a sweep past the window.
  - On `missing trie node` (or `header not found`) for a read of the pinned
    block, the watcher retries that read once by block number, at once and
    without backoff (FM7). If that fails too, it does not keep retrying the
    old block: it pins a newer finalized block and restarts the whole sweep
    there, so one sweep still reads one block. After `maxSweepRestarts`
    restarts (default 3) the sweep is incomplete (section 5.4).
  - A read at a block older than the host's verified window, or one that
    fails as above, makes the sweep incomplete. It is never a match, and it
    never clears a pause, confirms a baseline or resolves a provisional pause.
  - Reads that need an older block (the record re-read at block M in
    section 4.3; finding the block of a P-8 step, and its upgrade-only check
    at blocks B−1 and B, in section 4.6) are attempted only inside the window;
    outside it, the rules of those sections apply (the pause stays, the step
    counts as undecodable, and a step that cannot be checked is `authority`).
  - A host whose verified window does not reach the `finalized` block (on
    Base the `finalized` block trails the head by about 20 minutes) is not
    used for finalized sweeps. If no listed host reaches it, no finalized
    sweep completes and the venue goes to `authority-check-stale`
    (section 5.3), never `observed`.
- **No silent fallback to `latest`.** A `latest` read is
  allowed only in the early-warning sweep (section 4.3), which can pause but
  never clear a pause or confirm a baseline. The block forms these rules need
  (`latest` and a block number) are not in the read adapters spec's
  `BlockSelector`; this spec declares them as a watcher-local extension
  (section 7.0), and `latest` cannot be passed to a finalized or quote-time
  sweep at the type level.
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
| Safe modules | `eth_call(getModulesPaginated(0x1, 100))`, version-aware (below) | list, exact (an empty list is the usual baseline) |
| Safe guard | `eth_getStorageAt(safe, 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8)` | 32-byte word, exact |
| Safe fallback handler | `eth_getStorageAt(safe, 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5)` | 32-byte word, exact |
| Safe nonce | `eth_call(nonce())` | integer; any change starts the executed-transaction check of section 4.6 (P-8) and a full re-sweep |
| Safe signer accounts | `eth_getCode` of each owner in the owner set | code hash; a change (for example a new EIP-7702 delegation `0xef0100…`) is a flag |
| Nested Safe | When a Safe owner is itself a Safe, its threshold, owner set, modules and guard, one level deep | as for the Safe, but as flags |
| Timelock | When the owner is a timelock: its minimum delay and its proposer, executor, canceller and admin roles | delay exact; a lower delay pauses |
| Access-control roles | `hasRole(role, account)` for every holder in the baseline; `getRoleAdmin(role)`; `getRoleMemberCount` and `getRoleMember` only when the contract is enumerable | per holder and admin, exact |
| Wiring getters | `eth_call` of venue-declared getters that name other contracts (manager, factory, router, fee controller, wrapped native token) | address, exact |
| Halt and pause getters | `eth_call` of venue-declared getters such as `paused()` or a trading-halt flag, or `eth_getStorageAt` of the slot that holds it; never from an event or a log (section 4.1) | value, exact |
| Disclosed parameters | Fee rate, fee recipient, signer and similar getters named in the baseline | value; a change is a flag and a re-disclosure, never a silent update; an off-chain `signer()` that reads zero is also a flag, even when the baseline value is zero (`flagWhen`, section 7.1; SN6) |

Slot constants: the three EIP-1967 slots are
`keccak256("eip1967.proxy.<name>") - 1` for `implementation`, `admin` and
`beacon`. The two Safe slots are `keccak256("guard_manager.guard.address")` and
`keccak256("fallback_manager.handler.address")`. The implementing item
recomputes all five in a test (section 9, test 20) instead of trusting this
table.

Safe module pagination is version-aware. In Safe 1.3.x, `getModulesPaginated`
returns as `next` the first module it did **not** include, and `start` is
exclusive, so passing `next` back as `start` skips one module at every page
boundary (fixed in 1.4.x). The owner Safe of Four.meme and OpenFour is v1.3.0
(probe section 1.2). The rule is therefore:

- The read uses one page of 100 (far above any plausible module count). If the
  returned `next` is the sentinel `0x1`, the list is complete.
- If `next` is not `0x1`: on a Safe whose pinned `VERSION()` is 1.4.0 or later,
  the watcher continues from `next`; on any other version (1.3.x included, and
  any version the baseline does not name) the module list is **incomplete**,
  the sweep is incomplete (section 5.4), and the item counts as a mismatch,
  because more modules than one page is itself a change from an empty or short
  baseline.

Contracts that use another upgrade pattern are watched only after a review
names the slots that hold their logic address. A watch item list that cannot
name them leaves the venue `unknown`, never `observed`. A minimal clone (EIP-1167)
carries its target inside its code, so its code-hash item covers it.

Selectors of venue-specific getters are pinned from verified ABIs where they
exist. Where a name comes only from a public signature database (all Four.meme
implementation getters, FM3), the baseline marks it "signature-database match,
not verified source", and the disclosure never cites the name as verified.
OpenFour's getter names come only from its published `contracts/interfaces/`
(rev-night-61 M3, section 8.2).

### 3.3 What the watcher cannot see

These gaps stay visible as `unknown` coverage items (section 7.2), never as a
pass:

- **Non-enumerable roles.** Without event logs, the watcher can only check the
  holders it already knows. A new holder of a non-enumerable role is invisible
  until a log source exists (FM4).
- **Signatures collected off chain.** A Safe transaction that has enough
  signatures can execute in the next block. The watcher sees the result, never
  the intent. The disclosure's "None of this has a delay" (Four.meme and
  OpenFour, Money 3 (A) of 10 Dec) or "with no delay" (the section 6.1
  template) states exactly that.
- **Admin actions that change no watched value.** A Safe call such as
  `withdrawEth`, `withdrawERC20`, `setFeeCollector` or `setRoleAdmin`, or a
  multiSend, can leave every slot, code hash and getter unchanged (probe review
  W1). Only the Safe nonce moves. Section 4.6 (P-8) decodes what the Safe
  executed; until a decode source is qualified, a nonce change it cannot decode
  pauses.
- **A change and its revert between two finalized sweeps.** A value that
  changes at one block and returns before the next finalized sweep is invisible
  to slot and getter reads. The Safe nonce still moves, so P-8 catches every
  such change that the owner Safe executes; a change made by any other account
  stays invisible until a log source exists (FM4).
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
| `pause` | A mismatch at a finalized block pauses the venue on that chain. The pause **latches**: it clears only through a merged baseline PR (section 5.2), even if the value later returns to the baseline. Text: "unavailable: venue program changed" (A8). Each `pause` item also has a pause kind, `upgrade` or `authority` (D1 of 9 Dec evening, section 4.8), which decides whether display reads continue while the venue is paused. |
| `halt` | A halt or pause flag set by the venue, always read directly (rules below). Each `halt` item has a scope (`haltScope`, section 7.1): the venue, one creator id, or one token. While the flag is set, that scope is `unavailable` with reason `venue-halted`: the venue, every token of the creator id, or the token. It clears when a finalized sweep's direct read shows the flag cleared (for the venue scope, also with every `pause` item matching); no PR is needed, because no authority or code changed. |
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
  A failed `halt` read is handled differently (two rules below).
- **Halt state is read directly (Money 3 (A) of 10 Dec).** Charlie's
  condition: "The authority watcher must check the halt state directly,
  because the single-key halt emits no event." Every `halt` item, and every
  halt read made for one token at quote time (section 8.1), is read by
  `eth_call` of its getter or by `eth_getStorageAt` of its slot, at the
  sweep's or the quote's own block. Halt state is never inferred from an
  event, a log, an empty log answer or the absence of a change: the creator-id
  halt that one key can set alone emits no event (bytecode review 2 N4,
  section 8.1). Every finalized and early-warning sweep reads every `halt`
  item (a token-scope item once for each swept token, section 8.1), and every
  quote reads the halts that apply to its token (section 4.4). Only a
  finalized sweep's direct read clears a halt; an early-warning or quote-time
  read can set one, never clear it.
- **A failed halt read is never "not halted".** A halt read that fails (an
  error, a revert where the baseline had a value, or a value that does not
  decode), or that is answered by a host that is not a checked host, makes its
  scope `unavailable` with reason `rpc-error` at once: the venue for a
  venue-scope item, every token of the creator id, or the token. It is never
  `observed` and never "not halted", and unlike a failed `pause` read it does
  not wait for `maxSweepAgeSeconds` (section 5.4). The `rpc-error` clears only
  after the next successful direct read of that item from a checked host in a
  finalized sweep, which then decides (halted or not). A checked host is one
  listed in the bounds (section 5.3) whose chain check passed on the current
  connection (section 3.1) and whose verified state window covers the block
  read.
- On a test network (`eip155:97`, `eip155:84532`) a `pause` mismatch is
  flagged and counted with `pinDrift`, and the venue is not paused (A8).
- **The P-8 nonce item is the one exception to the latch** (section 4.6). It
  is a `pause` item of kind `authority`, so the early-warning sweep and the
  quote-time check read it, but it is compared with its Safe's P-8 cursor,
  not with `expected`, and a nonce change does not latch by itself. Section
  4.6 classes each new step: a `pause` step latches with its own kind; a
  `flag` step advances the cursor and latches nothing. A provisional pause
  that only the nonce item caused resolves the same way once its block is
  final (section 4.3).

### 4.2 Default classes by surface

| Surface | Class | Pause kind (section 4.8) |
| --- | --- | --- |
| Implementation and beacon slots; beacon target | pause | upgrade |
| Admin slot | pause | authority |
| Code hash at proxy, implementation or beacon target; code hash of a non-proxy contract or library the baseline lists | pause | upgrade |
| Owner; timelock minimum delay and timelock roles | pause | authority |
| Owner Safe singleton, version, threshold, owner set, modules, guard, fallback handler | pause | authority |
| Role admin of a role that can move funds, upgrade, or grant such roles; known holder of such a role losing or gaining it; known fee collector | pause | authority |
| Wiring getters (manager, factory, router, fee controller, wrapped native token) and wiring slots (such as a trade-gate slot) | pause | authority |
| Initializer slots, and any other venue-declared slot the baseline gives class `pause` | pause | authority |
| Halt flags of the whole venue (scope venue); a halt registry's flag for each creator id the baseline pins (scope creator id); a token's halt or trading status, for each swept token (scope token); each read directly (section 4.1) | halt | none |
| Pending owner set; signer account code change; nested Safe change | flag | none |
| Fee rate, fee recipient, referral settings, off-chain signer, launch-only switches | flag (an off-chain signer with `flagWhen: "differs-or-zero"`, so it is also flagged while it reads zero, SN6) | none |
| Safe nonce of an owner or fee-recipient Safe listed for P-8 | pause, compared with the Safe's P-8 cursor; each new step is classed by section 4.6 (`pause` latches, `flag` advances the cursor and latches nothing), plus a resweep | item: `authority`; each pausing step: `upgrade` for a fully decoded upgrade-only step (section 4.6), otherwise `authority` |
| Template or token counters | resweep | none |

A baseline may raise an item's class (flag to pause) or its pause kind
(upgrade to authority) with its reason. Lowering a class below the default
needs the same reviewed PR as a baseline change and a written reason. A
baseline never lowers a pause kind from `authority` to `upgrade` (section 4.8).

### 4.3 Early-warning sweep

On Base, `finalized` trails the head by about 20 minutes (read adapters spec
section 5.1). An upgrade could be live for that long before a finalized sweep
sees it. The watcher therefore also runs an early-warning sweep of the `pause`
and `halt` items only, at `safe` on Base and `latest` on BSC. Its halt reads
are direct (section 4.1): every venue-scope `halt` item, the halt of every
creator id the baseline pins, and the status of every swept token
(section 8.1).

- A mismatch there pauses at once (fail closed), with the same user text and
  the item's pause kind (section 4.8), and records the unfinalized `BlockRef`.
- A halt seen there applies at once to its scope (`venue-halted`), and a
  failed halt read there makes its scope `rpc-error` at once (section 4.1).
- That pause is **provisional**. It is resolved only once block M, the block
  of the recorded `BlockRef`, is at or below the finalized head:
  1. The watcher reads the canonical hash of block number M
     (`eth_getBlockByNumber(M)`, with the finalized head at or past M).
  2. **Same hash as recorded:** block M is final, so the change really
     happened. The pause **latches** as in section 4.1, whatever the current
     value is. A value that has since returned to the baseline does not clear
     it (an upgrade followed by a revert is still a change). The watcher
     re-reads the item at M by hash for the record if M is still inside the
     host's state window (section 3.1); otherwise the record says "not
     re-read (outside the state window)". The latch does not depend on that
     re-read. The P-8 nonce item is the exception (section 4.1): if it is
     the only item that mismatched, section 4.6 now classes every step up to
     the nonce read at M. The pause latches, with the step's kind, if any
     step is `pause`; if every step is `flag`, the cursor advances and the
     provisional pause clears.
  3. **Different hash:** block M was reorged out. The watcher re-reads every
     `pause` item at the finalized head. The provisional pause clears without
     a PR only if that complete finalized sweep matches the baseline and, for
     each P-8 Safe, the nonce equals its cursor once section 4.6 has classed
     every step after the cursor, with no step classed `pause`. Otherwise the
     result is handled as a finalized mismatch.
  4. If the canonical hash of M cannot be read, the pause stays provisional
     and the venue stays paused. A later matching sweep alone never clears it.
- An early-warning read never clears a latched pause, a halt or a failed halt
  read's `rpc-error`, never makes a status `observed` on its own, and never
  feeds a baseline.

### 4.4 Quote-time check

Any later trade path re-reads the `pause` items and the venue-scope `halt`
items of the venue, and the nonce of every Safe the baseline lists for P-8
(section 4.6), at the quote's own block (the block the read adapter pinned for
the quote) before it shows a preview. The check is made for one token
(`checkAtQuote`, section 7.5), so it also reads that token's own halts
(below). A mismatch there pauses the venue exactly as a sweep would. A Safe
nonce that differs from that Safe's P-8 cursor refuses the quote until
section 4.6 has classed every step up to the new nonce. The per-token reads of
section 8.1 (the token's manager, code template, creator id and its halt,
per-token status, and on TM1 its fee) are made at the same block. `flag` items
are not re-read here.

**Fresh halt reads (Money 3 (A) of 10 Dec).** A quote needs a fresh read of
every halt that applies to its token: the venue-scope `halt` items, the halt
of the token's creator id, and the token's own status (section 8.1). A halt
read is fresh only when it is made in the same check, directly (section 4.1),
at the quote's block, from a checked host. A halt read from a sweep never
substitutes for it, however recent. The check's result carries the
`BlockRef` of each halt read (`HaltRead`, section 7.5); a quote whose result
lacks a halt read that applies, or carries one at another block, is refused.
The check before the user signs makes the same halt reads again, at its own
block (section 8.1). A halt that a quote's read sees applies at once to its
whole scope (section 4.1), not only to the token being quoted.

If the quote block is already finalized, a mismatch latches at once. If it is
not (a `safe` block on Base), the pause is provisional and is resolved by the
block-hash rule of section 4.3, never by a later matching read alone. A
preview is never shown as executable from a sweep result alone, however fresh.

The watcher limits further exposure after a change; it does not prevent the
change. One Safe transaction can upgrade and withdraw in the same block (probe
review W3). The disclosure's timing line says so (section 6.1).

### 4.5 Scope of a pause

A pause applies to one venue on one chain. Four.meme's pause stops quotes,
routing and executable previews for Four.meme curve tokens, and, for an
`authority` pause, their display reads too (section 4.8). Tokens that have
already graduated trade on their PancakeSwap v2 pair under that venue's own
status (probe section 4). A pause on a shared dependency (for example a pinned
Permit2 or a wrapped native token, if a baseline lists them) pauses every
venue whose baseline lists that dependency. Four.meme classic and OpenFour
share one owner Safe (`0x161dd0cf…5b71`, `res-openfour-terms` section 2.1):
both baselines list it, so a change to any of its items, or a Safe transaction
that section 4.6 pauses on, pauses both venues, each with the step's pause
kind. They also share the trade gate `0x0e562459…018f`: TM2 slot `0x170`
points at it, and Safe transaction #168 (2026-12-03, block 137,149,884) set
OpenFour FeeRouter to the same gate with `0xffb9a536`
(`res-fourmeme-safe-nonce-history` section 3 and SN1). Both baselines list
the gate's items (sections 8.1 and 8.2), so a change to the gate's slots,
code or owner pauses both venues.

### 4.6 Safe-executed transactions (P-8)

Probe review W1: the owner Safe can withdraw reserves and tokens, add fee
collectors or change role admins without touching any slot, code hash or
getter the watcher reads. The owner Safe executes about every 3 days (probe
review X4). Rule P-8 closes that gap:

- **Trigger.** The `nonce()` of a Safe the baseline lists for P-8 differs from
  that Safe's cursor (below), in a finalized, early-warning or quote-time
  read. The baseline lists the owner Safe and, for Four.meme, the 2-of-4
  fee-recipient Safe `0x48735904…30b9`. The nonce item has class `pause` and
  kind `authority` (section 4.2), but a nonce change does not latch by itself
  (section 4.1): the class of each step decides.
- **Decode.** For each nonce step, the watcher fetches the executed
  transaction and decodes it: the Safe-level `operation` (`call` or
  `delegatecall`) and, for a `delegatecall` to a pinned delegate target, every
  inner call of the multiSend, each with its target address, operation, 4-byte
  selector, call data and call value. The baseline pins the delegate targets
  (`safeDelegateTargets`, section 7.2) by address and keccak256 code hash, and
  the decode compares that code hash at the step's block. Today the only one
  is the Safe v1.3.0 `MultiSendCallOnly` `0x40A2…130D`, the target of all 69
  delegate calls among the owner Safe's 171 executions
  (`res-fourmeme-safe-nonce-history` section 2); the first baseline PR pins its
  full address and code hash. `MultiSendCallOnly` reverts on an inner
  delegate call, so each of its inner calls is a `call`. A `delegatecall` to
  any other target, or to a pinned target whose code hash differs, is
  undecodable. Finding the block of a step by reading `nonce()` at older
  blocks works only inside the host's state window (section 3.1); outside it
  the step counts as undecodable.
- **Watched contracts.** A watched contract is any address that has at least
  one watch item, of any class, in the baseline of any venue that lists this
  Safe for P-8. For Four.meme this includes the trade gate, the halt registry
  and the other hard-wired dependency contracts, the libraries, the lockers,
  AddressSet and the two Safe-upgraded proxies of SN5 (`0x7043…3a17` and
  `0x1956…cfe7`) of section 8.1, not only the four proxies the probe listed,
  and each P-8 Safe itself. A pinned delegate target is not a watched
  contract; the calls made through it are judged by their own targets.
- **Undecodable (a structural test).** A step is undecodable when any of
  these holds:
  1. no decode source is configured;
  2. the executed transaction cannot be fetched, or the source lists fewer
     transactions than the nonce moved (Authority, below);
  3. the block in which the nonce moved cannot be found inside the host's
     state window, or holds no matching `SafeMultiSigTransaction` event for
     the step: a `[]`, an error or a block outside the host's log window
     (section 3.1, L1, SN2);
  4. the Safe-level `operation` is `delegatecall` to an address that is not
     in `safeDelegateTargets`, or to a pinned target whose code hash differs
     at the step's block;
  5. the data sent to a pinned delegate target does not parse into complete
     (operation, to, value, data) records: a record cut short, bytes left
     after the last record, or an inner operation other than `call`;
  6. a call's target (`to`) cannot be parsed as a 20-byte address. This is
     what "unknown target" means in this spec, and nothing else.

  Otherwise the step is decoded, whatever its selectors are and whether or
  not any ABI or report names them or their target. A target without a pinned
  ABI is not a reason to call a step undecodable: most of the owner Safe's 43
  call targets are unidentified (`res-fourmeme-safe-nonce-history` section 4),
  so that reading would pause on almost every Safe transaction and leave the
  `flag` class empty.
- **Class.** An undecodable step pauses and latches: an undecodable admin
  action is never assumed harmless. A decoded step pauses and latches as in
  section 4.1 if any of its calls targets a watched contract (any venue
  sharing the Safe), whatever the selector, even if every watched value still
  matches. A decoded step whose calls all target other addresses is a `flag`:
  the status stays `observed`, and the step is shown with its block and time,
  counted and queued for review. A contract whose Safe calls must pause gets
  a watch item in the baseline, as the two SN5 proxies have (section 8.1).
- **Pause kind (D1 of 9 Dec evening).** A step that pauses is `authority`
  (section 4.8), except that a fully decoded step is `upgrade` when all of
  these hold:
  1. Every call is `upgradeTo(address)` (`0x3659cfe6`), sent as a `call`
     (directly by the Safe, or as an inner call of a pinned delegate target),
     to a watched proxy that has an EIP-1967 implementation-slot item and that
     the baseline lists in `plainUpgradeProxies` (section 7.2). A proxy is
     listed only when the authority table of a reviewed baseline PR (the
     probe's simulations for a first baseline, section 5.2 item 3 for a
     re-baseline) shows that its current implementation's `upgradeTo` makes
     no `DELEGATECALL` into the new implementation, calls it only by
     `STATICCALL` (the UUPS `proxiableUUID()` check), and writes only the
     implementation slot. That `STATICCALL` runs the new implementation's
     `proxiableUUID()` against the new implementation's own storage, in a
     static context that can write no state; a wrong answer reverts the
     upgrade. It is standard OpenZeppelin 4.x UUPS behaviour, so it does not
     stop a proxy being listed. For TM2 the evidence is
     `res-fourmeme-impl-bytecode` Q1 ("new impl must answer `proxiableUUID()`",
     implementation-slot `SSTORE`; the `DELEGATECALL` is described only for
     `upgradeToAndCall`) and `rev-fourmeme-impl-bytecode` Q1 (`proxiableUUID`
     `STATICCALL` at `0x3bb3`, slot `SSTORE` at `0x4a8c`, `DELEGATECALL` at
     `0x4c89`). Q1 reads TM1, Helper3 and TRADING_FEES as the same pattern
     (bytecode reading, not source verification). The first baseline PR
     re-derives, for each proxy it lists, that no path that `upgradeTo` can
     actually take, with empty data and `forceCall` false, reaches a
     `DELEGATECALL` into the new implementation. (In
     OpenZeppelin 4.x the `DELEGATECALL`, TM2 `0x4c89`, sits in code shared
     with `upgradeToAndCall`; that shared code does not stop a listing, only a
     path `upgradeTo` can take does.) A listing holds only for the
     implementation whose `upgradeTo` that table read, which is the
     implementation-slot item's baseline value (point 2).
     `upgradeToAndCall` is never upgrade-only (below). OpenFour's proxies are
     never listed (rev-night-61 M3): showing a plain `upgradeTo` needs a
     bytecode reading, which OpenFour's AGENTS.md forbids and rev-night-61 M3
     rules out, so the loader refuses a baseline that lists one, and every
     OpenFour upgrade is `authority`. Because the owner Safe is shared,
     Four.meme classic pauses on such a step with the same kind (sections
     4.5, 4.8).
  2. For each call, the address it passes equals that proxy's implementation
     slot at the step's block B, and the slot's value at block B−1 differs
     from it and equals that implementation-slot item's baseline value, which
     is the implementation whose `upgradeTo` the authority table read;
     otherwise the step is `authority`. So a second upgrade before the
     re-baseline for the first one merges (A to X, then X to Y) is
     `authority`, because X's `upgradeTo` ran and no review has read it; so
     is a revert to A before that re-baseline (the slot at B−1 is X, not the
     baseline A). Across all steps classified in block B, each proxy takes
     at most one `upgradeTo` call; a second call to the same proxy in block B
     makes every step in that block that calls it `authority`, even when
     both calls pass the same address (the second call runs the first
     call's `upgradeTo`, which no review has read).
  3. No other watch item of any venue that lists this Safe changed in block
     B. The only exceptions are:
     - the proxies' implementation slots of point 2 and the implementation
       code-hash items that read through them (section 7.1,
       `addressFromItem`);
     - the `nonce()` item (`safe-nonce`, section 7.1) of the Safe that ran
       the step, in each venue that lists that Safe, when the nonce at B
       minus the nonce at B−1 equals exactly the number of that Safe's steps
       that this section classified in block B. Every Safe execution moves
       its nonce, so without this exception no Safe step could pass. If the
       nonce moved by more steps than were found and classified in block B,
       the missing steps are undecodable (see Authority, below) and this step
       is `authority`. The nonce of any other Safe changing in block B is not
       an exception.

  Points 2 and 3 are shown by reading the items at B−1 and at B, each pinned
  by hash and within the batch bounds. Both blocks must be inside the host's
  state window (section 3.1); otherwise the points cannot be shown and the
  step is `authority`. `upgradeToAndCall` (`0x4f1ef286`) stays `authority`,
  even with empty call data: in OpenZeppelin 4.x UUPS it always
  `DELEGATECALL`s the new implementation, so code no review has read runs with
  the proxy's storage (`rev-fourmeme-impl-bytecode` Q1, TM2 offset `0x4c89`).
  A beacon's `upgradeTo` has the same selector, but its target has no
  implementation-slot item, so it stays `authority`. Undecodable steps stay
  `authority`. This is D1's own "roles" clause read fail-closed: a Safe
  transaction not shown to be upgrade-only may have changed roles or other
  authority the watcher cannot see (section 3.3). The check of a step is part
  of the sweep that saw the nonce move, and that sweep is complete only when
  every new step has its class and kind. Example: the 2026-12-03 TM2 upgrade
  (Safe nonce 165) would still be `authority`, because the same transaction set
  TM2 slot `0x170` to the trade gate (probe review X2;
  `res-fourmeme-safe-nonce-history` section 3), which fails points 1 and 3.
- **Authority.** The chain `nonce()` is authoritative. The decode source only
  explains a step; it can never lower the nonce, skip a step or clear a pause.
  If the source lists fewer executed transactions than the nonce moved, the
  missing steps count as undecodable.
- **Cursor and saved state.** For each P-8 Safe the watcher keeps a cursor:
  the highest nonce up to which every step has a saved `SafeExecutionCheck`,
  with the `BlockRef` of the read that showed it (`P8SafeState`, section 7.3).
  The nonce item matches when the nonce read equals the cursor. Rules:
  - The cursor starts at the baseline nonce, the `expected` value of the
    Safe's nonce item, never at the first read after a start.
  - A step is classed and saved only once its block is at or below the
    finalized head. Until then an early-warning or quote-time read that sees
    the new nonce pauses provisionally (sections 4.3, 4.4).
  - Every classed step moves the cursor past it. A `pause` step also latches;
    a `flag` step latches nothing.
  - The cursor and every check since the baseline nonce are persisted with
    the latch (section 5.4) and bound to the baseline digest.
  - After a restart, a step that already has a saved check is not decoded
    again: a saved `flag` stays a flag, and a saved `pause` stays latched.
    Every step between the cursor and the current nonce is decoded, including
    steps the Safe executed while the watcher was down.
  - If the saved state is missing, unreadable or bound to another baseline
    digest, the venue is `unknown` (`not-yet-checked`), or stays paused if a
    saved latch pauses it, while this section re-checks every step since the
    baseline nonce. A step whose block or event is by then outside the host's
    state or log window is undecodable and pauses as `authority`.
  - A nonce read below the cursor, at a block not older than the cursor's
    block, is a mismatch of kind `authority`: a Safe nonce never goes down. A
    sweep pinned to a block older than the cursor's block does not count for
    the nonce item, so that sweep is incomplete (section 5.4).
- **Decode source: pending qualification.** Two free candidates are known.
  (a) The owner Safe is an L2 Safe, so every execution emits a
  `SafeMultiSigTransaction` event with the full call data
  (`res-evm-free-log-sources` section B); the event is read from the block in
  which the nonce moved, through a log source that P9 qualifies and that has
  log bounds and a passing canary (section 3.1). A missing event for a block
  in which the nonce moved, whether the answer is `[]`, an error or outside
  the host's log window, makes that step undecodable, so it pauses as
  `authority`; it is never read as "no transaction" (L1, SN2). (b) The Safe
  Transaction Service, whose terms, rate limits and key needs are unverified
  (probe review R1). Neither is configured until a reviewed item qualifies it;
  its host is added to the URL allowlist only by that item. Until then every
  nonce step pauses, which is the fail-closed reading of W1.
- **Clearing.** Like any latched pause: a merged baseline PR (section 5.2) that
  names the Safe transaction, then a complete matching finalized sweep at the
  new nonce.
- **Reserve balances (probe review 2 G1).** G1 also proposed watching the TM1
  and TM2 native balances for drops beyond the observed graduations. This spec
  adds no balance item, because P-8 already covers the owner's withdrawals.
  Every withdraw path of TM1 and TM2 (`withdrawEth`, `withdrawERC20`) is
  owner-only (`res-fourmeme-impl-bytecode` Q2; FM1, simulated again in probe
  review 2 section 2, where only the Safe succeeded), and the owner Safe has
  no module (a module change pauses, section 4.2). So every withdrawal is a
  Safe execution that moves the nonce, and its call targets TM1 or TM2, a
  watched contract, so the venue pauses. A balance read could not tell a
  withdrawal from a graduation, which also moves curve BNB, so it would add no
  trigger. The one non-owner path that moves curve BNB, OPERATOR
  `addLiquidity` (a manual graduation into the token's DEX pool), is not a
  Safe execution; its recipients inside library A are not fully decoded, and
  they stay a coverage gap (section 8.1).

### 4.7 Baseline fast path

P-1 fires about every 2 weeks on Four.meme (14 TM2 upgrades in 7 months, probe
review X2/W3). To keep pauses short without weakening review, the
implementing item ships a fast path that prepares a baseline PR. It never
accepts one:

1. A script reads every changed item at a new finalized block and writes the
   candidate baseline file and its digest pin.
2. For a changed implementation it attaches the bytecode diff of old and new
   runtime code, labelled "bytecode reading, not source verification" where the
   source is closed (FM3), and lists added, removed and changed selectors. For
   OpenFour it attaches only the old and new keccak256 code hashes; step 3's
   re-simulation takes the place of the diff, and no OpenFour bytecode is read
   or decompiled (rev-night-61 M3).
3. It re-runs the probe's section 2 simulations (the owner Safe's upgrade and
   withdraw rights, the role gates of probe review X5/X6) against the new
   implementation with `eth_call` and `eth_simulateV1` state overrides, at the
   new block, and attaches the results.
4. For a P-8 pause it attaches the decoded Safe transaction.

The PR then goes through the same CRITICAL tier as any baseline change
(section 5.2): two reviewers from different Claude models and Charlie's merge.
There is no automatic accept, no "known-good upgrade" shortcut and no
time-based clearing. Section 5.2 makes the outputs of steps 1 to 4 required
contents of every re-baseline after an upgrade, whether or not this script
prepared the PR.

### 4.8 Upgrade pauses and authority pauses (D1 of 9 Dec evening)

D1 (9 Dec evening picks) splits what a `pause` stops. Quotes and trading stop
for both kinds; read-only data stops only for an authority change.

| Pause kind | Items (defaults of section 4.2) | Trade paths (quotes, routing, executable previews) | Display reads (prices, charts, pool and curve state, trade history) |
| --- | --- | --- | --- |
| `upgrade` | EIP-1967 implementation slot and beacon slot; beacon target; runtime code hash of a proxy, an implementation, a beacon target, or a non-proxy contract or library the baseline lists; a fully decoded upgrade-only P-8 step (section 4.6) | Paused and latched (section 4.1) until a CRITICAL-reviewed baseline PR merges and a matching sweep runs | Continue at once, each labelled with the banner "upgraded at {time}, under review" (section 5.5) |
| `authority` | Every other `pause` item: `owner()`; the EIP-1967 admin slot; every owner-Safe item (singleton, version, threshold, owner set, modules, guard, fallback handler); timelock delay and roles; role admins and known role holders; known fee collectors; wiring getters and wiring slots (the trade-gate slot included); initializer slots and any other venue-declared slot of class `pause`; a P-8 step that cannot be decoded, or that targets a watched contract and is not a fully decoded upgrade-only step (section 4.6); a token whose code matches no pinned template (section 8.1, for that token) | Paused and latched | Also paused: display reads return `unavailable` with reason `venue-paused`. Only "unavailable: venue program changed" and the time of the last observation are shown. |

Why the items after the owner, Safe and role items count as `authority` (the
fail-closed reading of D1): a wiring change can route trades and reads
through a contract with other controllers; a changed initializer slot can mean
a re-initialisation that resets the owner; a Safe transaction that targets a
watched contract and is not shown to be upgrade-only, or cannot be decoded,
can be a withdrawal or a role change;
and a token with unknown code has no reviewed code it could be an upgrade of.
None of them is shown to be a code change alone, so none gets the upgrade
banner.

Rules:

- **The kind is fixed per item in the baseline** (`pauseKind`, section 7.1),
  like the class. The one exception is the Safe nonce item of P-8: its own
  kind is `authority`, section 4.6 derives the kind of each step, and the
  item latches only through its pausing steps (section 4.1). A
  baseline may raise an item from `upgrade` to `authority` with a reason. It
  never lowers one from `authority` to `upgrade`: that would change this
  spec's reading of D1, so it needs a reviewed change of this spec, not a
  baseline.
- **Authority wins.** The venue's pause kind is `authority` if any latched or
  provisional change since the last baseline is `authority`, else `upgrade`.
  A sweep with both kinds gives an `authority` pause. An `upgrade` pause that
  later gains an `authority` change becomes an `authority` pause and stays so;
  nothing but a merged baseline PR followed by a complete matching finalized
  sweep clears either kind or turns one into the other.
- **Banner time.** `{time}` is the block timestamp of the earliest `firstSeen`
  block among the venue's `upgrade` changes (section 7.4), never the local
  clock. For a provisional pause (sections 4.3, 4.4) it is the unfinalized
  block's timestamp, and the banner is shown the same way.
- **Test networks.** As in section 4.1, a mismatch is counted and flagged with
  `pinDrift`, not paused; the recorded change carries its pause kind.
- **Four.meme and OpenFour in practice.** Their upgrades are executed by the
  shared owner Safe, so the Safe nonce moves in the same block as the
  implementation slot. A step that section 4.6 fully decodes as upgrade-only
  gives an `upgrade` pause: quotes and trading stop, and display reads
  continue with the banner, as D1 and the 9 Dec night settled row require.
  OpenFour's proxies are never in `plainUpgradeProxies` (rev-night-61 M3,
  section 4.6), so every OpenFour upgrade gives an `authority` pause, on
  OpenFour and on Four.meme classic, which shares the Safe. Every other
  owner-Safe step that pauses is `authority`. That is the
  fail-closed consequence of D1's own "roles" clause, not an owner question: a
  Safe transaction not shown to be upgrade-only may have changed roles or
  other authority the watcher cannot see (section 3.3). Two consequences
  follow. Until a P-8 decode source is qualified, every step is undecodable,
  so every owner-Safe transaction (about every 3 days, probe review X4),
  upgrades included, stops display reads too. After that, an upgrade bundled
  with other calls in one Safe transaction stays `authority`: 69 of the
  Safe's 171 executions bundled several calls, often an upgrade with
  configuration (SN3), and the 2026-12-03 TM2 upgrade also set slot `0x170`
  (section 4.6).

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
- **Re-baseline after an upgrade (D1 of 9 Dec evening,
  `res-evm-free-log-sources` L2).** A baseline PR that clears a pause in which
  any item of an upgrade surface changed (section 4.8: implementation or
  beacon slot, beacon target, code hash), whatever the venue's pause kind,
  must contain all of:
  1. the new keccak256 runtime code hashes of every changed contract, read at
     a finalized block after the change;
  2. the selector diff against the last baseline (added, removed and changed
     selectors), with names labelled "signature-database match, not verified
     source" where the source is closed (FM3); for an OpenFour contract, the
     code-hash diff (the old and new keccak256 hashes) together with item 3's
     re-simulation replaces the selector diff, because its bytecode is not
     read (rev-night-61 M3);
  3. the re-simulated authority table: the upgrade, withdraw, trade-block and
     role gates, re-run against the new code with `eth_call` and
     `eth_simulateV1` state overrides at a block after the change, as in
     section 4.7 step 3, including whether each listed proxy's `upgradeTo` is
     still plain (section 4.6, `plainUpgradeProxies`);
  4. the decoded Safe transaction that made the change (section 4.6), or
     "undecodable" with the reason.

  The PR then needs the CRITICAL review with two reviewers and Charlie's
  merge, like every baseline PR. The baseline file carries items 1 to 4 as
  its `rebaseline` record (section 7.2). The loader refuses a baseline whose
  `rebaseline` record is present but incomplete. A check in the implementing
  item's CI compares the baseline with the one it replaces on the trunk and
  fails the PR when an upgrade-surface value differs and the record is missing
  or incomplete; the review checklist for baseline PRs lists the same four
  items. For an OpenFour contract the record is complete with the code-hash
  diff in place of the selector diff, and a selector diff for it fails the
  check (rev-night-61 M3). A baseline PR without them clears no pause.
- **The first Four.meme baseline** comes from the probe's values only after
  both CRITICAL reviews of the probe pass (P8), with keccak256 code hashes read
  again at a new finalized block. Both reviews have run (section 10). The
  first returned blocking 0. The second, probe review 2, ran on Opus, counts
  under R7 of 9 Dec 23:26, and returned blocking 2. "Pass" therefore means:
  - its RV2 is resolved by folding its gaps G1 to G6 into this spec, which
    this version does (the appendix says where);
  - its RV1, owner question Q-RV1 asked together with Q-R2, is answered by
    Money 3 (A) of 10 Dec (section 10): the authority line is the Money 3 (A)
    text word for word, and the operator line carries both single keys
    (section 6.2). The C1 trading gate stays closed until its conditions are
    met (section 10), which keeps RV1's own disposition: no Four.meme curve
    token gets an executable preview, whatever this watcher's status. A first
    baseline can still be admitted for read-only coverage.
- **Fast path.** A baseline PR may be prepared by the section 4.7 script. That
  changes how fast the PR is written, not who approves it or what it must
  contain: a re-baseline after an upgrade needs items 1 to 4 above either
  way.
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
| `sweepIntervalSeconds` | 60 | 60 | Target time between finalized sweeps, with jitter. A Four.meme sweep with the section 8.1 list is about 160 reads: about 16 batches, about 18 s on one host at the default batch bounds, inside the official BSC endpoint's state window of about one minute (probe review 2 RV3). The direct halt reads of section 4.1 add one read per pinned creator id and one per swept token. |
| `earlyWarningIntervalSeconds` | 15 | 15 | Early-warning sweep of `pause` and `halt` items. If one host's batch bounds cannot fit both sweeps, the sweeps are spread over the listed hosts or this interval is lengthened in the baseline; the batch bounds are never loosened to make them fit. Its direct halt reads (section 4.1: every venue-scope `halt` item, every pinned creator id, every swept token) count against this budget and are never dropped to make it fit; if they do not fit, the baseline lowers `maxSweptTokens` or lengthens this interval. |
| `maxSweptTokens` (per venue) | set by the baseline PR, so that the early-warning sweep fits its interval at the measured batch bounds | set by the baseline PR (as for BSC) | Largest number of tokens whose token-scope `halt` items each sweep reads (section 8.1). The set holds the tokens with an open executable preview and the tokens whose halt or failed halt read has not cleared. When it is full, no new executable preview opens, and a token that cannot join it stays `venue-halted` or `rpc-error` until a finalized sweep reads it; no halt read in the set is dropped from a sweep to make the sweep fit. |
| `maxSweepAgeSeconds` | 900 | 900 | Wall-clock age of the last complete finalized sweep (the probe's 15-minute proposal, P-7). |
| `maxFinalizedLagSeconds` | 120 | 2700 | Age of the finalized block's timestamp versus the local clock. Larger means finality has stalled or the endpoint is behind. |
| `maxSweepRestarts` | 3 | 3 | Re-pins to a newer finalized block after a state-window error before the sweep counts as incomplete (section 3.1). |
| `maxBatchSize` (per host) | 10 | 10 | Calls per JSON-RPC batch. The official BSC endpoint refused 44 and passed 10 (probe review R3). |
| `minBatchSpacingMs` (per host) | 1,100 | 1,100 | Minimum time between two batches to one host (probe review R3). |
| `stateWindowSeconds` (per host) | measured per host; the official endpoint kept a pinned block's state for only about one minute (probe review 2 RV3) | measured per host; must reach the `finalized` block (about 20 minutes behind the head) for the host to serve finalized sweeps | Oldest block age, from its timestamp, whose state the host serves. Measured with a canary read by the implementing item and by each baseline PR (section 3.1). |
| `logs` (per host; absent means the host is never sent `eth_getLogs`) | measured per log host; PublicNode BSC served about 336k blocks and answered `[]` beyond (L1) | measured per log host; PublicNode Base served at least 12M blocks and failed with a 403 beyond (`res-evm-free-log-sources` section A2) | Verified log window in blocks behind the head, largest accepted block range, and the canary filter run before any `[]` is used (section 3.1). Set by the item that qualifies the log source and re-measured by each baseline PR. |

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
  (`authority-check-stale`). A failed halt read is the exception: its scope
  is `unavailable` (`rpc-error`) at once (section 4.1).
- An incomplete sweep in which some `pause` item already mismatches pauses at
  once. A mismatch is evidence enough; the missing items do not excuse it.
- A venue that has never had a complete sweep since start is `unknown`
  (`not-yet-checked`). A latched pause is persisted and survives a restart,
  and so is each P-8 Safe's saved state (cursor and checks, section 4.6). If
  that state is missing, unreadable or bound to another baseline digest, the
  venue is `unknown` (`not-yet-checked`), or stays paused under a saved latch,
  until section 4.6 has re-checked every step since the baseline nonce; it is
  never `observed` before that.

### 5.5 User-facing states

Exactly three states, from the shared `Evidence` vocabulary. The words
"safe", "secure", "trusted", "audited", "verified" and "protected" never
appear in watcher user text (section 9, test 14).

| State | Reason | User text (exact) | Effect |
| --- | --- | --- | --- |
| `observed` | none | "Venue authority checked at block {block} on {chain}, {age} ago. It matches Bark's reviewed record of {baselineDate}." followed by the venue disclosure (section 6) and any flags | Reads and display. Later trade paths may proceed only when every other gate also allows it (P8, outside audit). |
| `unknown` | `not-yet-checked` | "Venue authority: not checked yet." | Display reads with the label. No quotes, no routing, no executable preview. |
| `unknown` | `no-baseline` | "Venue authority: not reviewed yet." | As above. Every venue without a merged baseline is here. |
| `unavailable` | `venue-program-changed`, pause kind `upgrade` | "unavailable: venue program changed" on every trade surface. Banner on every display read: "upgraded at {time}, under review" | Paused (latched) for quotes, routing and executable previews. Display reads (prices, charts, pool and curve state, trade history) continue at once, each with the banner (D1 of 9 Dec evening, section 4.8). |
| `unavailable` | `venue-program-changed`, pause kind `authority` | "unavailable: venue program changed" | Paused (latched), display reads included: no prices, charts, pool or curve state or trade history are read or shown; only the paused text and the time of the last observation (D1 of 9 Dec evening, section 4.8). |
| `unavailable` | `venue-halted` | "unavailable: the venue has halted trading" | No quotes, no routing, no executable preview. Display reads continue, labelled with the status and the time of the last observation. Clears when a finalized sweep's direct read shows the halt cleared (section 4.1). For a creator-id or token scope, the same holds for the tokens of that scope only, while the venue stays `observed` (`scopedHalts`, section 7.4). |
| `unavailable` | `authority-check-stale` | "unavailable: venue authority check is out of date" | As for `venue-halted`; clears on the next matching complete sweep. |
| `unavailable` | `finality-stalled` | "unavailable: the network has not finalized recent blocks" | As for `venue-halted`. |
| `unavailable` | `chain-mismatch`, `mainnet-read-not-enabled`, `rpc-error` | "unavailable: venue authority cannot be checked" | As for `venue-halted`. An `rpc-error` from a failed halt read applies to that read's scope (section 4.1). |

`{age}` is measured from the block timestamp, not from the local clock (read
adapters spec section 5.1). `{time}` in the banner is the block timestamp of
section 4.8, shown in UTC in the reference string. Localised strings come from
`packages/i18n` in the implementing item; the English strings above are the
reference.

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
   - An authority line that an owner decision pins word for word replaces the
     template, and the template's parts do not apply to it: Four.meme and
     OpenFour pin the three sentences of Money 3 (A) of 10 Dec (sections 6.2
     and 6.2b).
2. **Operator line,** when a second authority tier exists. Example:
   "Venue operators can halt trading in this token."
3. **Coverage line,** for each `unknown` coverage gap that bears on the
   authority. Example: "Other accounts may hold operator powers. Bark cannot
   list them yet."
4. **Watch line.** "Checked at block {block} on {chain}, {age} ago. If the
   venue's code or admin changes, Bark pauses this venue until the change is
   reviewed."
5. **Timing line:** "A change can take effect before your transaction is
   included. Bark's pause comes after a change, not before." It is shown when
   the baseline's pinned `timingLine` flag is true (section 7.2). The flag is
   true for any venue whose authority line contains "with no delay", "None of
   this has a delay" (Money 3 (A) of 10 Dec) or "whether there is a delay is
   unknown", and the loader refuses a baseline that sets it false for such a
   line.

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

### 6.2 Four.meme curve tokens (BNB, C1 with the Money 3 (A) text)

Authority line, verbatim from Money 3 (A) of 10 Dec, all three sentences and
the final period included. It replaces the D2 text of 9 Dec evening, which
superseded the K4 wording ("can upgrade this contract and withdraw the BNB
and tokens held by the curve, with no delay"), which superseded the C1
wording ("withdraw the BNB in the curve"), which itself replaced the probe's
Q-FM1 wording. Section 1 keeps the superseded texts for history. The text
covers the token inventory the Safe can also withdraw (probe review X1, W2)
and, since D2, its power to block buys and sells. That power rests on three
paths (bytecode review R1, R2 and its BC1 check; bytecode reading plus
simulation, not source verification):

- **Halt registry (R1).** Every TM2 buy and sell asks the Safe-owned proxy
  `0xbf7b46eb…37ef` `isHalted(creatorId)` and reverts "Halted" when it is
  true. Its `halt(uint256,bool)` is open to OPERATOR or the owner, so the Safe
  can halt every token of a creator id at once.
- **`withdrawEth` (BC1).** After the Safe withdraws the curve's BNB, later
  sells revert (simulated: "Address: insufficient balance").
- **Trade gate revert path (R2).** The Safe sets the trade gate in TM2 slot
  `0x170` and owns its proxy. TM2 calls the gate only for ERC20-quoted tokens,
  and a gate that reverts blocks their buys and sells (simulated; a
  BNB-quoted buy succeeds while the gate reverts).

The Safe can also suspend trading in a single TM2 token (`suspendTrading`,
`res-fourmeme-impl-bytecode` section 2). That is not only an owner power:
`suspendTrading` is open to OPERATOR or the owner. Today one EOA,
`0x5c2356f0…5e2a`, holds OPERATOR on TM1, TM2 and the trade gate, and in
simulation its `suspendTrading(token, true)` alone made the next buy and the
next sell of a live curve token revert `Disabled` (probe review 2 RV1 and
section 2, block 138,421,005). Money 3 (A) states this plainly in its second
sentence: a single venue key can also stop buys and sells. That covers this
EOA and the deployer EOA `0xe096774f…f603`, which can halt every token of a
creator id through the halt registry alone (bytecode review R1). The halt
emits no event, so the watcher reads the halt state directly (sections 4.1
and 8.1). The authority line of Money 3 (A), pinned as one line:

> Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells. A single venue key can also stop buys and sells. None of this has a delay.

Companion lines (proposed wording; pinned when the first Four.meme baseline PR
merges):

- Operator line: "Venue operators can halt trading in this token and change
  the launch fee; for tokens on the older token manager they can also change
  the trading fee. A single operator account can do this alone, at any time."
  (FM5; the probe simulated `suspendTrading` and `setLaunchFee` behind the
  operator role. Two single keys are verified, each by simulation. The
  EIP-7702-delegated deployer EOA `0xe096774f…f603` holds OPERATOR on the
  halt registry, and one `halt` call from it halted creator id 9, which
  covers 23 of the 24 newest TM2 tokens (bytecode review R1). The EOA
  `0x5c2356f0…5e2a` holds OPERATOR on TM1, TM2 and the trade gate; alone, it
  suspended one TM2 token and set TM1's trading fee rate to 200 (probe review
  2 RV1, RV4).) Money 3 (A) of 10 Dec answers Q-R2 with Q-RV1 (section 10):
  the authority line states plainly that a single venue key can also stop
  buys and sells, and this operator line keeps carrying both single keys.
  The C1 trading gate stays closed until its conditions are met
  (sections 5.2 and 10).
- Coverage line: "Other accounts may hold operator powers. Bark cannot list
  them yet." (Roles are not enumerable and logs are not free, FM4.)
- Watch line and timing line as in section 6.1.

The authority line describes the owner Safe `0x161dd0cf…5b71` as the probe,
its review and the bytecode reading read it: owner of TokenManager V1,
TokenManager2, Helper3, the TRADING_FEES and TOKEN_SWAP proxies (probe review
X7), the trade-gate proxy `0x0e562459…018f`, the two hard-wired dependency
proxies `0xbf7b46eb…37ef` (the halt registry) and `0x09b44a63…ef13`
(`res-fourmeme-impl-bytecode` section 1), the trade-path proxy
`0xee561740…38ed` and the launch-fee receiver `0xd8762720…b130` (bytecode
review R4); threshold 3 of 7 owners; no module, no guard, no timelock.
If any of those facts changes, the venue pauses (section 4.2) and the text is
re-reviewed with the new baseline. The text applies to curve tokens only.
A graduated token shows the PancakeSwap v2 disclosure.

### 6.2b OpenFour tokens (BNB, K3)

OpenFour needs its own baseline under this spec (section 8.2); it does not
share Four.meme classic's. Until that baseline merges, OpenFour is `unknown`
(`no-baseline`). Authority line: Money 3 (A) of 10 Dec names OpenFour
explicitly, as D2 did, so its text applies here too. It is pinned with the
first OpenFour baseline after OpenFour's own read-only authority probe
re-simulates the upgrade, withdraw and trade-blocking rights (not yet done for
OpenFour, `res-openfour-terms` section 2.3), by simulation only (rev-night-61
M3):

> Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells. A single venue key can also stop buys and sells. None of this has a delay.

If that probe shows the Safe's powers over OpenFour differ (for example, no
withdraw path or no way to block trades), or finds no single key that can
stop OpenFour buys and sells, the difference goes to Charlie in the baseline
PR. Charlie confirms any wording that differs from Money 3 (A). Watch line
and timing line as in section 6.1 (`timingLine` true). Coverage line while
OpenFour's implementations stay unread (rev-night-61 M3, section 8.2): "Bark
has not read this venue's contract code. Its powers are inferred from the
owner account."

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

### 7.0 Extensions to the read adapters types

Three things this spec needs are not in PR #60's types. They are declared here
as watcher-local extensions and listed as open points for PR #60 (section 10):

```ts
// PR #60: BlockSelector = { tag: "safe" | "finalized" } | { blockHash }.
// Section 3.1 also needs a retry by number, and section 4.3 a `latest` read on BSC.
type PinnedBlock = BlockSelector | { readonly blockNumber: bigint };
type EarlyWarningBlock = PinnedBlock | { readonly tag: "latest" };

// PR #60's CallRecord.selector is a 4-byte function selector. Storage and code
// reads have none, so the watcher records what it read instead.
type WatchCallRecord = Omit<CallRecord, "selector"> & {
  readonly read:
    | { readonly kind: "call"; readonly selector: Hex }
    | { readonly kind: "storage"; readonly slot: Hex }
    | { readonly kind: "code" }
    | { readonly kind: "block"; readonly number: bigint };
};
```

`pinDrift` is a field of PR #60's `Observation<T>`; the watcher's own status
carries it too (section 7.4).

### 7.1 Watch items

```ts
type ChangeClass = "pause" | "halt" | "flag" | "resweep";
type PauseKind = "upgrade" | "authority";                  // section 4.8 (D1 of 9 Dec evening)

type WatchRead =
  | { readonly kind: "storage"; readonly slot: Hex }
  | { readonly kind: "code-hash"; readonly at: "self" | { readonly addressFromItem: string } }
  | { readonly kind: "call"; readonly selector: Hex; readonly args: Hex; readonly returns: AbiReturn }
  | { readonly kind: "safe-owners" }                       // sorted set digest plus the list
  | { readonly kind: "safe-modules"; readonly pageSize: number; readonly safeVersion: string } // section 3.2 pagination rule
  | { readonly kind: "safe-nonce"; readonly decode: true }  // P-8, section 4.6: class "pause", kind "authority", compared with the Safe's cursor
  | { readonly kind: "has-role"; readonly role: Hex; readonly account: EvmAddress }
  | { readonly kind: "role-admin"; readonly role: Hex };

type AbiReturn = "address" | "bool" | "uint256" | "bytes32" | "string" | "address[]";

type HaltScope =                                         // class "halt" only (section 4.1)
  | { readonly kind: "venue" }                           // e.g. TM2 `_tradingHalt`
  | { readonly kind: "creator-id"; readonly creatorId: bigint } // one item per creator id the baseline pins (section 8.1)
  | { readonly kind: "token" };                          // read once per swept token, keyed by its address (section 8.1)

interface WatchItem {
  readonly id: string;                 // stable, e.g. "fourmeme/bsc/tm2/eip1967-implementation"
  readonly contract: EvmAddress;
  readonly role: string;               // "token-manager-2", "owner-safe", "helper3", ...
  readonly read: WatchRead;
  readonly expected: Hex;              // canonical encoding of the baseline value (32-byte word, keccak256 for sets and code)
  readonly class: ChangeClass;
  readonly pauseKind: PauseKind | null; // non-null exactly for class "pause"; never lowered to "upgrade";
                                        // the P-8 nonce item is class "pause", kind "authority"; it latches only
                                        // through its pausing steps, and section 4.6 derives each step's kind
  readonly haltWhen?: "differs" | "zero"; // class "halt" only: halted while the value differs from `expected` (default)
                                          // or while it is zero (e.g. AddressSet `size()`, section 8.1)
  readonly haltScope?: HaltScope;         // class "halt" only, and required there; always read directly by eth_call
                                          // or eth_getStorageAt, never from an event or a log (section 4.1)
  readonly flagWhen?: "differs" | "differs-or-zero"; // class "flag" only: flagged when the value differs from `expected`
                                                     // (default), or also while it reads zero, even when `expected`
                                                     // is zero (off-chain `signer()` items, SN6)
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

interface LogBounds {                  // section 3.1 (res-evm-free-log-sources L1)
  readonly windowBlocks: bigint;       // verified log window behind the head; a block outside it is "unavailable"
  readonly maxRangeBlocks: bigint;     // largest eth_getLogs block range the host accepted
  readonly canary: {                   // run in the same sweep before any `[]` from this host is used
    readonly address: EvmAddress;      // a contract that logs in practically every block (e.g. the wrapped native token)
    readonly topic0: Hex;
    readonly edgeMarginBlocks: bigint; // canary block = head - windowBlocks + edgeMarginBlocks
  };
  readonly measuredAt: BlockRef;       // block of the measurement that set windowBlocks
}

interface EndpointBounds {             // section 3.1; a host not listed is not used
  readonly host: string;               // host only, no path or query string
  readonly maxBatchSize: number;       // default 10 (probe review R3)
  readonly minBatchSpacingMs: number;  // default 1100 (probe review R3)
  readonly stateWindowSeconds: number; // measured with a canary read; re-measured by each baseline PR
  readonly windowMeasuredAt: BlockRef; // block of the canary read that measured it
  readonly logs: LogBounds | null;     // null: never sent eth_getLogs (section 3.1)
}

interface StalenessBounds {
  readonly sweepIntervalSeconds: number;
  readonly earlyWarningIntervalSeconds: number;
  readonly maxSweepAgeSeconds: number;
  readonly maxFinalizedLagSeconds: number;
  readonly maxSweepRestarts: number;   // default 3 (section 3.1)
  readonly maxSweptTokens: number;     // section 5.3: tokens whose token-scope halt items each sweep reads
  readonly endpoints: readonly EndpointBounds[];
}

interface PinnedDisclosure {
  readonly authorityLine: string;      // literal; Four.meme and OpenFour: the three sentences of Money 3 (A) of 10 Dec
                                       // (supersedes D2, K4 and C1); an owner-pinned line overrides the section 6.1 template
  readonly operatorLines: readonly string[];
  readonly coverageLines: readonly string[];
  readonly timingLine: boolean;        // section 6.1 line 5; the loader refuses false when authorityLine says "with no
                                       // delay", "None of this has a delay" or "whether there is a delay is unknown"
}

interface AuthorityBaseline {
  readonly schema: 1;
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly readAt: BlockRef;           // finalized block the expected values were read at
  readonly sourceReport: string;       // e.g. "res-fourmeme-authority-probe (2026-12-09), reviewed by ..."
  readonly admittedBy: string;         // the merged PR, filled in by that PR
  readonly items: readonly WatchItem[];
  readonly p8Safes: readonly EvmAddress[];          // Safes whose executed transactions are decoded (section 4.6)
  readonly safeDelegateTargets: readonly {          // section 4.6: the only delegatecall targets a P-8 decode accepts
    readonly address: EvmAddress;                   // today the Safe v1.3.0 MultiSendCallOnly
    readonly codeHash: Hex;                         // keccak256; a different code hash makes the step undecodable
    readonly kind: "multisend-call-only";
  }[];
  readonly plainUpgradeProxies: readonly EvmAddress[]; // section 4.6 points 1-2, from the re-derived authority table; holds only for each proxy's baseline implementation;
                                                       // never an OpenFour proxy (rev-night-61 M3; the loader refuses one)
  readonly tokenCodeTemplates: readonly Hex[];      // keccak256 runtime code hashes a venue token may have (section 8.1)
  readonly coverageGaps: readonly CoverageGap[];
  readonly bounds: StalenessBounds;
  readonly disclosure: PinnedDisclosure;
  readonly rebaseline: RebaselineRecord | null;     // section 5.2; required when an upgrade-surface value changed
}

interface RebaselineRecord {           // section 5.2 (D1 of 9 Dec evening, res-evm-free-log-sources L2)
  readonly replaces: Hex;              // digest of the baseline this one replaces
  readonly codeHashes: readonly { readonly address: EvmAddress; readonly keccak256: Hex; readonly readAt: BlockRef }[];
  readonly selectorDiff: readonly (
    | {
        readonly contract: EvmAddress;
        readonly kind: "selectors";
        readonly added: readonly Hex[];
        readonly removed: readonly Hex[];
        readonly changed: readonly Hex[];
        readonly nameSource: "verified-abi" | "signature-database";
      }
    | {                                // OpenFour (rev-night-61 M3): its bytecode is not read, so no selectors;
        readonly contract: EvmAddress; // the re-simulated authorityTable below stands in for the diff
        readonly kind: "code-hash-only";
        readonly before: Hex;          // keccak256 recorded in the replaced baseline
        readonly after: Hex;           // keccak256 read after the change
      }
  )[];                                 // the loader refuses a "selectors" entry for an OpenFour contract
  readonly authorityTable: readonly {
    readonly contract: EvmAddress;
    readonly gate: "upgrade" | "withdraw" | "trade-block" | "role";
    readonly result: string;           // e.g. "upgradeTo: owner only; STATICCALL proxiableUUID() only, no DELEGATECALL; writes only the implementation slot"
    readonly simulatedAt: BlockRef;
  }[];
  readonly safeTransactions: readonly SafeExecutionCheck[]; // the step(s) that made the change; may be undecoded, with the reason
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
  readonly token: EvmAddress | null;   // a token-scope halt item: the swept token it was read for; else null
  readonly actual: Evidence<Hex>;      // unavailable with a reason when the read failed
  readonly matches: boolean | null;    // null when the read failed
  readonly call: WatchCallRecord;      // section 7.0
}

interface SafeCall {                    // section 4.6
  readonly to: EvmAddress;
  readonly operation: "call" | "delegatecall"; // the Safe's `operation` 0 or 1; inner calls of MultiSendCallOnly are always "call"
  readonly via: EvmAddress | null;      // the pinned delegate target an inner call came through, else null
  readonly selector: Hex | null;
  readonly data: Hex | null;            // full call data when decoded (point 2 compares the upgradeTo address)
  readonly value: bigint;
}

type UndecodedReason =                  // section 4.6, "Undecodable", cases 1 to 6; structural only
  | "no-decode-source"                  // 1
  | "fetch-failed"                      // 2: also fewer transactions listed than the nonce moved
  | "block-or-event-missing"            // 3: block not found inside the state window, or no matching event (L1, SN2)
  | "unpinned-delegate-target"          // 4: delegatecall to an address not in safeDelegateTargets, or a different code hash
  | "malformed-multisend"               // 5: records cut short, trailing bytes, or an inner operation other than call
  | "unparsable-target";                // 6: a `to` that is not a 20-byte address

interface SafeExecutionCheck {          // section 4.6, one per nonce step
  readonly safe: EvmAddress;
  readonly nonce: bigint;
  readonly block: BlockRef | null;      // block in which the nonce moved, when known
  readonly calls: readonly SafeCall[];  // the Safe-level call, or the inner calls of a pinned delegate target
  readonly decoded: boolean;            // false exactly when undecodedReason is set; a missing ABI never makes it false
  readonly undecodedReason: UndecodedReason | null;
  readonly touchesWatched: boolean;     // any call targets a watched contract (section 4.6)
  readonly upgradeOnly: boolean;        // points 1 to 3 of section 4.6 all shown
  readonly result: "pause" | "flag";    // pause when !decoded or touchesWatched
  readonly pauseKind: PauseKind | null; // "upgrade" only when decoded && upgradeOnly; "authority" for every other pause; null for a flag
}

interface P8SafeState {                 // section 4.6, "Cursor and saved state"; persisted with the latch, one per P-8 Safe
  readonly safe: EvmAddress;
  readonly baselineDigest: Hex;         // used only with this baseline; any other digest counts as missing state
  readonly cursor: {                    // every step up to this nonce has a saved check
    readonly nonce: bigint;             // starts at the baseline nonce (the nonce item's `expected`)
    readonly block: BlockRef;           // the finalized read that showed it; starts at the baseline's readAt
  };
  readonly checks: readonly SafeExecutionCheck[]; // every step since the baseline nonce, in nonce order; never decoded again
}

interface AuthoritySweep {
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly kind: SweepKind;
  readonly block: BlockRef | null;     // null only when no block could be pinned
  readonly baselineDigest: Hex;
  readonly results: readonly WatchResult[];
  readonly safeExecutions: readonly SafeExecutionCheck[];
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
  readonly firstSeen: BlockRef;        // number, hash and timestamp; section 4.3 checks this hash at finality
  readonly finality: "provisional" | "confirmed"; // unfinalized block vs final block
  readonly pauseKind: PauseKind;       // from the item (section 4.8); a P-8 step's kind comes from section 4.6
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

interface ScopedHalt {                 // section 4.1: a creator-id or token scope that is unavailable while the venue is observed
  readonly scope: HaltScope;           // kind "creator-id" or "token"
  readonly token: EvmAddress | null;   // the token, for kind "token"
  readonly reason: "venue-halted" | "rpc-error"; // halted, or a failed or unchecked halt read
  readonly itemId: string;
  readonly seenAt: BlockRef;           // the direct read that set it; only a finalized sweep's direct read clears it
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
      readonly scopedHalts: readonly ScopedHalt[]; // their tokens get no quote, routing or executable preview (section 4.1)
      readonly disclosure: RenderedDisclosure;
      readonly pinDrift?: true;        // test networks only: a pause mismatch was counted, not paused (section 4.1)
      readonly drift?: readonly ItemChange[];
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
      readonly pauseKind: PauseKind | null;   // venue-program-changed only; "authority" if any change is (section 4.8)
      readonly displayReads: "allowed" | "refused"; // "refused" exactly when pauseKind is "authority"
      readonly displayBanner: string | null;  // section 5.5 banner when pauseKind is "upgrade", else null
      readonly latched: boolean;       // true only for venue-program-changed confirmed at a finalized block
      readonly changes: readonly ItemChange[];
      readonly lastObserved: BlockRef | null;
      readonly userText: string;       // exactly the section 5.5 text for `reason`
    };
```

### 7.5 Watcher

```ts
interface HaltRead {                   // section 4.4: one direct halt read made inside one check
  readonly itemId: string;
  readonly scope: HaltScope;
  readonly halted: Evidence<boolean>;  // unavailable (rpc-error) when the read failed or the host is not a checked host
  readonly block: BlockRef;            // must be the quote's block, or the quote is refused
  readonly endpoint: string;           // host only
}

interface QuoteCheck {                 // section 4.4
  readonly status: VenueAuthorityStatus;       // the venue's status after this check
  readonly token: EvmAddress;
  readonly creatorId: Evidence<bigint> | null; // null for a venue without a creator-id halt; else derived at the quote's
                                               // block as TM2 derives it (section 8.1); not observed or not pinned: no quote
  readonly haltReads: readonly HaltRead[];     // fresh only: made in this check, at the quote's block, from a checked host
  readonly quoteAllowed: boolean;      // true only when the status allows quotes and every halt that applies to the
                                       // token has a fresh read in haltReads that shows no halt
}

interface EvmAuthorityWatcher {
  /** Runs one sweep of the committed baseline. Never writes a baseline. */
  sweep(venue: EvmVenueId, chain: Caip2Evm, kind: "finalized" | "quote-time", at: PinnedBlock): Promise<AuthoritySweep>;
  sweep(venue: EvmVenueId, chain: Caip2Evm, kind: "early-warning", at: EarlyWarningBlock): Promise<AuthoritySweep>;

  /** Current status from the stored sweeps and the latch; pure over its inputs and `nowMs`. */
  status(venue: EvmVenueId, chain: Caip2Evm, nowMs: bigint): VenueAuthorityStatus;

  /** Section 4.4: pause items, P-8 nonces and the token's halt reads at the quote's own block. The check
      before the user signs calls it again at its own block (section 8.1). */
  checkAtQuote(venue: EvmVenueId, chain: Caip2Evm, token: EvmAddress, quoteBlock: BlockRef): Promise<QuoteCheck>;
}
```

There is deliberately no `acceptBaseline`, `clearPause` or `override` method.

## 8. Initial watch lists

### 8.1 Four.meme (BNB `eip155:56`)

From the probe's sections 3 and 4, extended by the probe review's W1, W4 to
W6, by the bytecode reading's section 4 (BC2, BC3), by the bytecode review's
R1 to R5 (its section 4, P-11 to P-13), by probe review 2's G1 to G6, by
the Safe history's SN5 and SN6, and by Money 3 (A) of 10 Dec (direct halt
reads). Values are not repeated here; they enter only through the first
baseline PR (section 5.2). Contracts: TokenManager V1 `0xEC4549ca…bFbC`,
TokenManager2 `0x5c952063…762b`, Helper3 `0xF251F83e…6034`, TRADING_FEES `0x293ef544…a310`,
TOKEN_SWAP `0x53fc1f92…6bb1` (a UUPS-style proxy owned by the owner Safe,
upgraded twice, probe review X2/X7), WHITE_LIST `0xa285353b…8cf9` (no proxy,
owned by the EIP-7702-delegated deployer EOA, X7), owner Safe
`0x161dd0cf…5b71`, fee-recipient Safe `0x48735904…30b9`, factory
`0x8d369b8c…2953`.

TM2's dependencies, from `res-fourmeme-impl-bytecode` section 1 and the
bytecode review's section 1 (bytecode reading, not source verification; only
AddressSet is source-verified). Where the bytecode review simulated a
behaviour, it says so:

- **Trade gate** `0x0e562459…018f`, the address in TM2 slot `0x170`. TM2
  calls it (`STATICCALL` of `9c7de05e(quote)`) only for ERC20-quoted tokens
  and only when the slot is non-zero; BNB-quoted tokens never reach it. Its
  true or false answer only picks an address that TM2 passes into library A
  (role there unverified); it is not an allow or deny. Only a revert blocks a
  trade, and then only for ERC20-quoted tokens: their buys, sells,
  `createToken` and graduation (bytecode review R2, simulated: a BNB-quoted
  buy succeeds while the gate reverts, and an ERC20-quoted buy reverts with
  the gate's data). This corrects BC2, which said every buy, sell and
  `addLiquidity` calls the gate. It is an ERC1967 proxy (implementation
  `0xabb79298…38d3`) whose `owner()` is the owner Safe. The owner sets the
  slot (TM2 selector `ffb9a536`, event topic `0xea447ce7…`; the 2026-12-03
  upgrade transaction also set it, probe review X2).
- **Halt registry** `0xbf7b46eb…37ef` (TM2 getter `7cc6b9f9()`,
  implementation `0xc83bfc24…e148`), an ERC1967 proxy owned by the owner Safe.
  Every TM2 buy and sell calls `isHalted(creatorId)` (`0x5eefcead`) on it,
  with the creator id of the token's template, and reverts "Halted" when it
  is true. Its `halt(uint256,bool)` (`0x05a2f88d`) writes the mapping at slot
  `0x15f`, keyed by the creator id, and emits no event (bytecode review 2 N1,
  N4). It is open to OPERATOR or the owner, and the EIP-7702-delegated
  deployer EOA `0xe096774f…f603` holds OPERATOR there. Simulated: one
  `halt(9, true)` from that EOA made the next buy revert, and creator id 9
  covers 23 of the 24 newest TM2 tokens (bytecode review R1).
  Other OPERATOR holders are unknown (not enumerable). Names are
  signature-database matches.
- **Other hard-wired dependency proxy** `0x09b44a63…ef13` (TM2 getter
  `d67bdf1b()`, an `isAgent` registry by signature-database match,
  implementation `0x8366e7f3…cc89`), an ERC1967 proxy owned by the owner
  Safe; its use by TM2 is unverified (BC3). The deployer EOA `0xe096774f…f603`
  holds OPERATOR and DEPLOYER on it, and OPERATOR on TRADING_FEES; the effect
  of those roles is unverified (bytecode review R5). The halt registry's and
  this proxy's addresses are constants in TM2's code, so TM2's implementation
  code-hash item already covers the wiring; the watcher reads the proxies
  themselves.
- **Trade-path proxy** `0xee561740…38ed` (implementation `0xee49f189…ae5f`),
  an ERC1967 proxy owned by the owner Safe. TM2 puts it in the trade struct
  and passes it into library A on sells; its role there is unverified
  (bytecode review R4).
- **Launch-fee receiver** `0xd8762720…b130`, a plain contract (no proxy,
  source unverified) owned by the owner Safe; `createToken` sends the launch
  fee there (bytecode review R4).
- **Fixed code:** TM2 libraries A `0x28c4de81…8c96`, B `0x427ed4ea…cc4f`,
  C `0x477ce8f6…729d` and D `0xf1e38232…196f` (used by `createToken`, bytecode
  review R4); UniV3LPLocker `0x25c9c4b5…bd52` (`owner()` an unknown party,
  `0x296812aa…b50f`); LP_LOCKER `0x1600ceaf…946c` (`owner()` the
  EIP-7702-delegated deployer EOA). None is a proxy, so their code is expected
  never to change (BC3).
- **AddressSet** `0x5042c0fd…cdd2` (source-verified; `owner()` the 2-of-4
  fee-recipient Safe; a `size()` getter). Every buy, sell, `createToken`,
  `addLiquidity` and `migrate` picks an entry at `timestamp % size()`, so
  `size() == 0` reverts all of them (simulated), and the fee-recipient Safe
  can cause that with its owner-only `remove` (bytecode review R3).

Two more Safe-owned, upgraded proxies sit next to the trade path (SN5).
Etherscan lists both as ERC1967 proxies; their implementations, owners and
what they do are unread, so each is labelled "role unverified":

- `0x7043…3a17`: upgraded in Safe transaction #80 (`0x053020a6…c526`,
  2026-07-28) in the same multiSend as a TM2 upgrade. In #169
  (`0x8a07dea9…d1db`, 2026-12-04) the Safe granted OPERATOR on it to
  `0x5c2356f0…5e2a`, set its signer, and revoked the roles of the old
  operator and of the deployer EOA.
- `0x1956…cfe7`: its operator was rotated to `0x5c2356f0…5e2a` in #128
  (`0x9d89088c…b7df`, 2026-10-30), in the same multiSend as TOKEN_SWAP's.

The Safe history gives only these short address forms. The first baseline PR
reads the full addresses read-only from those Safe transactions; they are never
completed by guessing.

Every contract above is a watched contract for P-8 (section 4.6): an owner-Safe
or fee-recipient-Safe transaction that targets any of them pauses, even when no
watched value changes.

| Items | Class | Probe trigger |
| --- | --- | --- |
| For TM1, TM2, Helper3, TRADING_FEES and TOKEN_SWAP: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | P-1, P-2, P-3 (TOKEN_SWAP: W5) |
| Initializer slot 0 of each proxy and of each implementation (proxies 1, implementations `0xff` in the probe; TOKEN_SWAP's values read by the baseline PR) | pause | P-2 (re-initialisation) |
| TOKEN_SWAP pause or halt getter, if its decoded selectors have one | pause | W5 (routing contract; whether Helper3 routes through it is unknown) |
| WHITE_LIST: `owner()` and runtime code hash | pause | W5 |
| Owner Safe: singleton, `VERSION()`, threshold, owner set, modules, guard, fallback handler | pause | P-4 |
| Owner Safe and fee-recipient Safe `nonce()` | pause (authority), compared with the Safe's P-8 cursor; each new step classed by section 4.6, and only pausing steps latch (section 4.1) | W1; probe review 2 G1 |
| Helper3 `TM`, `TM2`, `PANCAKE_FACTORY`, `PANCAKE_V3_FACTORY`, `WETH`, `WHITE_LIST`, `TOKEN_SWAP`; TM2 `WETH`, `TRADING_FEES`, `_tokenCreator` | pause | P-5 (`WHITE_LIST`, `TOKEN_SWAP`: W5) |
| Role admin of `ROLE_DEPLOYER` and `ROLE_OPERATOR` on TM1 and TM2; `hasRole` of each known holder on TM1 and TM2 (the factory, and the operator EOA `0x5c2356f0…5e2a` found by `res-evm-free-log-sources`) | pause | FM5, W6 |
| TM2 `_feeCollectors(x)` for each member of the known collector set pinned in the baseline (today `0x5c2356f0…5e2a`, probe review X3) | pause (any change of a known member) | W4 |
| TM2 trade-gate slot `0x170` (read with `eth_getStorageAt`; a wiring slot) | pause (authority) | BC-P8; reason (bytecode review R2): can block ERC20-quoted trades by reverting; its answer also routes an address into library A (semantics unverified) |
| Trade gate proxy `0x0e562459…018f`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | BC-P8 (same reason) |
| Trade gate `0x0e562459…018f`: `hasRole(OPERATOR, 0x5c2356f0…5e2a)` (role id pinned by the baseline PR) | pause (authority) | Safe transaction #168 granted it (`res-fourmeme-safe-nonce-history` Appendix A row 168, SN1; what an OPERATOR can do on the gate is unread); the gate can block ERC20-quoted trades by reverting (bytecode review R2). Shared with OpenFour (section 8.2) |
| Halt registry `0xbf7b46eb…37ef` and dependency proxy `0x09b44a63…ef13`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` (`0x09b4` labelled "use unverified") | pause | BC-P9 (BC3); for the halt registry also bytecode review R1 (P-11) |
| Halt registry: `hasRole` of OPERATOR and of DEPLOYER for the deployer EOA `0xe096774f…f603`; the role admin of both roles (role ids pinned by the baseline PR; if the contract has no role-admin getter, a coverage gap, never a pass) | pause (authority) | bytecode review R1 (P-11): that EOA can halt buys and sells alone |
| `hasRole` of OPERATOR and of DEPLOYER for `0xe096774f…f603` on `0x09b44a63…ef13`; `hasRole` of OPERATOR for it on TRADING_FEES | pause (authority) | bytecode review R5 (effect of the roles unverified) |
| Trade-path proxy `0xee561740…38ed`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` (labelled "use unverified") | pause | bytecode review R4 (P-13) |
| Launch-fee receiver `0xd8762720…b130`: runtime code hash; `owner()` | pause (code hash: upgrade; `owner()`: authority) | bytecode review R4 (P-13) |
| SN5 proxies `0x7043…3a17` and `0x1956…cfe7` (each "role unverified"): implementation, admin and beacon slots; code hash of proxy and implementation; `owner()`; `hasRole(OPERATOR, 0x5c2356f0…5e2a)` (role id pinned by the baseline PR) | pause (slots and code hashes with the kinds of section 4.2; `owner()` and the role: authority) | SN5: Safe-owned and upgraded next to the trade path; Safe transactions #169 and #128 granted the role |
| `0x7043…3a17` `signer()` | flag (`flagWhen: "differs-or-zero"`) | SN5, SN6 (#169 set it) |
| Code hash of TM2 libraries A, B, C and D, UniV3LPLocker and LP_LOCKER | pause (upgrade) | BC-P10 (BC3; not proxies, expected never to change); library D: bytecode review R4 (P-13) |
| AddressSet `owner()` | pause (authority) | bytecode review R3 (P-12) |
| AddressSet `size()` | halt while zero (`haltWhen: "zero"`, section 7.1) | bytecode review R3 (P-12): `size() == 0` reverts every buy, sell, `createToken`, `addLiquidity` and `migrate` (simulated) |
| AddressSet `size()` changing to another non-zero value | flag | bytecode review R3 (set changes stay flags) |
| TM2 launch fee (TM2 slot `0x163`; on TM1 that slot is the trading fee rate, below); `owner()` of UniV3LPLocker and LP_LOCKER | flag | BC-Fx (TM2's `0x164` and `0x161` are already in the TM2 flag row below) |
| TM2 `_tradingHalt` | halt | P-6 |
| TM1 trading-halt flag (getter or slot pinned from TM1's decoded selectors; if TM1 has none, a coverage gap, never a pass) | halt | W5 (TM1 holds about 199 BNB the Safe can withdraw) |
| Halt registry `0xbf7b46eb…37ef`: `isHalted(uint256)` (`0x5eefcead`) for each creator id the baseline pins, or its `halt` mapping (slot `0x15f`, keyed by the id); the first baseline PR pins which read and the ids in use | halt (scope: creator id; read directly in every finalized and early-warning sweep and at every quote, section 4.1) | Money 3 (A) of 10 Dec (Charlie's condition); bytecode review R1 (P-11); bytecode review 2 N1, N4 (`halt` emits no event) |
| TM2 per-token status, for each swept token (getter or slot named by the first baseline PR; until then a coverage gap and no TM2 executable preview) | halt (scope: token; read directly in every sweep, values classified as at quote time, below) | Money 3 (A) of 10 Dec; probe review 2 G4 |
| TM2 `_feeRecipient` (TM2 slot `0x161`), `_tradingFeeRate` (TM2 slot `0x164`), `_referralRewardKeeper`, `_referralRewardRate`; TM2 `signer()` (`flagWhen: "differs-or-zero"`; it read zero for about 27 hours, Safe transactions #124 to #127) | flag | probe section 4 re-disclose list, FM6, SN6 |
| TM1 fee recipient (TM1 slot `0x161` per the bytecode reading, or its getter; owner-only `setFeeRecipient`); TM1 `signer()` (`flagWhen: "differs-or-zero"`; zero since 2026-10-29, so flagged from the first sweep; what a zero signer does to `createToken` is unverified) | flag | W5, SN6 |
| TM1 trading fee rate (TM1 slot `0x163`, written by `setTradeFeeRate` `0x2730d1f9`; live value 100), TM1 slot `0x164` (written by the unnamed `0x0d6ebdee`; meaning unverified) and TM1 launch fee (TM1 slot `0x162`, `setLaunchFee`), each read with `eth_getStorageAt` | flag (re-disclose) | probe review 2 G6 and RV4; `res-fourmeme-impl-bytecode` Q3; bytecode review 2 (writes at TM1 offsets `0xf39`, `0xc83` and `0x14ca`): OPERATOR or owner can set all three with no bound seen, and one key holds OPERATOR today (in simulation `0x5c2356f0…5e2a` set the rate to 200) |
| Factory `owner()`; code of each Safe signer and of the WHITE_LIST owner (EIP-7702 delegations); fee-recipient Safe threshold and owner set | flag | FM5 |
| TM2 `_templateCount` | resweep | activity |

Coverage gaps: other holders of `ROLE_OPERATOR` and `ROLE_DEPLOYER`; other fee
collectors (the `_feeCollectors` mapping is not enumerable; P-8 decoding of
`setFeeCollector` closes this gap for collectors the owner Safe adds, and it
stays `unknown` until a decode source is qualified); upgrade and ownership
history; implementation source (FM3, FM4); the roles of the other contracts
the Safe upgrades (probe review X2); other holders of OPERATOR and DEPLOYER on
the halt registry, on `0x09b44a63…ef13` and on TRADING_FEES (not enumerable;
bytecode review R1, R5), which matter most on the halt registry, where any
OPERATOR can halt buys and sells alone; other OPERATOR holders on the trade
gate, and the gate's configuration (unread; SN1, R2); which creator ids exist
and what `creatorId` means (R1); what the trade gate, the halt registry's other
functions, `0x09b44a63…ef13`, `0xee561740…38ed` and `0xd8762720…b130` do
(their implementations are unread, BC2, BC3, R4; the reports propose
`res-fourmeme-gate-and-deps` and `res-fourmeme-halt-and-roles` for them);
what `0x7043…3a17` and `0x1956…cfe7` do, and their other OPERATOR holders
(SN5); TM2's per-token status getter or slot, until the first baseline PR
names it (below); TM1's per-token state, whose operator-or-owner setter
`a34aa3d2` is unread (below); and the recipients of OPERATOR `addLiquidity`
inside library A (section 4.6, Reserve balances).

Per token, at quote time (these two checks are not part of the sweep):
`getTokenInfo` must name a pinned manager (read adapters spec section 6.4),
and the keccak256 of the token's runtime code must equal one of the
`tokenCodeTemplates` pinned in the baseline (section 7.2), read from the
venue's token templates by the baseline PR. The watcher never records a
token's code on first sight and trusts it later. A token whose code matches no pinned template is `unavailable` with
reason `venue-program-changed` and pause kind `authority` for that token
(section 4.8); a token whose code cannot be read is
`unavailable` (`rpc-error`). Neither is ever accepted.

**Creator-id halt, read directly (Money 3 (A) of 10 Dec).** The halt state
of a creator id is read by `eth_call` of `isHalted(uint256)` (`0x5eefcead`)
on the halt registry `0xbf7b46eb…37ef`, or by `eth_getStorageAt` of its `halt`
mapping (slot `0x15f`, keyed by the id), never from an event or a log,
because `halt` emits none (bytecode review 2 N4). It is read:

- in every finalized and early-warning sweep, for every creator id the
  baseline pins (one `halt` item of scope creator id per id; the first
  baseline PR pins the ids in use, which stay a coverage gap until then);
- at every quote, for the quoted token's creator id, at the quote's block, as
  a fresh read (section 4.4);
- again in the check before the user signs, as for the TM2 per-token status
  below.

The token's creator id is derived at the read's block the way TM2 derives it
from the token's template (bytecode review R1; library B's derivation is not
decoded yet, bytecode review 2 N1, so the first baseline PR names it). A token
whose creator id cannot be derived, or is not pinned in the baseline, gets no
quote. True, seen by any of these reads, makes every token of that creator id
`unavailable` with reason `venue-halted` at once, not only the token being
quoted: quotes, routing and executable previews for all of them are refused,
their open previews stop being executable, display reads continue with the
status, and nothing latches. The halt clears when a finalized sweep's direct
read of that creator id returns false; from then on quotes resume if every
other gate allows them. A failed read, or one answered by a host that is not
a checked host, makes every token of that creator id `unavailable`
(`rpc-error`) at once, never "not halted" (section 4.1).

**TM2 per-token status, read directly.** At every quote, again in any later
check before the user signs, and in every finalized and early-warning sweep
for each swept token (`maxSweptTokens`, section 5.3: the tokens with an open
executable preview, and every token whose halt or failed read has not
cleared): the token's TM2 per-token status, by `eth_call` of its getter or
`eth_getStorageAt` of its slot at the read's block, never from an event or a
log (probe review 2 G4; probe review W6; Money 3 (A) of 10 Dec).
`suspendTrading(token, bool)` (`0x7ad4c7ab`, OPERATOR or owner, section 6.2)
switches one token between TRADING (0) and HALT (1), and `migrate` moves it
on to ADDING_LIQUIDITY (2) and COMPLETED (3) (names from
`res-fourmeme-impl-bytecode` Q2, bytecode reading). Then:

- TRADING (0) is the only value that allows a curve quote.
- HALT (1) makes that token `unavailable` with reason `venue-halted`, as for
  `isHalted`: quotes, routing and executable previews are refused, display
  reads continue with the status, and nothing latches. The halt clears when a
  finalized sweep's direct read shows TRADING again; then the token's quotes
  resume if every other gate allows them.
- ADDING_LIQUIDITY (2) and COMPLETED (3) mean the token is graduating or has
  graduated: no curve quote, and the token follows the read adapters spec's
  graduation rule (its section 6.4).
- Any other value gives no curve quote and is treated like a failed read.
- A failed read is `unavailable` (`rpc-error`), never "not suspended"
  (section 4.1).

Which getter or slot exposes the status is **unverified**.
`res-fourmeme-impl-bytecode` Q2 shows the per-token writes at TM2 offsets
`0x2096` and `0x20ad`; `suspendTrading` with token 0 sets the global byte in
slot `0x165` instead, which is the `_tradingHalt` item above. A candidate is
TM2 `_tokenInfos(token)`, which the read adapters spec already calls (its
section 6.4): bytecode review 2 shows a per-token struct whose quote word
sits at `S[K(token,0x169)+1]`, but no report names the status word. The first
baseline PR names the getter or slot, from the pinned bytecode or by a
state-override simulation (suspend a token, then read), or lists it as a
coverage gap. Until it is named, no TM2 curve token gets an executable
preview.

TM1 curve tokens: TM1's operator-or-owner `a34aa3d2` ("per-token state change
plus calls", `res-fourmeme-impl-bytecode` Q2) is unread, so TM1 has no named
per-token status read. That is a coverage gap, and no TM1 curve token gets an
executable preview until a TM1 status read is named; once named, it is read
directly like TM2's (above). A TM1 curve token's quote also reads its trading
fee at the quote's block, because operators can change TM1's rate at any
block and `flag` items are not re-read at quote time (section 4.4): for example `getTokenInfo(token).tradingFeeRate` (probe
section 3 point 5) or TM1 slot `0x163`, as the baseline PR names. The quote
and its fee disclosure use that read, never the value of the last sweep. A
failed read is "unknown", never 0, and gives no executable preview (fee
pick 5). This changes no fee value.

### 8.2 OpenFour (BNB `eip155:56`, K3)

OpenFour is a separate system from Four.meme classic, with its own contracts
and its own baseline. Contracts from `res-openfour-terms` section 2.1 (read
2026-12-09 at `latest`; the baseline PR re-reads them at a finalized block):
OpenFourRegistry `0x912CEf0C…Ab94`, OpenFourCore `0xebe7b6C1…27f3` and
OpenFourFeeRouter `0x7383B244…B9A2`. All three are OpenZeppelin ERC1967
(UUPS-style) proxies owned by the same Safe `0x161dd0cf…5b71`. Their
implementations are not source-verified (Sourcify 404), and OpenFour's
AGENTS.md forbids decompiling them (below), so every getter name in this
section comes only from the OpenFour docs' published `contracts/interfaces/`
files.

**Reading rule (rev-night-61 M3, settled 10 Dec).** OpenFour's AGENTS.md
line 31 says: "Do not compile, decompile, or copy Core / Registry / FeeRouter
/ CreateDeployer implementations. Use `contracts/interfaces/` only." Until the
legal answer (the question is in BLOOM item `legal-03`, for the B9 pack),
Bark reads OpenFour only through keccak256 code hashes, the getters of its
published `contracts/interfaces/` and simulation (`eth_call`,
`eth_simulateV1`). Standard reads that use no knowledge of OpenFour's code
(the EIP-1967 slots, `owner()`, the shared Safe's own items) stay as listed
below. The watcher, the fast path (section 4.7) and every baseline PR make no
bytecode reading, selector listing or decompilation of OpenFour. Its proxies
are never in `plainUpgradeProxies` (section 4.6), so every OpenFour upgrade is
an `authority` pause, and its re-baselines carry a code-hash diff plus
re-simulation instead of a selector diff (section 5.2). OpenFour stays
read-only under K3.

OpenFour FeeRouter uses the same trade gate as Four.meme classic. Safe
transaction #168 (2026-12-03 07:27, block 137,149,884) ran
`OF.FeeRouter.0xffb9a536(TradeGate)` and granted OPERATOR on the gate to the
operator EOA `0x5c2356f0…5e2a` (`res-fourmeme-safe-nonce-history` section 3,
Appendix A row 168, SN1). `0xffb9a536` is the selector that set TM2 slot
`0x170` in #165. Which storage slot or getter holds FeeRouter's gate
pointer, and what FeeRouter does with the gate, are unread: no OpenFour
bytecode reading exists, and none is made (rev-night-61 M3). The OpenFour
baseline PR names the getter from the published interfaces, or the slot as a
simulation shows it; if it cannot, the pointer is listed as a coverage gap,
never as a pass.

| Items | Class | Reason |
| --- | --- | --- |
| For Registry, Core and FeeRouter: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | as P-1, P-2, P-3 (K3) |
| Owner Safe: the same items as section 8.1, including P-8 | pause / P-8 | shared with Four.meme classic (section 4.5) |
| FeeRouter trade-gate pointer (set by `0xffb9a536`; the getter from the published interfaces, or the slot a simulation shows, named by the OpenFour baseline PR; a wiring getter or slot) | pause (authority) | wiring: Safe transaction #168 pointed it at the trade gate (SN1); a change points FeeRouter at a contract the baseline does not watch (what FeeRouter does with the gate is unread) |
| Trade gate proxy `0x0e562459…018f`, the same items as section 8.1: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | shared with Four.meme classic (section 4.5); Safe transaction #168 and SN1; BC-P8 |
| Trade gate `0x0e562459…018f`: `hasRole(OPERATOR, 0x5c2356f0…5e2a)`, the same item as section 8.1 | pause (authority) | Safe transaction #168 granted it (SN1; what an OPERATOR can do on the gate is unread); the gate can block ERC20-quoted trades by reverting (bytecode review R2) |
| Registry entries that name Core and Tools | pause | wiring (integrators read Core and Tools from the Registry) |
| Core's configured signer; Core's `cfg.paused` flag; each through a getter of the published `contracts/interfaces/` (if they name none for `cfg.paused`: a coverage gap, and no OpenFour token gets an executable preview) | signer: flag; pause flag: halt (read directly, section 4.1; scope venue, or token if the getter takes one) | token creation gate; `cfg.paused` (`res-openfour-terms` section 1) |
| FeeRouter `rebate()`, treasury and fee-config getters (partner share, protocol fee) | flag | fee disclosure; the protocol fee rate is unverified, so "unknown", never 0 (fee pick 5) |

Addresses to be verified (not read by any report yet; never invented): Tools,
ZapRouter, and the Core vault path that holds quote and token assets. Until
the OpenFour baseline PR reads them, each is a coverage gap, and the venue
stays `unknown` (`no-baseline`) anyway. OpenFour also carries section 8.1's
trade-gate coverage gap: other OPERATOR holders on the trade gate, and the
gate's configuration (unread).

Per token: the token's `paused` state is a halt of scope token, read
directly (section 4.1) through a getter of the published
`contracts/interfaces/`, at every quote, again in the check before the user
signs, and in every finalized and early-warning sweep for each swept token, as
for TM2's status in section 8.1. The `TokenPaused` event (`res-openfour-terms`
section 1) is never the source: the state is never inferred from it, from
its absence or from any other log. If the published interfaces name no getter
for it, that is a coverage gap, and no OpenFour token gets an executable
preview. At quote time the token's code hash is also checked against pinned
templates as in section 8.1.

`EvmVenueId` in PR #60 has no OpenFour id. This spec proposes `"openfour"` as
an open point for PR #60 (section 10).

### 8.3 Other venues (skeletons)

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
   for the implementation code hash, both with `pauseKind: "upgrade"`. The
   status has `pauseKind: "upgrade"`, `displayReads: "allowed"` and
   `displayBanner` exactly "upgraded at {time}, under review", with `{time}`
   the timestamp of block N+1. While paused, the read adapter refuses quotes
   with `venue-paused`, and `previewReceipt` returns `executable: false` with
   blocker `venue-paused`, while display reads (pool and curve state, trade
   history) still return, each carrying the banner (D1 of 9 Dec evening). A
   second case makes the same upgrade with the owner Safe's nonce moving in
   the same block and no decode source configured: the status is an
   `authority` pause (section 4.8, authority wins), and display reads are
   refused. A third case configures a decode source, and the step decodes as
   a single `upgradeTo(<new address>)` call from the owner Safe to TM2, a
   listed plain-upgrade proxy, with nothing else watched changed in block
   N+1 except the owner Safe's `nonce()` item, which moved by exactly that
   one step (section 4.6 point 3): the
   `SafeExecutionCheck` has `upgradeOnly: true` and `pauseKind: "upgrade"`,
   and the status is an `upgrade` pause with the banner, display reads
   allowed (D1, section 4.6). Test 24 (g) to (l) vary this case.
2. **Latch.** After test 1, the stub returns the baseline address again at
   N+2. The status stays latched. Loading a new committed baseline with its
   matching digest pin, followed by a complete matching finalized sweep,
   returns `observed`. The new baseline alone, without that sweep, does not.
3. **Safe threshold change.** The owner Safe's `getThreshold()` goes from 3 to
   2: pause and latch, with `pauseKind: "authority"`, `displayReads:
   "refused"` and no banner. Read adapter display reads (pool and curve
   state, trade history) return `unavailable` with `venue-paused`, as quotes
   do (D1 of 9 Dec evening). A separate case raises it from 3 to 4: also pause
   and latch as `authority` (no "improvement" exemption).
4. **Safe owner swap.** One owner replaced, threshold and count unchanged: the
   owner-set digest differs, so the venue pauses.
5. **Safe module, guard, fallback handler and singleton.** Each of: a module
   enabled, a guard set, the fallback handler changed, the singleton changed,
   pauses the venue. Pagination follows Safe 1.3.0 semantics (`next` is the
   first module not returned, `start` is exclusive): (a) on a 1.3.0 stub with
   more modules than one page, the sweep is incomplete and the venue pauses,
   and no module is silently skipped; (b) on a 1.4.x stub, continuing from
   `next` finds a module on the second page; (c) one page ending in the
   sentinel `0x1` is complete.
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
    new read. No fee value is defaulted (fee pick 5). Zero signers (SN6,
    `flagWhen: "differs-or-zero"`): TM1 `signer()` reads 0 in the baseline
    and in every sweep: `observed` with a standing flag from the first sweep;
    TM2 `signer()` goes from its baseline value to 0: `observed` with a flag,
    not a pause; `0x7043…3a17`'s `signer()` changes: `observed` with a flag.
11. **Halt.** `_tradingHalt` becomes non-zero: `unavailable`, `venue-halted`,
    not latched. When it returns to 0 and every pause item matches, the status
    returns to `observed` without a baseline change. Direct reads
    (section 4.1): the flag is set with no event and no log, and the next
    early-warning sweep still sees it; the recorded calls show an `eth_call`
    or `eth_getStorageAt` at the sweep's block and no `eth_getLogs`. A
    `_tradingHalt` read that fails, or that is answered by a host that is not
    a checked host (not listed, a failed chain check, or a block outside its
    state window), makes the venue `unavailable` (`rpc-error`) at once, in a
    finalized and in an early-warning sweep, even while an earlier complete
    sweep is within `maxSweepAgeSeconds`; only the next successful direct read
    from a checked host in a finalized sweep clears it. An early-warning read
    that shows the flag back at 0 does not clear the halt.
12. **Staleness and finality lag.** No complete finalized sweep for longer
    than `maxSweepAgeSeconds`: `authority-check-stale`. A finalized block older
    than `maxFinalizedLagSeconds`: `finality-stalled`. Neither latches; a
    matching complete sweep restores `observed`.
13. **No silent `latest`, bounded batches, state window.** (a) The stub
    answers `missing trie node` at the `finalized` tag and for one read by
    hash: the watcher retries that read once by number at the same block, at
    once, and never issues a `latest` read in a finalized sweep (asserted on
    the recorded calls). (b) The stub keeps refusing the pinned block: the
    watcher pins a newer finalized block and restarts the whole sweep there;
    every read of the completed sweep is at that one block; after
    `maxSweepRestarts` restarts the sweep is incomplete and never yields
    `observed`. (c) The stub refuses any batch above 10 calls and any batch
    sent less than 1,100 ms after the previous one to the same host: a full
    Four.meme sweep completes, and the recorded calls show no batch above
    `maxBatchSize` and no spacing below `minBatchSpacingMs`, including after
    a rate-limit backoff. (d) A read at a block older than the host's
    `stateWindowSeconds` makes the sweep incomplete, is never a match, and
    neither clears a provisional pause nor confirms a baseline. (e) A host
    whose window does not reach the `finalized` block is not used for
    finalized sweeps; with no other host, the status becomes
    `authority-check-stale`. (f) A host not listed in the bounds is never
    called.
14. **Wording.** Every user string the watcher can produce, the D1 banner
    included, matches section 5.5 exactly, and none contains
    (case-insensitive, as a word) "safe", "secure", "trusted", "audited",
    "verified" or "protected".
15. **Four.meme and OpenFour disclosure.** For a Four.meme curve token, the
    rendered authority line equals the text of Money 3 (A) of 10 Dec byte for
    byte, all three sentences and the final period included: "Venue admin: a
    3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens
    held by the curve, and block buys and sells. A single venue key can also
    stop buys and sells. None of this has a delay." None of the superseded
    texts that section 1 keeps for history (the C1 wording quoted in its K4
    row, the K4 sentence and the D2 sentence) is ever rendered. A fixture
    OpenFour baseline with the same pinned line renders the same bytes. For
    both, the timing line of section 6.1 renders; a fixture baseline that
    pins this line with `timingLine: false` is refused by the loader. With
    `{age}` missing, no disclosure is rendered and the status is
    `unavailable` (`authority-check-stale`), never a default text. A
    graduated token shows the PancakeSwap v2 status and disclosure instead.
16. **Early warning.** A pause item mismatches at the early-warning tag at
    block M (hash H): provisional pause at once. (a) M is reorged out: once
    the finalized head passes M, the canonical hash of M differs from H, and
    a complete finalized sweep matches the baseline: the provisional pause
    clears without a baseline change. (b) M finalizes with hash H and the
    value still differs: the pause latches. (c) The value changes at M and
    returns to the baseline at M+1; both finalize, M with hash H: the pause
    latches, although every later sweep matches. (d) The canonical hash of M
    cannot be read: the pause stays.
17. **Quote-time check.** The last finalized sweep is fresh and matching, but
    at the quote's block the implementation slot differs: the quote is refused
    and the venue pauses. If the quote block is finalized, the pause latches
    at once; if not, it is provisional and resolved as in test 16. The owner
    Safe's nonce at the quote block differs from its P-8 cursor: the quote is
    refused until test 24's check has classed every new step.
18. **Baseline immutability.** A baseline file whose digest does not match its
    committed digest pin is refused and the venue is `unknown`
    (`no-baseline`). No exported function writes or activates a baseline; an
    environment variable or config value cannot change one (checked by a
    forbidden-API list and by a test that sets candidate variables).
    Re-baseline contents (section 5.2): a candidate baseline that changes an
    implementation slot or code-hash value of the one it replaces, with no
    `rebaseline` record or with any of the code hashes, the selector diff,
    the authority table or the Safe transaction missing, fails the CI check;
    a baseline file whose `rebaseline` record is incomplete is refused by the
    loader. In both cases the `upgrade` pause stays. OpenFour (rev-night-61
    M3): for an OpenFour contract, a record with the code-hash diff and the
    re-simulated authority table, and no selector diff, is complete, while a
    selector diff for it fails the CI check and is refused by the loader; a
    baseline that lists an OpenFour proxy in `plainUpgradeProxies` is refused
    by the loader.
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
24. **Safe-executed transactions (P-8).** Every watched slot and getter
    matches, and the owner Safe nonce goes up by 1. (a) The decoded
    transaction is a `withdrawEth` call to TM2: the venue pauses and latches.
    (b) The transaction cannot be decoded (or no decode source is configured):
    the venue pauses and latches. (c) A multiSend whose inner calls are an
    upgrade and a `withdrawERC20`, both to TM2: pause as `authority`. (d)
    Every call decodes and none targets a watched contract: `observed` with a
    flag. Decoding is structural (section 4.6, "Undecodable"): a call to an
    address with no watch item and a selector that no ABI names is decoded
    and gives a flag, while the same selector sent to a watched contract
    pauses as `authority`. One case per undecodable branch, each a latched
    `authority` pause whose `undecodedReason` names the branch: no decode
    source; the transaction cannot be fetched; no matching event in the
    block in which the nonce moved; a `delegatecall` to an address not in
    `safeDelegateTargets`; a multiSend payload that ends inside a record, has
    bytes after its last record, or holds an inner operation other than
    `call`; a record whose `to` is not a 20-byte address. (e) The nonce
    moves by 2 but the decode source lists one transaction: pause. (f) The
    same cases on the fee-recipient Safe follow the same rule. Pause kind
    (section 4.6): (g) the only call is `upgradeTo` on TM2, sent directly
    or as the only inner call of the pinned `MultiSendCallOnly`, it matches
    TM2's implementation-slot change in that block, and nothing else watched
    changed except the owner Safe's `nonce()` item: the test asserts that
    the nonce item differs between
    B−1 and B by exactly 1, and that the step is still `upgrade`; the result
    is an `upgrade` pause, display reads allowed with the banner. Variants of
    (g) that give `authority`: the nonce moves by 2 in block B and the decode
    source lists only the `upgradeTo` step; the fee-recipient Safe's nonce
    also moves in block B. (h) The same with `upgradeToAndCall` and empty
    call data: `authority`. (i) `upgradeTo` on TM2 bundled in one multiSend
    with `ffb9a536` setting TM2 slot `0x170` (the 2026-12-03 shape):
    `authority`; `upgradeTo` alone while another transaction changed slot
    `0x170` in the same block: `authority`. (j) A `delegatecall` to a target
    not in `safeDelegateTargets`, or to the pinned target with a different
    code hash: undecodable, `authority`. (k) `upgradeTo` whose address differs
    from the implementation slot at that block, or to a proxy not in
    `plainUpgradeProxies`, or with block B−1 outside the host's state window:
    `authority`. Second-upgrade variants of (k), each before any re-baseline
    merges after an upgrade of TM2 from its baseline implementation A to X
    (which gave an `upgrade` pause): a later `upgradeTo` from X to Y gives
    `authority`, and display reads return `unavailable` (`venue-paused`); a
    revert from X to A gives `authority` (the slot at B−1 is X, not the
    baseline A); two `upgradeTo` calls on TM2 in one block B, to two
    addresses or both to X, give `authority`. (l) OpenFour (rev-night-61
    M3): cases (g) to (i) use a fixture without OpenFour. A fixture baseline
    that lists an OpenFour proxy in `plainUpgradeProxies` is refused by the
    loader. With a fixture OpenFour baseline, which lists none there, a
    decoded owner-Safe step whose only call is `upgradeTo` on OpenFour Core,
    with the shared owner Safe's `nonce()` item moving by exactly 1 in both
    venues' baselines, gives an `authority` pause on OpenFour, display reads
    refused, and Four.meme classic, which shares the Safe, pauses with the
    same kind (section 4.5). (m) The SN5 proxies (section 8.1): a decoded
    owner-Safe step whose only call targets
    `0x7043…3a17` (for example a `setSigner` call), while every watched value
    still matches: `authority` pause, not a flag; the same for
    `0x1956…cfe7`; the implementation slot of either changes: `upgrade`
    pause; its `owner()` or its `hasRole(OPERATOR, 0x5c2356f0…5e2a)` value
    changes: `authority` pause.
25. **Fee collectors.** A known collector's `_feeCollectors` value changes
    from true to false: pause. An unknown new collector is invisible to the
    sweep, and the status lists the "other fee collectors" coverage gap.
26. **Shared Safe and shared trade gate.** A change to the owner Safe's
    threshold, or a P-8 pause on it, pauses both Four.meme classic and
    OpenFour on BNB. The trade gate `0x0e562459…018f` (section 4.5, Safe
    transaction #168, SN1): (a) its implementation slot changes: both venues
    pause and latch as `upgrade`; (b) its `owner()` changes: both pause as
    `authority`; (c) OpenFour FeeRouter's trade-gate pointer changes (a
    fixture baseline that names its slot or getter): OpenFour pauses as
    `authority`; (d) with a fixture OpenFour baseline that names no slot or
    getter for that pointer, an `observed` OpenFour status lists the
    trade-gate pointer coverage gap. (e) OpenFour halts, read directly
    (section 8.2): with a fixture that names the published-interface getter
    for a token's `paused` state, a swept or quoted token that reads paused is
    `unavailable` (`venue-halted`) at once, and a failing read gives
    `rpc-error`, never a quote; a `TokenPaused` log, or its absence, changes
    nothing; with no getter named for the token's `paused` state or for
    `cfg.paused`, no OpenFour token gets an executable preview and an
    `observed` status lists the coverage gap.
27. **No first-sight trust for tokens.** A token whose runtime code hash
    matches no pinned template is `unavailable` (`venue-program-changed`) on
    its first quote, and stays so on every later quote; the watcher records
    no per-token baseline.
28. **Wider Four.meme list.** Each of: TOKEN_SWAP implementation slot
    changes, WHITE_LIST `owner()` changes, Helper3 `TOKEN_SWAP()` returns
    another address, TM1's halt flag is set: the first three pause, the last
    halts.
29. **Trade gate and TM2 dependencies (BC2, BC3).** (a) TM2 slot `0x170`
    changes to another contract: pause and latch as `authority`; display
    reads are refused. (b) The gate proxy's implementation slot changes:
    pause and latch as `upgrade`; quotes are refused and display reads
    continue with the banner. (c) The gate's `owner()` changes: `authority`
    pause. (d) A decoded owner-Safe transaction whose only call targets the
    gate proxy, while every watched value still matches: pause as
    `authority`, not a flag. (e) The implementation slot of `0xbf7b46eb…37ef`
    or `0x09b44a63…ef13` changes: `upgrade` pause. (f) The code hash of
    library B or of LP_LOCKER changes: `upgrade` pause. (g) The TM2 launch fee
    (slot `0x163`) or UniV3LPLocker's `owner()` changes: `observed` with a
    flag. Bytecode review R1 to R5 (each simulated or read in that review, not
    source verification): (h) on the halt registry, the deployer EOA's
    `hasRole` value for OPERATOR or for DEPLOYER changes from the baseline in
    either direction, or a role admin changes: `authority` pause; an
    `observed` status lists the coverage
    gap for other OPERATOR holders on the halt registry. (i) Creator-id
    halt, read directly (Money 3 (A) of 10 Dec), with a fixture baseline that
    pins creator ids 9 and 12 and names how TM2 derives a token's creator id.
    At quote time `isHalted(9)` is true for the quoted token's creator id: the
    quote is refused, and every token of creator id 9 is `unavailable`
    (`venue-halted`) at once, including a token with an open preview that
    was not quoted, whose preview stops being executable; tokens of creator
    id 12 proceed; display reads continue and nothing latches. The same halt
    seen first by an early-warning or a finalized sweep, with no quote at
    all, has the same effect at once. The halt is set with no event and no
    log, and the recorded calls show an `eth_call` of `isHalted` or an
    `eth_getStorageAt` of the `halt` mapping at the read's block and no
    `eth_getLogs`. It clears only when a finalized sweep's direct read
    returns false; then quotes proceed if every other gate allows them. A
    failing `isHalted` read, or one answered by a host that is not a checked
    host, gives `rpc-error` for every token of that creator id at once, in a
    sweep (not after `maxSweepAgeSeconds`) and at quote time, never a quote;
    the next successful direct read from a checked host in a finalized sweep
    decides. A quote whose check carries no halt read for the token's
    creator id at the quote's block (for example only a sweep's result) is
    refused, and so is the check before signing when `isHalted` turns true
    after the quote. A token whose creator id is not pinned, or cannot be
    derived at the read's block, gets no quote.
    (j) AddressSet `size()` becomes 0:
    `venue-halted`, not latched, and back to non-zero with every pause item
    matching: `observed`; AddressSet `owner()` changes: `authority` pause;
    `size()` goes from 14 to 13: `observed` with a flag. (k) The
    implementation slot of `0xee561740…38ed` changes: `upgrade` pause; its
    `owner()` changes: `authority` pause; the code hash of
    `0xd8762720…b130` or of library D changes: `upgrade` pause;
    `0xd8762720…b130`'s `owner()` changes: `authority` pause. (l) The deployer
    EOA's OPERATOR role on TRADING_FEES, or its OPERATOR or DEPLOYER role on
    `0x09b44a63…ef13`, changes: `authority` pause. Probe review 2 (each
    simulated in that review, not source verification): (m) per-token status
    (G4), with a fixture baseline that names the status getter or slot: one
    token's status goes from TRADING to HALT (a state override of
    `suspendTrading(token, true)` from `0x5c2356f0…5e2a`): the quote for that
    token is refused (`unavailable`, `venue-halted`), quotes for other tokens
    proceed, display reads continue and nothing latches; back to TRADING, once
    a finalized sweep's direct read shows it, the quote proceeds if every
    other gate allows it; a HALT seen only by the re-read before signing
    refuses too; a token with an open preview is swept, and a HALT that an
    early-warning sweep sees refuses it at once with no quote, while a
    failing status read in a sweep gives `rpc-error` for that token at once;
    ADDING_LIQUIDITY or COMPLETED gives no curve quote; any other value gives
    no curve quote; a failing status
    read gives `rpc-error`, never a quote. With a fixture baseline that names
    no getter or slot, no TM2 curve token gets an executable preview and an
    `observed` status lists the coverage gap; every TM1 curve token gets no
    executable preview either. (n) TM1 fees (G6, RV4): TM1 slot `0x163` goes
    from 100 to 200: the status stays `observed` with a flag, the fee
    disclosure is re-rendered, and a TM1 token's quote uses the fee read at
    the quote's block, not the swept value; the same for TM1 slots `0x162`
    and `0x164`; a failed fee read at the quote's block gives an "unknown"
    fee, never 0, and no executable preview.
30. **Pause kinds (D1 of 9 Dec evening).** For each default of section 4.8,
    one case asserts the kind: implementation slot, beacon slot, beacon target
    and code hash give `upgrade`; admin slot, `owner()`, each owner-Safe item,
    a role admin, a known role holder, a known fee collector, a wiring getter,
    an initializer slot, a P-8 pause that is not a fully decoded upgrade-only
    step, and an unmatched token template give `authority`; a fully decoded
    upgrade-only P-8 step gives `upgrade` (test 24 (g)). An `upgrade` and an
    `authority` change in one sweep give
    `authority`. An `upgrade` pause followed by an `authority` change at a
    later block becomes `authority` and stays so until a new baseline merges
    and a complete matching sweep runs. The banner's `{time}` is the timestamp
    of the earliest upgrade `firstSeen` block, not the local clock. A baseline
    that gives `upgrade` to any item outside the upgrade surfaces of
    section 4.8 (implementation or beacon slot, beacon target, code hash) is
    refused by the loader.
31. **Empty log answers (`res-evm-free-log-sources` L1).** A stub log host
    with log bounds (section 7.2): (a) it answers `[]` for the block in which
    the owner Safe nonce moved, and that block is older than its
    `windowBlocks`: the answer is `unavailable`, never "no event", and the
    step is undecodable and pauses as `authority`. (b) Its canary query
    answers `[]`: every `[]` from that host in that sweep is `unavailable`,
    and the step is undecodable. (c) Inside the window, with a passing
    canary, it answers `[]` for the block in which the nonce moved: the step
    is undecodable and pauses as `authority` (SN2). (d) No `[]` from any host
    clears a pause, resolves a provisional pause or turns a step into a flag.
    (e) A host without log bounds is never sent `eth_getLogs` (asserted on the
    recorded calls).
32. **P-8 cursor and restart (section 4.6).** Every baseline's P-8 nonce item
    has class `pause` and kind `authority` (asserted). (a) The watcher stops
    with the owner Safe's cursor at nonce N; the Safe executes step N+1 while
    it is down; after the restart that step is decoded from the saved cursor,
    not skipped, and classed as in test 24. (b) Step N+1 was saved as `flag`
    before a restart: after it, the step is not decoded again, the venue does
    not pause, and the status returns to `observed` with the flag; a step
    saved as `pause` stays latched. (c) The saved state is missing,
    unreadable, or bound to another baseline digest: the venue is `unknown`
    (`not-yet-checked`), never `observed`, while every step since the
    baseline nonce is checked again; a step whose block or event is outside
    the stub host's windows gives a latched `authority` pause. (d) The
    early-warning sweep sees the nonce move at block M: provisional
    `authority` pause. M finalizes with the recorded hash and its only step
    is classed `flag`: the provisional pause clears without a baseline
    change and the cursor advances. With a step classed `pause` instead, the
    pause latches with that step's kind. (e) A nonce read below the cursor,
    at a block not older than the cursor's block: `authority` pause; a sweep
    pinned to a block older than the cursor's block is incomplete and
    changes nothing.

## 10. Dependencies and open points

| Item | Needed for | Status |
| --- | --- | --- |
| Read adapters spec (draft PR #60) | Shared types, `checkPins`, `venue-paused` reason | Draft PR, not merged. |
| Extensions to PR #60's types (section 7.0) | `latest` and block-number selectors, `WatchCallRecord` for storage and code reads, an `"openfour"` `EvmVenueId` (section 8.2) | Open point for PR #60 or the implementing item. |
| PR #60 section 3.3 still describes one undivided A8 pause | D1 of 9 Dec evening (section 4.8): after an implementation-slot or code-hash drift alone, display reads continue with the banner; after an authority change they stop | Open point for PR #60 or the implementing item: `checkPins` drift must carry the pause kind, or defer display gating to this watcher's status. |
| Pause kind of Four.meme's and OpenFour's Safe-executed upgrades (sections 4.6, 4.8) | Display reads continuing after an upgrade, as D1 of 9 Dec evening and the 9 Dec night settled row require | Settled by D1; not an owner question. A fully decoded upgrade-only Safe step is an `upgrade` pause (section 4.6). Every other owner-Safe step that pauses is `authority`, the fail-closed consequence of D1's own "roles" clause. So until the P-8 decode source below is qualified, display reads stop on every owner-Safe transaction (about every 3 days, probe review X4), and after that on every upgrade bundled with other calls (SN3). OpenFour's upgrades are always `authority`, because its proxies are never in `plainUpgradeProxies` (rev-night-61 M3). Depends on the decode source and on the first baseline PR's `plainUpgradeProxies`. |
| Q-R2 (bytecode review section 5) with Q-RV1 (probe review 2 section 4), one question: whether D2 should name the single keys that can block buys and sells. The deployer EOA `0xe096774f…f603` (OPERATOR on the halt registry) can halt every token of a creator id; the EOA `0x5c2356f0…5e2a` (OPERATOR on TM1, TM2 and the trade gate) can suspend one token and change TM1's fees | The Four.meme and OpenFour authority line (sections 6.2, 6.2b); the C1 trading gate (section 5.2) | **Answered by Money 3 (A) of 10 Dec**, Charlie's answer on its own (9 Dec 21:04 rule). This closes Q-RV1 and the disclosure part of Q-R2. The authority line is the Money 3 (A) text, which states plainly that a single venue key can also stop buys and sells (section 6.2); the operator line ("Venue operators can halt trading in this token…") keeps carrying both single keys. The C1 trading gate stays closed until all of these hold: the CRITICAL review; this watcher live with direct halt reads (section 4.1); the P8 net-receipt preview; a halt check at every quote (section 4.4); the TM2 and TM1 per-token status reads named (section 8.1); and the outside audit before real funds (7 Dec 16:44 #2). The watcher still pauses on any change of those keys' roles on the halt registry, TM1, TM2 and the trade gate (section 8.1). |
| Q-RV2 (probe review 2 section 4): whether two Opus reviews satisfy C1's "fresh Opus plus Fable" | The probe's CRITICAL review gate (section 5.2) | Answered by R7 of 9 Dec 23:26: the rev-fable rows run on Opus 5.5 high and count. Both second reviews ran under it. |
| Two CRITICAL reviews of the Four.meme probe (`rev-fourmeme-authority-probe`, `rev-fable-fourmeme-authority-probe`) | The first Four.meme baseline (P8, section 5.2) | Both done 2026-12-09. First review: blocking 0; W1 to W6 and R3 folded into this spec (R3 as the batch bounds and state window of sections 3.1 and 5.3; W6 as the role-admin pin and the per-token status read of section 8.1). Second review (probe review 2; on Opus, counts under R7 of 9 Dec 23:26): blocking 2. Its RV1 was owner question Q-RV1, answered with Q-R2 by Money 3 (A) of 10 Dec (above). Its RV2 gaps G1 to G6 are folded: G1 in section 4.6 (P-8, and why no balance item is added); G2 in sections 4.5, 8.1 and 8.2 (trade gate); G3 in section 8.1 (`hasRole` of each known holder on TM1, TM2 and the gate; the role-event tail stays a coverage gap until a log source is qualified); G4 in section 8.1 (per-token status read directly at quote time, before signing and in sweeps) and test 29 (m); G5 in section 8.1 (dependency proxies, libraries, lockers); G6 in section 8.1 (TM1 fee rows and the TM1 quote-time fee read) and test 29 (n). The appendix lists RV1 to RV6 and G1 to G8. |
| `res-fourmeme-impl-bytecode` and its two CRITICAL reviews (`rev-fourmeme-impl-bytecode`, `rev-fable-fourmeme-impl-bytecode`) | Confirming the upgrade guard, `withdrawEth` and role-granting paths (FM3); the trade gate and TM2's dependencies | Report done 2026-12-09 (bytecode reading, not source verification). First CRITICAL review done 2026-12-09 (`rev-fourmeme-impl-bytecode`; blocking for C1: R1). Its R1 to R5 are folded into sections 6.2 and 8.1 and test 29 (halt registry, BC2 scope corrected to ERC20-quoted tokens, AddressSet, `0xee561740…38ed`, `0xd8762720…b130`, library D, the deployer EOA's roles), and its owner question Q-R2 is answered by Money 3 (A) of 10 Dec (above). Second review (bytecode review 2) done 2026-12-09, on Opus, counts under R7 of 9 Dec 23:26. Its one finding blocking for C1, N1, is the bytecode review's R1, already folded. Folded too: N2 (the same as R2), N4 (`halt` emits no event, which is why the halt state is read directly in every sweep and at every quote, sections 4.1 and 8.1), N5 (the same as R3) and N7 (library D, section 8.1); N8 is file-only. Still open: N3, the trade-gate contract is also a fee vault: its code, owner and slots are watched (section 8.1), but its treasury (`0x192`), zap router (`0x191`) and quote whitelist map (`0x194`) are not; N6, WHITE_LIST in the sell path `930cc050`: its owner and code hash are pause items, but its contents and what it lets an address do are unread (the review proposes `res-fourmeme-whitelist-sell`, and its "never route through `930cc050`" rule is for the later trade path, not for this watcher); F-z, partly: WHITE_LIST's owner is a pause item, stricter than F-z's flag, and the deployer EOA's roles on `0x09b44a63…ef13` are pause items, while WHITE_LIST's contents and the gate's whitelist map, treasury and zap router are not watched yet. The open N3 and F-z parts are `rev-night-61-b1f526fc` L4, which has no owner yet. The report confirms the owner-only upgrade and `withdrawEth` paths this spec's P-1 and P-8 assume, and adds the trade gate (BC2) and the Safe-owned dependency proxies, fixed libraries and lockers (BC3), now in section 8.1 as BC-P8, BC-P9, BC-P10 and BC-Fx, plus its "read right after pinning" rule (section 3.1). Its proposed follow-up `res-fourmeme-gate-and-deps` (reading the gate and dependency implementations) and the review's `res-fourmeme-halt-and-roles` (other role holders, `creatorId`) are not part of this spec. |
| `res-evm-free-log-sources` (P9) | Upgrade, ownership and role history; non-enumerable role holders (FM4); the P-8 decode source (section 4.6) | Report done 2026-12-09. L1 (empty answers outside a host's window) is folded into section 3.1, the `LogBounds` of section 7.2 and test 31; L2 (re-baseline contents) into section 5.2; L5 (operator `0x5c2356f0…5e2a`) into section 8.1. A log source is not yet qualified for the watcher, so those stay coverage gaps and every Safe nonce step pauses. |
| P-8 decode source (Safe `SafeMultiSigTransaction` logs or the Safe Transaction Service) | Section 4.6 | Pending qualification; no host added to the URL allowlist by this spec. A log host also needs measured log bounds and a canary (section 3.1). |
| TM2 per-token status getter or slot; TM1 per-token status read; how TM2 derives a token's creator id, and the creator ids in use (section 8.1) | Any executable preview for a Four.meme curve token; the direct creator-id halt reads | Unverified. The first baseline PR names TM2's getter or slot, from the pinned bytecode or by a state-override simulation, or lists it as a coverage gap; until it is named, no TM2 curve token gets an executable preview. TM1's per-token setter `a34aa3d2` is unread; no TM1 curve token gets an executable preview until a TM1 status read is named. The first baseline PR also names the creator-id derivation (library B, bytecode review 2 N1) and pins the ids in use; a token whose creator id cannot be derived or is not pinned gets no quote. |
| Full addresses of the SN5 proxies `0x7043…3a17` and `0x1956…cfe7` (section 8.1) | Their watch items | The Safe history gives only short forms. The first baseline PR reads them read-only from Safe transactions #80, #128 and #169; never completed by guessing. |
| OpenFour authority probe (upgrade and withdraw simulations; Tools, ZapRouter and vault addresses; through code hashes, the published interfaces and simulation only, rev-night-61 M3) | The OpenFour baseline and disclosure (sections 6.2b, 8.2) | Not queued. |
| rev-night-61 M3: OpenFour's AGENTS.md line 31 forbids the bytecode reading this spec required for OpenFour | The OpenFour baseline, its re-baselines, tests 18 and 24 (l) | Settled 10 Dec ("Settled without you" in the doc "Bark owner decisions: 10 Dec"); legal question pending (BLOOM item `legal-03`, for the B9 pack). Interim rule applied (sections 4.6, 4.7, 5.2, 8.2): code hashes, the published interfaces and simulation only; OpenFour never in `plainUpgradeProxies`; a code-hash diff plus re-simulation instead of the selector diff. Only a reviewed change of this spec, after the legal answer, can relax it. |
| Authority probes for Clanker v5, Uniswap v4, PancakeSwap v2 and Infinity, Aerodrome | Their baselines and pinned disclosures (section 6.3) | Not queued. |
| Quote-asset authority (upgradeable stablecoins, wrapped native tokens) | Whether a quote asset's admin is disclosed | Open. Not shown as "no admin" in the meantime. |
| Inventory changes in the implementing item | `BARK_MAINNET_READ` in `docs/env.md`; the persisted latch and each P-8 Safe's saved state (its cursor and every `SafeExecutionCheck` since the baseline nonce, `P8SafeState`, section 4.6) in the privacy and attack-surface maps | For the implementing item. |
| Outside audit (7 Dec 16:44 #2) | Any mainnet trading or real funds | Unchanged. This spec opens no trading. |

## Appendix. Findings addressed by this spec

These are design dispositions only. Nothing is implemented, so no finding is
closed by this document.

| Finding | Source | Where addressed |
| --- | --- | --- |
| FM1 (3-of-7 Safe can withdraw curve reserves, no delay) | Four.meme probe | Section 6.2 (pinned disclosure of Money 3 (A) of 10 Dec, superseding D2, K4 and C1); owner question Q-FM1 settled by C1, wording question Q-R1 by K4, wording now Money 3 (A) |
| W1 (Safe uses its powers without changing a watched value) | Probe review | Section 4.6 (P-8, structural decode, cursor), tests 24, 32 |
| W2, X1 (the Safe can also withdraw the curve's tokens) | Probe review | Section 6.2 (Money 3 (A) text) |
| R3 (sweeps must be chunked; short state window) | Probe review | Sections 3.1, 5.3, test 13 |
| BC2 (owner-set trade gate; consulted only for ERC20-quoted tokens, bytecode review R2) | Bytecode reading and its review | Sections 6.2 (Money 3 (A) text), 8.1 (BC-P8, corrected scope and reason), test 29 |
| BC3 (Safe-owned dependency proxies, fixed libraries, lockers) | Bytecode reading | Section 8.1 (BC-P9, BC-P10, BC-Fx), test 29 |
| R1 (one EOA can halt buys and sells through the halt registry) | Bytecode review | Sections 4.1 and 4.4 (direct halt reads), 6.2 (grounding and operator line), 8.1 (role items, `isHalted` read directly in every sweep and at every quote, coverage gap), 10 (Q-R2 with Q-RV1, answered by Money 3 (A) of 10 Dec), test 29 |
| R3 (the 2-of-4 fee Safe can stop all trading through AddressSet) | Bytecode review | Section 8.1 (`size() == 0` halt, `owner()` pause, set changes flagged), test 29 |
| R4, R5 (more hard-wired dependencies; the deployer EOA's other roles) | Bytecode review | Section 8.1, test 29 |
| L1 (empty log answers outside a host's window) | Log-source report | Sections 3.1, 4.6, 5.3, 7.2, test 31 |
| L2 (frequent upgrades need a bounded re-baseline) | Log-source report | Sections 4.7, 5.2, 7.2, test 18 |
| D1 of 9 Dec evening (read-only resumes after an upgrade, not after an authority change) | Owner pick | Sections 2.1, 4.6 (upgrade-only Safe steps), 4.8, 5.2 (re-baseline contents), 5.5, 7.3, 7.4, tests 1, 3, 18, 24, 30 |
| D2 of 9 Dec evening (Four.meme and OpenFour disclosure text; replaced by Money 3 (A) of 10 Dec) | Owner pick | Section 1 (kept for history only) |
| Money 3 (A) of 10 Dec (new Four.meme and OpenFour disclosure text; Charlie's condition that the halt state is read directly) | Owner pick | Sections 1, 2.1, 3.3, 4.1 to 4.4, 5.2 to 5.5, 6.1 (owner-pinned line, timing line), 6.2, 6.2b, 7.1 to 7.5, 8.1, 8.2, 10 (Q-R2 with Q-RV1 answered), tests 11, 15, 26, 29 |
| rev-night-61 M3 (OpenFour's AGENTS.md forbids decompiling its closed implementations) | Night review of this spec | Sections 1, 3.2, 4.6, 4.7, 4.8, 5.2, 6.2b, 7.2, 8.2, 10 (settled 10 Dec, legal question pending in `legal-03`), tests 18, 24 (l) |
| W3 (frequent upgrades; pause is after the fact) | Probe review | Sections 4.4, 4.7, 6.1 (timing line) |
| W4, X3 (fee-collector set) | Probe review | Section 8.1, test 25 |
| W5, X7 (TOKEN_SWAP, WHITE_LIST, Helper3 wiring, TM1) | Probe review | Section 8.1, test 28 |
| W6 (role admins; per-token suspension) | Probe review | Section 8.1 (role-admin pin; per-token status read directly at quote time, before signing and in sweeps), test 29 (m) |
| RV1 (one operator key can suspend a token and set TM1's fee; D2 names only the multisig) | Probe review 2 | Sections 6.2 (corrected grounding; the operator line carries both single keys), 5.2 (the C1 trading gate stays closed), 10 (Q-R2 with Q-RV1, answered by Money 3 (A) of 10 Dec) |
| RV2 (the probe's watch list is not enough for the watcher) | Probe review 2 | Folded through G1 to G6, below |
| RV3 (the official endpoint keeps a pinned block's state for about one minute; batch limits) | Probe review 2 | Sections 3.1 and 5.3 (measured window, sweep size), with batches of at most 10 per host (probe review R3); Multicall3 only as a pinned contract with its own code-hash item (section 3.1) |
| RV4 (TM1's fee rate is operator-settable) | Probe review 2 | As G6 |
| RV5 (whether two Opus reviews satisfy C1) | Probe review 2 | Section 10 (Q-RV2, answered by R7 of 9 Dec 23:26) |
| RV6 (balances move; disclosures pin no BNB figure) | Probe review 2 | File-only (frequency 2 × severity 2); the disclosure lines of section 6 pin no BNB amount |
| G1 (Safe nonce; same-transaction upgrade and revert; reserve balances) | Probe review 2 | Section 4.6 (P-8, cursor, and why no balance item is added), tests 24, 32 |
| G2 (trade gate) | Probe review 2 | Sections 4.5, 8.1, 8.2, tests 26, 29 |
| G3 (operator set; D1 makes role changes pause read-only) | Probe review 2 | Section 8.1 (`hasRole` of each known holder on TM1, TM2 and the gate, class `pause`, kind `authority`); the `RoleGranted`/`RoleRevoked` tail stays a coverage gap until a log source is qualified (FM4) |
| G4 (per-token suspension) | Probe review 2 | Section 8.1 (per-token status read directly at quote time, before signing and in sweeps; getter unverified), test 29 (m) |
| G5 (other upgradeable contracts on the trade path) | Probe review 2 | Section 8.1 (`0xbf7b46eb…37ef`, `0x09b44a63…ef13`, `0xee561740…38ed`, libraries, lockers), test 29 |
| G6 (TM1 fee rate) | Probe review 2 | Section 8.1 (TM1 fee rows, quote-time TM1 fee read), test 29 (n) |
| G7 (EIP-7702 signers) | Probe review 2 | File-only (frequency 2 × severity 2); the signer-code flags of section 8.1 stay |
| G8 (factory owner and code hash in no rule) | Probe review 2 | File-only (frequency 1 × severity 3); the factory `owner()` is a flag (section 8.1) |
| SN5 (Safe-upgraded proxies next to the trade path) | Safe history | Sections 4.6, 8.1 (`0x7043…3a17` and `0x1956…cfe7` as watched contracts, "role unverified"), test 24 (m) |
| SN6 (`signer` zeroed; TM1's still is) | Safe history | Sections 3.2, 4.2, 7.1 (`flagWhen`), 8.1 (TM1, TM2 and `0x7043…3a17` signers), test 10 |
| N1 to N8, F-z | Bytecode review 2 | Section 10 gives the status of each: N1, N2, N4, N5 and N7 folded; N8 file-only; N3, N6 and parts of F-z open |
| K3 (OpenFour) | Owner pick | Sections 4.5 (shared Safe and shared trade gate, Safe transaction #168, SN1), 4.6 (D1 upgrade rule; OpenFour never upgrade-only, rev-night-61 M3), 4.8, 6.2b, 8.2, tests 24 (l), 26 |
| FM2 (instant UUPS upgrades; logic already changed once) | Four.meme probe | Sections 3, 4, 8.1 |
| FM5 (second authority tier; 7702-delegated owners) | Four.meme probe | Sections 4.2, 6.2, 8.1 |
| FM6 (fees mutable at any block) | Four.meme probe | Sections 4.1 (flag and re-disclose), 8.1 |
| FM7 (`missing trie node` at the `finalized` tag) | Four.meme probe | Section 3.1, test 13 |
| D3 (Four.meme upgradeable, admin unknown) | BNB dossier | Sections 3, 8.1 |
| D6 (protocol fees change at any time) | BNB dossier | Section 6.3 drafts; flags in section 8.3 |
| D10 (Clanker dividend emergency powers) | BNB dossier | Section 6.3 |
| DV-07, DV-20 (Aerodrome fee manager; Clanker factory owner) | Base dossier | Sections 6.3, 8.3 |

Left open: FM3 (implementation source), FM4 (history and role enumeration),
FM8 (off-chain launch signer; relevant only if Bark launches on Four.meme),
FM9 (file-only).
