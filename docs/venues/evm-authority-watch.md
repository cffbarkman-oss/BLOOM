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
  only through code hashes, its published interfaces and simulation). Updated
  once more on 2026-12-10 by queue item `spec-evm-authority-watch-r2`: the
  log-source report's L1, L2, L5 and L7, each with its report section (the
  graduating state of section 8.1 is new); rev-night-61's lows L1 to L10; the
  open findings of the fix4b round-1 review; and the findings of the fix5
  round-1 review (halt clearing by block order, the trade gate's revert path
  at quote time, the two single keys in full, the type sketch gaps).
  Section 10.1 lists each one with its disposition. Updated on 2026-12-12 by
  queue item `spec-evm-authority-watch-virtuals` for Money 4 (A) of 10 Dec
  (Virtuals: read-only coverage, a labelled single-key disclosure, no trading
  route): the Virtuals (Base) watch set (section 8.4), the facts its
  disclosure must state with the wording left open for Charlie (section
  6.4), the one-venue rule for its contract set (section 4.5), and the
  "upgraded, source unverified" state (sections 4.8 and 5.5). Updated on
  2026-12-17 by queue item `spec-evm-authority-aerodrome-holder` for
  findings AF-1 and CK-2 of `reports/2026-12-15/res-evm-base-venue-followups.md`
  (the Base follow-ups report): the Aerodrome draft disclosure now names the
  3-of-7 Safe and its lack of delay, with a separate v2 line that adds the
  pause power (section 6.3); a draft Aerodrome baseline for the Safe and the
  four factories (section 8.3a); and the Clanker v5 rule that tax-policy
  drift is read from the `taxPolicy()` content, never from `configVersion`
  alone (section 8.3b). Test 37 and the section 10 rows cover both. Updated
  on 2026-12-17 by queue item `spec-fourmeme-taxtoken-reads` for findings C2
  and C3 of `reports/2026-12-15/res-evm-goplus-tax-conduct.md` (the GoPlus
  tax and conduct report): the Four.meme TaxToken9 template implementation,
  a graduation assertion for tax tokens that holds a token-scope halt until
  reviewed, the tokens' unpublished admin surface, the `_mode` caveat and
  the claim-blacklist gap (section 8.1, "TaxToken9 tokens"). Sections 7.2,
  7.4 and 10, test 38 and the appendix carry them as well. Updated on
  2026-12-17 by queue item `spec-evm-authority-zaprouter` for findings F2,
  F3, F6 and F7 of `reports/2026-12-15/res-evm-data-followups.md` (the data
  follow-ups report) and finding F1 of
  `reports/2026-12-17/res-fourmeme-owner-safe-173-174.md` (the owner-Safe
  steps report). The zapRouter proxy that the owner Safe upgraded on
  2026-12-12 now has its own items: `pause` (authority) on OpenFour, whose
  trade path uses it, and `flag` on Four.meme classic, where it only routes
  fees (sections 4.5, 4.6, 8.1 and 8.2). Each log host now also carries a
  result-size bound: a reply at or over it is `unavailable` and is re-paged,
  never read as complete (sections 3.1, 5.3 and 7.2). The documented
  provider caps are recorded as sources, not as defaults (section 5.3).
  Tests 31 and 39, section 10 and the appendix carry both.
- **Companion spec:** `docs/venues/evm-read-adapters.md`, merged as PR #60
  (`c61a1bd0`). Type names below are taken from that spec.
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
night also exists. Its lows L1 to L10 carry the same prefix ("rev-night-61
L4"); a bare L number is always a finding of the log-source report. The
round-1 reviews of the queue items `spec-evm-authority-fix4b` and
`spec-evm-authority-fix5` number no findings, so they are cited as "the fix4b
round-1 review" and "the fix5 round-1 review", each with the finding's
subject. The log-source report is cited by its path under the queue folder,
`reports/2026-12-09/res-evm-free-log-sources.md`, with the section a rule
comes from (A1 and A2 endpoint measurements, A3 terms, B history, C
graduation events, D findings). The Virtuals control map
`res-virtuals-admin-map` is cited as "the Virtuals map", with its findings
VA-01 to VA-13, and its fresh review `rev-virtuals-admin-map` as "the
Virtuals review". The review's findings always carry that prefix
("Virtuals review RV-01"), because probe review 2 also has findings RV1 to
RV6.

| Decision | What it means here |
| --- | --- |
| C1 (9 Dec morning picks) | Four.meme read-only coverage stays. Curve trading only with a pinned disclosure on every curve token (section 6.2), this pause-on-change watcher live, and the P8 net-receipt preview. First the probe passes CRITICAL review (fresh Opus plus Fable) and this spec is written. C1 settles option (a) of the probe's owner question Q-FM1. Its disclosure wording was replaced by K4, K4's by D2 (9 Dec evening), and D2's by Money 3 (A) of 10 Dec. Its other gates still apply. |
| K4 (9 Dec afternoon picks) | Replaced the C1 wording ("withdraw the BNB in the curve") with "Venue admin: a 3-of-7 multisig can upgrade this contract and withdraw the BNB and tokens held by the curve, with no delay." and answered the probe review's wording question Q-R1. **Itself replaced by D2 (9 Dec evening)**; kept here for history only. |
| D2 (9 Dec evening picks) | Replaced the K4 wording, for Four.meme and OpenFour, with "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells, with no delay." **Itself replaced by Money 3 (A) of 10 Dec**; kept here for history only. |
| Money 3 (A) of 10 Dec | Charlie, 10 Dec 2026 about 13:05, answered on its own (9 Dec 21:04 rule). The pinned Four.meme and OpenFour disclosure is now: "Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells. A single venue key can also stop buys and sells. None of this has a delay." It replaces D2 for the disclosure text everywhere in this spec (sections 6.2, 6.2b, 7.2, test 15). C1's other gates still apply (and K3's for OpenFour): curve trading opens only after CRITICAL review, with this watcher live, the P8 net-receipt preview and a halt check at every quote. Charlie's condition, verbatim: "The authority watcher must check the halt state directly, because the single-key halt emits no event." (sections 4.1, 4.3, 4.4, 8.1, 8.2). It answers Q-RV1 and the disclosure part of Q-R2 (section 10). |
| D1 (9 Dec evening picks) | After a detected upgrade of Four.meme or any EVM venue, read-only data (prices, charts, history) resumes right away with the banner "upgraded at {time}, under review" (D1 writes the placeholder as `<time>`). Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. An authority change (owner, Safe owners or threshold, roles) pauses read-only coverage too. Section 4.8 splits the pause into these two kinds, section 4.6 says when a Safe-executed upgrade of Four.meme or OpenFour counts as an upgrade, and section 5.2 sets what the re-baseline must contain. The 9 Dec night settled list confirms that Four.meme follows D1 after an upgrade, and says the newly found operator address goes into this spec and the CRITICAL probe review (section 8.1, L5). |
| K3 (9 Dec afternoon picks) | OpenFour (Four.meme's newer product) gets the same gates as C1: read-only now; trading only with a pinned authority disclosure on each token, this pause-on-change watcher and the P8 net-receipt preview, after CRITICAL review. Its contracts are in the watch set (section 8.2); addresses not yet read are marked "addresses to be verified", never invented. |
| Money 4 (A) of 10 Dec | Charlie, 10 Dec 2026 about 13:00 to 13:10, answered on its own (9 Dec 21:04 rule): Virtuals gets read-only coverage; Bark shows Virtuals tokens with the single-key facts as a labelled venue disclosure; there is no trading route. Section 8.4 is the Virtuals watch set. Section 6.4 lists the facts its disclosure must state; the exact pinned wording is an open point for Charlie (Q-VA1, section 10), and this spec writes none. With D1 of 9 Dec evening, an upgrade of any Virtuals contract leaves display reads on with the banner, and an authority change stops them (sections 4.8 and 8.4). Nothing here opens a Virtuals quote, route or trade. |
| B6 (8 Dec evening) | Virtuals is a secondary Base venue in the research dossiers (Base primaries: Clanker v5, Uniswap v4, Aerodrome). Read-only coverage under Money 4 (A) of 10 Dec does not make it a primary venue or a trading venue. |
| rev-night-61 M3, settled 10 Dec | Settled under "Settled without you" in the doc "Bark owner decisions: 10 Dec"; Charlie did not object. OpenFour's AGENTS.md line 31 says: "Do not compile, decompile, or copy Core / Registry / FeeRouter / CreateDeployer implementations. Use `contracts/interfaces/` only." Until the legal answer (the question is in BLOOM item `legal-03`, for the B9 pack), Bark reads OpenFour only through code hashes, its published `contracts/interfaces/` and simulation. OpenFour is never listed in `plainUpgradeProxies`, so every OpenFour upgrade is an `authority` pause, and for OpenFour a code-hash diff plus re-simulation replaces the bytecode and selector diff (sections 4.6, 4.7, 5.2, 8.2, tests 18, 24 (l)). This only tightens the spec. OpenFour stays read-only under K3. |
| A8 (8 Dec evening) | On real mainnet-read data, a changed venue program pauses that venue and shows "unavailable: venue program changed" until a reviewed update. In tests and on test networks the change is counted and flagged. D1 (9 Dec evening) refines which reads stop (section 4.8). |
| 6 Dec #4 (N6) | Mainnet reads are public and read-only, keep the call identity, block, finality and observation time. A detected program change pauses that integration. |
| 6 Dec #2 | Upgrade keys and venue authorities are verified before integration. |
| P8 (9 Dec night) | Four.meme is read-only now. Trading needs the read-only authority probe and a net-receipt preview that pass CRITICAL review first. This spec does not open trading. |
| R7 of 9 Dec 23:26 | The rev-fable review rows run on Opus 5.5 high and count. Both second reviews (probe review 2 and bytecode review 2) ran on Opus under it, so they count as C1's second CRITICAL reviews; this answers probe review 2's question Q-RV2 (section 10). |
| R2 of 9 Dec 22:28 | Same-model review: Claude work is reviewed by the Claude model that implemented it, and a second-review row gets a second fresh session of that model. The review rule can change (R7 of 9 Dec 23:26 changed it for a time), so this spec asks for "two fresh reviews under the review rule in force" and names no model (sections 4.7 and 5.2; rev-night-61 L2). |
| B1 (8 Dec evening) | Bark never uses a venue mode that takes custody of user funds. A venue whose admin can move pooled reserves is disclosed as such (section 6). |
| B5, B7, P9 | Existing venues only. Free, keyless data sources. No spend, no sign-ups. |
| K8 (9 Dec afternoon picks), M9 (9 Dec night picks), B9 (8 Dec evening), D3 (9 Dec evening picks) | No RPC-provider sign-ups (K8). A free keyless source with unclear commercial terms (M9 names the GeckoTerminal public API, GoPlus, the Clanker public API and public RPCs such as Pocket and Sentio) may be used for internal research and qualification only: nothing shown to users, every source recorded, no product code depending on it. Legal confirms each before private alpha (B9); D3 puts the free RPC providers' terms in the legal pack. So a host feeds a user-facing status only with its legal confirmation on record (section 3.1; rev-night-61 L5), and aggregator data never enters a status (section 8.1). |
| M8 (9 Dec night picks) | Venues with no testnet, Four.meme among them, are read-only on mainnet now. Every read in this spec is a read-only call under the `BARK_MAINNET_READ` opt-in, and nothing here sends. |
| B2 (8 Dec evening), 6 Dec #7, C5 (9 Dec morning picks) | A user can always see what happened to their own transaction ("Outcome unknown. Don't retry." needs proof that it cannot still land and did not execute), and warnings, evidence states, recovery and support are always available. A venue pause never hides the user's own records (section 2.1; rev-night-61 L8). |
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
the flag list F-z), the log-source report `res-evm-free-log-sources`
(`reports/2026-12-09/res-evm-free-log-sources.md`; its findings cited as L1
and so on), the Safe history
`res-fourmeme-safe-nonce-history` (findings SN1 and so on) and the OpenFour
report `res-openfour-terms`. Reviews of this spec that it also answers: the
night review `rev-night-61-b1f526fc` (`reports/2026-12-10/` in the queue
folder) and the round-1 reviews of `spec-evm-authority-fix4b` and
`spec-evm-authority-fix5` (`reviews/` in the queue folder). For Virtuals
(section 8.4): the Virtuals map `res-virtuals-admin-map` and the Virtuals
review `rev-virtuals-admin-map`, both 2026-12-09 in the same
`reports/2026-12-09/` folder. Every contract
fact below comes from those reports. Facts they mark unknown or unverified
stay so here. Both CRITICAL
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
   text of Money 3 (A) of 10 Dec), the OpenFour disclosure (K3, Money 3 (A)),
   the facts a Virtuals disclosure must state, with its wording left to
   Charlie (Money 4 (A) of 10 Dec, section 6.4), and the template for the
   other venues (section 6).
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
- Any Virtuals quote, route, preview or trade. Money 4 (A) of 10 Dec gives
  Virtuals read-only coverage and no trading route (section 8.4).
- Reading, quoting and disclosing a graduated token's PancakeSwap v2 pair.
  Section 8.1 only says when a Four.meme token may leave the curve path (the
  graduating state, L7). The pair itself comes under PancakeSwap v2's own
  baseline, status and disclosure.

### 2.1 How this meets the read adapters spec

The read adapters spec already compares, at every read session, each pinned
contract's runtime code and, for a proxy, its implementation slot and
implementation code (its section 3.3, `checkPins`). That check stays. Where
`checkPins` and this watcher give different pause kinds for the same change,
the stricter kind, `authority`, holds (sections 4.8 and 10). The
watcher adds what a code comparison cannot see: who can change the code, the
configuration of the account that can, role holders and wiring between venue
contracts. Its output is one `VenueAuthorityStatus` per venue and chain
(section 7.4). The read adapter consumes it:

- While the status is not `observed`, every read adapter call that would feed a
  quote or a preview returns `unavailable` with reason `venue-paused` (the read
  adapters spec's closed reason set), and `previewReceipt` returns
  `executable: false` with the blocker `venue-paused`.
- While the venue is `observed` but a token's creator id, its quote asset or
  the token itself is halted, or has a failed halt read (`scopedHalts`,
  sections 4.1 and 7.4), the same holds for that token's quotes and previews.
- While a token is graduating (`graduatingTokens`, sections 7.4 and 8.1; L7),
  the same holds for that token on both paths: no curve quote, and no quote,
  routing or preview through the pair it will graduate to.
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
- **The user's own records are not venue display reads (rev-night-61 L8).**
  Whatever the venue's status, an `authority` pause included, these stay
  available, each labelled with the pause and its own observation time: the
  user's own balances (the native balance and the token's `balanceOf`), the
  status of the user's own transactions and attempts, and the recovery,
  support, warning and evidence surfaces (B2 of 8 Dec evening, 6 Dec #7, C5).
  A venue pause stops venue quotes, routing and previews and, for an
  `authority` pause, the venue's prices, charts, pool and curve state and
  trade history. It never hides what the user holds or what happened to their
  own transaction. A balance shown during a pause carries no price and no
  value from the paused venue.

## 3. What is watched

### 3.1 Reading rules (all items)

- **Keyless, read-only JSON-RPC only:** `eth_getStorageAt`, `eth_getCode`,
  `eth_call`, `eth_getBlockByNumber`, `eth_chainId`, and `eth_getLogs` only
  against a host qualified as a log source under the log rule below (today
  only for the P-8 decode, section 4.6). An on-chain aggregator such as
  Multicall3 is used only if it is itself a pinned contract with its own
  code-hash watch item (probe review 2 RV3; rev-night-61 L3). No API keys, no
  paid providers, no sign-ups (B7, K8).
- **Host terms (K8, M9, B9; rev-night-61 L5).** Measured bounds alone do not
  qualify a host for the product. M9 allows a free keyless source with
  unclear commercial terms (it names public RPCs such as Pocket and Sentio)
  for internal research and qualification only: nothing shown to users, every
  source recorded, no product code depending on it. Each `EndpointBounds`
  entry therefore carries a `terms` record (section 7.2): `legal-confirmed`,
  naming the legal answer that covers the host (B9), or `research-only`. A
  baseline whose bounds list any `research-only` host is a qualification
  baseline. The watcher may run it internally, with every host it called on
  record, but nothing from it reaches a user and no product path depends on
  it: on every user-facing surface, and for every quote or preview gate, that
  venue is `unknown` (`no-baseline`). Only a baseline whose hosts are all
  `legal-confirmed` produces a status that a user sees. The log-source report
  found one explicit grant of automated production use and display,
  PublicNode's, and found the terms of Pocket, Sentio, Tenderly, dRPC,
  FastNode and DegenProtocol unverified
  (`reports/2026-12-09/res-evm-free-log-sources.md` section A3 and finding
  L4). That is a report's reading, not a legal answer. D3 of 9 Dec evening
  puts those terms in the legal pack, and until legal answers for a host, it
  is `research-only`.
- **Log reads and empty answers (L1:
  `reports/2026-12-09/res-evm-free-log-sources.md` sections A1, A2, C and
  D).** The watcher's primary signal is a state read at a finalized block.
  Logs are secondary: no rule here takes an empty or a missing log answer to
  show that nothing changed, and a delivered log is used only to explain a
  change that a state read has already shown. The reason is L1. Several
  free endpoints answer `eth_getLogs` beyond their history window with an
  empty list instead of an error: PublicNode BSC past about 336k blocks (about
  42 h), FastNode, and on Base Daybreak, BaseAzul and DegenProtocol (sections
  A1 and A2). In the report's own run, a 600k-block scan on PublicNode BSC
  returned the same 4 hits as a 330k-block scan: the 270k blocks outside the
  window came back as `[]`, not as an error (section C). Reading such an
  answer as "no event" would turn missing evidence into a pass, which VISION
  rules out. A host is
  therefore sent `eth_getLogs` only when its `EndpointBounds` carry log bounds
  (section 7.2): a verified log window in blocks behind the head, kept per
  endpoint, measured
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
  - Logs are secondary to finalized state reads. In this spec state reads
    are the trigger, and a log only explains a change they show (today the
    P-8 decode). A later item may let a delivered log add a pause (the role
    events of section 8.1). No empty or missing log answer ever removes one:
    a `[]` never clears a pause,
    confirms a baseline, resolves a provisional pause or makes a P-8 step a
    flag. A delivered log helps remove a pause in one case only: a
    provisional pause that a Safe nonce change alone caused resolves when
    the decoded steps of that change all class as `flag` (sections 4.3 and
    4.6).
  - A host without log bounds is never sent `eth_getLogs`.
  - **Result-size bound (F6 and F7 of
    `reports/2026-12-15/res-evm-data-followups.md`).** Providers cap the
    size of an `eth_getLogs` reply, and their documents do not always say
    what a reply at the cap looks like. dRPC's free tier caps a reply at
    10,000 log entries, and its page does not say whether such a reply is an
    error or is cut short (F6). A reply cut short at a provider's cap looks
    like a complete one. Read as complete, it would turn missing events
    into "no more events", which VISION rules out. Each log host's bounds
    therefore also carry `maxResultLogs` and `maxResponseBytes` (section
    7.2), and:
    - A reply that holds `maxResultLogs` entries or more, or whose body
      reaches `maxResponseBytes`, is `unavailable` for its whole range. It
      is never complete and never "no more events". The watcher stops
      reading a body when it reaches `maxResponseBytes` and parses none of
      what it read.
    - Such a range is re-paged with a smaller range: it is split into two
      halves, and each half is sent as its own query to the same host. The
      range is complete only when every part of it came back under both
      bounds, and the parts cover the range exactly once. A one-block range
      that is still at or over a bound cannot be split further: that block
      is `unavailable` on that host (for P-8, the step is undecodable,
      section 4.6, case 3). Re-paging stays inside the batch bounds and the
      state window below; a range not finished in time leaves the sweep
      incomplete (section 5.4).
    - An error reply (for example Chainstack's documented
      `-32602 Block range limit exceeded`) stays a failed read:
      `unavailable`, never `[]`.
    - The canary query above passes only when its reply is non-empty and
      is under both bounds.
    - The item that qualifies a log host sets both bounds, and each baseline
      PR measures them again. Each bound is at or below the largest reply
      that item measured complete against the archive reference, and at or
      below the host's documented cap where the provider publishes one. So a
      reply cut short at the host's real cap holds at least the bound, and
      it is caught. A documented cap is a ceiling for the bound, never its
      value; the documented caps of section 5.3 are sources, not defaults.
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
- **One block per sweep, pinned by hash (rev-night-61 L9).** A sweep resolves
  its block once, with one `eth_getBlockByNumber` call: the `finalized` block
  for a finalized sweep, and for an early-warning sweep the `safe` block on
  Base or the `latest` block on BSC (section 4.3). It records number, hash
  and timestamp (`BlockRef`), then pins every call of that sweep to that
  block with the EIP-1898 block object `{ blockHash }`. All values of one
  sweep therefore come from the same block, and the `BlockRef` recorded for a
  mismatch names the block the mismatch was read at. No watch read of any
  sweep is sent with a bare tag.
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
    restarts (default 3) the sweep is incomplete (section 5.4). The retry
    by number is made only for a block that is final. An early-warning sweep
    makes no retry by number, because the number of a block that is not
    final can name another block after a reorg: it resolves a new head and
    restarts there, within the same bound. A quote-time check whose block is
    not final (a `safe` block on Base) makes no retry by number either: the
    check is incomplete and the quote is refused.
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
- **No silent fallback to `latest`.** The `latest` tag is used in one place
  only: the single `eth_getBlockByNumber` call that resolves the head block
  of an early-warning sweep on BSC (section 4.3). Every read of that sweep is
  then pinned by that block's hash, as above. An early-warning sweep can
  pause but never clear a pause or confirm a baseline. The block forms these
  rules need (the `latest` tag for that one call, and a block number for the
  one retry of a read at a final block) are not in the read adapters
  spec's `BlockSelector`; this spec declares them as a watcher-local
  extension (section 7.0). At the type level a watch read's block is a block
  hash; the by-number retry is its own explicit form, and no tag can be
  passed as the block of a watch read.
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
| Beacon owner (rev-night-61 L6) | Only when the beacon slot is non-zero in the baseline: `eth_call(owner())` on the beacon, and keccak256 of `eth_getCode` at the beacon, both at the address the beacon slot holds in the same sweep | address and code hash, exact |
| Proxy admin contract (rev-night-61 L6) | Only when the admin slot is non-zero in the baseline: keccak256 of `eth_getCode` at the admin address and, when it has code, `eth_call(owner())` on it, both at the address the admin slot holds in the same sweep | code hash and address, exact; an admin with no code is one account, which the admin-slot item already pins |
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

A non-zero admin or beacon slot names a contract that can change the proxy's
code. The slot items say which contract; the beacon-owner and proxy-admin
rows say who controls it (rev-night-61 L6). If that contract has no `owner()`
getter, the baseline PR names the read that shows its controller. A baseline
that cannot name it leaves the venue `unknown`, never `observed`.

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
| `halt` | A halt or pause flag set by the venue, always read directly (rules below). Each `halt` item has a scope (`haltScope`, section 7.1): the venue, one creator id, one quote asset, or one token. While the flag is set, that scope is `unavailable` with reason `venue-halted`: the venue, every token of the creator id, every token of the quote asset, or the token. It clears when a finalized sweep's direct read, at a block at or after the block that showed the halt (rules below), shows the flag cleared (for the venue scope, also with every `pause` item matching); no PR is needed, because no authority or code changed. One token-scope exception: the Four.meme TaxToken9 graduation assertion (section 8.1) is held until a reviewed baseline PR clears it, whatever later reads show. |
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
- **A halt clears only at or after the block that showed it (the fix5
  round-1 review).** Each halt, and each failed halt read, keeps the block of
  the latest read that showed it (`seenAt` for a scoped halt, `haltSeenAt`
  for the venue scope, section 7.4); a later read that
  shows it again moves `seenAt` forward. A finalized sweep's direct read
  clears the halt, or the failed read's `rpc-error`, only when that sweep's
  block number is at or above `seenAt`'s. A finalized read at an earlier
  block cannot have seen the halt, so it changes nothing, whatever it
  returns; until the finalized head reaches `seenAt`, the halt stays. This
  holds for every scope, the venue scope included. Halts are seen at
  early-warning blocks (`latest` on BSC, `safe` on Base) and at quote blocks,
  and on Base the finalized block trails the head by about 20 minutes
  (section 4.3). Without this rule the next finalized sweep would clear a
  halt it is too old to show, and the scope would flip between halted and
  cleared at every sweep. The comparison is by block number, so it also
  settles a reorg: the finalized state at or above that height is what
  decides. The rule mirrors the provisional pause of section 4.3 and the
  P-8 cursor of section 4.6.
- **A failed halt read is never "not halted".** A halt read that fails (an
  error, a revert where the baseline had a value, or a value that does not
  decode), or that is answered by a host that is not a checked host, makes its
  scope `unavailable` with reason `rpc-error` at once: the venue for a
  venue-scope item, every token of the creator id or of the quote asset, or
  the token. It is never
  `observed` and never "not halted", and unlike a failed `pause` read it does
  not wait for `maxSweepAgeSeconds` (section 5.4). The `rpc-error` clears only
  after the next successful direct read of that item from a checked host in a
  finalized sweep at a block at or after the failed read's block (the rule
  above), which then decides (halted or not). A checked host is one
  listed in the bounds (section 5.3) whose chain check passed on the current
  connection (section 3.1) and whose verified state window covers the block
  read. A halt item whose baseline says it is halted while its call reverts
  (`haltWhen: "reverts"`, section 7.1) is the one read for which a revert is
  an answer, not a failure: section 8.1 uses it for the trade gate.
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
| Implementation and beacon slots; beacon target | pause | upgrade, with two limits from section 4.8: on a proxy owned by a P-8 Safe, only when an upgrade-only step of that Safe explains the change, else authority (rev-night-61 L1); a beacon slot that goes from zero to non-zero is authority (rev-night-61 L6) |
| Admin slot | pause | authority |
| Code hash at proxy, implementation or beacon target; code hash of a non-proxy contract or library the baseline lists | pause | upgrade, with the same limit for the code hashes of a proxy owned by a P-8 Safe, of its implementation and of its beacon target (section 4.8) |
| Beacon owner and the beacon's own code hash; a proxy admin contract's code hash and owner (section 3.2) | pause | authority (rev-night-61 L6) |
| Owner; timelock minimum delay and timelock roles | pause | authority |
| Owner Safe singleton, version, threshold, owner set, modules, guard, fallback handler | pause | authority |
| Modules and guard of any other Safe the baseline lists for P-8 (for example a fee-recipient Safe that can stop trading) | pause | authority (rev-night-61 L7): a module could act for that Safe without moving the nonce that P-8 reads |
| Role admin of a role that can move funds, upgrade, or grant such roles; known holder of such a role losing or gaining it; known fee collector | pause | authority |
| Wiring getters (manager, factory, router, fee controller, wrapped native token) and wiring slots (such as a trade-gate slot) | pause | authority |
| Initializer slots, and any other venue-declared slot the baseline gives class `pause` | pause | authority |
| Halt flags of the whole venue (scope venue); a halt registry's flag for each creator id the baseline pins (scope creator id); a dependency call whose revert blocks trades, for each quote asset the baseline pins (scope quote asset, `haltWhen: "reverts"`); a token's halt or trading status, for each swept token (scope token); each read directly (section 4.1) | halt | none |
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
and `halt` items only, at `safe` on Base and `latest` on BSC. It resolves that
head block once and pins every read to the block's hash (section 3.1,
rev-night-61 L9), so block M below is the block every read of that sweep was
made at. Its halt reads
are direct (section 4.1): every venue-scope `halt` item, the halt of every
creator id and of every quote asset the baseline pins, and the status and
lifecycle reads of every swept token (section 8.1).

- A mismatch there pauses at once (fail closed), with the same user text and
  the item's pause kind (section 4.8), and records the unfinalized `BlockRef`.
- A halt seen there applies at once to its scope (`venue-halted`), and a
  failed halt read there makes its scope `rpc-error` at once (section 4.1).
  Either clears only through a finalized sweep's direct read at a block at or
  after that early-warning block (section 4.1).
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
per-token status, lifecycle state, for an ERC20-quoted token the trade gate's
revert read, and on TM1 its fees) are made at the same block. `flag` items
are not re-read here, with one kind of exception that section 8 names per
venue: a fee input of the quote that a single key can change at any block.
On Four.meme's TM1 that is the trading fee rate and the minimum trade fee
(section 8.1; the fix4b round-1 review). Such a read is used for the quote
and its fee disclosure; when it fails, the fee is "unknown", never 0, and no
preview is executable (fee pick 5). This changes no fee value.

**Fresh halt reads (Money 3 (A) of 10 Dec).** A quote needs a fresh read of
every halt that applies to its token: the venue-scope `halt` items, the halt
of the token's creator id, the halt of its quote asset where the venue has
one (section 8.1, the trade gate), and the token's own status (section 8.1).
A halt
read is fresh only when it is made in the same check, directly (section 4.1),
at the quote's block, from a checked host. A halt read from a sweep never
substitutes for it, however recent. The check's result carries the
`BlockRef` of each halt read (`HaltRead`, section 7.5); a quote whose result
lacks a halt read that applies, or carries one at another block, is refused.
The check before the user signs makes the same halt reads again, at its own
block (section 8.1). A halt that a quote's read sees applies at once to its
whole scope (section 4.1), not only to the token being quoted. The reverse
does not hold: a fresh read that shows no halt never overrides a halt, or a
failed halt read, that the status already holds for that scope. The quote is
refused until a finalized sweep clears it under the block-order rule of
section 4.1, because the quote's block can be older than the block that
showed the halt (the fix5 round-1 review). The same holds for a lifecycle
state: a token that the status holds as graduating gets no quote, whatever
the check's own lifecycle reads show, until a finalized sweep ends that
state (section 8.1).

If the quote block is already finalized, a mismatch latches at once (for the
P-8 nonce item, once section 4.6 has classed the step, and only if a step is
classed `pause`). If it is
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
status (probe section 4). A token that is graduating is on neither path
until a finalized sweep shows it graduated (section 8.1, L7). Its reads are
per-token reads of Four.meme, so while Four.meme is paused they move no
token to the pair's path. A pause on a shared
dependency (for example a pinned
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
code or owner pauses both venues. Both baselines also list the zapRouter
proxy `0x5d38…c697`, with different classes. On OpenFour its items are
`pause` (authority), because OpenFour's trade path swaps users' BNB through
it. On Four.meme classic the same items are `flag`, because there it
routes fees only (N3), not trades. Each venue takes the class of its own
item: a change of the zapRouter's slots, code or owner pauses OpenFour and
flags Four.meme classic. An owner-Safe step that calls the zapRouter
still pauses both venues through the shared Safe (section 4.6), because it
is a watched contract (sections 8.1 and 8.2; F1 of
`reports/2026-12-17/res-fourmeme-owner-safe-173-174.md`).

Virtuals on Base is one venue for this rule (Virtuals map VA-10). Its eight
proxies and their eight ProxyAdmins, the two migrator contracts, the token
and veToken templates and its per-token reads share one baseline and one
status (section 8.4). A change to any venue-level item pauses the whole
venue, with the item's pause kind and the "authority wins" rule of
section 4.8. Virtuals ships bundled releases: the map found four releases
that upgraded several contracts within minutes, and the Virtuals review a
fifth. So the watcher never keeps one Virtuals contract live while another
has changed. A second change in the same release, in the same block or a
later one, joins the open pause; it does not start a separate one. The
re-baseline PR covers every contract whose items changed since the last
baseline, and its `rebaseline` record (section 5.2) lists all of them. A
per-token change (the token's owner, its LP pair's blacklist state, its code
template) applies to that token only, as Four.meme's per-token reads do
(section 8.1).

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
  and each P-8 Safe itself. It also includes the zapRouter proxy
  `0x5d38…c697` (sections 8.1 and 8.2). Without its items, the owner
  Safe's `upgradeTo` call on it of 2026-12-12 would have been a decoded call
  to no watched contract, so a `flag` if sent alone (the owner-Safe steps
  report, section 3). With them, such a step pauses both venues as
  `authority`, because the zapRouter is an OpenFour proxy and is never in
  `plainUpgradeProxies`. A pinned delegate target is not a watched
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
     probe's simulations for a first baseline, section 5.2 step 3 for a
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
- **Decode source: pending qualification.** One free source can decode a
  step, and a second can only add to it.
  (a) The owner Safe is an L2 Safe, so every execution emits a
  `SafeMultiSigTransaction` event with the full call data
  (`reports/2026-12-09/res-evm-free-log-sources.md` section B); the event is
  read from the block in
  which the nonce moved, through a log source that P9 qualifies and that has
  log bounds and a passing canary (section 3.1). A missing event for a block
  in which the nonce moved, whether the answer is `[]`, an error or outside
  the host's log window, makes that step undecodable, so it pauses as
  `authority`; it is never read as "no transaction" (L1, SN2). (b) The Safe
  Transaction Service, whose terms, rate limits and key needs are unverified
  (probe review R1), can never decode a step on its own: undecodable case 3
  applies whenever the step's on-chain event is missing, so each step still
  needs its event from a qualified log host. At most (b) supplements (a), for
  example to find a step's transaction sooner, and qualifying (b) alone
  changes no step's class (the fix4b round-1 review). Neither is configured
  until a reviewed item qualifies it;
  its host is added to the URL allowlist only by that item, and its terms
  need the legal confirmation of section 3.1 before anything from it reaches
  a user. Until then every
  nonce step pauses, which is the fail-closed reading of W1.
- **Clearing.** Like any latched pause: a merged baseline PR (section 5.2) that
  names the Safe transaction, then a complete matching finalized sweep at the
  new nonce.
- **Reserve balances (probe review 2 G1).** G1 also proposed watching the TM1
  and TM2 native balances for drops beyond the observed graduations. This spec
  adds no balance item, because P-8 already covers the owner withdrawals that
  the reports show. What they show (`res-fourmeme-impl-bytecode` Q2; FM1,
  simulated again in probe review 2 section 2, where only the Safe
  succeeded): on TM2, `withdrawEth` and `withdrawERC20` are owner-only; on
  TM1, `withdrawEth` is owner-only, and TM1's other paths are unread (the
  probe's dispatcher list covers TM2 and Helper3 only). The owner Safe has
  no module (a module change pauses, section 4.2). So each of those
  withdrawals is a
  Safe execution that moves the nonce, and its call targets TM1 or TM2, a
  watched contract, so the venue pauses. A balance read could not tell a
  withdrawal from a graduation, which also moves curve BNB, so it would add no
  trigger. Two non-owner paths are known that P-8 cannot see, because neither
  is a Safe execution, and both stay coverage gaps (section 8.1; the fix4b
  round-1 review). On TM2, OPERATOR-or-owner `addLiquidity` is a manual
  graduation into the token's DEX pool, and its recipients inside library A
  are not fully decoded. On TM1, the OPERATOR-or-owner `a34aa3d2` ("per-token
  state change plus calls", Q2) is unread and may move TM1 curve funds; its
  selector equals that of `stopTrade(address)`, a signature match and not
  verified source (FM3).

### 4.7 Baseline fast path

P-1 fires about every 2 weeks on Four.meme (14 TM2 upgrades in 7 months, probe
review X2/W3). The log-source report's full history agrees: 56 TM2 upgrades
between 2024-09-30 and 2026-12-03, about 2 per month, the latest on
2026-12-03 06:20:53 UTC at block 137,140,966
(`reports/2026-12-09/res-evm-free-log-sources.md` section B and finding L2).
To keep pauses short without weakening review, the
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
(section 5.2): two fresh reviews under the review rule in force (R2 of 9 Dec
22:28, R7 of 9 Dec 23:26; rev-night-61 L2) and Charlie's merge.
There is no automatic accept, no "known-good upgrade" shortcut and no
time-based clearing. Section 5.2 makes the outputs of steps 1 to 4 required
contents of every re-baseline after an upgrade, whether or not this script
prepared the PR.

### 4.8 Upgrade pauses and authority pauses (D1 of 9 Dec evening)

D1 (9 Dec evening picks) splits what a `pause` stops. Quotes and trading stop
for both kinds; read-only data stops only for an authority change.

| Pause kind | Items (defaults of section 4.2) | Trade paths (quotes, routing, executable previews) | Display reads (prices, charts, pool and curve state, trade history) |
| --- | --- | --- | --- |
| `upgrade` | EIP-1967 implementation slot and beacon slot; beacon target; runtime code hash of a proxy, an implementation, a beacon target, or a non-proxy contract or library the baseline lists; a fully decoded upgrade-only P-8 step (section 4.6). On a proxy owned by a P-8 Safe, only a change that such a step explains (rules below) | Paused and latched (section 4.1) until a CRITICAL-reviewed baseline PR merges and a matching sweep runs | Continue at once, each labelled with the banner "upgraded at {time}, under review" (section 5.5) |
| `authority` | Every other `pause` item: `owner()`; the EIP-1967 admin slot; a beacon's owner and own code hash, and a proxy admin contract's code hash and owner (rev-night-61 L6); every owner-Safe item (singleton, version, threshold, owner set, modules, guard, fallback handler); modules and guard of any other P-8 Safe (rev-night-61 L7); timelock delay and roles; role admins and known role holders; known fee collectors; wiring getters and wiring slots (the trade-gate slot included); initializer slots and any other venue-declared slot of class `pause`; a P-8 step that cannot be decoded, or that targets a watched contract and is not a fully decoded upgrade-only step (section 4.6); on a proxy owned by a P-8 Safe, an upgrade-surface change that no upgrade-only step explains (rev-night-61 L1); a beacon slot that goes from zero to non-zero; a token whose code matches no pinned template (section 8.1, for that token) | Paused and latched | Also paused: display reads return `unavailable` with reason `venue-paused`. Only "unavailable: venue program changed" and the time of the last observation are shown. The user's own records stay available (section 2.1). |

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
  like the class. There are two exceptions. The Safe nonce item
  of P-8: its own
  kind is `authority`, but a change of it does not pause with that kind by
  itself. Section 4.6 gives each new step its own kind (`upgrade` for a
  fully decoded upgrade-only step, `authority` for every other pausing step,
  none for a `flag` step), and the
  item latches only through its pausing steps (section 4.1). And an
  upgrade-surface item of a proxy owned by a P-8 Safe, or a beacon slot that
  goes from zero to non-zero: the two rules after "Authority wins" decide
  whether a change of it keeps the item's `upgrade` kind. This second
  exception can only make a change `authority`, never the reverse. A
  baseline may raise an item from `upgrade` to `authority` with a reason. It
  never lowers one from `authority` to `upgrade`: that would change this
  spec's reading of D1, so it needs a reviewed change of this spec, not a
  baseline.
- **Authority wins.** The venue's pause kind is `authority` if any latched or
  provisional change since the last baseline is `authority`, else `upgrade`.
  A sweep with both kinds gives an `authority` pause. An `upgrade` pause that
  later gains an `authority` change becomes an `authority` pause and stays so;
  nothing but a merged baseline PR followed by a complete matching finalized
  sweep clears either kind or turns one into the other. A change that is
  still waiting for its Safe step to be classed (next rule, and section 4.3)
  has no final kind yet: it is shown as `authority` while it waits and takes
  its kind when section 4.6 classes the step.
- **A Safe-owned proxy's upgrade needs its Safe step (rev-night-61 L1).**
  Take a proxy whose `owner()` item names a Safe that the baseline lists for
  P-8. A change of one of its upgrade-surface items (its implementation
  slot, its beacon slot or beacon target, or the code hash of the proxy, of
  its implementation or of its beacon target) has kind `upgrade` only when a
  step of that Safe explains it: a step that section 4.6 classes as fully
  decoded and upgrade-only, whose `upgradeTo` call targets that proxy and
  passes the address the sweep read in the implementation slot, with the
  implementation code hash read at that address. Every other change of
  those items is `authority`: the slot or the code changed with no Safe step
  at all, with a step that is not upgrade-only, or to a value no step
  passed. Such a change came through a module, another role or a path that
  no review has read, so the Safe is not shown to be the only upgrade
  authority. That is D1's own "roles" clause read fail-closed. While the
  step that would explain a change is not classed yet (its block is not
  final, or its decode has not finished), the change is shown as
  `authority`; it becomes `upgrade` only when section 4.6 classes that step
  as upgrade-only. A proxy that no P-8 Safe owns, and a non-proxy contract or
  library, keep the default kind of section 4.2.
- **A new controller is an authority change (rev-night-61 L6).** The
  beacon-owner and proxy-admin items of section 3.2 are read at the address
  their slot holds in the same sweep (`addressFromItem`, section 7.1). So a
  beacon or an admin contract that is swapped for one with another owner or
  other code mismatches those items too, and they are `authority`. A beacon
  slot that goes from zero to non-zero brings in a contract whose controller
  the baseline does not pin, so that change is `authority`, whatever the slot
  item's default kind.
- **Upgraded, source unverified (Virtuals map VA-08).** A code hash proves
  that code changed. It says nothing about whether the new code's source is
  published, and the watcher never asks a source registry at runtime. So
  every `upgrade` pause is shown in one state, "upgraded, source
  unverified": D1's banner, word for word, plus the source line "The source
  of the new contract code is not checked yet." on every display read
  (section 5.5). This state never reads as unchanged or safe. The venue is
  not `observed`, the old baseline's disclosure is not shown as current,
  and no flag or coverage line is dropped, until the re-baseline PR merges
  and a complete matching finalized sweep runs (section 5.2). That PR
  records, for each new implementation, template or listed non-proxy
  contract, whether published source was found, where and on what date
  (`implementationSources`, section 7.2): an exact match, a partial match,
  none, or not checked. Only that reviewed record changes what is said about
  source. A registry answer the watcher might see at runtime changes
  nothing. An implementation admitted with no exact match keeps a coverage
  gap, and a coverage line in the pinned disclosure. Any gate that needs
  source, such as the P8 trading gate, stays closed for it (section 5.2).
  The Virtuals map shows why this is needed: BondingV5's current
  implementation ran 87 days before its source appeared on Sourcify, one
  earlier BondingV5 implementation was never published anywhere, and the
  live FFactoryV3 implementation has no published source today (VA-07,
  VA-08). The rule applies to every venue. For Four.meme and OpenFour, whose
  implementations are closed (FM3, rev-night-61 M3), the source line shows
  after every `upgrade` pause. An `authority` pause refuses display reads
  anyway, so it shows no source line.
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
  An implementation slot or code hash of one of their Safe-owned proxies that
  changes with no such step is an `authority` pause (the rule above,
  rev-night-61 L1).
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
- **Review tier:** CRITICAL: two fresh reviews under the review rule in force
  (R2 of 9 Dec 22:28; R7 of 9 Dec 23:26 for as long as it applies), and
  Charlie's merge is the sign-off. Each review is a fresh session that has
  not seen the other's result. This spec names no reviewing model, because
  the owner's review rule decides that and can change (rev-night-61 L2). The
  disposition is recorded as "same-model
  review plus owner sign-off, not an outside audit" (G1).
- **Contents of a baseline PR:** the new values with their finalized
  `BlockRef`; what changed and when it was first observed; who executed the
  change if the chain shows it (for example the Safe transaction), else
  "unknown"; whether the new implementation is source-verified (if not, it is
  labelled "unverified" and the venue's trading gate under P8 stays closed);
  the updated disclosure text if the authority changed; and an independent
  re-read of every changed item at a newer finalized block by a reviewer.
- **Re-baseline after an upgrade (L2 and D1 of 9 Dec evening;
  `reports/2026-12-09/res-evm-free-log-sources.md` section B and finding L2
  in section D).** TM2's logic changes often: 56 upgrades between 2024-09-30
  and 2026-12-03, about 2 per month, the latest on 2026-12-03. Each one
  pauses the venue, so the way back is a fixed, bounded procedure. It applies
  to every baseline PR that clears a pause in which
  any item of an upgrade surface changed (section 4.8: implementation or
  beacon slot, beacon target, code hash), whatever the venue's pause kind.
  Its steps, in order:
  1. **New bytecode hash.** The new keccak256 runtime code hashes of every
     changed contract (for a proxy, of its new implementation), read at
     a finalized block after the change.
  2. **Selector diff against the last baseline.** Added, removed and changed
     selectors, with names labelled "signature-database match, not verified
     source" where the source is closed (FM3). For an OpenFour contract, the
     code-hash diff (the old and new keccak256 hashes) together with step 3's
     re-simulation replaces the selector diff, because its bytecode is not
     read (rev-night-61 M3).
  3. **Re-simulated authority table.** The upgrade, withdraw, trade-block and
     role gates, re-run against the new code with `eth_call` and
     `eth_simulateV1` state overrides at a block after the change, as in
     section 4.7 step 3, including whether each listed proxy's `upgradeTo` is
     still plain (section 4.6, `plainUpgradeProxies`).
  4. **The Safe transaction.** The decoded Safe transaction that made the
     change (section 4.6), or "undecodable" with the reason.
  5. **CRITICAL-reviewed baseline PR.** One baseline PR that carries steps 1
     to 4, with two fresh reviews and Charlie's merge, like every baseline PR
     (review tier above).

  The procedure is bounded in three ways. Its inputs are only the contracts
  whose upgrade-surface items changed. Its outputs are exactly the four
  records of steps 1 to 4. And no step waits on new research: a question
  those records cannot answer (for example what a new selector does) goes
  into the PR as "unverified" and keeps the gate it bears on closed (the P8
  trading gate, or a `plainUpgradeProxies` listing); it does not hold the PR
  open.

  What users see in the meantime is D1's rule, not a choice of the PR. After
  an `upgrade` pause, read-only coverage (prices, charts, history) resumes at
  once with the banner "upgraded at {time}, under review" (D1 writes
  `<time>`). Quotes and trading stay paused until the baseline PR merges and
  a complete matching finalized sweep has run. If the change is, or comes
  with, an authority change (owner, Safe owners or threshold, roles),
  read-only coverage is paused too (section 4.8). Nothing in steps 1 to 4
  turns an `authority` pause into an `upgrade` pause.

  The baseline file carries steps 1 to 4 as
  its `rebaseline` record (section 7.2). The loader refuses a baseline whose
  `rebaseline` record is present but incomplete. A check in the implementing
  item's CI compares the baseline with the one it replaces on the trunk and
  fails the PR when an upgrade-surface value differs and the record is missing
  or incomplete; the review checklist for baseline PRs lists the same four
  records. For an OpenFour contract the record is complete with the code-hash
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
  contain: a re-baseline after an upgrade needs steps 1 to 5 above either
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
| `sweepIntervalSeconds` | 60 | 60 | Target time between finalized sweeps, with jitter. A Four.meme sweep with the section 8.1 list is about 160 reads: about 16 batches, about 18 s on one host at the default batch bounds, inside the official BSC endpoint's state window of about one minute (probe review 2 RV3). The direct halt reads of section 4.1 add one read per pinned creator id, one per pinned quote asset and one per swept token, and each swept token also has its lifecycle reads (section 8.1, L7). |
| `earlyWarningIntervalSeconds` | 15 | 15 | Early-warning sweep of `pause` and `halt` items. If one host's batch bounds cannot fit both sweeps, the sweeps are spread over the listed hosts or this interval is lengthened in the baseline; the batch bounds are never loosened to make them fit. Its direct halt reads (section 4.1: every venue-scope `halt` item, every pinned creator id, every pinned quote asset, every swept token, with that token's lifecycle reads) count against this budget and are never dropped to make it fit; if they do not fit, the baseline lowers `maxSweptTokens` or lengthens this interval. |
| `maxSweptTokens` (per venue) | set by the baseline PR, so that the early-warning sweep fits its interval at the measured batch bounds | set by the baseline PR (as for BSC) | Largest number of tokens whose token-scope `halt` items each sweep reads (section 8.1). The set holds the tokens with an open executable preview, the tokens whose halt or failed halt read has not cleared, and the tokens that are graduating (section 8.1, L7). When it is full, no new executable preview opens, and a token that cannot join it stays `venue-halted`, `rpc-error` or `token-graduating` until a finalized sweep reads it; no halt or lifecycle read in the set is dropped from a sweep to make the sweep fit. |
| `maxSweepAgeSeconds` | 900 | 900 | Wall-clock age of the last complete finalized sweep (the probe's 15-minute proposal, P-7). |
| `maxFinalizedLagSeconds` | 120 | 2700 | Age of the finalized block's timestamp versus the local clock. Larger means finality has stalled or the endpoint is behind. |
| `maxSweepRestarts` | 3 | 3 | Re-pins to a newer finalized block after a state-window error before the sweep counts as incomplete (section 3.1). |
| `maxBatchSize` (per host) | 10 | 10 | Calls per JSON-RPC batch. The official BSC endpoint refused 44 and passed 10 (probe review R3). |
| `minBatchSpacingMs` (per host) | 1,100 | 1,100 | Minimum time between two batches to one host (probe review R3). |
| `stateWindowSeconds` (per host) | measured per host; the official endpoint kept a pinned block's state for only about one minute (probe review 2 RV3) | measured per host; must reach the `finalized` block (about 20 minutes behind the head) for the host to serve finalized sweeps | Oldest block age, from its timestamp, whose state the host serves. Measured with a canary read by the implementing item and by each baseline PR (section 3.1). |
| `logs` (per host; absent means the host is never sent `eth_getLogs`) | measured per log host; PublicNode BSC accepted a range of 10,000 blocks, served about 336k blocks and answered `[]` beyond (L1; `reports/2026-12-09/res-evm-free-log-sources.md` section A1) | measured per log host; PublicNode Base answered correctly to at least 12M blocks back and failed with a 403 at 15M (the same report, section A2; between the two it is unmeasured) | Verified log window in blocks behind the head, largest accepted block range, the result-size bounds `maxResultLogs` and `maxResponseBytes` (a reply at or over either is `unavailable` and is re-paged, F6 and F7), and the canary filter run before any `[]` is used (section 3.1). Set by the item that qualifies the log source and re-measured by each baseline PR. No result cap has been measured yet on any keyless host; the documented caps below are ceilings, not values. |
| `terms` (per host) | `legal-confirmed` with the legal answer it rests on, or `research-only` | as for BSC | Section 3.1 (K8, M9, B9; rev-night-61 L5). A baseline with any `research-only` host is a qualification baseline: it runs internally only, and on every user-facing surface the venue is `unknown` (`no-baseline`). |

When either age bound is exceeded, the status is `unavailable` with reason
`authority-check-stale` or `finality-stalled`. These do not latch: the next
complete finalized sweep that matches the baseline returns the venue to
`observed`. A trade path additionally needs the quote-time check
(section 4.4), whatever the sweep age.

**Documented `eth_getLogs` caps (sources, not defaults; F7).** The table
records what each provider's own pages said when the data follow-ups
report read them on 2026-12-15 (its Table A). These are the providers'
statements, not measurements, and no row sets a bound or lists a host:

| Provider | Block-range cap | Result cap | Source (path as the report gives it, read 2026-12-15) |
| --- | --- | --- | --- |
| QuickNode | free trial 5 blocks; paid plans 10,000 | not stated | quicknode.com/docs/{ethereum,bnb-smart-chain,base}/eth_getLogs |
| Alchemy | Free 10 blocks; PAYG and Enterprise unlimited for Ethereum, Base and BNB, among others | 150 MB per response | alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs |
| Chainstack | Developer 100; Growth, Pro, Business, Enterprise and PAYG 10,000 (100,000 with a filter, Ethereum Mainnet only); a wider range errors with `-32602 Block range limit exceeded` | not stated | docs.chainstack.com/docs/limits ("EVM Range limits") |
| Ankr | Public 1,000; Freemium 3,000 (BNB Smart Chain Freemium temporarily 1,000); Premium 10,000 | 200,000 logs per response, all tiers | ankr.com/docs/rpc-service/service-plans/ (page dated 8 Dec 2026) |
| dRPC | paid: not documented; free: 100 blocks measured on `base.drpc.org` (`reports/2026-12-09/res-evm-free-log-sources.md` section A2) | free tier 10,000 entries; whether a reply at the cap errors or is cut short is not documented (F6) | drpc.org/docs/howitworks/ratelimiting |
| NodeReal (MegaNode) | not found in the pages read | not found | docs.nodereal.io/docs/compute-units-cus |
| Etherscan v2 (`logs` module) | not applicable: it pages by `page` and `offset`; chains 56, 97, 8453 and 84532 are paid tier only | not stated (unverified) | docs.etherscan.io/api-reference/endpoint/getlogs-address-topics.md |

How the table is used:

- A documented cap is a ceiling for a host's bound (section 3.1), never
  its value. The bound itself comes from the qualifying item's
  measurement. A baseline whose `maxResultLogs` or `maxResponseBytes` is
  above the matching documented cap of its host is refused (section 7.2).
- "Not stated", "not documented" and "not found" mean unknown, never
  unlimited. Such a host's bounds rest on measurement alone.
- No provider in the table is a listed host. Most need a key or a
  sign-up, and K8 allows neither. A keyless tier (Ankr's public one,
  dRPC's free one) is listed only like any other host: with measured bounds,
  a canary and a terms record (section 3.1).
- Keyless hosts already measured for range (PublicNode, Sentio, Tenderly,
  Pocket; `reports/2026-12-09/res-evm-free-log-sources.md` section A) have
  no documented result cap in that report, and none is measured yet.
- A byte bound is needed even on a host that never cuts a reply short:
  the testnet soak saw a 42 MB unfiltered page
  (`reports/2026-12-12/res-evm-testnet-read-soak.md` S6, as F7 cites it).
- Provider pages change: Alchemy's `eth_getLogs` price moved between 9
  and 15 Dec (the same report, Table B). Each baseline PR re-reads the
  page of every documented cap it relies on and records the read date
  (section 7.2).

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
- Held halts, failed halt reads and graduating tokens are saved with the
  latch, each with the block that showed it (section 7.4). A restart does
  not clear them: they still end only under the block-order rule of
  section 4.1, or, for the TaxToken9 graduation assertion, only through a
  reviewed baseline PR (section 8.1). If that saved state is lost, the watcher starts with none,
  and the fresh reads of every quote (section 4.4) and the next sweeps set
  them again.

### 5.5 User-facing states

Exactly three states, from the shared `Evidence` vocabulary. The words
"safe", "secure", "trusted", "audited", "verified" and "protected" never
appear in watcher user text (section 9, test 14).

| State | Reason | User text (exact) | Effect |
| --- | --- | --- | --- |
| `observed` | none | "Venue authority checked at block {block} on {chain}, {age} ago. It matches Bark's reviewed record of {baselineDate}." followed by the venue disclosure (section 6) and any flags | Reads and display. Later trade paths may proceed only when every other gate also allows it (P8, outside audit). |
| `unknown` | `not-yet-checked` | "Venue authority: not checked yet." | Display reads with the label. No quotes, no routing, no executable preview. |
| `unknown` | `no-baseline` | "Venue authority: not reviewed yet." | As above. Every venue without a merged baseline is here. |
| `unavailable` | `venue-program-changed`, pause kind `upgrade` | "unavailable: venue program changed" on every trade surface. Banner on every display read: "upgraded at {time}, under review", and under it the source line "The source of the new contract code is not checked yet." (the "upgraded, source unverified" state, section 4.8) | Paused (latched) for quotes, routing and executable previews. Display reads (prices, charts, pool and curve state, trade history) continue at once, each with the banner and the source line (D1 of 9 Dec evening, section 4.8). |
| `unavailable` | `venue-program-changed`, pause kind `authority` | "unavailable: venue program changed" | Paused (latched), display reads included: no prices, charts, pool or curve state or trade history are read or shown; only the paused text and the time of the last observation (D1 of 9 Dec evening, section 4.8). |
| `unavailable` | `venue-halted` | "unavailable: the venue has halted trading" | No quotes, no routing, no executable preview. Display reads continue, labelled with the status and the time of the last observation. Clears when a finalized sweep's direct read, at a block at or after the block that showed the halt, shows it cleared (section 4.1). For a creator-id, quote-asset or token scope, the same holds for the tokens of that scope only, while the venue stays `observed` (`scopedHalts`, section 7.4). |
| `unavailable` | `token-graduating` (one token, while the venue stays `observed`) | "unavailable: curve trading has ended; the liquidity pool is not confirmed yet" | For a venue whose tokens move from a curve to a pool (today Four.meme, section 8.1, L7). No curve quote, and no quote, routing or executable preview through any pool, for that token. Its display reads continue, labelled with the status and the block of the last observation. Ends only when a finalized sweep's direct reads show the token graduated or, after a reorg, back on the curve (section 8.1); nothing latches. |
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
`0x5c2356f07a88580827a23e88433f857bdfaf5e2a` (written `0x5c2356f0…5e2a`
in most other places), holds OPERATOR on TM1, TM2 and the trade gate, and in
simulation its `suspendTrading(token, true)` alone made the next buy and the
next sell of a live curve token revert `Disabled` (probe review 2 RV1 and
section 2, block 138,421,005). Money 3 (A) states this plainly in its second
sentence: a single venue key can also stop buys and sells. That covers this
EOA and the deployer EOA `0xe096774fef711a0b28cb7bc9839b892bd5e2f603`
(written `0xe096774f…f603` elsewhere), which can halt every token of a
creator id through the halt registry alone (bytecode review R1). Both
addresses are given in full here, as the reports give them (the fix5
round-1 review; L5); section 8.1's operator items repeat the first in full.
The halt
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
A graduated token shows the PancakeSwap v2 disclosure. A graduating token
(section 8.1, L7) keeps this disclosure until a finalized read shows it
graduated.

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
| Aerodrome Slipstream (Base) | "Venue admin: a 3-of-7 multisig can change this pool's fee at any time, up to a 3% base fee with a 5% cap, or replace the fee module, with no delay." | none | Holder type read (AF-1, below): Safe `0xE6A41fE61E7a1996B59d508661e3f524d6A32075`, 3 of 7. Keyholder identities: unverified. |
| Aerodrome v2 basic pools (Base) | "Venue admin: a 3-of-7 multisig can change this pool's fee at any time, up to a 3% fee, and can pause all swaps, with no delay." | none | The same Safe and status as the Slipstream row. v2 pools have no read adapter yet (AF-2), so this line is shown only after that adapter and the v2 baseline items of section 8.3a exist. |

The fee figures in these drafts are the venues' documented limits, quoted for
disclosure. They change no Bark fee and no fee code.

**Aerodrome holder facts (AF-1).** The Base follow-ups report (section
2.1) read every Aerodrome fee and pause role at the finalized Base block
70,566,925 (hash `0x581148a4…523a7153b`), and this item re-read the same
values at that block on 2026-12-17. One Safe holds all of them: Safe
`0xE6A41fE61E7a1996B59d508661e3f524d6A32075`, a proxy of the Safe L2
v1.3.0 singleton, threshold 3 of 7 owners, all 7 without code, no modules,
guard slot 0. It is the v2 PoolFactory's `feeManager` and `pauser`, and the
`owner`, `swapFeeManager` and `unstakedFeeManager` of each of the three
Slipstream factory generations. The factory setters check `msg.sender`
directly, so no timelock sits in between, and the drafts above say "with no
delay". Section 8.3a turns these facts into baseline items. Notes on the two
lines:

- **Slipstream.** "Up to a 3% base fee with a 5% cap" is the bound of the
  current `DynamicSwapFeeModule` (base ≤ 30,000 pips, cap ≤ 50,000 pips;
  report section 2.2). "Or replace the fee module" covers
  `setSwapFeeModule`: after a replacement, only the factory's own 10% ceiling
  (100,000 pips) bounds what a pool charges, and the line states no bound for
  it. A replacement changes the `swapFeeModule()` pointer, which is a `pause`
  item (section 8.3a). The venue pauses at the first sweep that sees the new
  pointer and stays paused until a reviewed baseline names the new module and
  its bounds. As the timing line says, the new module can already charge
  before that pause comes (section 3.3).
- **v2.** The Slipstream clauses "with a 5% cap" and "or replace the fee
  module" are not carried over, because v2 has neither: `setFee` and
  `setCustomFee` are bounded by `MAX_FEE()` = 300 bps (3%), and the sentinel
  420 sets a pool's fee to 0 (report section 2.2). "And can pause all
  swaps" is the factory's `setPauseState`: while `isPaused()` is true, every
  v2 swap reverts. That flag is a `halt` item whose scope is the v2 pools
  (section 8.3a).
- Both lines contain "with no delay", so the baseline's `timingLine` flag
  must be true for both lines (section 6.1).
- Who holds the 7 keys stays **unverified**. No public attestation was read,
  and the disclosure names the controller by kind and threshold only.

### 6.4 Virtuals (Base, Money 4 (A) of 10 Dec): facts stated, wording open

Money 4 (A) of 10 Dec: Bark shows Virtuals tokens with the single-key facts as
a labelled venue disclosure, with no trading route. No owner decision pins the
words yet, and this spec writes none. The authority, operator and coverage
lines are an open point for Charlie (Q-VA1, section 10), as K4, D2 and
Money 3 (A) were for Four.meme. The Virtuals map (section 6,
`res-virtuals-disclosure-draft`) and the Virtuals review each propose
example wording. Both are proposals, not adopted, and are not repeated here.
A baseline holds its pinned disclosure (section 5.1). So until Charlie pins
the wording, no Virtuals baseline can be admitted, and Virtuals stays
`unknown` (`no-baseline`) on every surface.

The pinned text must state these facts. Each is a fact of the Base contracts
(chain 8453) with its source. Section 8.4 gives the full addresses and their
read dates.

1. **One externally owned key upgrades everything (VA-01).** K1 is one
   account with no code (no multisig, no timelock). It owns all eight
   ProxyAdmins, so it can replace the code of the BondingV5 curve,
   BondingConfig, the factory, the router, the agent factory, AgentTaxV2,
   the TaxAccountingAdapter and AgentNftV2. Each upgrade is one transaction
   and takes effect in the same block. All 23 upgrades since deployment
   were sent this way (Virtuals review section 3).
2. **The same key sets the curve, fee and wallet configuration.** K1 is
   `owner()` of BondingV5 and BondingConfig. Through them it sets the launch
   fee recipient, the "burn" and "team reserve" wallets, the curve
   parameters and the privileged launchers (Virtuals map section 2). It
   also owns the TaxAccountingAdapter. There it can redirect
   post-graduation tax and withdraw any balance the adapter holds
   (Virtuals review RV-03).
3. **A second externally owned key holds the admin roles (VA-01, VA-06,
   VA-02, Virtuals review RV-02).** K2 can:
   - change the factory's buy, sell and anti-sniper taxes and their
     recipients at any time, with no event;
   - withdraw all collected tax to an EOA treasury that it can also change;
   - remove a graduated token's founder liquidity to any recipient. The
     "10-year lock" does not bind K2. This is shown from verified source;
     whether it was ever used was not checked;
   - set the code, the lock length and the tax terms that future agents
     get.
4. **Per-token power to block sells (Virtuals review RV-01).** On the one
   graduated token sampled (GACHA), K2 is the token's `owner()`. As owner it
   can blacklist the token's liquidity pair, which blocks every sell, and it
   can change the token's tax rates (the setter has no cap) and the tax
   recipient. Whether other tokens have the same owner is unverified.
5. **Pool drains by operator keys (VA-03).** Two more accounts with no code,
   K3 and K4, hold the router's `BE_OPS_ROLE`. They can send a Project60days
   token's whole pool, and after graduation its founder liquidity, to any
   recipient.
6. **Ordinary wallets (VA-04, VA-05).** The "burn" wallet and the "team
   reserve" wallet are ordinary accounts with no code. GACHA's graduation
   excess reached the "burn" wallet and was then sent out in 14 transfers
   (Virtuals review, VA-04). The team-reserve "lock" is off chain.
7. **Source lags code (VA-07, VA-08).** The live factory implementation has
   no published source. New implementations have run for days to months
   before their source was published.
8. **No delay, holders unknown.** None of these powers has a delay. Who
   holds any of the keys is unknown (Virtuals map section 5).

Whatever the final wording, the Virtuals baseline sets `timingLine` true
(section 6.1), because no power has a delay. The loader refuses a Virtuals
baseline that sets it false, even if the pinned words use none of section
6.1's delay phrases. The coverage lines must cover at
least these points:

- Role holders beyond the named keys cannot be listed, because the roles are
  not enumerable and no log source is qualified (VA-09, section 8.4).
- The live factory code has no published source (VA-07).
- Per-token owners are known for one sampled token only (Virtuals review
  RV-01).

The disclosure states facts. It never rates risk and never says the venue is
safe or unsafe (section 6.1). It names each key by its kind (an account with
no code, not a multisig), never by a guessed holder. If a fact changes, the venue pauses and
the text is re-reviewed with the next baseline (section 6.1), as for every
venue.

## 7. Interfaces (type sketches)

Types taken from the read adapters spec: `Caip2Evm`, `Hex`, `EvmAddress`,
`EvmVenueId`, `ContractPin`, `BlockRef`, `FinalityLabel`, `CallRecord`,
`Observation<T>`, `BlockSelector`. `Evidence<T>` is the existing three-state
type in `packages/project/src/types.ts`. Like the read package, the watcher
exports plain types (`bigint`, strings, the types below), never viem types.

### 7.0 Extensions to the read adapters types

Three things this spec needs are not in the read adapters spec's types (merged
PR #60). They are declared here as watcher-local extensions and listed as open
points for the implementing item (section 10):

```ts
// Read adapters spec: BlockSelector = { tag: "safe" | "finalized" } | { blockHash }.
// A sweep resolves its block once from a tag and then reads only by hash (section 3.1, rev-night-61 L9).
type HeadTag = "finalized" | "safe" | "latest";          // only for the one eth_getBlockByNumber call that resolves a sweep's
                                                          // block: "finalized" for a finalized sweep; "safe" (Base) or
                                                          // "latest" (BSC) for an early-warning sweep (section 4.3)
type PinnedBlock = { readonly blockHash: Hex };           // the block of every watch read of every sweep; no tag fits here
type RetryBlock = { readonly blockNumber: bigint };       // section 3.1: the one retry of a failed read, only at a final block
                                                          // (a finalized sweep, or a quote-time check whose block is final)

// The read adapters spec's CallRecord.selector is a 4-byte function selector. Storage and code
// reads have none, so the watcher records what it read instead.
type WatchCallRecord = Omit<CallRecord, "selector"> & {
  readonly read:
    | { readonly kind: "call"; readonly selector: Hex }
    | { readonly kind: "storage"; readonly slot: Hex }
    | { readonly kind: "code" }
    | { readonly kind: "block"; readonly number: bigint };
};
```

`pinDrift` is a field of the read adapters spec's `Observation<T>`; the
watcher's own status carries it too (section 7.4).

### 7.1 Watch items

```ts
type ChangeClass = "pause" | "halt" | "flag" | "resweep";
type PauseKind = "upgrade" | "authority";                  // section 4.8 (D1 of 9 Dec evening)

type WatchRead =
  | { readonly kind: "storage"; readonly slot: Hex }
  | { readonly kind: "code-hash"; readonly at: "self" | { readonly addressFromItem: string } }
  | { readonly kind: "call"; readonly selector: Hex; readonly args: Hex; readonly returns: AbiReturn;
      readonly at?: { readonly addressFromItem: string };  // beacon owner, proxy admin owner (section 3.2, rev-night-61 L6)
      readonly from?: EvmAddress }                         // the caller the venue contract would be, for a dependency call
                                                           // whose revert blocks trades (section 8.1, the trade gate)
  | { readonly kind: "token-call"; readonly selector: Hex; readonly returns: AbiReturn; readonly word: number }
                                                           // token-scope items: the swept or quoted token is the one address
                                                           // argument; `word` picks the 32-byte word of the answer
  | { readonly kind: "token-slot"; readonly mappingSlot: Hex; readonly offset: number }
                                                           // token-scope items: eth_getStorageAt at keccak256(token, mappingSlot) + offset
  | { readonly kind: "token-own-call"; readonly selector: Hex; readonly returns: AbiReturn;
      readonly arg: "none" | { readonly fromTokenRead: string } }
                                                           // section 8.4: a call on the swept token itself; `fromTokenRead`
                                                           // passes the address that another per-token read of the same
                                                           // sweep returned (the token's LP pair, for its blacklist read)
  | { readonly kind: "safe-owners" }                       // sorted set digest plus the list
  | { readonly kind: "safe-modules"; readonly pageSize: number; readonly safeVersion: string } // section 3.2 pagination rule
  | { readonly kind: "safe-nonce"; readonly decode: true }  // P-8, section 4.6: class "pause", kind "authority", compared with the Safe's cursor
  | { readonly kind: "has-role"; readonly role: Hex; readonly account: EvmAddress }
  | { readonly kind: "role-admin"; readonly role: Hex };

type AbiReturn = "address" | "bool" | "uint256" | "bytes32" | "string" | "address[]";

type HaltScope =                                         // class "halt" only (section 4.1)
  | { readonly kind: "venue" }                           // e.g. TM2 `_tradingHalt`
  | { readonly kind: "creator-id"; readonly creatorId: bigint } // one item per creator id the baseline pins (section 8.1)
  | { readonly kind: "quote-asset"; readonly quote: EvmAddress } // one item per quote asset the baseline pins (section 8.1, trade gate)
  | { readonly kind: "token" };                          // read once per swept token, keyed by its address (section 8.1);
                                                         // its read is "token-call" or "token-slot"

interface WatchItem {
  readonly id: string;                 // stable, e.g. "fourmeme/bsc/tm2/eip1967-implementation"
  readonly contract: EvmAddress;
  readonly role: string;               // "token-manager-2", "owner-safe", "helper3", ...
  readonly read: WatchRead;
  readonly expected: Hex;              // canonical encoding of the baseline value (32-byte word, keccak256 for sets and code)
  readonly class: ChangeClass;
  readonly pauseKind: PauseKind | null; // non-null exactly for class "pause"; never lowered to "upgrade";
                                        // the P-8 nonce item is class "pause", kind "authority"; it latches only
                                        // through its pausing steps, and section 4.6 derives each step's kind;
                                        // on a proxy owned by a P-8 Safe, a change of an "upgrade" item is "authority"
                                        // unless an upgrade-only step explains it (section 4.8, rev-night-61 L1)
  readonly haltWhen?: "differs" | "zero" | "reverts"; // class "halt" only: halted while the value differs from `expected`
                                          // (default), while it is zero (e.g. AddressSet `size()`, section 8.1), or while
                                          // the call reverts (the trade gate, section 8.1; an answer that decodes then
                                          // means not halted, and one that does not decode is a failed read)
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
  readonly maxResultLogs: number;      // section 3.1 (F6, F7): a reply with this many log entries or more is
                                       // "unavailable" for its whole range and is re-paged in halves, never complete;
                                       // > 0, at most the largest reply measured complete and at most
                                       // documentedCaps.resultLogs where that is non-null
  readonly maxResponseBytes: number;   // the same rule for the reply body: reading stops at this size and nothing
                                       // read is parsed; > 0, at most the largest body measured complete and at most
                                       // documentedCaps.responseBytes where that is non-null
  readonly documentedCaps: {           // section 5.3: what the provider's own page states; a source, never a default
    readonly resultLogs: number | null;    // null: not stated, not documented or not found (unknown, never unlimited)
    readonly responseBytes: number | null; // as above
    readonly source: string;           // the page, as host and path only, no query string
    readonly readOn: string;           // date the baseline PR read the page (ISO 8601)
  } | null;                            // null: the host's provider publishes no page with caps
  readonly canary: {                   // run in the same sweep before any `[]` from this host is used
    readonly address: EvmAddress;      // a contract that logs in practically every block (e.g. the wrapped native token)
    readonly topic0: Hex;
    readonly edgeMarginBlocks: bigint; // canary block = head - windowBlocks + edgeMarginBlocks
  };
  readonly measuredAt: BlockRef;       // block of the measurement that set windowBlocks
}

type HostTerms =                       // section 3.1 (K8, M9, B9; rev-night-61 L5)
  | { readonly status: "legal-confirmed"; readonly record: string } // the legal answer that covers this host (B9)
  | { readonly status: "research-only" };                           // internal research and qualification only (M9)

interface EndpointBounds {             // section 3.1; a host not listed is not used
  readonly host: string;               // host only, no path or query string
  readonly terms: HostTerms;           // one "research-only" host makes the whole baseline a qualification baseline:
                                       // it runs internally only and gives no user-facing status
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
  readonly tokenAdmins: readonly EvmAddress[] | null; // section 8.4: a token's owner() must be one of these, else that token
                                                    // has an authority pause; null for a venue without per-token owners
  readonly taxTokenTemplates: readonly Hex[];       // section 8.1 (TaxToken9): the tokenCodeTemplates entries whose tokens get the
                                                    // graduation assertion; the loader refuses an entry that is not in
                                                    // tokenCodeTemplates, and a non-empty list while lifecycle.graduationAssertion is null
  readonly reviewedTokenStates: readonly ReviewedTokenState[]; // section 8.1: tax tokens whose held assertion halt a
                                                    // reviewed baseline PR cleared, with the values that review saw
  readonly implementationSources: readonly {        // section 4.8 (Virtuals map VA-08): one per implementation, token
    readonly address: EvmAddress;                   // template and listed non-proxy contract with a code-hash item
    readonly source: "exact-match" | "partial-match" | "none" | "not-checked";
    readonly where: string | null;                  // registry and record, e.g. "Sourcify v2, exact"; null for none or not-checked
    readonly readOn: string;                        // ISO-8601 date the record was read; only a baseline PR changes it
  }[];
  readonly lifecycle: TokenLifecycleReads | null;   // section 8.1 (L7); null for a venue whose tokens never leave a curve for a pool
  readonly coverageGaps: readonly CoverageGap[];
  readonly bounds: StalenessBounds;
  readonly disclosure: PinnedDisclosure;
  readonly rebaseline: RebaselineRecord | null;     // section 5.2; required when an upgrade-surface value changed
}

interface LifecycleRead {              // a per-token read with no expected value; the contract is a pinned contract of the baseline
  readonly contract: EvmAddress;
  readonly read: WatchRead;            // "token-call" or "token-slot"
}

interface TokenLifecycleReads {        // section 8.1 (L7): the direct reads that tell curve, graduating and graduated apart;
                                       // each is named by a reviewed baseline PR, never guessed
  readonly status: LifecycleRead | null; // the per-token status read; null until it is named: a coverage gap, and no
                                       // executable preview for the venue's curve tokens
  readonly liquidityAdded: LifecycleRead; // e.g. Helper3 getTokenInfo(token).liquidityAdded
  readonly pairFactoryItem: string;    // id of the pinned wiring item that names the pool factory (e.g. Helper3 PANCAKE_FACTORY)
  readonly pairSelector: Hex;          // getPair(address,address); a zero or unread pair is "unavailable", never "no pair"
  readonly fundedPool: LifecycleRead | null; // the read that shows which pool the graduation funded; null until it is
                                       // named: then no token is reported "graduated" (section 8.1)
  readonly graduationAssertion: GraduationAssertionReads | null; // section 8.1 (TaxToken9); null for a venue without
                                       // tax-token templates
}

interface GraduationAssertionReads {   // section 8.1 (TaxToken9): read on the token, at the block of every read that
                                       // reports a tax token "graduated"; each a "token-own-call", selector re-derived
                                       // from the pinned template bytecode by the baseline PR (signature-database names)
  readonly owner: WatchRead;           // owner(), expected the zero address
  readonly mode: WatchRead;            // _mode(), expected 0
  readonly migratedPools: WatchRead;   // migratedPools(address), arg { fromTokenRead: "graduatedPair" }, expected true
}

interface ReviewedTokenState {         // section 8.1: added only by a reviewed baseline PR; clears that token's held
  readonly token: EvmAddress;          // assertion halt while every later read equals these values
  readonly pair: EvmAddress;
  readonly owner: EvmAddress;
  readonly mode: bigint;
  readonly migratedPool: boolean;
  readonly readAt: BlockRef;           // the finalized read the review used
}

interface RebaselineRecord {           // section 5.2 steps 1 to 4 (L2; D1 of 9 Dec evening)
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
  readonly pauseKind: PauseKind;       // from the item (section 4.8); a P-8 step's kind comes from section 4.6; an
                                       // upgrade-surface change of a proxy owned by a P-8 Safe is "upgrade" only when
                                       // an upgrade-only step explains it, and "authority" while that is not yet shown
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

interface ScopedHalt {                 // section 4.1: a creator-id, quote-asset or token scope that is unavailable while the venue is observed
  readonly scope: HaltScope;           // kind "creator-id", "quote-asset" or "token"
  readonly token: EvmAddress | null;   // the token, for kind "token"
  readonly reason: "venue-halted" | "rpc-error"; // halted, or a failed or unchecked halt read
  readonly itemId: string;
  readonly seenAt: BlockRef;           // the latest direct read that showed it. Only a finalized sweep's direct read clears
                                       // it, and only at a block number at or above this one (section 4.1)
  readonly clears: "direct-read" | "baseline-pr"; // "baseline-pr" only for the TaxToken9 graduation assertion (section 8.1):
                                       // no read clears it, only a reviewed baseline PR's reviewedTokenStates entry
}

type TokenLifecycle = "curve" | "graduating" | "graduated"; // section 8.1 (L7), from direct reads at one block

interface GraduatingToken {            // section 8.1 (L7): between the curve and its pool; unavailable (token-graduating)
  readonly token: EvmAddress;
  readonly seenAt: BlockRef;           // the latest direct read that showed it; the same block-order rule as a halt
  readonly pair: Evidence<EvmAddress>; // getPair at that block: a zero or unread pair is unavailable, never "no pair"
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
      readonly graduatingTokens: readonly GraduatingToken[]; // no curve quote and no pool routing for these (section 8.1, L7)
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
      readonly displaySourceLine: string | null; // section 4.8 ("upgraded, source unverified"): exactly the section 5.5
                                       // source line when pauseKind is "upgrade", else null
      readonly latched: boolean;       // true only for venue-program-changed confirmed at a finalized block
      readonly changes: readonly ItemChange[];
      readonly lastObserved: BlockRef | null;
      readonly haltSeenAt: BlockRef | null;   // venue-halted, or rpc-error from a failed venue-scope halt read: the latest
                                       // direct read that showed it; the block-order rule of section 4.1 applies. Else null
      readonly scopedHalts: readonly ScopedHalt[];           // kept while the venue is not observed: a venue-level pause
      readonly graduatingTokens: readonly GraduatingToken[]; // or halt drops neither, and both return with `observed`
      readonly userText: string;       // exactly the section 5.5 text for `reason`
    };
```

### 7.5 Watcher

```ts
type TokenStatus = "trading" | "halted" | "adding-liquidity" | "completed" | "other"; // section 8.1: TM2 status 0, 1, 2, 3,
                                       // any other value. This is the raw status only; the lifecycle state
                                       // (TokenLifecycle, section 7.4) also needs liquidityAdded and getPair

interface HaltRead {                   // section 4.4: one direct halt read made inside one check
  readonly itemId: string;
  readonly scope: HaltScope;
  readonly halted: Evidence<boolean>;  // unavailable (rpc-error) when the read failed or the host is not a checked host
  readonly tokenStatus: Evidence<TokenStatus> | null; // a token-scope status read only: the value behind `halted`, so that
                                       // graduation (status 2, 3) is not reported as a halt; "other" counts as a failed read
                                       // (section 8.1; the fix5 round-1 review). Null for every other halt read
  readonly block: BlockRef;            // must be the quote's block, or the quote is refused
  readonly endpoint: string;           // host only
}

interface QuoteCheck {                 // section 4.4
  readonly status: VenueAuthorityStatus;       // the venue's status after this check
  readonly token: EvmAddress;
  readonly creatorId: Evidence<bigint> | null; // null for a venue without a creator-id halt; else derived at the quote's
                                               // block as TM2 derives it (section 8.1); not observed or not pinned: no quote
  readonly haltReads: readonly HaltRead[];     // fresh only: made in this check, at the quote's block, from a checked host
  readonly lifecycle: Evidence<TokenLifecycle> | null; // null for a venue without a curve; else from direct reads at the
                                               // quote's block (section 8.1, L7); "graduated" only at a finalized block;
                                               // always "graduating" for a token the status holds as graduating
  readonly graduatedPair: EvmAddress | null;   // only with lifecycle "graduated": the pool the token is handed to, under
                                               // that pool venue's own status and disclosure
  readonly quoteAllowed: boolean;      // true only when the status allows quotes, every halt that applies to the
                                       // token has a fresh read in haltReads that shows no halt, the status holds no
                                       // halt or failed halt read for any of those scopes (section 4.4), the token
                                       // is not in the status's graduatingTokens, and lifecycle is null or "curve"
}

interface EvmAuthorityWatcher {
  /** Runs one sweep of the committed baseline. Never writes a baseline. The sweep resolves its own block once
      (section 3.1): `finalized` for a finalized sweep, `safe` on Base or `latest` on BSC for an early-warning
      sweep. Every read is then pinned to that block's hash. */
  sweep(venue: EvmVenueId, chain: Caip2Evm, kind: "finalized" | "early-warning"): Promise<AuthoritySweep>;
  /** A quote-time sweep reads at the quote's own block, by hash. */
  sweep(venue: EvmVenueId, chain: Caip2Evm, kind: "quote-time", at: PinnedBlock): Promise<AuthoritySweep>;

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
the Safe history's SN5 and SN6, by Money 3 (A) of 10 Dec (direct halt
reads), by the log-source report's L5 (the operator set) and L7 (the
graduating state), and by rev-night-61's L4 and L7 and the fix5 round-1
review (the trade gate's vault slots and its revert read, WHITE_LIST's
contents, the fee-recipient Safe's modules and guard), and by the GoPlus tax
and conduct report's C2 and C3 (`reports/2026-12-15/res-evm-goplus-tax-conduct.md`;
"TaxToken9 tokens", below). Values are not
repeated here; they enter only through the first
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
  upgrade transaction also set it, probe review X2). The gate contract is
  also a fee vault (bytecode review 2 N3, a bytecode reading). It has
  owner-only `withdrawNative` (`07b18bde`) and `withdrawToken` (`01e33667`).
  Its OPERATOR function `974a54a4` sends the contract's own balance to
  `treasury` (slot `0x192`, `0x7cf6…a3f1` at the review's read), and
  `42e46342`, callable only by the contract itself, swaps through `zapRouter`
  (slot `0x191`, `0x5d38…c697`). The owner-only `9d4e086d(address,bool)`
  edits the quote whitelist map at slot `0x194`, which is what
  `9c7de05e(quote)` reads: USDT, WBNB and `0x8d0d…0b0d` read true and CAKE
  false in the review's run. The review infers that fees in a quote that is
  not on the whitelist go to this contract; it saw a zero balance and no user
  curve funds flowing through it.
- **ZapRouter** `0x5d38…c697`, the address in the gate's slot `0x191`. It
  is an OpenFour proxy owned by the owner Safe, and section 8.2 gives its
  facts and its `pause` items. For Four.meme classic it is on no known
  trade path: TM2 calls the gate only for ERC20-quoted tokens, and the gate
  reaches the zapRouter only in its self-call fee swap `42e46342` (N3). The
  owner-Safe steps report (section 4) also searched the runtime code of TM1,
  TM2, Helper3, TOKEN_SWAP, TM2's libraries A to D, TRADING_FEES and the
  trade-path proxy, with their implementations, for the zapRouter's 20-byte
  address. None holds it as a constant. Storage was not searched, so an
  address held in storage is not ruled out. So on Four.meme classic its
  own items are `flag`, below the default class of section 4.2, with this
  reason. That lowering covers its slots, code hashes and `owner()` only.
  An owner-Safe step that calls the zapRouter pauses Four.meme classic
  through P-8 (sections 4.5 and 4.6), as a step that calls any watched
  contract does.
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
- **WHITE_LIST** `0xa285353b…8cf9` (no proxy; `owner()` the deployer EOA) is
  in one TM2 sell path. The six-argument `sellToken` (`930cc050`) calls
  `5dbe47e8(addr)` on it when a struct address is non-zero; revert strings on
  that selector include "Not holder" and "Disabled"; its `size()` read 9.
  What the list lets an address do is not decoded (bytecode review 2 N6, a
  bytecode reading). The review's rule that Bark never routes through
  `930cc050` until it is decoded belongs to the later trade path, not to
  this watcher.
- **TaxToken9 template implementation**
  `0x7330d8865f4b6800b72bdd73e2007833a5d45c94` (18,002 bytes; a
  bytecode reading, not source verification; GoPlus tax and conduct report,
  section 2.1). It is the EIP-1167 target of every type-9 tax token sampled.
  No report has read whether it has a path that changes its own code. So
  its code hash is pinned like the code hashes of the TM2 libraries (table below). "TaxToken9 tokens",
  below, gives its per-token surface.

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
| For every proxy in this table whose admin or beacon slot the first baseline PR reads as non-zero: the proxy-admin or beacon-owner items of section 3.2. The probe read both slots as zero on TM1, TM2 and Helper3 (UUPS), so they add no item there, and a slot that becomes non-zero pauses as `authority` (section 4.8) | pause (authority) | rev-night-61 L6 |
| Initializer slot 0 of each proxy and of each implementation (proxies 1, implementations `0xff` in the probe; TOKEN_SWAP's values read by the baseline PR) | pause | P-2 (re-initialisation) |
| TOKEN_SWAP pause or halt getter, if its decoded selectors have one | pause | W5 (routing contract; whether Helper3 routes through it is unknown) |
| WHITE_LIST: `owner()` and runtime code hash | pause | W5 |
| WHITE_LIST `size()` (9 at bytecode review 2's read) | flag | bytecode review 2 N6 and F-z; rev-night-61 L4: the deployer EOA, alone, can change the list that the sell path `930cc050` asks; which entries it holds stays a coverage gap (below) |
| Owner Safe: singleton, `VERSION()`, threshold, owner set, modules, guard, fallback handler | pause | P-4 |
| Owner Safe and fee-recipient Safe `nonce()` | pause (authority), compared with the Safe's P-8 cursor; each new step classed by section 4.6, and only pausing steps latch (section 4.1) | W1; probe review 2 G1 |
| Helper3 `TM`, `TM2`, `PANCAKE_FACTORY`, `PANCAKE_V3_FACTORY`, `WETH`, `WHITE_LIST`, `TOKEN_SWAP`; TM2 `WETH`, `TRADING_FEES`, `_tokenCreator` | pause | P-5 (`WHITE_LIST`, `TOKEN_SWAP`: W5) |
| Role admin of `ROLE_DEPLOYER` and `ROLE_OPERATOR` on TM1 and TM2; `hasRole` of each known holder on TM1 and TM2 (the factory) | pause (authority) | FM5, W6 |
| `hasRole(ROLE_OPERATOR, 0x5c2356f07a88580827a23e88433f857bdfaf5e2a)` on TM1 and on TM2, one item each, expected true (role id pinned by the baseline PR) | pause (authority) | L5 (`reports/2026-12-09/res-evm-free-log-sources.md` section B, roles row, and section D); D1 of 9 Dec evening (a role change is an authority change); the 9 Dec night settled row; probe review 2 G3. "Operator set", below |
| `hasRole(ROLE_OPERATOR, …)` on TM1 and on TM2 for each former holder the baseline pins, expected false (today `0x74d8…f5b3`, revoked by the same Safe transaction; full address pinned by the baseline PR) | pause (authority) | L5 (the same section B row): a former holder getting the role back is a change to the operator set |
| TM2 `_feeCollectors(x)` for each member of the known collector set pinned in the baseline (today `0x5c2356f0…5e2a`, probe review X3) | pause (any change of a known member) | W4 |
| TM2 trade-gate slot `0x170` (read with `eth_getStorageAt`; a wiring slot) | pause (authority) | BC-P8; reason (bytecode review R2): can block ERC20-quoted trades by reverting; its answer also routes an address into library A (semantics unverified) |
| Trade gate proxy `0x0e562459…018f`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | BC-P8 (same reason) |
| Trade gate `0x0e562459…018f`: `hasRole(OPERATOR, 0x5c2356f0…5e2a)` (role id pinned by the baseline PR) | pause (authority) | Safe transaction #168 granted it (`res-fourmeme-safe-nonce-history` Appendix A row 168, SN1; what an OPERATOR can do on the gate is unread); the gate can block ERC20-quoted trades by reverting (bytecode review R2). Shared with OpenFour (section 8.2) |
| Trade gate `0x0e562459…018f`: `eth_call` of `9c7de05e(quote)` with `from` set to TM2, for each ERC20 quote asset the baseline pins (the first baseline PR pins the read and the quote assets in use; until then a coverage gap, and no ERC20-quoted curve token gets an executable preview) | halt (scope: quote asset; `haltWhen: "reverts"`; read directly in every finalized and early-warning sweep and at every quote of a token with that quote asset, section 4.1) | the fix5 round-1 review; Money 3 (A) of 10 Dec (a halt check at every quote); bytecode review R2: the gate stops ERC20-quoted buys and sells only by reverting, with no event. "Trade gate revert path", below |
| Trade gate `0x0e562459…018f`: `treasury` (slot `0x192`) and `zapRouter` (slot `0x191`), each read with `eth_getStorageAt`; the true or false answer of `9c7de05e(quote)` for each pinned quote asset (its entry in the whitelist map, slot `0x194`) | flag | bytecode review 2 N3 and F-z; rev-night-61 L4: they change where fees go, not whether a trade succeeds (N3). An owner-Safe transaction that edits them targets the gate, so it also pauses through P-8 |
| ZapRouter proxy `0x5d38…c697` (the address in the gate's slot `0x191`): implementation, admin and beacon slots; code hash of proxy and implementation; `owner()`; the same items as section 8.2 lists for OpenFour | flag (lowered from the section 4.2 default with the reason in the "ZapRouter" entry above) | F2 and F3 of `reports/2026-12-15/res-evm-data-followups.md`: the owner Safe upgraded it at block 138,900,669 and no item saw the change, because the gate's pointer stayed the same. Fee path only on Four.meme classic (N3; the owner-Safe steps report, section 4). On OpenFour the same items are `pause` (authority), section 8.2 |
| Halt registry `0xbf7b46eb…37ef` and dependency proxy `0x09b44a63…ef13`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` (`0x09b4` labelled "use unverified") | pause | BC-P9 (BC3); for the halt registry also bytecode review R1 (P-11) |
| Halt registry: `hasRole` of OPERATOR and of DEPLOYER for the deployer EOA `0xe096774f…f603`; the role admin of both roles (role ids pinned by the baseline PR; if the contract has no role-admin getter, a coverage gap, never a pass) | pause (authority) | bytecode review R1 (P-11): that EOA can halt buys and sells alone |
| `hasRole` of OPERATOR and of DEPLOYER for `0xe096774f…f603` on `0x09b44a63…ef13`; `hasRole` of OPERATOR for it on TRADING_FEES | pause (authority) | bytecode review R5 (effect of the roles unverified) |
| Trade-path proxy `0xee561740…38ed`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` (labelled "use unverified") | pause | bytecode review R4 (P-13) |
| Launch-fee receiver `0xd8762720…b130`: runtime code hash; `owner()` | pause (code hash: upgrade; `owner()`: authority) | bytecode review R4 (P-13) |
| SN5 proxies `0x7043…3a17` and `0x1956…cfe7` (each "role unverified"): implementation, admin and beacon slots; code hash of proxy and implementation; `owner()`; `hasRole(OPERATOR, 0x5c2356f0…5e2a)` (role id pinned by the baseline PR) | pause (slots and code hashes with the kinds of section 4.2; `owner()` and the role: authority) | SN5: Safe-owned and upgraded next to the trade path; Safe transactions #169 and #128 granted the role |
| `0x7043…3a17` `signer()` | flag (`flagWhen: "differs-or-zero"`) | SN5, SN6 (#169 set it) |
| Code hash of TM2 libraries A, B, C and D, UniV3LPLocker and LP_LOCKER | pause (upgrade) | BC-P10 (BC3; not proxies, expected never to change); library D: bytecode review R4 (P-13) |
| Code hash of the TaxToken9 template implementation `0x7330d886…5c94` | pause (upgrade) | GoPlus tax and conduct report C2 (section 2.1, a bytecode reading): every type-9 token delegates to it. The per-token code pin fixes only the target's address, not the target's own code. "TaxToken9 tokens", below |
| TaxToken9 graduation assertion, on each tax token at every read that reports it `graduated`: `owner()`, `_mode()` and `migratedPools(pair)`, with `pair` the `graduatedPair` of the same read (`token-own-call`) | halt (scope: token; expected the zero address, 0 and true; held until a reviewed baseline PR, never cleared by a later read) | GoPlus tax and conduct report C2 (sections 1.3 and 2.1). "TaxToken9 tokens", below |
| AddressSet `owner()` | pause (authority) | bytecode review R3 (P-12) |
| AddressSet `size()` | halt while zero (`haltWhen: "zero"`, section 7.1) | bytecode review R3 (P-12): `size() == 0` reverts every buy, sell, `createToken`, `addLiquidity` and `migrate` (simulated) |
| AddressSet `size()` changing to another non-zero value | flag | bytecode review R3 (set changes stay flags) |
| TM2 launch fee (TM2 slot `0x163`; on TM1 that slot is the trading fee rate, below); `owner()` of UniV3LPLocker and LP_LOCKER | flag | BC-Fx (TM2's `0x164` and `0x161` are already in the TM2 flag row below) |
| TM2 `_tradingHalt` | halt | P-6 |
| TM1 trading-halt flag (getter or slot pinned from TM1's decoded selectors; if TM1 has none, a coverage gap, never a pass) | halt | W5 (TM1 holds about 199 BNB the Safe can withdraw) |
| Halt registry `0xbf7b46eb…37ef`: `isHalted(uint256)` (`0x5eefcead`) for each creator id the baseline pins, or its `halt` mapping (slot `0x15f`, keyed by the id); the first baseline PR pins which read and the ids in use | halt (scope: creator id; read directly in every finalized and early-warning sweep and at every quote, section 4.1) | Money 3 (A) of 10 Dec (Charlie's condition); bytecode review R1 (P-11); bytecode review 2 N1, N4 (`halt` emits no event) |
| TM2 per-token status, for each swept token (getter or slot named by the first baseline PR; until then a coverage gap and no TM2 executable preview) | halt (scope: token; read directly in every sweep, values classified as at quote time, below) | Money 3 (A) of 10 Dec; probe review 2 G4 |
| Lifecycle reads, for each swept token and at every quote: Helper3 `getTokenInfo(token).liquidityAdded`; the per-token status above; `getPair(token, quote)` on the PancakeSwap factory that Helper3's `PANCAKE_FACTORY` item pins; and the funded-pool read, once the first baseline PR names it (until then a coverage gap, and no token is reported graduated) | no expected value: together the reads give the token's lifecycle state (curve, graduating or graduated), each read directly at the sweep's or the quote's block ("Graduating state", below) | L7 (`reports/2026-12-09/res-evm-free-log-sources.md` section C, and section D) |
| TM2 `_feeRecipient` (TM2 slot `0x161`), `_tradingFeeRate` (TM2 slot `0x164`), `_referralRewardKeeper`, `_referralRewardRate`; TM2 `signer()` (`flagWhen: "differs-or-zero"`; it read zero for about 27 hours, Safe transactions #124 to #127) | flag | probe section 4 re-disclose list, FM6, SN6 |
| TM1 fee recipient (TM1 slot `0x161` per the bytecode reading, or its getter; owner-only `setFeeRecipient`); TM1 `signer()` (`flagWhen: "differs-or-zero"`; zero since 2026-10-29, so flagged from the first sweep; what a zero signer does to `createToken` is unverified) | flag | W5, SN6 |
| TM1 trading fee rate (TM1 slot `0x163`, written by `setTradeFeeRate` `0x2730d1f9`; live value 100), TM1 minimum trade fee (TM1 slot `0x164`, written by `0x0d6ebdee`, whose selector equals that of `setMinTradeFee(uint256)`: a signature-database match, not verified source, FM3; the fix4b round-1 review) and TM1 launch fee (TM1 slot `0x162`, `setLaunchFee`), each read with `eth_getStorageAt`. The rate and the minimum are also read at every TM1 quote (below); the launch fee is not an input of a trade quote | flag (re-disclose) | probe review 2 G6 and RV4; `res-fourmeme-impl-bytecode` Q3; bytecode review 2 (writes at TM1 offsets `0xf39`, `0xc83` and `0x14ca`): OPERATOR or owner can set all three with no bound seen, and one key holds OPERATOR today (in simulation `0x5c2356f0…5e2a` set the rate to 200) |
| Fee-recipient Safe `0x48735904…30b9`: modules and guard (the surfaces of section 3.2, with the version-aware module pagination) | pause (authority) | rev-night-61 L7; bytecode review R3: this 2-of-4 Safe owns AddressSet and can stop all trading through it, and a module could act for it without moving the nonce that P-8 reads |
| Factory `owner()`; code of each Safe signer and of the WHITE_LIST owner (EIP-7702 delegations); fee-recipient Safe threshold and owner set (a change of either is a Safe execution on the Safe itself, a watched contract, so it also pauses through P-8) | flag | FM5 |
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
`a34aa3d2` is unread (below; its selector equals that of
`stopTrade(address)`, a signature match), and which may move TM1 curve funds
outside any Safe execution; TM1's paths other than `withdrawEth`, which are
unread; the recipients of OPERATOR `addLiquidity`
inside library A (all three: section 4.6, Reserve balances); the other
entries of the trade gate's quote whitelist map (slot `0x194`, not
enumerable), who can set its `treasury` and `zapRouter`, and what else can
make the gate revert besides the one call the watcher repeats (its
implementation is unread; bytecode review 2 N3, bytecode review R2);
WHITE_LIST's entries, and what the list lets an address do in the sell path
`930cc050` (bytecode review 2 N6, which proposes `res-fourmeme-whitelist-sell`);
the per-token contracts that TM2 keeps in the mapping at slot `0x16f`, set at
`createToken` and called on buys (bytecode review R4, a bytecode reading:
what they are, who can change them and what their code is are all unread;
the first baseline PR either pins their code as it pins token templates, or
keeps this gap listed; rev-night-61 L4);
for TaxToken9 tokens, what `postMigrate` does, what `_mode` 1 restricts and
the claim blacklist (no getter found; "TaxToken9 tokens", below);
and which direct read turns at `TradeStop`, and which read shows the pool a
graduation funded, until the first baseline PR shows them (the graduating
state, below).

**Operator set, a second authority tier (L5:
`reports/2026-12-09/res-evm-free-log-sources.md` section B, roles row, and
finding L5 in section D).** The probe recorded the operator set as unknown.
The log-source report found a holder: the EOA
`0x5c2356f07a88580827a23e88433f857bdfaf5e2a` holds `ROLE_OPERATOR` on TM1 and
on TM2. One owner-Safe transaction (`0x54f3f712…5456`, block 130,630,026,
2026-10-30 08:05:14 UTC) revoked the role from `0x74d8…f5b3` on both
managers and granted it to this account on both. It is an EOA (no code, nonce
733 at the report's read) and still held both roles at finalized block
138,347,208. Per the authority probe's section 1.5 simulations, an operator
can suspend trading in a token (`suspendTrading`) and set the launch fee
(`setLaunchFee`); probe review 2 adds TM1's trading fee rate (RV1, RV4).
The rules:

- `hasRole(ROLE_OPERATOR, 0x5c2356f07a88580827a23e88433f857bdfaf5e2a)` on TM1
  and on TM2 are two watch items, expected true (item table above). The
  report's L5 asks for them on the probe's "flag list". In this spec's
  classes they are `pause` items of kind `authority`, not `flag` items: D1 of
  9 Dec evening names roles among the authority changes that pause read-only
  coverage too, and a `flag` would leave the venue `observed`.
- **Any change to the operator set is an authority change under D1.** That
  is each of: the known holder loses the role on either manager; a former
  holder the baseline pins gets it back; the role admin of `ROLE_OPERATOR`
  changes (the probe's section 1.3 read it as `ROLE_DEPLOYER` on TM2); or any
  other account is shown to hold the role. Each pauses the venue with kind
  `authority`: quotes, trading and read-only coverage all stop until a
  CRITICAL-reviewed baseline PR merges (section 4.8).
- How another holder can be shown. `ROLE_OPERATOR` is not enumerable, so
  state reads alone see only the accounts the baseline pins. An owner-Safe
  transaction that grants or revokes the role targets TM1 or TM2, so it
  pauses through P-8, whatever it decodes to (section 4.6). A tail of
  `RoleGranted` and `RoleRevoked` events would show the rest, but event
  indexing is out of scope here (section 2), and no log source is qualified.
  The item that adds it follows two rules of this spec. A delivered role
  event for `ROLE_OPERATOR` on TM1 or TM2, at a block after the baseline's,
  is a change to the operator set, so an `authority` pause. And an empty or
  missing log answer never shows that the set is unchanged (L1, section 3.1).
- Until then, a grant made outside the Safe by a holder of the admin role
  stays invisible. That is the coverage gap "other holders
  of `ROLE_OPERATOR`" above, and the disclosure's coverage line says so
  (section 6.2).
- The same account holds OPERATOR on the trade gate and on the two SN5
  proxies. Those are separate `pause` items in the table above, under the
  same rule.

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
read of that creator id, at a block at or after the block that showed the
halt (section 4.1), returns false; from then on quotes resume if every
other gate allows them. A finalized read at an earlier block changes
nothing. A failed read, or one answered by a host that is not
a checked host, makes every token of that creator id `unavailable`
(`rpc-error`) at once, never "not halted" (section 4.1).

**Trade gate revert path, read directly (the fix5 round-1 review; Money 3
(A) of 10 Dec).** For an ERC20-quoted token, the trade gate stops buys and
sells only by reverting, and a revert emits no event (bytecode review R2).
One key holds OPERATOR on the gate, and what that role can do there is
unread (SN1). So this path needs its own direct read, or "a halt check at
every quote" would not cover it. The read repeats TM2's own call: `eth_call`
of `9c7de05e(quote)` on the address in TM2 slot `0x170`, with `from` set to
TM2, at the read's block. It is a `halt` item of scope quote asset with
`haltWhen: "reverts"` (section 7.1), one per ERC20 quote asset the baseline
pins. It is read:

- in every finalized and early-warning sweep, for every pinned quote asset;
- at every quote of a token whose quote asset is an ERC20, for that asset,
  at the quote's block, as a fresh read (section 4.4);
- again in the check before the user signs.

Results. An answer, true or false, means this path does not block; the
answer itself is only the flag item of the table above. That flag item has
the same read as the halt item, so the call is made once for a block. When
the call reverts, the flag item has no value to compare: that is the halt,
not a failed read, and it does not make the sweep incomplete (section 5.4).
A revert makes every
curve token with that quote asset `unavailable` with reason `venue-halted`
at once: quotes, routing and executable previews are refused, display reads
continue with the status, and nothing latches. A failed read, or one from a
host that is not a checked host, makes them `unavailable` (`rpc-error`) at
once, never "not blocked". An error that is not clearly an execution revert
counts as a failed read. Both clear only through a finalized sweep's direct
read at a block at or after the block that showed them (section 4.1). A
token whose quote asset is an ERC20 that the baseline does not pin gets no
quote. A BNB-quoted token never reaches the gate (R2), so it has no such
read; the baseline PR names how the read adapters spec's `quote` value marks
a BNB-quoted token. If TM2 slot `0x170` reads zero, TM2 makes no call, and
the venue is paused anyway, because the slot is a pinned wiring item.

Limits, stated so that a passing read is not over-read. The call shows only
that this one revert path is not taken for that quote asset at that block.
It does not show that a trade will succeed: the gate's implementation is
unread, and a revert that depends on anything the call does not repeat stays
a coverage gap (above). The selector comes from a bytecode reading, not
verified source. The first baseline PR re-derives the call from the pinned
TM2 bytecode and pins it with the quote assets in use. Until it does, no
ERC20-quoted curve token gets an executable preview.

**TM2 per-token status, read directly.** At every quote, again in any later
check before the user signs, and in every finalized and early-warning sweep
for each swept token (`maxSweptTokens`, section 5.3: the tokens with an open
executable preview, every token whose halt or failed read has not
cleared, and every graduating token): the token's TM2 per-token status, by
`eth_call` of its getter or
`eth_getStorageAt` of its slot at the read's block, never from an event or a
log (probe review 2 G4; probe review W6; Money 3 (A) of 10 Dec).
`suspendTrading(token, bool)` (`0x7ad4c7ab`, OPERATOR or owner, section 6.2)
switches one token between TRADING (0) and HALT (1). The other two values
belong to graduation: `migrate` (`0xce5494bb`), which only TM2 itself can
call, requires status ADDING_LIQUIDITY (2) and sets COMPLETED (3), and the
OPERATOR-or-owner `addLiquidity` (`0xe3412e3d`, a manual graduation) also
sets the token's status (names and guards from
`res-fourmeme-impl-bytecode` Q2, a bytecode reading; the fix4b round-1
review corrected this sentence). Which call sets ADDING_LIQUIDITY is not in
the reports. Then:

- TRADING (0) is the only value that allows a curve quote.
- HALT (1) makes that token `unavailable` with reason `venue-halted`, as for
  `isHalted`: quotes, routing and executable previews are refused, display
  reads continue with the status, and nothing latches. The halt clears when a
  finalized sweep's direct read, at a block at or after the block that
  showed the halt (section 4.1), shows TRADING again; then the token's quotes
  resume if every other gate allows them.
- ADDING_LIQUIDITY (2) and COMPLETED (3) are not halts. They belong to
  graduation: no curve quote, and the token's lifecycle state decides what
  happens next (the graduating state, below).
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

**Graduating state (L7: `reports/2026-12-09/res-evm-free-log-sources.md`
section C, and finding L7 in section D).** A Four.meme graduation is not one
step. The report saw two events in two transactions: `TradeStop` on TM2,
then `LiquidityAdded` 11 to 13 blocks later, about 5 s, in a separate
transaction. In its example, `TradeStop` is at block 138,091,501 (2026-12-08
05:33:42 UTC), and GeckoTerminal dated the new PancakeSwap v2 pool 5 s
later. It found 2 graduations in about 41 h. The event signatures come from
the fourmeme-docs lite ABI, and the report computed the topics. The event
names suggest what the gap is: after `TradeStop` the curve no longer trades,
and until `LiquidityAdded` the venue has not added the pool's liquidity. The
report observed the two events, not the state between them, so this stays a
reading until the first baseline PR shows it (below). A watcher that knows
only "on the curve" and "graduated" would then quote a curve that has
stopped, or route to a pool that is not funded. So each Four.meme token has
one of three lifecycle states, and `graduating` is the one between the two
events:

| Lifecycle state | What the direct reads show, all at one block | Effect |
| --- | --- | --- |
| `curve` | `getTokenInfo(token).liquidityAdded` is false, and the per-token status, when the baseline names its read, is TRADING (0) or HALT (1) | The curve path, under the halt and status rules above |
| `graduating` | Every other case in which `liquidityAdded` was read and the status, when the baseline names its read, was read as a value from 0 to 3: the status is ADDING_LIQUIDITY (2); or the status is COMPLETED (3) or `liquidityAdded` is true, while a condition of the `graduated` row is not met (`getPair` returns zero or fails; the funded-pool read is unnamed, fails or names another pool; or the block is not final); or the two reads disagree (for example status TRADING with `liquidityAdded` true) | `unavailable` with reason `token-graduating` (section 5.5). No curve quote. No quote, routing or executable preview through any pair. The token's display reads continue, labelled with the status and the block of the last observation. Nothing latches |
| `graduated` | At one finalized block: `liquidityAdded` is true; `getPair(token, quote)` returns a non-zero address; the baseline's funded-pool read shows that the graduation funded that same pair; and, when the baseline names the status read, the status is COMPLETED (3) | The curve path is closed. The token is handed to that PancakeSwap v2 pair, under PancakeSwap v2's own baseline, status, adapter and disclosure (sections 4.5 and 6.2) |

A failed `liquidityAdded` or status read, or a status value outside 0 to 3,
gives no lifecycle state: it is a failed read ("Leaving", below).

Rules:

- **Direct reads decide, never the two events (L1; Money 3 (A) of 10 Dec).**
  The state is computed from `eth_call` and `eth_getStorageAt` reads pinned
  to one block, like every halt (section 4.1). A `TradeStop` or
  `LiquidityAdded` log is never the trigger and never the proof. The watcher
  needs no log to enter or leave `graduating`; a `LiquidityAdded` log moves
  no token to the pair; and a missing log or an empty log answer means
  nothing (section 3.1). A log from a qualified host may be stored with the
  state as its explanation.
- **Entering.** A token is `graduating` from the first direct read that
  shows it: in a finalized sweep, an early-warning sweep, a quote-time check
  or the check before the user signs. It applies at once. The token's curve
  quotes stop, its open previews stop being executable, and it joins the
  swept set (section 5.3), so every sweep re-reads it.
- **Route to the pair only after `LiquidityAdded` plus `getPair`.** In state
  terms that is the `graduated` row and nothing less: all of its reads at
  one finalized block, pinned by hash, from a checked host, at a block at or
  after the block of the latest read that showed `graduating` (the
  block-order rule of section 4.1). `liquidityAdded` true is taken to be the
  state that the `LiquidityAdded` transaction leaves behind; no report shows
  that yet, and the first baseline PR must (below). `getPair` is read on the
  PancakeSwap v2 factory that Helper3's `PANCAKE_FACTORY` wiring item pins,
  with the token and its quote asset as the read adapters spec's section 6.4
  gives them. Neither read is enough alone:
  - `liquidityAdded` true with a zero pair address is `unavailable`, never
    "no pair" (read adapters spec section 6.4), and the token stays
    `graduating`. The same holds when the `getPair` read fails.
  - A non-zero pair with `liquidityAdded` false is not a graduation. No
    report here says that a pair cannot exist before the curve graduates, so
    the watcher never takes the pair's existence as the signal.
  - Both together still do not show that this pair is the pool the
    graduation funded. No report here says who can create a PancakeSwap v2
    pair for a token, or that every graduation funds the v2 pair: Helper3
    also names a PancakeSwap v3 factory, and the watch list holds a locker
    named UniV3LPLocker. With the two reads alone, a token whose
    graduation funded another pool could be handed to a v2 pair that the
    venue never funded. So `graduated` also needs the baseline's funded-pool
    read (`fundedPool`, section 7.2): a direct read, named by the first
    baseline PR, that shows which pool the token's graduation funded, and it
    must name the pair that `getPair` returned. No report names that read.
    Until a baseline names it, no token is reported `graduated`: a token
    that has left the curve stays `graduating`, which is `unavailable` on
    every path.

  A quote-time check can report `graduated` only for a token that the status
  does not hold as `graduating`, and only when the quote's block is final.
  Otherwise the token is `graduating` for that quote.
- **Leaving.** `graduating` ends in two ways only, each through a finalized
  sweep's direct reads at a block at or after the block that showed it:
  `graduated` (the rule above), or back to `curve` when the reads show the
  first row again, which is what a reorg of the block that showed
  `graduating` looks like. An early-warning or quote-time read can set
  `graduating`, never end it. A failed `liquidityAdded` or status read, or a
  status value outside 0 to 3, is never `curve` and never `graduated`: a
  token that is already `graduating` stays so, and any other token is
  `unavailable` (`rpc-error`) for that check, as for a failed halt read
  (section 4.1). A failed `getPair` or funded-pool read is in the table:
  with `liquidityAdded` true or the status COMPLETED, the token is
  `graduating`.
- **A held state is not overridden at quote time.** For a token that the
  status holds as `graduating` (`graduatingTokens`, section 7.4), a
  quote-time check reports `graduating` whatever its own reads show, and the
  quote is refused. The quote's block can be older than the block that
  showed `graduating`, so reads that still show `curve` there prove nothing.
  This is the rule for a held halt (section 4.4), applied to the lifecycle.
- **No timer.** The report's 5 s is an observation, not a bound. Nothing
  moves a token out of `graduating` by time. A token whose pool the watcher
  cannot confirm stays `unavailable` with this reason until a reviewed
  change names its pool read. That includes a token whose graduation funded
  a pool other than the PancakeSwap v2 pair: the funded-pool read does not
  name the pair, so the `graduated` row is never met for it.
- **Unverified, for the first baseline PR.** No report shows which direct
  read turns at `TradeStop`, that `liquidityAdded` turns in the transaction
  that emits `LiquidityAdded`, or which direct read shows the pool that a
  graduation funded. The first baseline PR shows all three,
  on a recorded graduation read at its two blocks inside a host's state
  window or by a state-override simulation, and names the reads in the
  baseline's `lifecycle` record (section 7.2). If no read turns at
  `TradeStop`, the PR names the read that does or lists the gap, and with
  that gap listed no TM2 curve token gets an executable preview, because a
  curve could then stop without the watcher seeing it. If it can name no
  funded-pool read, it lists that gap, and no token is reported
  `graduated`. Until that PR, two rules already in force cover both gaps:
  no TM2 curve token gets an executable preview while the status read is
  unnamed, and no token is reported `graduated` while the funded-pool read
  is unnamed.
- **TM1.** TM1 has no named per-token status read (below). For a TM1 token
  the lifecycle uses `liquidityAdded`, `getPair` and the funded-pool read
  only, and `curve` gives no executable preview until a TM1 status read is
  named.
- **Aggregators are never a source (L7; M9).** The report found that
  GeckoTerminal and DexScreener stop listing the Four.meme curve pool once
  the pair exists, so they show a graduation only as "a new Pancake pool".
  No state in this spec comes from an aggregator. Under M9 such sources
  serve internal research and cross-checks only: nothing from them is shown
  to users, every use is recorded, and no product code depends on them. In
  those research runs, and in any later item that reads an aggregator, a
  curve pool that is missing from an aggregator, an empty pool list or a
  failed aggregator call is never read as "no token", "no curve" or
  "graduated". Whether a token exists, which manager it belongs to and which
  lifecycle state it is in come only from the direct reads above. When those
  reads are unavailable, the token is `unavailable`, never absent.

The lifecycle state is a Four.meme rule. Clanker v5 has no graduation (read
adapters spec section 6.3), and the other venues of section 8.3 have no
curve. A later venue whose tokens move from a curve to a pool gets its own
lifecycle reads in its own baseline (`lifecycle`, section 7.2), under the
venue-agnostic `token-graduating` reason of section 5.5.

**TaxToken9 tokens (GoPlus tax and conduct report, findings C2 and C3:
`reports/2026-12-15/res-evm-goplus-tax-conduct.md` sections 1.3, 2.1 and
5).** Most new TM2 launches are type-9 tax tokens: 1,519 of the 1,549
launches in the report's 15-hour window, and 169 of 174 in its sample of
20,000 blocks. Everything below comes from a bytecode reading plus `eth_call`
simulation at BNB block 139,419,999 (`finalized`), not from source
verification. Function and event names are signature-database matches
(openchain), except `setMode`, which the published TaxToken lite ABI has.
Nothing was signed or sent.

- **Template implementation (bytecode reading).** Each tax token sampled is
  an EIP-1167 minimal proxy, and its
  target is `0x7330d8865f4b6800b72bdd73e2007833a5d45c94`. A clone's runtime code
  embeds its target's address, so the per-token code pin above
  (`tokenCodeTemplates`, checked at quote time) already fixes which
  implementation a token runs. A clone of any other target matches no
  pinned template and is `venue-program-changed` for that token. The first
  baseline PR pins the clone's code hash in `tokenCodeTemplates` and also
  lists it in `taxTokenTemplates` (section 7.2). It adds the target to
  `implementationSources` (section 4.8) and pins the target's own code hash
  as a `pause` item of kind `upgrade` (table above), as for the TM2
  libraries. A token's address suffix (`…ffff` for type 9 and `…4444` for
  type 0 in the report's sample) is an observation. It never decides
  whether a token is a tax token: only the matched code template decides that.
- **Unpublished admin surface.** Who can call each function was checked by
  `eth_call` with `from` set, on a graduated tax token (`owner()` zero) and
  on a curve tax token (`owner()` TM2):

  | Function or event | In the published lite ABI? | Curve token | Graduated token | Reading |
  | --- | --- | --- | --- | --- |
  | `setMode(uint256)`, with the getter `_mode()` | `setMode` yes; no mode event (no mode topic in the implementation) | TM2 succeeds; a random caller, SHARE_HOLDER_MANAGER and TOKEN_HELPER_5 each revert with "Ownable: caller is not the owner" | every tested caller reverts (Ownable), TM2 included | owner only, so TM2 on the curve |
  | `setMigratedPool(address,bool)`, `setMigratedPools(address[],bool)`, with the getter `migratedPools(address)`; events `MigratedPoolUpdated(address,bool)` and `MigratedPoolsUpdated(address[],bool)` | no | TM2 succeeds | every tested caller reverts (Ownable) | owner only, so TM2 on the curve |
  | `postMigrate()` | no | every tested caller reverts (empty reason) | TM2 succeeds; every other tested caller reverts "Not allowed" | TM2 only, and still callable after graduation. Its effect is **unverified** |
  | `sendToken` (three arguments) and `swapForToken` (two arguments) | no | as on a graduated token | "Not allowed" for a random caller, TM2, SHARE_HOLDER_MANAGER, TOKEN_HELPER_5, charityHelper, the pair, the router and the founder; with `from` set to the token itself the guard passes | self-only |

  TM2's code is pinned (its implementation and code-hash items above), so a
  new TM2 path to these functions comes only with a TM2 change, which
  already pauses the venue. Whether TM2's present code calls `setMode`,
  `setMigratedPool(s)` or `postMigrate`, and when, is unread. The watcher
  reads none of these events. It reads state directly (section 4.1), and an
  empty log answer means nothing at all (section 3.1).
- **Graduation assertion.** At every read that reports a tax token
  `graduated` (the `graduated` row of "Graduating state", above), the same
  check reads three values on the token, at the same block, by
  `token-own-call` (section 7.1): `owner()`, `_mode()` and
  `migratedPools(pair)`, where `pair` is the `graduatedPair` of that read.
  The first such read is the one that first shows the token graduated, which
  is the read the report's C2 asks for. Every later read that reports the same token
  `graduated` repeats it. So a later change, for example one made through
  `postMigrate`, is seen by the next such read.
  - Expected: `owner()` is the zero address, `_mode()` is 0, and
    `migratedPools(pair)` is true. The report read `owner()` zero on all 3
    graduated Four.meme tokens it sampled (2 of them tax tokens) and TM2 on
    all 169 curve tax tokens. It did not report `_mode()` or
    `migratedPools(pair)` on a graduated token. So the first baseline PR
    confirms both on a recorded graduation. If they differ, every graduated
    tax token halts under the next rule until a reviewed change of this
    section.
  - Any other value, a revert, or an answer that does not decode as one
    word of the getter's type halts that token: class `halt`, scope token,
    reason `venue-halted`. Nothing is quoted, routed or previewed for it,
    through the pair or anywhere else. Display reads continue with the
    status, and the venue and the other tokens stay as they were. It is a
    halt, not a pause, because the token's code still matches its template,
    so no code and no venue authority changed (section 4.1).
  - **Held until reviewed.** Unlike the other halts of section 4.1, this one
    does not clear when a later read shows the expected values. A token
    that once showed a live owner, a non-zero mode or an unmarked pair after
    graduation needs a reviewer to say why. It clears only when a reviewed
    baseline PR records the token in `reviewedTokenStates` (section 7.2),
    with the values that the review saw. A later read that differs from those
    recorded values halts the token again. The held halt is saved with the
    latch (section 5.4). Because no read clears it, it is not re-read in
    sweeps and its token takes no place in the swept set (section 5.3). If
    the saved state is lost, the next read that reports the token
    `graduated` reads the assertion again and holds the halt again.
  - A failed read, or one from a host that is not a checked host, is
    `unavailable` (`rpc-error`) for that token in that check. It never means
    that the assertion holds, and the token is not handed to the pair in
    that check. Nothing is held; the next read decides.
  - Until the first baseline PR names the funded-pool read, no token is
    reported `graduated` ("Graduating state", above). So no assertion is
    read yet, and no tax token is handed to its pair yet.
  - This rule changes no class and no pause kind outside the token scope,
    and it adds no disclosure wording (Money 3 (A) of 10 Dec covers the
    venue text, section 6.2).
- **`_mode` 1 has no verified meaning (C3).** The Four.meme tax guide (section 3,
  line 115 onward) says that mode 1 makes "all transfers revert". All 169 curve tax
  tokens read `_mode()` as 1. Yet `eth_call` of `transfer` from 3 real
  holders, to `0x…dEaD` and to TM2, succeeded on 2 tokens. So the meaning of
  mode 1 on TaxToken9 is **unverified**. No user-facing text such as
  "transfers restricted" is ever derived from the `_mode` value. A provider's
  `transfer_pausable` value (GoPlus read "0") is neither confirmed nor
  refuted by it. On a curve token `_mode` is no watch item. At graduation it
  is only one part of the assertion above.
- **Claim blacklist: a coverage gap.** The tax guide (line 347) says
  "Blacklisted addresses cannot claim". The report found no getter for it
  among the 81 selectors of the TaxToken9 dispatcher, all resolved by
  openchain. Whether such a list exists on chain, and who can write it, are
  **unverified**. It stays a listed coverage gap, `unknown` and never "no
  blacklist", with no watch item until a read is named.

The report's C1 changes nothing here. Four.meme's halt, whitelist and role
levers are no Bark conduct ground. They are already the `halt`, `pause`
(authority) and `flag` items above, each read directly.

TM1 curve tokens: TM1's operator-or-owner `a34aa3d2` ("per-token state change
plus calls", `res-fourmeme-impl-bytecode` Q2; its selector equals that of
`stopTrade(address)`, a signature match, not verified source) is unread, so
TM1 has no named
per-token status read. That is a coverage gap, and no TM1 curve token gets an
executable preview until a TM1 status read is named; once named, it is read
directly like TM2's (above). A TM1 curve token's quote also reads its fees
at the quote's block, because operators can change them at any
block and `flag` items are not re-read at quote time (section 4.4). There
are two reads (the fix4b round-1 review):

- The trading fee rate: for example `getTokenInfo(token).tradingFeeRate`
  (probe section 3 point 5) or TM1 slot `0x163`, as the baseline PR names.
- The minimum trade fee: `getTokenInfo(token).minTradingFee` (the probe's
  section 3 point 5 reads it per token at quote time, and the read adapters
  spec carries it as `FeeComponent.minimum`) or TM1 slot `0x164`, as the
  baseline PR names. Slot `0x164` is written by `0x0d6ebdee`, open to
  OPERATOR or the owner with no bound seen (`res-fourmeme-impl-bytecode` Q3;
  bytecode review 2). The name `setMinTradeFee(uint256)` is a
  signature-database match, not verified source (FM3).

The quote and its fee disclosure use those reads, never the values of the
last sweep. A failed read of either is "unknown", never 0, and gives no
executable preview (fee pick 5). The launch fee (TM1 slot `0x162`) is not an
input of a trade quote: it stays a swept `flag` whose change re-renders the
disclosure. This changes no fee value.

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

**ZapRouter** (F1 of `reports/2026-12-17/res-fourmeme-owner-safe-173-174.md`,
the owner-Safe steps report; F2 and F3 of
`reports/2026-12-15/res-evm-data-followups.md`, the data follow-ups report).
These are the reports' readings. The OpenFour baseline PR reads every value
again at a finalized block, as for the contracts above:

- Proxy `0x5d38bc071eb460e0c8513d481a4c57c00efec697`. Core's `zapRouter()`
  (published `IOpenFourCore.sol:148`) and the trade gate's slot `0x191` both
  returned it at the finalized block 139,822,830 (2026-12-17). It is an
  EIP-1967 proxy with 209 bytes of runtime, the code hash of OpenFour's
  common UUPS proxy (`0x124781bc…5f3cb53f8`). Its admin and beacon slots
  read zero, and its `owner()` is the owner Safe (the owner-Safe steps
  report, section 2.4).
- The owner Safe upgraded it on 2026-12-12 at 10:47:30 UTC, block
  138,900,669, in Safe step 172 to 173 (tx `0xbe65b77a…5d481d55eb`, the
  first of seven calls in one multiSend). The implementation went from
  `0x31b4d1c6…4eb2` to `0x41e81a7c6d580c934a4d2db809c57eae3fce95e5`:
  24,281 bytes, keccak256 `0x483ed830…f3ead36`, with no source on Sourcify
  or Etherscan (data follow-ups F2). The gate's slot `0x191` did not
  change, so no item of this spec saw the upgrade itself. Only the owner
  Safe's `nonce()` item did, as a step that no decode source can decode yet
  (data follow-ups F3). Had a qualified decode source been live, and had the
  step held only that call, it would have been a decoded step with no
  watched target, so only a `flag` (the owner-Safe steps report, section 3).
- It is on OpenFour's trade path according to the published integration
  guide (`four-meme-community/openfour-docs` at `079a45e9`,
  `docs/integration-guide.md:694-699`, `:786-792` and `:635`). A buy paid in
  BNB, or a sell settled in BNB, of a token whose quote asset is not WBNB
  swaps through it inside Core. After migration, wallets and aggregators
  route through it directly. Data follow-ups F3 read it as fee path only
  (N3); that holds for Four.meme classic (section 8.1), not for OpenFour.
  The trade-path claim rests on the docs alone: no simulation against the
  deployed Core was run (the owner-Safe steps report, sections 4 and 6).
  A simulation that showed otherwise would not lower these items by
  itself; only a reviewed change of this section does.
- So its items here are `pause` (authority). It is an OpenFour proxy, so
  it is never in `plainUpgradeProxies` (rev-night-61 M3), and no
  upgrade-only Safe step can make a change of it an `upgrade` pause
  (section 4.8). Its items are standard reads (EIP-1967 slots, keccak256 code
  hashes, `owner()`). Under the reading rule above, nothing reads, lists the
  selectors of or decompiles the zapRouter's implementations.
- `addresses.json` still pins the old implementation (data follow-ups F2).
  Fixing that record is queue item `docs-evm-addresses-recheck-1215`, not
  this spec. The baseline pins whatever implementation the slot holds at
  its own finalized block.

| Items | Class | Reason |
| --- | --- | --- |
| For Registry, Core and FeeRouter: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | as P-1, P-2, P-3 (K3) |
| Owner Safe: the same items as section 8.1, including P-8 | pause / P-8 | shared with Four.meme classic (section 4.5) |
| FeeRouter trade-gate pointer (set by `0xffb9a536`; the getter from the published interfaces, or the slot a simulation shows, named by the OpenFour baseline PR; a wiring getter or slot) | pause (authority) | wiring: Safe transaction #168 pointed it at the trade gate (SN1); a change points FeeRouter at a contract the baseline does not watch (what FeeRouter does with the gate is unread) |
| Trade gate proxy `0x0e562459…018f`, the same items as section 8.1: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause | shared with Four.meme classic (section 4.5); Safe transaction #168 and SN1; BC-P8 |
| Trade gate `0x0e562459…018f`: `hasRole(OPERATOR, 0x5c2356f0…5e2a)`, the same item as section 8.1 | pause (authority) | Safe transaction #168 granted it (SN1; what an OPERATOR can do on the gate is unread); the gate can block ERC20-quoted trades by reverting (bytecode review R2) |
| ZapRouter proxy `0x5d38…c697`: implementation, admin and beacon slots; code hash of proxy and implementation; `owner()` | pause (authority) | owner-Safe steps report F1: on OpenFour's trade path for BNB buys and sells of tokens not quoted in WBNB, and after migration (above); data follow-ups F2 and F3: upgraded at block 138,900,669 with no item of its own. Never in `plainUpgradeProxies` (rev-night-61 M3), so every change is `authority`; an admin or beacon slot that leaves zero is `authority` too (section 4.8). Four.meme classic lists the same items as `flag` (section 8.1, N3) |
| Core `zapRouter()` (published `IOpenFourCore.sol:148`; a wiring getter) | pause (authority) | wiring (section 4.2): Core swaps users' BNB through the contract it names. A change points Core at a contract the baseline does not watch, even while the gate's slot `0x191` keeps the old address |
| Registry entries that name Core and Tools | pause | wiring (integrators read Core and Tools from the Registry) |
| Core's configured signer, through a getter of the published `contracts/interfaces/` | flag | token creation gate: the creation payload is signed by the Core-configured signer (`res-openfour-terms` sections 1 and 4). The pre-trade `cfg.paused` flag is not a venue-wide item: it is the per-token `paused` flag, read per token (below; rev-night-61 L10) |
| FeeRouter `rebate()`, treasury and fee-config getters (partner share, protocol fee) | flag | fee disclosure; the protocol fee rate is unverified, so "unknown", never 0 (fee pick 5) |

Addresses to be verified (not read by any report yet; never invented): Tools
and the Core vault path that holds quote and token assets. Until the
OpenFour baseline PR reads them, each is a coverage gap, and the venue stays
`unknown` (`no-baseline`) anyway. The zapRouter has been read (above); what
its new implementation does is unknown, because it has no source and M3
forbids reading its code. That stays a listed coverage gap. OpenFour also
carries section 8.1's trade-gate coverage gap: other OPERATOR holders on
the trade gate, and the gate's configuration (unread).

The gate's revert path (the fix5 round-1 review). Section 8.1's direct read
repeats TM2's own call to the gate. How FeeRouter calls the gate is unread,
so that read does not cover OpenFour. Until the OpenFour baseline PR names a
direct read of the gate's revert path as FeeRouter makes it, found through
the published interfaces or by simulation only (rev-night-61 M3), this is a
coverage gap and no OpenFour token gets an executable preview. Once named,
it is a `halt` item read like section 8.1's: in every sweep, at every quote
and again before the user signs.

Per token: the token's `paused` flag is a halt of scope token. It is the
`cfg.paused` of OpenFour's pre-trade checks (`cfg.paused == false`), a
per-token flag that the report pairs with the `TokenPaused` event
(`res-openfour-terms` sections 1 and 4; rev-night-61 L10), not a pause of
the whole venue. It is
read
directly (section 4.1) through a getter of the published
`contracts/interfaces/`, at every quote, again in the check before the user
signs, and in every finalized and early-warning sweep for each swept token, as
for TM2's status in section 8.1, and it clears under the same block-order
rule. The `TokenPaused` event
is never the source: the state is never inferred from it, from
its absence or from any other log. If the published interfaces name no getter
for it, that is a coverage gap, and no OpenFour token gets an executable
preview. No report names a venue-wide OpenFour pause; if the published
interfaces show one, the OpenFour baseline PR adds it as a `halt` item of
scope venue. At quote time the token's code hash is also checked against
pinned
templates as in section 8.1.

The read adapters spec's `EvmVenueId` has no OpenFour id. This spec proposes
`"openfour"` as an open point for the implementing item (section 10).

### 8.3 Other venues (skeletons)

Each needs a read-only authority probe before its baseline. The skeleton below
says what that probe must read.

| Venue | Contracts | Pause items to read | Flags |
| --- | --- | --- | --- |
| Clanker v5 | factory, hook, FeeEscrow (per chain) | proxy slots and code hash of each (expected: no proxy); factory `owner()` | `pendingOwner()`, launch-creation switch, creator-admin appointments; the decoded `taxPolicy()` content, field by field (section 8.3b; never on `configVersion` alone, CK-2) |
| Uniswap v4 | PoolManager, StateView, V4Quoter, Permit2; each pinned hook | code hash of each; PoolManager `owner()` and protocol fee controller getter (names pinned from the verified ABI); hook proxy slots and code hash | protocol fee controller's own owner |
| PancakeSwap v2 | factory, router | code hash of each; factory `feeToSetter()` | factory `feeTo()` |
| PancakeSwap Infinity | Vault, CL and Bin pool managers, quoters, Universal Router, PancakeSwap Permit2 | code hash of each; owner and protocol fee controller of each manager (names pinned from the GPL source as ABI reference, P7) | controller owner's account kind (multisig, timelock or single account) |
| Aerodrome Slipstream and v2 | the three Slipstream pool factories, their swap-fee and unstaked-fee modules, quoters; the v2 PoolFactory; the holder Safe | section 8.3a | section 8.3a |

### 8.3a Aerodrome (Base `eip155:8453`): draft baseline of the holder Safe, its roles and its modules (AF-1)

This is the draft that the Aerodrome authority probe confirms and the first
Aerodrome baseline PR pins (section 5.2). The expected values below were read
read-only at the finalized Base block 70,566,925 (hash
`0x581148a4…523a7153b`, timestamp 1797303760), first by the Base follow-ups
report (section 2.1) and again by this item on 2026-12-17 from the keyless
PublicNode Base endpoint. They are not a baseline: that host is
`research-only` until legal confirms its terms (section 3.1), and the
baseline PR re-reads every value at its own finalized block. Classes and
pause kinds are the section 4.2 defaults unless a row says otherwise; every
`pause` row below is of kind `authority` except the venue contracts' code
hashes, which are `upgrade` (section 4.8). None of the 10 factory and module contracts below
has an EIP-1967 implementation, admin or beacon slot set at that block, so
their code-hash items cover their logic (section 3.2).

**The Safe** `0xE6A41fE61E7a1996B59d508661e3f524d6A32075` (owner Safe of the
venue, listed for P-8):

| Item | Read (section 3.2) | Expected at 70,566,925 | Class |
| --- | --- | --- | --- |
| Proxy code hash | keccak256 of `eth_getCode` (171 bytes) | `0xb89c1b3b…b133b000`, the same as the `addresses.json` record | pause, kind raised to `authority` (section 4.2): new code at the holder's address makes it a new holder, not an upgrade of a venue contract |
| Singleton | `eth_getStorageAt(safe, 0x0)` | `0xfb1bffc9d739b8d520daf37df666da4c687191ea`, the canonical Safe L2 v1.3.0 singleton | pause |
| Version | `VERSION()` | `"1.3.0"` | pause |
| Threshold | `getThreshold()` | 3 | pause |
| Owner set | `getOwners()`, lowercased and sorted, then its set digest (the encoding is the implementing item's, section 10) | 7 owners, sorted: `0x0aeda6fdc0a8277ff4646a6aa60efa61d8d741ac`, `0x0ebee8c53c228a5fc1ebba05f179bd99f577cb52`, `0x3c15f0ac6c0dc75906a4977f8b7b25cab667afe2`, `0x3cc42a196321994e637156851a0b247034983e46`, `0x3e4ee5e1fcc58acbaef449a7f2fe52ba7ba71d4c`, `0x9939578305136e255151f3cc1c0996368f7221ba`, `0xc6e5084b11ee98da7bdbc4f9cabf5e17bb209652` | pause |
| Modules | `getModulesPaginated(0x1, 100)`, version-aware (section 3.2) | empty list, `next` = `0x1` | pause |
| Guard | `eth_getStorageAt` of the guard slot | zero word | pause |
| Fallback handler | `eth_getStorageAt` of the fallback-handler slot | `0x017062a1de2fe6b99be3d9d37841fed19f573804`, the canonical CompatibilityFallbackHandler v1.3.0 | pause |
| Nonce | `nonce()` | 2,754 (the P-8 cursor starts at the baseline's own read) | pause, compared with the P-8 cursor (section 4.6) |
| Signer accounts | `eth_getCode` of each of the 7 owners | empty code for all 7 | flag |

The modules and guard rows apply D1 of 9 Dec evening, under which an
authority change also stops read-only data. An enabled module could act for
the Safe without the threshold and without moving the nonce that P-8 reads, and a guard could block or reshape its
transactions. So **any** change of either, an added module, a non-zero guard
or a later removal, is an authority change. It pauses the venue with kind
`authority`, display reads stop, and the pause latches until a reviewed
baseline PR merges (sections 4.1, 4.8). An incomplete module page on this
v1.3.0 Safe is a mismatch (section 3.2). The same holds for the singleton,
version, threshold and owner set, where even a higher threshold pauses
(section 4.1).

**Factory role getters.** Each one must read the Safe's address. Any other
value, a revert where the baseline had a value, or an undecodable answer is
an `authority` pause (wiring getters and owner, section 4.2):

| Factory | Address | Code hash (pin) | Getters that must equal the Safe |
| --- | --- | --- | --- |
| v2 PoolFactory | `0x420DD381b31aEf6683db6B902084cB0FFECe40Da` | `0xe2a176e5…`, not yet in `addresses.json` | `feeManager()`, `pauser()` |
| Slipstream Gauges V3 CLFactory | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | `0x49619634…` (pinned) | `owner()`, `swapFeeManager()`, `unstakedFeeManager()` |
| Slipstream Gauge Caps CLFactory | `0xaDe65c38CD4849aDBA595a4323a8C7DdfE89716a` | `0x0e72100f…` (pinned) | `owner()`, `swapFeeManager()`, `unstakedFeeManager()` |
| Slipstream Initial CLFactory | `0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A` | `0x7340cf80…` (pinned) | `owner()`, `swapFeeManager()`, `unstakedFeeManager()` |

That is 11 role items in all. Each factory's code hash is a `pause` item of
kind `upgrade`. The v2 factory also has `voter()` =
`0x16613524e02ad97edfef371bc883f2f5d6c480a5` (a wiring getter, `pause`), and
`implementation()` = `0xa4e46b4f701c62e14df11b48dce76a7d793cd6d7`, the pool
implementation that every v2 pool clones (EIP-1167). That pointer is a
wiring getter (`pause`), and the implementation's code hash (`0xd22754a0…`,
21,057 bytes) is a `pause` item of kind `upgrade`.

**Fee-module pins.** The module pointers are wiring getters (`pause`, kind
`authority`): a new pointer means a new fee rule. Each module's code hash is
a `pause` item of kind `upgrade`:

| Generation | `swapFeeModule()` | Code hash | `unstakedFeeModule()` | Code hash |
| --- | --- | --- | --- | --- |
| Gauges V3 | `0x87D8f999BBa9343E8099552426775B51C338E8CB` (pinned) | `0x61088c29…` (9,270 bytes) | `0xc2cc3256434AfbC36Bb5e815e1Bb2151310a1a0b` (pinned) | `0xeabbc321…` (967 bytes) |
| Gauge Caps | `0xF4Ecd78EBEB6d36CF7f80B5B6B41453515fe2785` (pinned) | `0x05f7ce8b…` (9,270 bytes) | `0xccc21f4750e8b3e9c095bcb5d2ff59247a2ccd35` (**not pinned**) | `0x2f93462f…` (967 bytes) |
| Initial | `0x090b2A6bb475c00e2256e2095A60887cD710803b` (pinned) | `0xfe6ae775…` (9,270 bytes) | `0x0ad08370c76ff426f534bb2affd9b5555338ee68` (**not pinned**) | `0xab88b0a9…` (901 bytes) |

"Pinned" means that the address and code hash are recorded in
`docs/bark/knowledge/evm-addresses/addresses.json` (block 68,176,209) and the
code hash read at 70,566,925 matches it. The two unstaked-fee modules marked
**not pinned** (report section 2.1) have no `addresses.json` record and no
read source: their address and code hash above come from the factory getters
and `eth_getCode` only. The Gauge Caps module's code differs from the Gauges
V3 module's code at the same size, and the Initial module is shorter. Until the address
pin item records them with a verification status, the baseline lists their
source as a coverage gap. Who can change their parameters is unverified for
the same reason. The unstaked fee is a take from unstaked liquidity
providers, not a trader fee (report section 2.2), so it is not in the
disclosure, but its pointer and code are still `pause` items: a module
contract can be replaced with code that does more than its name says.

**Two venues, one holder Safe.** Aerodrome Slipstream and Aerodrome v2 are
two venues for section 4.5 that share the holder Safe. Both baselines list
the Safe items above, and each lists the role items of its own factories. A
change to any Safe item, or a Safe step that section 4.6 pauses on, pauses
both venues, each with that item's or step's pause kind (as for Four.meme
classic and OpenFour, section 4.5). A change to a role, module or code item
of one venue's factories pauses that venue only.

**Halt and flag items.**

- v2 `isPaused()` (expected false): a venue-scope `halt` item of the
  Aerodrome v2 venue, read directly in every sweep and at every quote (section 4.1).
  Only v2 pools read this flag (deployed `Pool.sol:3049`, report section
  2.2), so it halts the v2 pools and not the Slipstream pools. Whether
  Slipstream has any pause path of its own was not read here. The probe
  checks it, and until then it is listed as a coverage gap.
- Flags (re-disclosed when they change, section 4.1): v2 `stableFee()` 5 and
  `volatileFee()` 30 bps, `MAX_FEE()` 300 and `ZERO_FEE_INDICATOR()` 420;
  each Slipstream factory's `defaultUnstakedFee()` (100,000 pips, 10%, on
  all three); the dynamic fee modules' parameters. Per-pool fees are read
  for every quote by the read adapter (section 2.1), not by this watcher.

**Coverage lines** for the baseline: the keyholder identities behind the 7
owners (unverified); the two unstaked-fee module sources; and the setters
that change no watched value, as section 3.3 lists. Section 10 keeps one
open point for the baseline PR: how P-8 treats this Safe's routine fee
calls (Q-AE1).

### 8.3b Clanker v5: tax policy drift (CK-2)

The factory's `configVersion()` is not a policy signal. On Base it went from
31 at block 68,256,269 to 32 at block 70,566,925 while `taxPolicy()`
returned the same words at both blocks (the Base follow-ups report, section
3; re-read by this item at both blocks on 2026-12-17). A watcher that flags
or pauses on a `configVersion` change alone would raise a false alarm. The
rule, on Base and BNB alike:

- **The flag item is the content.** Each finalized sweep calls
  `taxPolicy()` on the factory and compares the decoded tuple field by field
  with the baseline. The field names come from the factory's verified ABI
  (Sourcify): `taxFeeBounds` (`minimumBuyTaxRate`, `maximumBuyTaxRate`,
  `minimumSellTaxRate`, `maximumSellTaxRate`), `protocolFeeConfiguration`
  (`protocolTaxShare`, `minimumProtocolFeeRate`, `maximumProtocolFeeRate`,
  `protocolFeeRecipient`), `antiSnipeConfiguration` (`startTotalFeeRate`,
  `windowSeconds`) and `minimumDividendHoldingRequirement`. Rates use the
  1e8 = 100% scale.
- Any field that differs is a `flag` with re-disclosure (section 4.2,
  launch-only switches). It is a flag and not a pause, because existing pools
  keep the tax they launched with (report section 3); the per-pool tax is
  read by the read adapter for each token. Raising it to `pause` is the
  baseline's choice (section 4.2).
- **`TaxPolicyUpdated` is a trigger, not evidence.** When a qualified log
  source exists (section 3.1), a `TaxPolicyUpdated` or `ConfigVersionUpdated`
  event starts a full sweep (`resweep`). An event never sets the compared
  value, and the lack of an event never shows that nothing has changed.
  The ABI has separate setters, `setProtocolFeeConfiguration` and
  `setAntiSnipeConfiguration`, besides `setTaxPolicy`. Which of them emit
  `TaxPolicyUpdated` was not read from source, so only the content compare
  decides.
- **`configVersion` alone is a `resweep` item.** A move with identical
  content changes nothing the user sees. The new value is recorded with the
  sweep, so the baseline PR can update it, and no flag is shown.
- A `taxPolicy()` read that fails, reverts or does not decode is never
  "unchanged": the sweep is incomplete (section 5.4).

Expected `taxPolicy()` on Base at 70,566,925 (and at 68,256,269): buy and
sell bounds 1,000,000 to 10,000,000 (1% to 10%); `protocolTaxShare`
10,000,000; protocol fee rate 500,000 to 1,000,000 (0.5% to 1%);
`protocolFeeRecipient` `0x7a2e54e3aa9c4d02f6c9b950dcd33054d2043829`; anti-snipe start 99,000,000
over 20 seconds; minimum dividend holding 1e22. The BNB factory was not
re-read by this item; its baseline PR reads its own values.

### 8.4 Virtuals (Base `eip155:8453`, Money 4 (A) of 10 Dec)

Money 4 (A) of 10 Dec gives Virtuals read-only coverage, a labelled
single-key disclosure (section 6.4) and no trading route. B6 lists it as a
secondary venue. So the watcher covers Virtuals for display reads only:

- There is no Virtuals quote, routing or preview path. `checkAtQuote` is
  never called for Virtuals, and if it is, it returns `quoteAllowed: false`.
  Nothing in this section opens a route. A route would need its own owner
  decision and its own CRITICAL review; this spec asks for neither.
- For Virtuals, the watcher answers D1's display question. After an
  upgrade, display reads continue with the banner and the source line
  (section 4.8). After an authority change (owner, roles, a key's code),
  display reads stop. The user's own records stay available (section 2.1).
- The contract set is one venue (section 4.5, VA-10).

The Virtuals contracts have no P-8 Safe. K1 sends every upgrade directly
through a ProxyAdmin, so no proxy here is owned by a P-8 Safe. The default
pause kinds of section 4.2 apply, without the Safe-step rule of section 4.8.

**Sources and read dates.** Values are not repeated here as baseline values;
they enter only through the first baseline PR (section 5.2). Each address
below carries one of three marks:

- **R12**: re-read by this item on 2026-12-12 by `eth_call`,
  `eth_getStorageAt` and `eth_getCode`. The reads were pinned by hash to
  finalized Base block 69,313,134 (`0xc2c0ef2e…af91c`, 05:23:22 UTC) or
  69,315,088 (`0x0fe716b6…6426e`, 05:29:53 UTC). The host was keyless
  `mainnet.base.org`, run with `BARK_MAINNET_READ=1`. Under M9 that host is
  research-only, so these reads are qualification evidence, not a baseline
  (section 3.1).
- **RV9**: re-read by the Virtuals review on 2026-12-09 at finalized block
  68,278,164, and not re-read by this item.
- **unverified**: given by a report but not re-checked, or not read at all.

The Virtuals map read the same values on 2026-12-09 at block 68,258,254.
Every R12 value below matched both reports.

**Contracts.** Each proxy's EIP-1967 admin slot names an OpenZeppelin v5
`ProxyAdmin` (`UPGRADE_INTERFACE_VERSION` "5.0.0", RV9), and `owner()` of all
eight ProxyAdmins is K1 (R12). The implementation's source status is as the
Virtuals map and the Virtuals review read it on 2026-12-09 (Sourcify v2 and
Basescan code pages). This item did not re-check source status, so that
column is unverified for 12 Dec.

| Contract | Proxy | ProxyAdmin | Implementation (R12) | Source status (9 Dec) |
| --- | --- | --- | --- | --- |
| BondingV5 (curve) | `0x1A540088125d00dD3990f9dA45CA0859af4d3B01` | `0x689aeea3f3b09f03788c62a50f74d44b6b05c98d` | `0x20c124e13069889633fc4212e0797c95cb30db40` | Sourcify exact, published 2026-11-06, 87 days after it went live (VA-08) |
| BondingConfig | `0x5c4a1a72c5a11909e318fcc08e52e49299abedaf` | `0x096e2f5f6c51b6db66d78671d156db6e953ab2e8` | `0xbe0a0675d2d75c5d0b4ec597812ef1b3c962214c` | Basescan "Exact Match" only; not on Sourcify |
| FFactoryV3 | `0x488db0978b34c6fd901760b9024b565c1117c7c8` | `0x6ee1c4e0c2b145428ea220453068b141d65583be` | `0xc81844668fc9ec385b477848171a014a5aba1b6a` | **none** (VA-07) |
| FRouterV3 | `0x02fe8ec3d9bbf7318eb54590bcc39198a8b47ded` | `0xa9fa09fb6ee7ad54220d4cd44384a9933ef3b11c` | `0x58377381523e86d66f9f29016371335ddcb89d32` | Sourcify exact |
| AgentFactoryV7 | `0xc169a24010fd4d47ca7be4b4c7863b76520442a3` | `0x5d47e482a05980b7ef093e3ed8a2d428942ffbc0` | `0x5e357d0219e3a15674f18a5a197fb45e93568ae9` | Sourcify exact |
| AgentTaxV2 (the factory's `taxVault`) | `0x617fd668c5b0d1906c0b3e7e3e49d1409df0a528` | `0xfe63b14c99619e80f4cf0ece353b386836427980` | `0xf6ded65faab429b2d5e13552d618a2e231f3d129` | Sourcify exact |
| TaxAccountingAdapter | `0xe700baca9fbe5e4cbbc9ef0347b9b5b7a0864eb9` | `0xc9418b7ed2e58dd2ce302956f1a2a9802e3a7097` | `0x3482097c93b6cf4de8648dd9b8760c9df0288107` | Sourcify exact |
| AgentNftV2 | `0x50725af160260a316b2673c71c8c21469f6732c0` | `0x9988299cbb2653e2c4123d1fb0e84290a26a1b9b` | `0x3fd0338cde02d158008a0100c7cd8331f993009e` | Sourcify exact |

Further contracts in the venue:

- **Agent token template:** `0x950ff75579560e8f391406274790fcb8bf749aa8`
  (AgentTokenV4). It is what AgentFactoryV7 `tokenImplementation()` returned
  (R12). Sourcify exact per the Virtuals review.
- **veToken template:** `0x4e37ac6e11ecd5e107ba05dfb5ef664485f24eda`
  (AgentVeTokenV2). It is what `veTokenImplementation()` returned (R12). Each
  veToken is a clone of it. Sourcify exact per the Virtuals map.
- **Migrator contracts:** AgentMigrator
  `0x41a0f5b16b10748d594b471850bd7488f929beba` and SimpleMigrator
  `0x10ee12a5a79988f1b07451fca2c9259867214899`. Both hold AgentNftV2
  `ADMIN_ROLE` (RV9), and `owner()` of both is K5 (R12; Virtuals review
  RV-04).

The Virtuals review found no `upgradeTo`, `upgradeToAndCall` or
`proxiableUUID` selector in the eight live implementations. So the
ProxyAdmins are the only upgrade path found (RV9). The bytecode of a future
implementation can add one. That is why each re-baseline re-checks the
upgrade path (section 5.2 step 3).

**Keys and accounts.** "No code" means `eth_getCode` returned empty bytes at
the read block. Who holds any of these keys is unknown.

| Key | Address | Holds | Mark |
| --- | --- | --- | --- |
| K1, upgrade and owner key | `0xc31Cf1168b2f6745650d7B088774041A10D76d55` | `owner()` of the eight ProxyAdmins, BondingV5, BondingConfig and the TaxAccountingAdapter. No code. | R12 |
| K2, role-admin key | `0xe220329659d41b2a9f26e83816b424bdacf62567` | `DEFAULT_ADMIN_ROLE` and `ADMIN_ROLE` on FFactoryV3, FRouterV3, AgentTaxV2 and AgentNftV2. `DEFAULT_ADMIN_ROLE`, `REMOVE_LIQUIDITY_ROLE` and `WITHDRAW_ROLE` on AgentFactoryV7. `owner()` of the sampled token GACHA. No code. | R12 (14 `hasRole` reads and GACHA's owner). `VALIDATOR_ADMIN_ROLE` on AgentNftV2 and `AgentFactoryV7.defaultDelegatee()` are RV9 |
| K3, backend wallet | `0x81f7ca6af86d1ca6335e44a2c28bc88807491415` | Router `BE_OPS_ROLE`, AgentTaxV2 `EXECUTOR_ROLE`, `BondingConfig.teamTokenReservedWallet()`. No code. | R12. `isPrivilegedLauncher` true is RV9 |
| K4, ops wallet | `0xc1c37bbad8c30b60fe6c8d3e30d7f8a2d24fc6b0` | Router `BE_OPS_ROLE`. No code. | R12 |
| K5, deployer | `0x9547e85f3016303A2996271314BDE78b02021A28` | `owner()` of both migrators. No AccessControl role on the five role contracts. No code. | R12 (owners, code). "No role" is RV9 |
| Second privileged launcher | `0x9a46a440a01f08704476552fee50b029846b0bcb` | `isPrivilegedLauncher` true | RV9 |
| AgentTaxV2 executor | `0x8e5017581b4e874189ca9c0ca7762086e29990ad` | AgentTaxV2 `EXECUTOR_ROLE` | RV9 |
| Sweep-role wallets | `0x2a30d3ea929ce3b59f6137537b2c92f7b830ce6c`, `0x02118e25025bc51ba275ea5ecd8884ca1487ab54` | AgentFactoryV7 `SWEEP_V3_PROJECT_TAX_ROLE` (both); AgentTaxV2 `SWAP_ROLE` (the second) | RV9 |
| Former AgentNftV2 admin | `0x31152df61f65fae41d889c397a3cc18e26d941ad` | none now (it was granted `ADMIN_ROLE` earlier) | RV9 |

Fee and wallet accounts:

- **Accounts with no code:**
  - `BondingConfig.feeTo()`: `0x86cbac9d9ac726f729eef6627dc4817bcbb03a9c`
  - `graduationExcessBurnWallet()`: `0xaea27856b6284ae071e0685ed594c5b80aea2aa9`
  - `FFactoryV3.antiSniperTaxVault()`: `0x32487287c65f11d53bbca89c2472171eb09bf337`
  - `AgentTaxV2.treasury()`: `0xb51c52d9e5e41937b0100840b6c3cba6f7a57a0c`
- **Pointing at AgentTaxV2:** `FFactoryV3.taxVault()` and
  `TaxAccountingAdapter.taxRecipient()` both name the AgentTaxV2 proxy.

All of these are R12 for the getter value. Whether each fee account still has
no code was not re-read on 12 Dec, so that part is RV9. The factory tax rates
read 1, 1 and 99 (`buyTax`, `sellTax`, `antiSniperBuyTaxStartValue`, R12).
They are quoted here only to say which getters exist. They are not a
baseline, and this spec changes no fee value.

Sampled token (Virtuals review RV-01, R12): GACHA
`0xd5A09d20652b58872a2E0F302DE6Ad2326dB3b84`.

- `owner()`: K2.
- `uniswapV2Pair()`: `0x5fc1e90123785930ded018ab9da95e4411ef4144`.
- `projectTaxRecipient()`: AgentTaxV2.
- `taxAccountingAdapter()`: the TaxAccountingAdapter.
- `blacklists(pair)`: false. This read was made at the `finalized` tag, not
  pinned by hash. The getter name `blacklists(address)` has not been pinned
  from the verified AgentTokenV4 ABI yet, so the value is unverified until
  the baseline PR pins the getter.

**Watch items.** Every contract and account above is in the baseline. Classes
and pause kinds follow sections 4.2 and 4.8 unless a row says otherwise.

| Items | Class | Reason |
| --- | --- | --- |
| For each of the eight proxies: implementation, admin and beacon slots; code hash of the proxy and of its implementation | pause (slots and code hashes: `upgrade`; admin slot: `authority`; a beacon slot that becomes non-zero: `authority`) | VA-01, VA-10; 6 Dec #2. Implementation history: 23 direct upgrades after deployment (Virtuals review section 3) |
| For each of the eight ProxyAdmins, at the address the admin slot holds in the same sweep: its code hash and `owner()`, expected K1 (the proxy-admin items of section 3.2). This includes AgentNftV2's ProxyAdmin `0x9988299cbb2653e2c4123d1fb0e84290a26a1b9b` | pause (`authority`) | VA-01; the Virtuals review's amended `spec-evm-authority-watch-virtuals` row; its 64-point owner trace found K1 since each proxy's creation |
| Initializer slot of each proxy and of each implementation. The baseline PR names the slot from verified source (the OpenZeppelin v5 namespaced `Initializable` slot, or slot 0 for older code). For FFactoryV3's unverified implementation, the slot is named only if a storage read shows it; otherwise it is a coverage gap | pause (`authority`) | re-initialisation, as P-2 |
| `owner()` of BondingV5, BondingConfig and the TaxAccountingAdapter, expected K1. `pendingOwner()` reverts on all three (RV9), so there is no pending-owner item | pause (`authority`) | VA-01; Virtuals review RV-03 |
| `owner()` of AgentMigrator and SimpleMigrator, expected K5, and the code hash of each | pause (`owner()`: `authority`; code hash: `upgrade`) | Virtuals review RV-04: K5 controls an AgentNftV2 `ADMIN_ROLE` path through them |
| Role sets on FFactoryV3, FRouterV3, AgentFactoryV7, AgentTaxV2 and AgentNftV2: `hasRole(role, account)` for each pair of the candidate set (below), expected true or false as the baseline PR reads it, and `getRoleAdmin(role)` for each role | pause (`authority`) | VA-09; D1 of 9 Dec evening: a role change is an authority change. "Role sets", below |
| `isPrivilegedLauncher` for K3 and for `0x9a46…0bcb`, expected true | pause (`authority`) | VA-11: an owner-set permission that gates when special launches can trade |
| Wiring getters, with names from verified source (FFactoryV3's from the reference ABI, VA-07): BondingV5's config, factory, router and agent-factory pointers; FRouterV3's BondingV5 pointer; FFactoryV3's router; AgentFactoryV7 `taxAccountingAdapter()` | pause (`authority`) | the Virtuals review's wiring check (section 2); Virtuals review RV-02 (the adapter for new tokens) |
| AgentFactoryV7 `tokenImplementation()` and `veTokenImplementation()`, each with the code hash at the address it returns (`addressFromItem`) | pause (`upgrade`) | Virtuals review RV-02: K2 can swap the code future agents get. A template change is a code change alone, read like an implementation slot. A token cloned from a new template matches no pinned template, which is an authority pause for that token (below) |
| `eth_getCode` of every key and role holder in the keys table (K1 to K5, both launchers, the AgentTaxV2 executor, both sweep-role wallets), every sweep, compared as keccak256 (expected: the hash of empty code) | pause (`authority`) | VA-12: an EIP-7702 delegation (`0xef0100…`) would let other code act for a key that controls the venue alone. This is stricter than the Safe-signer flag of section 4.2, because each of these keys acts alone |
| `eth_getCode` of the fee and wallet accounts (`feeTo`, the burn wallet, the anti-sniper tax vault, the AgentTaxV2 treasury) | flag | VA-12; they receive funds but hold no power over the venue |
| Event-less setters, read as getters in every finalized sweep. FFactoryV3: `buyTax`, `sellTax`, `antiSniperBuyTaxStartValue`, `taxVault`, `antiSniperTaxVault` (`setTaxParams` emits no event). BondingConfig: `feeTo`, `scheduledLaunchParams`, `teamTokenReservedWallet`, `graduationExcessBurnWallet`, the curve parameters and reserve bips. AgentTaxV2: `treasury`. AgentFactoryV7: `maturityDuration`, `defaultDelegatee` and the project tax terms for new tokens. TaxAccountingAdapter: `taxRecipient` | flag (re-disclose) | VA-06, VA-09; Virtuals review RV-02, RV-03. Each is a fee rate, fee recipient or disclosed parameter (section 4.2). A rate is read live, never assumed. A rate or recipient that cannot be read is "unknown", never 0 (fee pick 5). This changes no fee value |
| AgentFactoryV7 `paused()` (false at R12) | flag | Virtuals review RV-02 (`pause` is one of K2's powers). What a factory pause blocks on the launch and graduation path has not been analysed: coverage gap |
| Per token, for each swept token: keccak256 of its runtime code, against `tokenCodeTemplates` | per token, as in section 8.1: no match gives `venue-program-changed` with kind `authority` for that token | the same rule as section 8.1 |
| Per token: `owner()`, which must be one of `tokenAdmins` (section 7.2) | per token: any other value, or a read that reverts, gives `venue-program-changed` with kind `authority` for that token, latched until a baseline PR | Virtuals review RV-01: the token owner can block sells and change the token's tax. "Per-token items", below |
| Per token: the token's LP pair (`uniswapV2Pair()` on the token), then the pair's blacklist state on the token (`token-own-call`, with the pair from the same sweep; getter pinned from the verified AgentTokenV4 ABI) | halt (scope token; `haltWhen: "differs"`, expected false), only for a token that the lifecycle read shows graduated. For a curve token the read is recorded, not a halt | Virtuals review RV-01: a blacklisted pair blocks every sell. Read directly, never from an event (section 4.1). "Per-token items", below |
| Per token: project tax rates, `projectTaxRecipient`, `taxAccountingAdapter` and the liquidity-pool set | flag (re-disclose) | Virtuals review RV-01: owner-settable; the rate setter has no cap |

No report names a venue-wide halt getter on BondingV5 or FRouterV3. If verified
source shows one, the baseline PR adds it as a `halt` item of scope venue.
Until then it is a coverage gap.

**Role sets: a candidate poll, with the log source open (VA-09).** The five
role contracts use non-enumerable AccessControl: `getRoleMemberCount`
reverts on all five (RV9; on FFactoryV3 again at R12). So the watcher can
only poll candidates.

- **The candidate set.** The starting point is the Virtuals review's
  matrix: 13 roles, 22 subjects and 5 contracts, 1,430 `hasRole` reads. The
  baseline PR takes each contract's role list from its verified source.
  FFactoryV3's role list comes from the reference copy and is labelled so
  (VA-07). Each role id is recomputed as keccak256 of the role name;
  `DEFAULT_ADMIN_ROLE` is zero. The subjects are every account in the keys
  and fee tables, the eight proxies and the old burn wallet
  `0x829d1853d4ed1f80d6c223ae8828dbdbbc1e224a` (unverified here).
- **Expected values.** Every pair that reads true is pinned true. Every
  former holder the reports name is pinned false: K5 on all five contracts,
  K3 and K4 for router `EXECUTOR_ROLE`, and `0x3115…41ad` for AgentNftV2
  `ADMIN_ROLE`. The contract holders are pinned too: BondingV5 holds
  `EXECUTOR` on the router, `CREATOR` on the factory, `BONDING` on
  AgentFactoryV7 and `REGISTER` on AgentTaxV2, and the router holds
  `REMOVE_LIQUIDITY` on AgentFactoryV7 (Virtuals map section 1).
- **Read budget.** At the default batch bounds (section 5.3) the full
  matrix takes about 160 s, more than the 60 s default sweep interval. The
  baseline PR must solve that within section 5.3's rules. It may lengthen
  this venue's intervals, within `maxSweepAgeSeconds`. It may spread the
  reads over several listed hosts. Or it may narrow the matrix to the roles
  each contract's source defines, with its reason. It never drops a pair
  that read true, a former holder or a role admin. Without the role reads,
  the Virtuals list is about 120 reads plus about 6 per swept token (an
  estimate from the table above; the baseline PR counts the real list).
- **What the poll cannot see** stays a coverage gap and a coverage line:
  a holder outside the candidate set, and a grant and revoke between two
  sweeps (K5 held router `ADMIN_ROLE` for 130 blocks). Closing it needs a
  pinned log source. That source is **open**. The Virtuals map used keyless
  Blockscout for logs, but the Virtuals review found Blockscout keyless
  behind a Cloudflare challenge (HTTP 403, 2026-12-09 20:16 UTC). The keyless
  RPCs the map tried refused wide `eth_getLogs`, allowing 10 to 100 blocks
  or none. The log-source report measured PublicNode Base logs to at least
  12M blocks back (its section A2), but the Virtuals map saw PublicNode's
  Base host ask for a personal token for archive requests. No Base log host
  is qualified under section 3.1 (log bounds, a canary, a terms record).
  Until one is, no log answer feeds a Virtuals status, and a `[]` never
  clears anything (section 3.1). No sign-up or paid plan is used for it
  (K8).

**Per-token items (Virtuals review RV-01).** Virtuals has no preview, so its
swept tokens are the tokens Bark shows. That set is bounded by
`maxSweptTokens` (section 5.3).

- **Which tokens get display reads.** Only a token whose per-token items
  were read in the last complete finalized sweep gets display reads, under
  the venue's status. Any other Virtuals token shows "Venue authority: not
  checked yet." (the `not-yet-checked` text of section 5.5) for that token.
- **Early-warning sweeps.** They read the per-token `owner()`, code hash
  and pair blacklist of each swept token, like any `pause` or `halt` item
  (section 4.3).
- **The owner must be a pinned admin.** A token's `owner()` must be one of
  the baseline's `tokenAdmins`. Today one sampled token has owner K2. Which
  admin other tokens have, and the factory's private `_tokenAdmin`, are
  unverified. The baseline PR pins `tokenAdmins` from a token sample and from
  `_tokenAdmin` read from the storage layout (the review proposes
  `res-virtuals-agent-token-admin`). Until it is pinned, `tokenAdmins` is
  null, and every Virtuals token is an `authority` pause for that token.
  That is fail-closed: an unknown token admin is never read as no admin.
- **The pair's blacklist state.** It is read directly at the sweep's block.
  It is a halt only for a graduated token. BondingV5 removes an LP
  blacklist entry at graduation (`BondingV5.sol:831`, Virtuals review
  RV-01). That suggests a blacklisted pair is the designed state before
  graduation and a sell block after it; the baseline PR confirms this from
  the verified source, or the pair state stays a coverage gap. Which direct read shows a Virtuals token as
  graduated is named by the baseline PR, as the `lifecycle` reads of section
  7.2. Until then, the pair state of every token is a coverage gap. A
  graduated token's page carries the coverage line, and no Virtuals token is
  reported as graduated.
- **Clearing.** A halt from the pair state clears only under the
  block-order rule of section 4.1. A failed read is `rpc-error` for that
  token at once, never "not halted".

**D1 for Virtuals, in practice.**

- **An upgrade alone gives an `upgrade` pause.** For example, K1 upgrades
  BondingV5 through its ProxyAdmin, or K2 swaps the token template. Display
  reads of every Virtuals token continue with the banner "upgraded at
  {time}, under review" and the source line (the "upgraded, source
  unverified" state, section 4.8).
- **An authority change gives an `authority` pause.** For example: an owner
  or ProxyAdmin owner changes; a role is granted or revoked among the pinned
  pairs; a role admin changes; a key gains code; a wiring getter or a
  privileged launcher changes. Display reads stop for the whole venue.
- **A release that also does any of those becomes an `authority` pause**
  (authority wins, section 4.8). The map and the review each found bundled
  releases. K1's `upgradeAndCall` can run any call in the same transaction,
  and the watcher sees only its results.
- **A per-token change** (owner, template, pair blacklist) applies to that
  token only (section 4.5).
- **Quotes.** There are no Virtuals quotes, so pausing quotes changes
  nothing that a user sees.

Every Virtuals re-baseline after an upgrade carries steps 1 to 5 of section
5.2. Step 2 is a selector diff with names from verified source where it
exists. Where there is no verified source (FFactoryV3 today), the names are
labelled "signature-database match, not verified source". The PR also updates
`implementationSources` (section 4.8).

Coverage gaps (each `unknown`, never a pass):

- **Role holders:** holders outside the candidate set, and short grants
  between sweeps, until a Base log source is qualified (VA-09; above).
- **The live FFactoryV3 implementation:** its source, its `setTaxParams`
  bounds and the rest of its logic. Its getters answer to the FFactoryV3 ABI,
  which proves nothing else (VA-07; the map proposes
  `res-virtuals-factory-impl-bytecode`).
- **Per-token facts:** the per-token admin of every token but GACHA,
  `_tokenAdmin`, the verified blacklist getter, and the Virtuals lifecycle
  read (Virtuals review RV-01, RV-02; above).
- **Venue-wide halts:** a venue-scope halt getter on BondingV5 or FRouterV3,
  if any; and what AgentFactoryV7 `paused()` blocks.
- **Unanalysed powers:** what `AgentNftV2.migrateVirtual` does to an
  existing lock (Virtuals review RV-04), and the power of
  `VALIDATOR_ADMIN_ROLE` (Virtuals review RV-05).
- **Lock use:** which graduated tokens use clones of the veToken template,
  and whether `removeLpLiquidity`, `drainUniV2Pool` or `drainPrivatePool`
  was ever called (VA-02, VA-03).
- **Off-chain facts:** the team-reserve lock (VA-05), and who holds K1 to K5.
- **Source registries:** Basescan verification dates for the Basescan-only
  implementations.

The read adapters spec's `EvmVenueId` has no Virtuals id. This spec proposes
`"virtuals"` as an open point for the implementing item, as it proposes
`"openfour"` (section 10). D3 of 9 Dec evening puts the Virtuals licence gap
in the legal pack. The watcher only calls getters and reads standard slots and
code hashes; it copies no Virtuals code.

## 9. Acceptance tests for the implementing item

Each test below is its own case in the implementing item. Chain data comes
from recorded fixtures of public read-only calls (with chain, block hash,
finality and observation time, 6 Dec #4), from a stub JSON-RPC server, from
`eth_call` state overrides, or from a local fork of public state. No test sends
a transaction to any public network.

1. **Simulated upgrade.** The first case uses a fixture venue whose baseline
   lists no P-8 Safe (its proxy is owned by a plain account). At block N the
   proxy's implementation slot holds the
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
   history) still return, each carrying the banner (D1 of 9 Dec evening). The
   same change on Four.meme's TM2, whose owner is a P-8 Safe, with the Safe's
   nonce unchanged: both `ItemChange`s have `pauseKind: "authority"`, the
   status is an `authority` pause and display reads are refused, because no
   Safe step explains the upgrade (section 4.8, rev-night-61 L1). A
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
   but `eth_getCode` at the implementation returns different bytes: pause. On
   the fixture venue without a P-8 Safe the kind is `upgrade`; on TM2 it is
   `authority`, because no `upgradeTo` step can explain new code at an
   unchanged address (section 4.8, rev-night-61 L1).
7. **Admin or beacon slot set; their controllers (rev-night-61 L6).** A zero
   admin or beacon slot becomes non-zero: pause, as `authority` in both
   cases. With a fixture baseline that pins a non-zero beacon slot, on a
   venue without a P-8 Safe: the beacon's `owner()` changes: `authority`
   pause; the beacon's own code hash changes: `authority` pause; the beacon
   slot now names another beacon with another owner: `authority` pause; only
   the beacon target changes, with the beacon and its owner unchanged:
   `upgrade` pause with the banner. With a fixture baseline that pins a
   non-zero admin slot: the admin contract's `owner()` or code hash changes:
   `authority` pause. A fixture baseline with a non-zero admin or beacon slot
   and no read that shows that contract's controller leaves the venue
   `unknown`, never `observed`.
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
    that shows the flag back at 0 does not clear the halt. Block order
    (section 4.1; the fix5 round-1 review): an early-warning sweep sees the
    flag set at block S, so `haltSeenAt` is S. A finalized sweep at a block
    before S reads 0: the halt stays, and the status still shows
    `venue-halted`. A finalized sweep at S or later reads 0, with every pause
    item matching: the halt clears. A later read that shows the flag again at
    block S2 moves it to S2, and a finalized read between S and S2 that
    returns 0 then clears nothing. The same three cases hold for a failed
    halt read's `rpc-error`, with the failed read's block in place of S. A
    Base fixture, where the finalized block trails the head by about 20
    minutes, shows no flip between halted and cleared from one sweep to the
    next.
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
    called. (g) Hash pinning (rev-night-61 L9): in a finalized and in an
    early-warning sweep, the recorded calls show one `eth_getBlockByNumber`
    that resolves the sweep's block, and then every watch read carries that
    block's hash; a quote-time sweep is given its block and every read
    carries that block's hash; none carries a bare tag. On BSC the
    early-warning sweep's one tag call is `latest`, on Base `safe`. An
    early-warning read that fails for its pinned block is not retried by
    number: the sweep resolves a new head and restarts. A quote-time read
    that fails at a block that is not final is not retried by number either:
    the quote is refused.
    (h) An on-chain aggregator (Multicall3) is called only when the baseline
    holds a code-hash watch item for its address (section 3.1; rev-night-61
    L3); with no such item, the recorded calls show no call to it.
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
    A graduating token keeps the Four.meme disclosure, with the
    `token-graduating` text of section 5.5 (test 33).
16. **Early warning.** A pause item mismatches in an early-warning sweep
    whose resolved head is block M (hash H): provisional pause at once, and
    the recorded `BlockRef` of the mismatch is M with hash H, the block the
    mismatching read was pinned to (rev-night-61 L9). (a) M is reorged out: once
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
    refused until test 24's check has classed every new step; nothing latches
    if every new step is classed `flag`. A halt that the status holds for a
    scope of the quoted token, seen at block S, while the quote's own block
    is before S and its fresh read shows no halt: the quote is refused
    (section 4.4; the fix5 round-1 review).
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
    `0x1956…cfe7`; the implementation slot of either changes: `authority`
    pause, because neither is in `plainUpgradeProxies` and so no upgrade-only
    step can explain it (section 4.8, rev-night-61 L1); its `owner()` or its
    `hasRole(OPERATOR, 0x5c2356f0…5e2a)` value
    changes: `authority` pause. (n) Safe-owned proxies and their Safe step
    (rev-night-61 L1), on TM2, a listed plain-upgrade proxy: its
    implementation slot changes while the owner Safe's nonce equals its
    cursor: `authority`. The slot changes to X in the block of a decoded
    upgrade-only step that passes X: `upgrade`. The step passes X but the
    sweep reads Y in the slot: `authority`. The slot changes in a block
    whose step is not classed yet (an early-warning sweep, block not final):
    shown as `authority`, display reads refused; when the block is final and
    the step is classed upgrade-only and passes the value read, the change
    becomes `upgrade` and display reads resume with the banner; when no such
    step is classed, it stays `authority`.
25. **Fee collectors.** A known collector's `_feeCollectors` value changes
    from true to false: pause. An unknown new collector is invisible to the
    sweep, and the status lists the "other fee collectors" coverage gap.
26. **Shared Safe and shared trade gate.** A change to the owner Safe's
    threshold, or a P-8 pause on it, pauses both Four.meme classic and
    OpenFour on BNB. The trade gate `0x0e562459…018f` (section 4.5, Safe
    transaction #168, SN1): (a) its implementation slot changes: both venues
    pause and latch as `authority`, with display reads refused: the gate is
    owned by a P-8 Safe and is not in `plainUpgradeProxies`, so no
    upgrade-only step can explain the change (section 4.8, rev-night-61 L1);
    (b) its `owner()` changes: both pause as
    `authority`; (c) OpenFour FeeRouter's trade-gate pointer changes (a
    fixture baseline that names its slot or getter): OpenFour pauses as
    `authority`; (d) with a fixture OpenFour baseline that names no slot or
    getter for that pointer, an `observed` OpenFour status lists the
    trade-gate pointer coverage gap. (e) OpenFour halts, read directly
    (section 8.2): with a fixture that names the published-interface getter
    for a token's `paused` state, a swept or quoted token that reads paused is
    `unavailable` (`venue-halted`) at once, and a failing read gives
    `rpc-error`, never a quote; a `TokenPaused` log, or its absence, changes
    nothing; with no getter named for the token's `paused` flag (the
    `cfg.paused` of the pre-trade checks, rev-night-61 L10), no OpenFour
    token gets an executable preview and an `observed` status lists the
    coverage gap. One token's `paused` flag never halts the venue or another
    token. (f) The gate's revert path on OpenFour (section 8.2; the fix5
    round-1 review): with a fixture OpenFour baseline that names no direct
    read of the gate's revert path as FeeRouter makes it, no OpenFour token
    gets an executable preview, and an `observed` status lists the coverage
    gap; with the read named, a revert gives `venue-halted` for the tokens
    in its scope and a failed read gives `rpc-error`, as in test 29 (o).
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
    pause and latch as `authority`; quotes and display reads are refused.
    The gate is owned by a P-8 Safe and is not in `plainUpgradeProxies`, so
    no upgrade-only step can explain the change (section 4.8, rev-night-61
    L1). (c) The gate's `owner()` changes: `authority`
    pause. (d) A decoded owner-Safe transaction whose only call targets the
    gate proxy, while every watched value still matches: pause as
    `authority`, not a flag. (e) The implementation slot of `0xbf7b46eb…37ef`
    or `0x09b44a63…ef13` changes: `authority` pause, for the same reason as
    (b). (f) The code hash of
    library B or of LP_LOCKER changes: `upgrade` pause (neither is a proxy,
    so the default kind of section 4.2 stands). (g) The TM2 launch fee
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
    returns false at a block at or after the block that showed the halt;
    then quotes proceed if every other gate allows them. Block order (the
    fix5 round-1 review): the halt is seen at block S by a quote or an
    early-warning read; a finalized read of `isHalted(9)` at a block before S
    returns false: the halt stays, and a quote for a token of creator id 9
    whose own block is before S is refused although its fresh read shows no
    halt; a finalized read at S or later that returns false clears it. A
    failing `isHalted` read, or one answered by a host that is not a checked
    host, gives `rpc-error` for every token of that creator id at once, in a
    sweep (not after `maxSweepAgeSeconds`) and at quote time, never a quote;
    the next successful direct read from a checked host in a finalized sweep,
    at a block at or after the failed read's block, decides. A quote whose
    check carries no halt read for the token's
    creator id at the quote's block (for example only a sweep's result) is
    refused, and so is the check before signing when `isHalted` turns true
    after the quote. A token whose creator id is not pinned, or cannot be
    derived at the read's block, gets no quote.
    (j) AddressSet `size()` becomes 0:
    `venue-halted`, not latched, and back to non-zero with every pause item
    matching: `observed`; AddressSet `owner()` changes: `authority` pause;
    `size()` goes from 14 to 13: `observed` with a flag. (k) The
    implementation slot of `0xee561740…38ed` changes: `authority` pause, as
    in (b); its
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
    a finalized sweep's direct read at a block at or after the block that
    showed HALT shows it, the quote proceeds if every
    other gate allows it, while a finalized read at an earlier block that
    shows TRADING changes nothing; a HALT seen only by the re-read before
    signing
    refuses too; a token with an open preview is swept, and a HALT that an
    early-warning sweep sees refuses it at once with no quote, while a
    failing status read in a sweep gives `rpc-error` for that token at once;
    ADDING_LIQUIDITY or COMPLETED gives no curve quote and is reported as a
    lifecycle state, not as a halt (`tokenStatus`, section 7.5; test 33);
    any other value gives
    no curve quote; a failing status
    read gives `rpc-error`, never a quote. With a fixture baseline that names
    no getter or slot, no TM2 curve token gets an executable preview and an
    `observed` status lists the coverage gap; every TM1 curve token gets no
    executable preview either. (n) TM1 fees (G6, RV4; the fix4b round-1
    review): TM1 slot `0x163` goes
    from 100 to 200: the status stays `observed` with a flag, the fee
    disclosure is re-rendered, and a TM1 token's quote uses the rate read at
    the quote's block, not the swept value. The same holds for the minimum
    trade fee (TM1 slot `0x164`, or `getTokenInfo(token).minTradingFee`, as
    the fixture baseline names): a change is a flag and a re-rendered
    disclosure, and the quote uses the value read at its own block. A failed
    read of the rate or of the minimum at the quote's block gives an
    "unknown" fee, never 0, and no executable preview. The launch fee (TM1
    slot `0x162`) changes: `observed` with a flag and a re-rendered
    disclosure, and no quote-time read of it is made (asserted on the
    recorded calls). No case changes a fee value Bark charges.
    (o) Trade gate revert path (the fix5 round-1 review), with a fixture
    baseline that pins the gate read and two ERC20 quote assets, Q1 and Q2.
    The recorded read is an `eth_call` of `9c7de05e(Q1)` on the gate with
    `from` set to TM2, at the read's block. It answers true or false: no
    halt, and a change of the answer is only a flag. It reverts for Q1 at
    quote time: the quote is refused, and every curve token quoted in Q1 is
    `unavailable` (`venue-halted`) at once, including one with an open
    preview; tokens quoted in Q2 and BNB-quoted tokens proceed; nothing
    latches. The same revert seen first by an early-warning or a finalized
    sweep has the same effect with no quote at all. A failed read, a host
    that is not a checked host, or an error that is not clearly an execution
    revert gives `rpc-error` for the tokens of that quote asset, never a
    quote. Both clear only through a finalized sweep's successful read at a
    block at or after the block that showed them. A token quoted in an ERC20
    that the baseline does not pin gets no quote. No `9c7de05e` read is made
    for a BNB-quoted token. With a fixture baseline that pins no gate read,
    no ERC20-quoted curve token gets an executable preview and an `observed`
    status lists the coverage gap.
    (p) Gate vault slots and WHITE_LIST contents (rev-night-61 L4; bytecode
    review 2 N3, N6, F-z): the gate's `treasury` (slot `0x192`) or
    `zapRouter` (slot `0x191`) changes, the gate's answer for a pinned quote
    asset flips, or WHITE_LIST's `size()` goes from 9 to 10: `observed` with
    a flag each time. An `observed` status lists the coverage gaps for the
    other whitelist-map entries and for WHITE_LIST's entries.
    (q) Fee-recipient Safe (rev-night-61 L7): a module is enabled on it, or
    its guard slot changes: `authority` pause, display reads refused. Its
    threshold or owner set changes with a decoded Safe step on the Safe
    itself: `authority` pause through P-8.
    (r) Operator set (L5; D1 of 9 Dec evening): `hasRole(ROLE_OPERATOR,
    0x5c2356f07a88580827a23e88433f857bdfaf5e2a)` turns false on TM1, or on
    TM2: `authority` pause, display reads refused. The former holder pinned
    in the fixture baseline reads true again on either manager: `authority`
    pause. The role admin of `ROLE_OPERATOR` changes: `authority` pause. The
    trade gate's `hasRole(OPERATOR, 0x5c2356f0…5e2a)` turns false:
    `authority` pause on Four.meme and on OpenFour, which shares the gate
    (test 26). A
    decoded owner-Safe step whose only call grants `ROLE_OPERATOR` on TM2 to
    a new account, with every pinned `hasRole` value unchanged: `authority`
    pause through P-8. An `observed` status always lists the "other holders
    of `ROLE_OPERATOR`" coverage gap, and no log answer, empty or not,
    removes it.
30. **Pause kinds (D1 of 9 Dec evening).** For each default of section 4.8,
    one case asserts the kind. On a fixture venue without a P-8 Safe:
    implementation slot, beacon target and code hash give `upgrade` (the
    beacon cases are in test 7). On every venue: admin slot, a beacon slot
    that goes from
    zero to non-zero, a beacon's owner or own code hash, a proxy admin
    contract's owner or code hash, `owner()`, each owner-Safe item, modules
    and guard of another P-8 Safe,
    a role admin, a known role holder, a known fee collector, a wiring getter,
    an initializer slot, a P-8 pause that is not a fully decoded upgrade-only
    step, and an unmatched token template give `authority`; a fully decoded
    upgrade-only P-8 step gives `upgrade` (test 24 (g)). On a proxy owned by a
    P-8 Safe, an upgrade-surface change gives `upgrade` only with such a step
    that explains it, and `authority` otherwise (test 24 (n)). An `upgrade`
    and an
    `authority` change in one sweep give
    `authority`. An `upgrade` pause followed by an `authority` change at a
    later block becomes `authority` and stays so until a new baseline merges
    and a complete matching sweep runs. The banner's `{time}` is the timestamp
    of the earliest upgrade `firstSeen` block, not the local clock. A baseline
    that gives `upgrade` to any item outside the upgrade surfaces of
    section 4.8 (implementation or beacon slot, beacon target, code hash) is
    refused by the loader.
31. **Empty log answers (L1; `reports/2026-12-09/res-evm-free-log-sources.md`
    sections A1, A2, C and D).** A stub log host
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
    Result-size bound (section 3.1; F6 and F7 of
    `reports/2026-12-15/res-evm-data-followups.md`), with a fixture
    `maxResultLogs` of 10,000 and a fixture `maxResponseBytes`:
    (f) A reply with exactly 10,000 entries is `unavailable` for its range,
        never complete. The recorded calls then show two queries to the same
        host whose ranges cover the first range exactly once. When both
        come back under both bounds, their union is used. A reply with 9,999
        entries is used as complete, and nothing is re-paged.
    (g) A stub host that cuts every reply at 10,000 entries with no error
        (the dRPC free-tier shape, F6): no range whose true count is
        10,000 or more is ever read as complete, at any split depth.
    (h) A reply body that reaches `maxResponseBytes`: the stub records that
        the watcher stopped reading at the bound, nothing of it is parsed,
        and the range is `unavailable` and re-paged. A body one byte under
        the bound is parsed.
    (i) A one-block range still at or over a bound: that block is
        `unavailable` on that host. For P-8, the step is undecodable and
        pauses as `authority`. A sweep whose re-paging cannot finish inside
        the state window is incomplete, and it is never `observed`.
    (j) A canary reply at or over a bound does not pass: every `[]` from
        that host in that sweep is `unavailable`.
    (k) An error reply such as `-32602 Block range limit exceeded` is a
        failed read, never `[]`, and never a reason to send a wider range.
    (l) The loader refuses a log host whose `maxResultLogs` or
        `maxResponseBytes` is missing or zero, or above the matching
        `documentedCaps` value where that is non-null (for example
        `maxResultLogs` of 200,001 with an Ankr-style documented 200,000).
        A null `documentedCaps` value is accepted, and the bound then rests
        on measurement alone.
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
    changes nothing. (f) Held halts and graduating tokens (section 5.4): the
    watcher restarts while it holds a creator-id halt seen at block S and a
    graduating token; after the restart both are still held, and each still
    ends only through a finalized sweep's read at S or later.
33. **Graduating state (L7; `reports/2026-12-09/res-evm-free-log-sources.md`
    sections C and D).** A fixture Four.meme baseline names the status read,
    the `liquidityAdded` read and the pair factory (`lifecycle`,
    section 7.2), and, except in the first part of case (n), the funded-pool
    read. Chain data is a recorded graduation, or a stub with the
    same shape: `TradeStop` at block T, `LiquidityAdded` in another
    transaction at block A, 11 to 13 blocks later. (a) At a quote whose
    block is between T and A, the status reads ADDING_LIQUIDITY: no curve
    quote; the token is `unavailable` (`token-graduating`) with the exact
    text of section 5.5; no quote, routing or executable preview through any
    pair; other tokens proceed; display reads of the token continue with the
    status; nothing latches. (b) `liquidityAdded` is true and `getPair`
    returns the zero address, or the `getPair` read fails: still
    `graduating`, never "no pair", never routed. (c) In a finalized sweep
    at a block at or after the block that showed `graduating`,
    `liquidityAdded` is true, the status is COMPLETED, `getPair` is non-zero
    and the funded-pool read names that pair: `graduated`;
    the curve path is closed and `graduatedPair` names the pair; with
    PancakeSwap v2 at `unknown` (`no-baseline`) the pair gives no quote
    either. The same reads at a block that is not final: `graduating`. The
    same reads in a quote-time check, even at a final block, for a token the
    status holds as `graduating`: still `graduating`, until a finalized
    sweep shows it; for a token the status does not hold, a quote-time check
    at a final block reports `graduated`.
    (d) `getPair` is non-zero while `liquidityAdded` is false and the status
    is TRADING: `curve`; the pair's existence alone moves nothing.
    (e) The reads disagree (status TRADING, `liquidityAdded` true):
    `graduating`. (f) Logs: with no log host configured, cases (a) to (c)
    give the same results, and the recorded calls hold no `eth_getLogs`; a
    stub log host that delivers `LiquidityAdded` while the direct reads
    still show `graduating` routes nothing; a `[]` for both events changes
    no state. (g) Block order: an early-warning read shows `graduating` at
    block S; a finalized read at a block before S shows `curve`: the token
    stays `graduating`; a finalized read at S or later shows `curve` (block
    S was reorged out): the token returns to `curve`. An early-warning or
    quote-time read never ends `graduating`. (h) A failed `liquidityAdded`
    or status read: a `graduating` token stays so; any other token is
    `unavailable` (`rpc-error`) for that check; neither is `curve` or
    `graduated`. (i) No timer: a token that stays between the two states for
    any length of time stays `graduating`. (j) A graduating token is in the
    swept set; with the set full, a token that cannot join it stays
    `token-graduating` and no lifecycle read is dropped. (k) With a fixture
    baseline whose `lifecycle.status` is null, `graduated` needs
    `liquidityAdded`, `getPair` and the funded-pool read only, and no TM2
    curve token gets an executable preview. (l) Aggregators: the watcher
    module imports no
    aggregator client and calls no aggregator host (asserted on the recorded
    calls and a forbidden-host list); a research fixture in which an
    aggregator lists no curve pool for the token, returns an empty pool list
    or fails changes no state and is never rendered as "no token". (m) While
    Four.meme is paused, with either kind, reads that would show `graduated`
    hand no token to the pair (section 4.5); a token that was `graduated`
    before the pause stays on the pair's path. (n) Funded pool: with a
    fixture baseline that names no funded-pool read, the reads of case (c)
    give `graduating`, and an `observed` status lists the coverage gap. With
    the read named: `liquidityAdded` is true, the status is COMPLETED and a
    non-zero v2 pair exists, but the funded-pool read names another pool
    (the graduation funded a v3 pool, and a third party created the v2
    pair), or fails: `graduating`, never routed to that pair. (o) A held
    state at quote time: the status holds the token as `graduating`, seen at
    block S; a quote whose own block is before S reads `liquidityAdded`
    false and status TRADING: the check reports `graduating` and the quote
    is refused. (p) Failed reads: a status value outside 0 to 3 is treated
    as a failed status read, as in case (h); a failed `getPair` read with
    `liquidityAdded` true is `graduating`, as in case (b).
34. **Host terms (K8, M9, B9; rev-night-61 L5).** A fixture baseline whose
    bounds list one `research-only` host: the watcher can sweep internally
    and records every host it called, but `status` for any user-facing
    surface is `unknown` (`no-baseline`), and no quote or preview gate opens
    from it. With every host `legal-confirmed`, each with a non-empty
    record, the same sweeps give `observed`. A host entry with no `terms`
    record, or a `legal-confirmed` one with an empty record, is refused by
    the loader.
35. **The user's own records during a pause (rev-night-61 L8).** With
    Four.meme in an `authority` pause: venue display reads return
    `unavailable` (`venue-paused`), while the user's own balance of a
    Four.meme token, the status of the user's own earlier transaction and
    the recovery, support and evidence surfaces still return, each labelled
    with the pause; the balance carries no price or value from the paused
    venue.
36. **Virtuals (section 8.4; Money 4 (A) of 10 Dec).** A fixture Virtuals
    baseline on `eip155:8453` with the section 8.4 items, a pinned test
    disclosure and `tokenAdmins` set. In this fixture its hosts are
    `legal-confirmed`, so a status is produced.
    (a) The BondingV5 implementation slot and its code hash change at a
        finalized block. The result is an `upgrade` pause of the whole
        venue. Display reads of every Virtuals token return, each with
        `displayBanner` exactly "upgraded at {time}, under review" and
        `displaySourceLine` exactly "The source of the new contract code is
        not checked yet.". The status is never `observed` until a baseline
        PR merges and a matching sweep runs (sections 4.5, 4.8).
    (b) The FRouterV3 implementation changes at block N, and BondingV5
        `owner()` changes at block N+1. One pause results, of kind
        `authority`, with display reads refused. The later change joins the
        open pause and turns it into `authority`; it does not start a new
        pause (section 4.5, "authority wins").
    (c) Any of these, alone, gives an `authority` pause with display reads
        refused: a ProxyAdmin `owner()` change; a pinned `hasRole` pair
        turning false, or a pinned-false former holder turning true; a
        `getRoleAdmin` change; K2's code becoming `0xef0100…`; a migrator
        `owner()` change.
    (d) A swept token that the lifecycle read shows graduated, whose pair
        reads blacklisted: that token is `venue-halted`, other tokens and
        the venue stay `observed`. The halt clears only under the
        block-order rule of section 4.1. A failed read gives `rpc-error`
        for that token at once. The same pair state on a curve token is
        recorded, not a halt.
    (e) A token whose `owner()` is not in `tokenAdmins`, or whose `owner()`
        reverts, is `venue-program-changed` with kind `authority` for that
        token only. With `tokenAdmins` null, every swept token is. A token
        outside the swept set shows "Venue authority: not checked yet.".
    (f) A changed `buyTax`, `taxVault` or `maturityDuration` is a flag and
        re-renders the disclosure; an unreadable tax rate is "unknown",
        never 0.
    (g) `checkAtQuote` for a Virtuals token returns `quoteAllowed: false`
        whatever the status, and the read adapter offers no Virtuals quote,
        routing or preview.
    (h) A Virtuals baseline with no pinned authority line is refused by the
        loader, and the venue stays `unknown` (`no-baseline`). The loader
        also refuses a Virtuals baseline whose `timingLine` is false.
    (i) An empty log answer from any host never clears a Virtuals pause or
        a role mismatch (section 3.1).
37. **Aerodrome holder Safe and Clanker tax policy (sections 6.3, 8.3a,
    8.3b; AF-1, CK-2).** A fixture Aerodrome baseline built from the
    section 8.3a values, and a fixture Clanker v5 baseline whose
    `taxPolicy()` and `configVersion()` are the section 8.3b values.
    (a) Each of these, alone, gives an `authority` pause with display reads
        refused, and the pause latches: `getModulesPaginated(0x1, 100)`
        returns one module; the guard slot reads non-zero; the threshold
        reads 4 (a higher threshold pauses too, section 4.1); one owner is
        replaced; the singleton slot changes. After the module or guard
        change is undone at a later block, the venue still stays paused.
    (b) A `getModulesPaginated` answer whose `next` is not `0x1` on this
        v1.3.0 Safe is a mismatch and makes the sweep incomplete (section
        3.2), never an empty list.
    (c) For each of the 11 role getters of section 8.3a, a value other
        than the Safe gives an `authority` pause; so does a revert of one of
        them. A role getter that returns the Safe's address with different
        letter case matches.
    (d) A changed `swapFeeModule()` or `unstakedFeeModule()` pointer on any
        one generation gives an `authority` pause; a changed code hash at an
        unchanged module address gives an `upgrade` pause, with display reads
        continuing under the banner.
    (e) v2 `isPaused()` true halts the v2 pools only (`venue-halted`), and
        the Slipstream pools stay `observed`. A failed `isPaused()` read gives
        `rpc-error` for the v2 pools at once; it never means "not halted".
        The loader builds Aerodrome Slipstream and Aerodrome v2 as two
        venues (section 8.3a), and each case in (a) pauses both of them. A
        changed role getter of the v2 factory pauses Aerodrome v2 only, and
        the Slipstream venue stays `observed`.
    (f) The loader refuses an Aerodrome baseline whose `timingLine` is
        false, for the Slipstream line and for the v2 line, since both
        contain "with no delay" (section 6.1).
    (g) Clanker: `configVersion()` moves from 32 to 33 while `taxPolicy()`
        returns every field unchanged. No flag is shown, the status stays
        `observed`, and the sweep records the new value 33 for use by the
        next baseline PR.
    (h) Clanker: one `taxPolicy()` field changes (for example
        `maximumSellTaxRate` from 10,000,000 to 12,000,000) while
        `configVersion()` stays 32. The change is flagged and re-disclosed.
        The same holds when only `protocolFeeRecipient` changes and no
        `TaxPolicyUpdated` event is seen.
    (i) Clanker: a `TaxPolicyUpdated` event arrives while the next
        finalized read shows identical content: a resweep runs and no flag
        is shown. An empty log answer never stands in for a content read.
    (j) Clanker: a reverting or short `taxPolicy()` answer makes the sweep
        incomplete (section 5.4) and is never reported as "unchanged".
38. **TaxToken9 tokens (section 8.1; GoPlus tax and conduct report C2 and
    C3, findings of the GoPlus report).** A fixture Four.meme baseline names every lifecycle read, including
    the funded-pool read, and the three assertion reads. It pins one
    clone template hash in both `tokenCodeTemplates` and
    `taxTokenTemplates`. Chain data is a stub graduation as in test 33 (c).
    (a) At the finalized block that reports `graduated`, `owner()` is zero,
        `_mode()` is 0 and `migratedPools(pair)` is true: the token is
        handed to its pair, and no halt is set. The recorded calls show the
        three reads at that block, with the pair from the same read.
    (b) Each of these, alone, at that block halts that token
        (`venue-halted`, scope token): `owner()` is TM2; `_mode()` is 1;
        `migratedPools(pair)` is false; one getter reverts; one answer is
        two words long. Quotes, routing and previews of that token are
        refused, its display reads continue, nothing latches, and the venue
        and other tokens stay `observed`. A quote-time check at a final
        block sets the same halt.
    (c) Held: after (b), a finalized sweep at a later block reads the
        expected values, yet the token stays halted (`clears`
        is `"baseline-pr"`). A fixture baseline whose `reviewedTokenStates`
        records that token with the values read in (b) clears it. A later read
        that differs from those recorded values halts the token again.
    (d) A failed assertion read, or one from a host that is not a checked
        host: `rpc-error` for that token in that check. The token is not
        handed to the pair, and no halt is held.
    (e) A token whose code matches a template outside `taxTokenTemplates`
        gets no assertion reads, and the recorded calls show none. A clone of
        another target matches no template, so that token
        is `venue-program-changed`. A token whose address ends in `…ffff`, but whose code matches
        no tax template, is never handled as a tax token here.
    (f) The template implementation's code hash changes: a `pause` of kind
        `upgrade`.
    (g) Restart with the saved state lost: the next quote-time check at a
        final block that reports the token `graduated` reads the assertion
        and holds the halt again.
    (h) A curve tax token whose `_mode()` reads 1 renders no user-facing
        text about restricted or paused transfers.
    (i) With the funded-pool read unnamed, no tax token is reported
        `graduated`, and the recorded calls hold no assertion read.
    (j) The loader refuses a baseline with a `taxTokenTemplates` entry
        missing from `tokenCodeTemplates`, and one whose `taxTokenTemplates`
        is non-empty while `lifecycle.graduationAssertion` is null.
39. **ZapRouter (sections 4.5, 4.6, 8.1 and 8.2; F1 of
    `reports/2026-12-17/res-fourmeme-owner-safe-173-174.md`; F2 and F3 of
    `reports/2026-12-15/res-evm-data-followups.md`).** Fixture Four.meme
    classic and OpenFour baselines share the owner Safe. Each lists the
    zapRouter proxy's items: OpenFour as `pause` (authority) with Core's
    `zapRouter()`, Four.meme classic as `flag`.
    (a) The 12 Dec upgrade alone: one decoded owner-Safe step whose only
        call is `upgradeTo` (`0x3659cfe6`) on the zapRouter, sent directly
        or as the only inner call of the pinned `MultiSendCallOnly`. The
        implementation slot moves to the new address in that block, while
        the gate's slot `0x191` and Core's `zapRouter()` are unchanged.
        OpenFour pauses and latches as `authority`, never `upgrade`, with
        display reads refused. Four.meme classic pauses with the same kind
        through the shared Safe. The step is never a `flag`.
    (b) The same step and chain data with fixture baselines that lack the
        zapRouter items: the step is decoded with no watched target and is
        a `flag` (the owner-Safe steps report, section 3). The test asserts
        both results, so it fails if the zapRouter items are dropped.
    (c) The zapRouter's implementation slot changes while the owner Safe's
        nonce equals its cursor: OpenFour gets an `authority` pause, and
        Four.meme classic stays `observed` with a flag.
    (d) Each of these, alone: its admin or its beacon slot leaves zero, its
        `owner()` changes, or its implementation's code hash changes at an
        unchanged address. Each gives OpenFour an `authority` pause and
        Four.meme classic a flag.
    (e) Core's `zapRouter()` returns another address while the gate's slot
        `0x191` keeps the old one: OpenFour gets an `authority` pause;
        Four.meme classic stays `observed` with no flag.
    (f) The gate's slot `0x191` changes while the owner Safe's nonce equals
        its cursor: Four.meme classic stays `observed` with a flag, as in
        test 29 (p). The gate pointer's N3 rating is unchanged.
    (g) The loader refuses a fixture baseline that lists the zapRouter proxy
        in `plainUpgradeProxies`, as it does for any OpenFour proxy (test
        24 (l)). It also refuses one that gives any zapRouter item on
        OpenFour a class other than `pause`.
    (h) In one sweep of either venue, the recorded calls to the zapRouter
        are exactly its items' reads: three slot reads, two `eth_getCode`
        reads for the code-hash items, and `owner()`. Each `eth_getCode`
        record holds only the keccak256 hash (rev-night-61 M3).

## 10. Dependencies and open points

| Item | Needed for | Status |
| --- | --- | --- |
| Read adapters spec (merged as PR #60, `c61a1bd0`) | Shared types, `checkPins`, `venue-paused` reason | Merged (the fix4b round-1 review). |
| Extensions to the read adapters spec's types (section 7.0) | The head tag that resolves a sweep's block, the hash-only block of a watch read and the by-number retry; `WatchCallRecord` for storage and code reads; an `"openfour"` `EvmVenueId` (section 8.2) | For the implementing item. |
| The read adapters spec's section 3.3 and the pause kinds | D1 of 9 Dec evening (section 4.8): after an implementation-slot or code-hash drift alone, display reads continue with the banner; after an authority change they stop | Closed in the merged read adapters spec: its section 3.3 gives each pin drift an `upgrade` or `authority` kind. One difference is left for the implementing item: its `checkPins` classes every implementation-slot or code drift as `upgrade`, while section 4.8 here classes such a drift on a Safe-owned proxy as `authority` unless an upgrade-only Safe step explains it (rev-night-61 L1). The stricter kind holds (section 2.1). The read adapters spec is not changed by this item. |
| Pause kind of Four.meme's and OpenFour's Safe-executed upgrades (sections 4.6, 4.8) | Display reads continuing after an upgrade, as D1 of 9 Dec evening and the 9 Dec night settled row require | Settled by D1; not an owner question. A fully decoded upgrade-only Safe step is an `upgrade` pause (section 4.6). Every other owner-Safe step that pauses is `authority`, the fail-closed consequence of D1's own "roles" clause. So until the P-8 decode source below is qualified, display reads stop on every owner-Safe transaction (about every 3 days, probe review X4), and after that on every upgrade bundled with other calls (SN3). OpenFour's upgrades are always `authority`, because its proxies are never in `plainUpgradeProxies` (rev-night-61 M3). Depends on the decode source and on the first baseline PR's `plainUpgradeProxies`. |
| Q-R2 (bytecode review section 5) with Q-RV1 (probe review 2 section 4), one question: whether D2 should name the single keys that can block buys and sells. The deployer EOA `0xe096774f…f603` (OPERATOR on the halt registry) can halt every token of a creator id; the EOA `0x5c2356f0…5e2a` (OPERATOR on TM1, TM2 and the trade gate) can suspend one token and change TM1's fees | The Four.meme and OpenFour authority line (sections 6.2, 6.2b); the C1 trading gate (section 5.2) | **Answered by Money 3 (A) of 10 Dec**, Charlie's answer on its own (9 Dec 21:04 rule). This closes Q-RV1 and the disclosure part of Q-R2. The authority line is the Money 3 (A) text, which states plainly that a single venue key can also stop buys and sells (section 6.2); the operator line ("Venue operators can halt trading in this token…") keeps carrying both single keys. The C1 trading gate stays closed until all of these hold: the CRITICAL review; this watcher live with direct halt reads (section 4.1); the P8 net-receipt preview; a halt check at every quote (section 4.4); the TM2 and TM1 per-token status reads named (section 8.1); and the outside audit before real funds (7 Dec 16:44 #2). The watcher still pauses on any change of those keys' roles on the halt registry, TM1, TM2 and the trade gate (section 8.1). |
| Q-RV2 (probe review 2 section 4): whether two Opus reviews satisfy C1's "fresh Opus plus Fable" | The probe's CRITICAL review gate (section 5.2) | Answered by R7 of 9 Dec 23:26: the rev-fable rows run on Opus 5.5 high and count. Both second reviews ran under it. |
| Two CRITICAL reviews of the Four.meme probe (`rev-fourmeme-authority-probe`, `rev-fable-fourmeme-authority-probe`) | The first Four.meme baseline (P8, section 5.2) | Both done 2026-12-09. First review: blocking 0; W1 to W6 and R3 folded into this spec (R3 as the batch bounds and state window of sections 3.1 and 5.3; W6 as the role-admin pin and the per-token status read of section 8.1). Second review (probe review 2; on Opus, counts under R7 of 9 Dec 23:26): blocking 2. Its RV1 was owner question Q-RV1, answered with Q-R2 by Money 3 (A) of 10 Dec (above). Its RV2 gaps G1 to G6 are folded: G1 in section 4.6 (P-8, and why no balance item is added); G2 in sections 4.5, 8.1 and 8.2 (trade gate); G3 in section 8.1 (`hasRole` of each known holder on TM1, TM2 and the gate; the role-event tail stays a coverage gap until a log source is qualified); G4 in section 8.1 (per-token status read directly at quote time, before signing and in sweeps) and test 29 (m); G5 in section 8.1 (dependency proxies, libraries, lockers); G6 in section 8.1 (TM1 fee rows and the TM1 quote-time fee read) and test 29 (n). The appendix lists RV1 to RV6 and G1 to G8. |
| `res-fourmeme-impl-bytecode` and its two CRITICAL reviews (`rev-fourmeme-impl-bytecode`, `rev-fable-fourmeme-impl-bytecode`) | Confirming the upgrade guard, `withdrawEth` and role-granting paths (FM3); the trade gate and TM2's dependencies | Report done 2026-12-09 (bytecode reading, not source verification). First CRITICAL review done 2026-12-09 (`rev-fourmeme-impl-bytecode`; blocking for C1: R1). Its R1 to R5 are folded into sections 6.2 and 8.1 and test 29 (halt registry, BC2 scope corrected to ERC20-quoted tokens, AddressSet, `0xee561740…38ed`, `0xd8762720…b130`, library D, the deployer EOA's roles), and its owner question Q-R2 is answered by Money 3 (A) of 10 Dec (above). Second review (bytecode review 2) done 2026-12-09, on Opus, counts under R7 of 9 Dec 23:26. Its one finding blocking for C1, N1, is the bytecode review's R1, already folded. Folded too: N2 (the same as R2), N4 (`halt` emits no event, which is why the halt state is read directly in every sweep and at every quote, sections 4.1 and 8.1), N5 (the same as R3) and N7 (library D, section 8.1); N8 is file-only. Addressed by queue item `spec-evm-authority-watch-r2` (rev-night-61 L4, section 10.1): N3, the trade-gate contract is also a fee vault: its code, owner and proxy slots were already pause items, and now its `treasury` (slot `0x192`), its `zapRouter` (slot `0x191`) and its whitelist answer for each pinned quote asset (map at slot `0x194`) are flag items (section 8.1, test 29 (p)); the map's other entries cannot be enumerated and stay a listed coverage gap. N6, WHITE_LIST in the sell path `930cc050`: its owner and code hash were already pause items, and its `size()` is now a flag item; its entries, and what the list lets an address do, stay a listed coverage gap, because naming them needs a bytecode reading (the review proposes `res-fourmeme-whitelist-sell`), not a spec change. The review's "never route through `930cc050`" rule is for the later trade path: this watcher routes nothing, so section 8.1 records the rule for that item and makes no watch item of it. F-z: WHITE_LIST's owner is a pause item, stricter than F-z's flag; the deployer EOA's roles on `0x09b44a63…ef13` are pause items; the gate's `treasury`, `zapRouter` and whitelist answers and WHITE_LIST's `size()` are the flags above. The part of the bytecode review's R4 that the appendix used to call addressed is now a listed coverage gap too: the per-token contracts in TM2's mapping at slot `0x16f` (section 8.1). The report confirms the owner-only upgrade and `withdrawEth` paths this spec's P-1 and P-8 assume, and adds the trade gate (BC2) and the Safe-owned dependency proxies, fixed libraries and lockers (BC3), now in section 8.1 as BC-P8, BC-P9, BC-P10 and BC-Fx, plus its "read right after pinning" rule (section 3.1). Its proposed follow-up `res-fourmeme-gate-and-deps` (reading the gate and dependency implementations) and the review's `res-fourmeme-halt-and-roles` (other role holders, `creatorId`) are not part of this spec. |
| `res-evm-free-log-sources` (P9; `reports/2026-12-09/res-evm-free-log-sources.md`) | Upgrade, ownership and role history; non-enumerable role holders (FM4); the P-8 decode source (section 4.6); the graduating state (section 8.1) | Report done 2026-12-09. Four of its findings are applied here, each cited with its report section where it is applied: L1 (sections A1, A2, C and D: empty answers outside a host's window) in sections 3.1 and 5.3, the `LogBounds` of section 7.2 and test 31; L2 (sections B and D: about two upgrades a month need a bounded re-baseline) in sections 4.7 and 5.2 (steps 1 to 5), section 7.2 and test 18; L5 (sections B and D: operator `0x5c2356f07a88580827a23e88433f857bdfaf5e2a`) in sections 6.2 and 8.1 ("Operator set") and test 29 (r); L7 (sections C and D: graduation is two events in two transactions) in sections 2.1, 4.5, 5.3, 5.5, 7.2, 7.4, 7.5 and 8.1 ("Graduating state") and test 33. Its L4 (the archive data came from hosts whose terms are unverified) is one reason the host terms rule of section 3.1 holds every host at `research-only` until legal confirms it (B9). Its L3 (no free keyless BSC endpoint serves full-history logs at a usable range; live tailing and an own event store instead) and L6 (public limits are unstable; a pool of endpoints with health checks) belong to the read-layer item the report proposes; here they change nothing beyond the measured bounds, the canary and the checked hosts of section 3.1. Its L8 to L12 add no rule here. A log source is not yet qualified for the watcher, so the history items stay coverage gaps, every Safe nonce step pauses, and a tail of role events stays out of scope (section 2). |
| P-8 decode source (Safe `SafeMultiSigTransaction` logs; the Safe Transaction Service only as a supplement) | Section 4.6 | Pending qualification; no host added to the URL allowlist by this spec. A log host also needs measured log bounds and a canary, and a terms record (section 3.1). The Safe Transaction Service can never decode a step on its own: at most it supplements the logs (section 4.6; the fix4b round-1 review). |
| TM2 per-token status getter or slot; TM1 per-token status read; how TM2 derives a token's creator id, and the creator ids in use; the lifecycle reads of the graduating state, the funded-pool read among them; the trade gate's revert read and the ERC20 quote assets in use (section 8.1) | Any executable preview for a Four.meme curve token; the direct creator-id halt reads; the hand-over of a graduated token to its pair; any executable preview for an ERC20-quoted curve token | Unverified. The first baseline PR names TM2's getter or slot, from the pinned bytecode or by a state-override simulation, or lists it as a coverage gap; until it is named, no TM2 curve token gets an executable preview. TM1's per-token setter `a34aa3d2` is unread; no TM1 curve token gets an executable preview until a TM1 status read is named. The first baseline PR also names the creator-id derivation (library B, bytecode review 2 N1) and pins the ids in use; a token whose creator id cannot be derived or is not pinned gets no quote. For the graduating state (L7), no report shows which direct read turns at `TradeStop`, that `liquidityAdded` turns in the transaction that emits `LiquidityAdded`, or which read shows the pool a graduation funded: the first baseline PR shows all three and names the reads in the baseline's `lifecycle` record, or lists the gaps; with the first gap listed no TM2 curve token gets an executable preview, and with the funded-pool gap listed no token is reported graduated. For the trade gate (the fix5 round-1 review), the first baseline PR pins the `9c7de05e(quote)` read with `from` set to TM2 and the ERC20 quote assets in use; until then no ERC20-quoted curve token gets an executable preview. |
| TaxToken9 per-token reads (section 8.1, "TaxToken9 tokens"; `reports/2026-12-15/res-evm-goplus-tax-conduct.md` C2 and C3) | The graduation assertion; handing a graduated tax token to its pair | For the first baseline PR. It pins the clone template in `tokenCodeTemplates` and in `taxTokenTemplates`, and it pins the target's code hash. It re-derives the three getters from the pinned template bytecode. It confirms the expected `_mode()` and `migratedPools(pair)` values on a recorded graduation, because the report did not read them on a graduated token; if they differ, every graduated tax token halts until a reviewed change of section 8.1. What `postMigrate` does, what `_mode` 1 restricts, and whether a claim blacklist exists stay unverified and listed as coverage gaps. |
| Full addresses of the SN5 proxies `0x7043…3a17` and `0x1956…cfe7` (section 8.1) | Their watch items | The Safe history gives only short forms. The first baseline PR reads them read-only from Safe transactions #80, #128 and #169; never completed by guessing. |
| OpenFour authority probe (upgrade and withdraw simulations; Tools and vault addresses; through code hashes, the published interfaces and simulation only, rev-night-61 M3) | The OpenFour baseline and disclosure (sections 6.2b, 8.2) | Not queued. The zapRouter's address, slots, code hashes and owner are now read (the owner-Safe steps report, section 2.4; section 8.2). |
| `res-evm-data-followups` (`reports/2026-12-15/res-evm-data-followups.md`) and `res-fourmeme-owner-safe-173-174` (`reports/2026-12-17/res-fourmeme-owner-safe-173-174.md`) | The zapRouter items (sections 4.5, 4.6, 8.1, 8.2); the result-size bound and the documented caps (sections 3.1, 5.3, 7.2) | Reports done 2026-12-15 and 2026-12-17. Applied by queue item `spec-evm-authority-zaprouter`: data follow-ups F2, F3, F6 and F7, and owner-Safe steps F1, in the sections named, tests 31 (f) to (l) and 39. Not applied here, and why: data follow-ups F1 (a Sourcify 404 is no verdict) feeds `docs/bark/engineering/multichain/evm-source-states.md`; F2's record fix, and F9, are queue item `docs-evm-addresses-recheck-1215`; F4 (the other calls of Safe steps 173 and 174) is what the owner-Safe steps report decodes, and its F2 below carries it; F5, F8 and F10 are not authority-watch rules. Owner-Safe steps F2 (the Registry's upserts emit no event; module beacons and presets unwatched) is proposed as `spec-evm-authority-openfour-modules` and needs its own item. Its F3 (the WAIT preset's fee override of 0) changes no rule here: fee reads stay "unknown", never 0 (fee pick 5). Its F4 and F5 are file-only (scores 4 and 2). Open: whether OpenFour's deployed Core really swaps through the zapRouter (docs only, no simulation; proposed `res-openfour-zaprouter-sim`); the result caps of every keyless host, which the item that qualifies a log host measures. |
| rev-night-61 M3: OpenFour's AGENTS.md line 31 forbids the bytecode reading this spec required for OpenFour | The OpenFour baseline, its re-baselines, tests 18 and 24 (l) | Settled 10 Dec ("Settled without you" in the doc "Bark owner decisions: 10 Dec"); legal question pending (BLOOM item `legal-03`, for the B9 pack). Interim rule applied (sections 4.6, 4.7, 5.2, 8.2): code hashes, the published interfaces and simulation only; OpenFour never in `plainUpgradeProxies`; a code-hash diff plus re-simulation instead of the selector diff. Only a reviewed change of this spec, after the legal answer, can relax it. |
| Authority probes for Clanker v5, Uniswap v4, PancakeSwap v2 and Infinity, Aerodrome | Their baselines and pinned disclosures (section 6.3) | Not queued. For Aerodrome, the holder read is done (the Base follow-ups report, section 2.1; draft baseline in section 8.3a); the probe still has to pass review before the baseline PR. |
| Q-AE1: P-8 and the Aerodrome Safe's routine fee calls (section 8.3a) | A usable Aerodrome baseline | **Open, for the Aerodrome baseline PR** (an engineering point, not an owner question). The Safe's nonce was 2,754 at block 70,566,925, so it executes often; how often was not measured. Its fee calls (`setCustomFee`, `setFee`, module parameter setters) target the factories and modules, which are watched contracts. Section 4.6 pauses on any decoded step that targets a watched contract, whatever the selector, so as written each routine fee change would latch an `authority` pause on the whole venue. The baseline PR measures the Safe's step rate and target mix and proposes a reviewed rule (for example, fully decoded fee-setter steps as `flag` with re-disclosure). Until a reviewed change of section 4.6 says otherwise, the stricter rule holds. |
| Aerodrome keyholder identities; the Gauge Caps and Initial unstaked-fee module sources; the v2 read adapter (AF-2) | The Aerodrome coverage lines (section 8.3a); showing the v2 line of section 6.3 | Unverified, and listed as coverage gaps. The two modules and the v2 factory are for the address pin item proposed in the Base follow-ups report (`docs-evm-addresses-flaunch-gens`). The v2 adapter is for its read-adapter item (`spec-evm-ra-aerodrome-v2-clanker-scale`). |
| Q-VA1: the pinned Virtuals disclosure wording (authority, operator and coverage lines) | Any Virtuals baseline (section 6.4); without a pinned disclosure no Virtuals baseline is admitted | **Open, for Charlie.** Money 4 (A) of 10 Dec decides that the single-key facts are shown as a labelled venue disclosure; it pins no words. Section 6.4 lists the facts the text must state. The example wording in the Virtuals map and the Virtuals review is a proposal, not adopted. Like D2 and Money 3 (A), this is a disclosure of authority, so it is asked on its own (9 Dec 21:04 rule). |
| Virtuals log source on Base (section 8.4, "Role sets") | Role holders outside the candidate set, and short grants between sweeps (VA-09) | **Open.** Blockscout keyless is behind a Cloudflare challenge (Virtuals review, 2026-12-09). The keyless RPCs the Virtuals map tried refuse wide `eth_getLogs`. PublicNode Base's archive logs need a personal token per the Virtuals map, against a 12M-block window in the log-source report (section A2). No host is qualified under section 3.1. No sign-up or spend (K8). Until one is qualified, a coverage gap. |
| Live FFactoryV3 implementation `0xc81844668fc9ec385b477848171a014a5aba1b6a` (VA-07) | Its `setTaxParams` bounds and other logic; its role list (taken from the reference copy until then) | **Unverified**: no published source on Sourcify or Basescan at the 2026-12-09 reads; not re-checked by this item. The Virtuals map proposes `res-virtuals-factory-impl-bytecode` (a bytecode comparison with the reference source); its queue state was not checked here. |
| Virtuals per-token admin set, the verified LP-blacklist getter, the Virtuals lifecycle read and `_tokenAdmin` (Virtuals review RV-01, RV-02) | `tokenAdmins`, the per-token halt and display reads (section 8.4) | Unverified: one token sampled (GACHA, R12). The Virtuals review proposes `res-virtuals-agent-token-admin`. Until the baseline PR pins them, `tokenAdmins` is null (every token an `authority` pause for that token) and the pair state is a coverage gap. |
| `"virtuals"` `EvmVenueId` (section 8.4) | The Virtuals baseline and status | For the implementing item, with `"openfour"` (section 7.0 row above). |
| Quote-asset authority (upgradeable stablecoins, wrapped native tokens) | Whether a quote asset's admin is disclosed | Open. Not shown as "no admin" in the meantime. |
| Inventory changes in the implementing item | `BARK_MAINNET_READ` in `docs/env.md`; the persisted latch, each P-8 Safe's saved state (its cursor and every `SafeExecutionCheck` since the baseline nonce, `P8SafeState`, section 4.6) and the held halts and graduating tokens (section 5.4) in the privacy and attack-surface maps | For the implementing item. |
| Legal confirmation of each RPC host's terms (B9 of 8 Dec evening; D3 of 9 Dec evening; M9) | Any user-facing output of the watcher (section 3.1, "Host terms"; rev-night-61 L5) | Open, and not for this spec to answer. Every host is `research-only` until legal confirms it, so until then every baseline is a qualification baseline and every user-facing status is `unknown` (`no-baseline`). No sign-up and no paid plan in the meantime (K8). |
| Outside audit (7 Dec 16:44 #2) | Any mainnet trading or real funds | Unchanged. This spec opens no trading. |

### 10.1 Review findings handled by `spec-evm-authority-watch-r2`

These findings had no owner. Each is listed with what this item did.
"Fixed" means that the spec's text now carries the fix. Nothing is
implemented, and no review has checked these changes yet. The night review
is `reports/2026-12-10/rev-night-61-b1f526fc.md`; the two round-1 reviews are
`reviews/spec-evm-authority-fix4b.round1.md` and
`reviews/spec-evm-authority-fix5.round1.md` (paths in the queue repository).

| Finding | What it said | Disposition | Where |
| --- | --- | --- | --- |
| rev-night-61 L1 | An implementation-slot or code change of a Safe-owned proxy that no upgrade-only Safe step explains kept the `upgrade` kind, so display reads continued | Fixed. Such a change is `authority` unless a fully decoded upgrade-only step of that Safe explains it | Sections 4.2, 4.8, 7.1; tests 1, 6, 24 (m) and (n), 26 (a), 29 (b), (e) and (k), 30 |
| rev-night-61 L2 | "Two reviewers from different Claude models" conflicted with R2 of 9 Dec 22:28 | Fixed. The text says two fresh reviews under the review rule in force, and Charlie's merge; it names no model | Sections 1, 4.7, 5.2 |
| rev-night-61 L3 | A stale "about 3 minutes" state window; Multicall3 needs a code-hash item | Already applied before this item: the text quotes RV3's about one minute, and Multicall3 is used only as a pinned contract with its own code-hash item. This item adds the test | Sections 3.1, 5.3; test 13 (h) |
| rev-night-61 L4, with the open parts of bytecode review 2's N3, N6 and F-z | The trade gate's vault slots and whitelist map, and WHITE_LIST's contents, were neither flags nor listed gaps; the appendix called the bytecode review's R4 addressed | Fixed where a read exists: the gate's `treasury`, `zapRouter` and whitelist answer for each pinned quote asset, and WHITE_LIST's `size()`, are flags. Listed as coverage gaps where no read exists: the map's other entries, WHITE_LIST's entries and what the list authorises, and the per-token contracts of TM2's mapping `0x16f`. Not done, and why: decoding what WHITE_LIST authorises needs a bytecode reading, not a spec change; the review's "never route through `930cc050`" rule belongs to the trade-path item, because this watcher routes nothing | Section 8.1; test 29 (p); the bytecode row of section 10; the appendix |
| rev-night-61 L5 | The RPC hosts were qualified for function and bounds only, not for their terms (M9, B9) | Fixed. Each host carries a terms record, and a baseline with any `research-only` host gives no user-facing status. The legal answers themselves stay open (section 10) | Sections 1, 3.1, 5.3, 7.2; test 34 |
| rev-night-61 L6 | No watch surface for proxy admin contracts or beacon owners | Fixed. Their owner and code hash are `pause` items of kind `authority`; a controller with no read makes the venue `unknown` | Sections 3.2, 4.2, 4.8, 7.1, 8.1; tests 7, 30 |
| rev-night-61 L7 | The fee-recipient Safe's modules and guard were not read | Fixed. Modules and guard of every other P-8 Safe are `pause` items of kind `authority` | Sections 4.2, 4.8, 8.1; test 29 (q) |
| rev-night-61 L8 | Nothing said that the user's own balances, transaction status and recovery reads stay available during a pause | Fixed | Sections 1, 2.1; test 35 |
| rev-night-61 L9 | The type let an early-warning sweep read at a bare tag | Fixed. Every sweep resolves its block once and pins every read by block hash; `PinnedBlock` holds a hash only | Sections 3.1, 4.3, 7.0, 7.5; tests 13 (g), 16 |
| rev-night-61 L10 | OpenFour's `cfg.paused` was called a protocol pause flag | Fixed. It is the per-token `paused` flag, read per token | Section 8.2; test 26 (e) |
| rev-night-61 file-only items | Six items below the filing threshold | Two closed on the way: the `PinnedBlock` type (with L9), and a test for the trade gate's `hasRole` row (test 29 (r)). Four stay file-only: the banner `{time}` of a P-8 upgrade step, the user strings for flags, the encoding of the owner-set digest, and the Uniswap v4 wording | Section 7.0; test 29 (r) |
| The fix4b round-1 review, medium | The TM1 quote-time fee read covered only the rate | Fixed. The minimum trade fee is read at the quote's block too; a failed read is "unknown", never 0; the launch fee is a flag only. No fee value changes | Sections 4.4, 8.1; test 29 (n) |
| The fix4b round-1 review, low | Two claims about withdraw paths went beyond the sources | Fixed. The claims are limited to what `res-fourmeme-impl-bytecode` Q2 shows, and `a34aa3d2` is named as an unread non-owner path and a coverage gap | Sections 4.6, 8.1 |
| The fix4b round-1 review, low | Decode source (b) can never decode a step on its own | Fixed. Source (b) only supplements (a) | Sections 4.6, 10 |
| The fix4b round-1 review, low | The spec still treated PR #60 as a draft | Fixed | The header; sections 7.0, 8.2, 10 |
| The fix4b round-1 review, nit | The `migrate` sentence was wrong | Fixed | Section 8.1 |
| The fix4b round-1 review, nit | The latch sentence was ambiguous for the P-8 nonce item | Fixed | Section 4.4 |
| The fix5 round-1 review, medium | A finalized read taken before a halt could clear it | Fixed. A halt, or a failed halt read, clears only through a finalized read at a block at or after the block that showed it | Sections 4.1, 4.3, 4.4, 5.5, 7.4, 8.1; tests 11, 17, 29 (i) and (m) |
| The fix5 round-1 review, medium | The trade gate's revert path had no quote-time check | Fixed. The gate is called as TM2 calls it, in every sweep and at every quote of an ERC20-quoted token; until the first baseline PR pins the read, no ERC20-quoted curve token gets an executable preview. On OpenFour, where FeeRouter's call to the gate is unread, no token gets an executable preview until its baseline PR names the read | Sections 4.1, 4.2, 4.4, 7.1, 8.1, 8.2; tests 26 (f), 29 (o) |
| The fix5 round-1 review, low | The two single keys appeared only in short form | Fixed. Each is written in full in section 6.2 | Section 6.2 |
| The fix5 round-1 review, nit | Type sketch gaps: the per-token halt read and the status values | Fixed | Sections 7.1, 7.5 |

The four findings of the fix5 round-1 review had no owner either. They are
applied here because each only tightens the spec, and they sit in the halt
and graduation text that this item rewrites. Money 3 (A) of 10 Dec and the
rev-night-61 M3 interim rule are not reopened: both stay as
`spec-evm-authority-fix5` applied them.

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
| R4, R5 (more hard-wired dependencies; the deployer EOA's other roles) | Bytecode review | Section 8.1, test 29. Two parts of R4 are covered only in part: WHITE_LIST's `size()` is a flag while its entries are a listed coverage gap, and the per-token contracts of TM2's mapping `0x16f` are a listed coverage gap (rev-night-61 L4) |
| L1 (empty log answers outside a host's window; a verified window and a canary per endpoint; state reads first, logs second) | Log-source report, `reports/2026-12-09/res-evm-free-log-sources.md` sections A1, A2, C and D | Sections 3.1, 4.6, 5.3, 7.2, test 31 |
| L2 (about two upgrades a month need a bounded re-baseline) | Log-source report, same path, sections B and D | Sections 4.7, 5.2 (steps 1 to 5, with D1's consequences), 7.2, test 18 |
| L5 (operator EOA `0x5c2356f07a88580827a23e88433f857bdfaf5e2a`, a second authority tier) | Log-source report, same path, section B (roles row) and section D | Sections 6.2, 8.1 (two `hasRole` items of class `pause`, kind `authority`; any change to the operator set is an authority change under D1), test 29 (r) |
| L7 (graduation is two events in two transactions) | Log-source report, same path, sections C and D | Sections 2.1, 4.5, 5.3, 5.5 (`token-graduating`), 7.2, 7.4, 7.5, 8.1 ("Graduating state"), test 33 |
| D1 of 9 Dec evening (read-only resumes after an upgrade, not after an authority change) | Owner pick | Sections 2.1, 4.6 (upgrade-only Safe steps), 4.8, 5.2 (re-baseline steps 1 to 5), 5.5, 7.3, 7.4, 8.1 (operator set), tests 1, 3, 18, 24, 29 (r), 30 |
| D2 of 9 Dec evening (Four.meme and OpenFour disclosure text; replaced by Money 3 (A) of 10 Dec) | Owner pick | Section 1 (kept for history only) |
| Money 3 (A) of 10 Dec (new Four.meme and OpenFour disclosure text; Charlie's condition that the halt state is read directly) | Owner pick | Sections 1, 2.1, 3.3, 4.1 to 4.4, 5.2 to 5.5, 6.1 (owner-pinned line, timing line), 6.2, 6.2b, 7.1 to 7.5, 8.1, 8.2, 10 (Q-R2 with Q-RV1 answered), tests 11, 15, 26, 29 |
| rev-night-61 M3 (OpenFour's AGENTS.md forbids decompiling its closed implementations) | Night review of this spec | Sections 1, 3.2, 4.6, 4.7, 4.8, 5.2, 6.2b, 7.2, 8.2, 10 (settled 10 Dec, legal question pending in `legal-03`), tests 18, 24 (l) |
| rev-night-61 L1 to L10 (lows) | Night review of this spec | Section 10.1 gives each one's disposition and place |
| The medium, the three lows and the two nits of the fix4b round-1 review | Round-1 review of `spec-evm-authority-fix4b` | Section 10.1 |
| The two mediums, the low and the nit of the fix5 round-1 review | Round-1 review of `spec-evm-authority-fix5` | Section 10.1 |
| W3 (frequent upgrades; pause is after the fact) | Probe review | Sections 4.4, 4.7, 6.1 (timing line) |
| W4, X3 (fee-collector set) | Probe review | Section 8.1, test 25 |
| W5, X7 (TOKEN_SWAP, WHITE_LIST, Helper3 wiring, TM1) | Probe review | Section 8.1, test 28 |
| W6 (role admins; per-token suspension) | Probe review | Section 8.1 (role-admin pin; per-token status read directly at quote time, before signing and in sweeps), test 29 (m) |
| RV1 (one operator key can suspend a token and set TM1's fee; D2 names only the multisig) | Probe review 2 | Sections 6.2 (corrected grounding; the operator line carries both single keys), 5.2 (the C1 trading gate stays closed), 10 (Q-R2 with Q-RV1, answered by Money 3 (A) of 10 Dec) |
| RV2 (the probe's watch list is not enough for the watcher) | Probe review 2 | Folded through G1 to G6, below |
| RV3 (the official endpoint keeps a pinned block's state for about one minute; batch limits) | Probe review 2 | Sections 3.1 and 5.3 (measured window, sweep size), with batches of at most 10 per host (probe review R3); Multicall3 only as a pinned contract with its own code-hash item (section 3.1, test 13 (h)) |
| RV4 (TM1's fee rate is operator-settable) | Probe review 2 | As G6 |
| RV5 (whether two Opus reviews satisfy C1) | Probe review 2 | Section 10 (Q-RV2, answered by R7 of 9 Dec 23:26) |
| RV6 (balances move; disclosures pin no BNB figure) | Probe review 2 | File-only (frequency 2 × severity 2); the disclosure lines of section 6 pin no BNB amount |
| G1 (Safe nonce; same-transaction upgrade and revert; reserve balances) | Probe review 2 | Section 4.6 (P-8, cursor, and why no balance item is added), tests 24, 32 |
| G2 (trade gate) | Probe review 2 | Sections 4.5, 8.1, 8.2, tests 26, 29 |
| G3 (operator set; D1 makes role changes pause read-only) | Probe review 2 | Section 8.1 (`hasRole` of each known holder on TM1, TM2 and the gate, class `pause`, kind `authority`; "Operator set"), test 29 (r); the `RoleGranted`/`RoleRevoked` tail stays a coverage gap until a log source is qualified (FM4) |
| G4 (per-token suspension) | Probe review 2 | Section 8.1 (per-token status read directly at quote time, before signing and in sweeps; getter unverified), test 29 (m) |
| G5 (other upgradeable contracts on the trade path) | Probe review 2 | Section 8.1 (`0xbf7b46eb…37ef`, `0x09b44a63…ef13`, `0xee561740…38ed`, libraries, lockers), test 29 |
| G6 (TM1 fee rate) | Probe review 2 | Section 8.1 (TM1 fee rows; quote-time reads of TM1's fee rate and minimum trade fee), test 29 (n) |
| G7 (EIP-7702 signers) | Probe review 2 | File-only (frequency 2 × severity 2); the signer-code flags of section 8.1 stay |
| G8 (factory owner and code hash in no rule) | Probe review 2 | File-only (frequency 1 × severity 3); the factory `owner()` is a flag (section 8.1) |
| SN5 (Safe-upgraded proxies next to the trade path) | Safe history | Sections 4.6, 8.1 (`0x7043…3a17` and `0x1956…cfe7` as watched contracts, "role unverified"), test 24 (m) |
| SN6 (`signer` zeroed; TM1's still is) | Safe history | Sections 3.2, 4.2, 7.1 (`flagWhen`), 8.1 (TM1, TM2 and `0x7043…3a17` signers), test 10 |
| N1 to N8, F-z | Bytecode review 2 | Section 10 gives the status of each: N1, N2, N4, N5 and N7 folded; N8 file-only; N3, N6 and F-z as flags where a read exists and as listed coverage gaps where none does (rev-night-61 L4, sections 8.1 and 10.1, test 29 (p)) |
| K3 (OpenFour) | Owner pick | Sections 4.5 (shared Safe and shared trade gate, Safe transaction #168, SN1), 4.6 (D1 upgrade rule; OpenFour never upgrade-only, rev-night-61 M3), 4.8, 6.2b, 8.2, tests 24 (l), 26 |
| FM2 (instant UUPS upgrades; logic already changed once) | Four.meme probe | Sections 3, 4, 8.1 |
| FM5 (second authority tier; 7702-delegated owners) | Four.meme probe | Sections 4.2, 6.2, 8.1 |
| FM6 (fees mutable at any block) | Four.meme probe | Sections 4.1 (flag and re-disclose), 8.1 |
| FM7 (`missing trie node` at the `finalized` tag) | Four.meme probe | Section 3.1, test 13 |
| D3 (Four.meme upgradeable, admin unknown) | BNB dossier | Sections 3, 8.1 |
| D6 (protocol fees change at any time) | BNB dossier | Section 6.3 drafts; flags in section 8.3 |
| D10 (Clanker dividend emergency powers) | BNB dossier | Section 6.3 |
| DV-07, DV-20 (Aerodrome fee manager; Clanker factory owner) | Base dossier | Sections 6.3, 8.3. DV-07's holder type is now read (AF-1 below); the keyholder identities stay unverified |
| AF-1 (stale Aerodrome disclosure; the holder is a 3-of-7 Safe with no modules, no guard and no delay; two unstaked-fee modules not pinned) | Base follow-ups report, `reports/2026-12-15/res-evm-base-venue-followups.md` section 2.1 | Sections 6.3 (the Slipstream and v2 lines, holder facts), 8.3a (Safe, factory-role and module items), 10 (Q-AE1), test 37 (a) to (f) |
| CK-2 (Clanker `configVersion` moved with no policy change) | Base follow-ups report, section 3 | Sections 8.3 and 8.3b (content compare, event as trigger, `configVersion` as resweep), test 37 (g) to (j) |
| C1 (no Four.meme admin action is a Bark conduct ground; `halt` and the WHITE_LIST edits emit no event at all) | GoPlus tax and conduct report, `reports/2026-12-15/res-evm-goplus-tax-conduct.md` section 2.1 | No change: those levers are already `halt`, `pause` (authority) and `flag` items, and each is read directly (sections 4.1, 8.1) |
| C2 (TaxToken9's per-token admin surface and graduation state are not watched) | GoPlus tax and conduct report, sections 2.1 and 5 | Sections 4.1 (the held token-scope exception), 5.4, 7.2 (`taxTokenTemplates`, `reviewedTokenStates`, `graduationAssertion`), 7.4 (`clears`), 8.1 ("TaxToken9 tokens": template implementation, unpublished surface, graduation assertion; two table rows; coverage gaps), 10, test 38 (a) to (g), (i), (j) |
| C3 (`_mode` 1 did not block transfers in simulation, against the tax guide) | GoPlus tax and conduct report, sections 1.3 and 2.1 | Section 8.1 (no transfer-restriction text from `_mode`), test 38 (h) |
| F2, F3 (the zapRouter proxy was upgraded at block 138,900,669; the spec watched only the gate's pointer to it) | Data follow-ups report, `reports/2026-12-15/res-evm-data-followups.md` | Sections 4.5, 4.6, 8.1 (the zapRouter as a `flag` on Four.meme classic, with the reason), 8.2 (facts and `pause` items), test 39 |
| F1 (the zapRouter is on OpenFour's trade path and had no watch item) | Owner-Safe steps report, `reports/2026-12-17/res-fourmeme-owner-safe-173-174.md` | Sections 4.5, 4.6, 8.2 (`pause` (authority), Core's `zapRouter()` as a wiring item), test 39 |
| F6, F7 (a capped log reply may be cut short with no error; result-size caps differ by provider and were not in the spec) | Data follow-ups report, Table A and findings F6, F7 | Sections 3.1 (result-size bound, re-paging), 5.3 (the `logs` row; documented caps as sources), 7.2 (`maxResultLogs`, `maxResponseBytes`, `documentedCaps`), tests 31 (f) to (l) |
| Money 4 (A) of 10 Dec (Virtuals: read-only coverage, labelled single-key disclosure, no trading route) | Owner pick | Sections 1, 2 (no Virtuals route), 6.4 (facts; wording open as Q-VA1), 8.4, 10, test 36 |
| VA-01 (two EOAs control the stack; no timelock, no multisig) | Virtuals map | Sections 6.4, 8.4 (slots, code hashes, ProxyAdmin owners, owners, role sets), test 36 (a) to (c) |
| VA-02, VA-03 (the LP lock does not bind K2; `BE_OPS` drains) | Virtuals map | Section 6.4 (facts); section 8.4 (`REMOVE_LIQUIDITY`, `WITHDRAW` and `BE_OPS` pairs in the role sets; `maturityDuration` flag); whether they were ever used is a coverage gap |
| VA-04, VA-05 ("burn" and team-reserve wallets are ordinary wallets) | Virtuals map, with VA-04 answered by the Virtuals review | Section 6.4 (facts); section 8.4 (wallet getters and their code as flags) |
| VA-06 (fee and tax sinks are EOAs or under K2; `setTaxParams` emits no event) | Virtuals map | Section 8.4 (event-less setters read as getters every sweep; flags; unreadable rate "unknown", never 0), test 36 (f) |
| VA-07 (live factory implementation unverified) | Virtuals map | Sections 4.8 (`implementationSources`), 6.4, 8.4 (coverage gap), 10 |
| VA-08 (source lags upgrades) | Virtuals map | Sections 4.8 ("upgraded, source unverified"), 5.5 (source line), 7.2, 7.4, test 36 (a) |
| VA-09 (non-enumerable roles; no keyless log source) | Virtuals map, with the Virtuals review (Blockscout behind Cloudflare) | Section 8.4 ("Role sets": candidate poll, log source open), 10 |
| VA-10 (frequent, bundled upgrades) | Virtuals map, with a fifth bundle from the Virtuals review | Sections 4.5 (one venue), 8.4, test 36 (b) |
| VA-11 (two EOAs gate special launches) | Virtuals map | Section 8.4 (`isPrivilegedLauncher` items) |
| VA-12 (EOA is a point-in-time state; EIP-7702) | Virtuals map | Section 8.4 (`eth_getCode` of every key, every sweep; `authority` for keys, flag for fee accounts), test 36 (c) |
| VA-13 (the deployer keeps deploying) | Virtuals map | File-only (frequency 2 × severity 2); K5's code and migrator ownership are watched (section 8.4) |
| Virtuals review RV-01 (K2 owns the sampled graduated token: blacklist the pair, change the token's tax) | Virtuals review | Sections 6.4, 8.4 (per-token `owner()` against `tokenAdmins`, pair blacklist halt, per-token tax flags), 10, test 36 (d), (e) |
| Virtuals review RV-02 (K2 sets the code and terms of future agents) | Virtuals review | Section 8.4 (template items, factory adapter wiring, `maturityDuration`, `defaultDelegatee`, `paused()`) |
| Virtuals review RV-03 (K1 owns the TaxAccountingAdapter) | Virtuals review | Sections 6.4, 8.4 (adapter `owner()` and `taxRecipient`) |
| Virtuals review RV-04 (K5 owns the AgentNftV2-admin migrators) | Virtuals review | Section 8.4 (migrator owners and code hashes); what `migrateVirtual` does stays a coverage gap |
| Virtuals review RV-05 to RV-08 | Virtuals review | RV-05, RV-07 and RV-08 are file-only, as the review scores them (3, 1 and 4); `VALIDATOR_ADMIN_ROLE` is still in the role sets (section 8.4). RV-06 (longer upgrade history, score 9) supports VA-01 and VA-10 and needs no item of its own |

Left open: FM3 (implementation source), FM4 (history and role enumeration),
FM8 (off-chain launch signer; relevant only if Bark launches on Four.meme),
FM9 (file-only), VA-07 (live Virtuals factory source) and VA-09 (a Base log
source for Virtuals role history).
