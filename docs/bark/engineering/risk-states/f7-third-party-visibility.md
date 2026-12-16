# F7: what third parties can see about a Bark launch controller and its LP

- **Status:** docs only. It describes what `main` implements at `4bf83d3e` (15 Dec 2026) and builds nothing. Queue item `docs-f7-third-party-visibility`, from the report `research-lp-locker-coverage` (bark-queue `reports/2026-12-09/`, cited as RLC with its finding numbers L1 to L12).
- **Review:** same-model review only. This is not an audit. Nothing here is cleared for devnet value, mainnet or real funds.
- **Scope:** the per-launch liquidity controller (`programs/bark-liquidity-controller/`), the LP position it holds, its fee reserve and fee intake. "Third party" means anyone outside Bark: lockers and safety scanners (GoPlus, RugCheck), explorers, venues and a user reading the chain themselves.
- **Owner decisions this follows:** M1 (locked liquidity: facts only, no "safe" or "protected" badge), M3 and M4 (provider views are labelled, never a Bark verdict), M5 (nothing outward about the controller now; Bark's own verification method is published when F7 qualifies; asking GoPlus or RugCheck to recognise it waits for the outside audit and Charlie's go-ahead), all 9 Dec 2026 night. M5 answers RLC question C2 with option A.
- **Fees:** this document changes no fee amount, rate or split. Bark's own fee is 0 bps (F1, C3). The controller's fee path below moves venue or LP fees of a fixture, not a Bark fee.

## 1. Short answer

1. **Today a third party can see nothing.** The controller runs only on throwaway localnet validators. There is no devnet or mainnet program id. Both deployment records are localnet records with a synthetic label ([F7-DEPLOYMENT.localnet.json](../../../frontier/F7-DEPLOYMENT.localnet.json), [F7-A64-DEPLOYMENT.localnet.json](../../../frontier/F7-A64-DEPLOYMENT.localnet.json)), and both describe earlier builds than the current pin in `programs/bark-liquidity-controller/elf.localnet.sha256` ([F7 design §4.6](../../../frontier/liquidity-controller-and-lp-locks.md), "Both controller builds changed").
2. **If it were deployed on a public cluster,** the code on `main` would let anyone check from account bytes alone: that the program can no longer be upgraded, which binary it runs, which accounts it holds, the principal floor, the fee allowance left and which mint and owner each vault has (§3).
3. **Some things no reader of the chain can check** (§4): where the LP units came from, whether fee units are earned fees, who the creator is, and whether the program is correct. An outside audit has not happened.
4. **Outside scanners will not recognise the controller** (RLC L8). Their lock figures for a Bark launch would read as "not locked" or 0% (§5). Bark does not ask them to change that now (M5).
5. **Bark shows launch protection as pending F7** (`packages/api/src/views/r1/lifecycle.ts:65-66`). It never shows a protection badge (M1), never repeats a provider's "not locked" as its own fact, and never answers it with "protected" (§6).

## 2. The object being observed

All citations are to `main`. Offsets are byte offsets, little-endian, as the localnet verifier reads them.

### 2.1 Accounts

| Account | Owner on chain | How an observer finds it | Source |
| --- | --- | --- | --- |
| Controller program | Upgradeable loader (loader-v3) | Program id | `controller.localnet.c:22-26` |
| ProgramData | Upgradeable loader | PDA of the loader from the program id | `controller.localnet.c:24-26`; `packages/frontier-liquidity/src/controller.synthetic.ts:40-51` |
| Launch state (288 bytes) | Controller program | One per launch. Its own key signs seal, deposit, cancel and replace. | `token.localnet.h:24-35`; `controller.localnet.c:29-35` |
| Custody authority | none (a PDA, holds no data) | PDA of the program, seeds `[state]` and the bump at state offset 216 | `controller.localnet.c:37-44`; `controller.synthetic.ts:65` |
| Position vault (the LP) | SPL Token (legacy) | State offset 24. Token-account owner is the custody authority. | `controller.localnet.c:55-59` |
| Fee reserve | SPL Token (legacy) | State offset 88. Token-account owner is the custody authority. | as above |
| Fee intake | SPL Token (legacy) | State offset 152. Token-account owner is the intake authority. | as above |
| Intake authority | none (a PDA) | PDA of the program, seeds `["intake", state]`; also stored at state offset 184 | `controller.localnet.c:74-78`; `controller.synthetic.ts:66` |
| Source | SPL Token (legacy) | State offset 220. Token-account owner is the state key. | `controller.localnet.c:59,79` |
| Principal mint, fee mint | SPL Token (legacy) | State offsets 56 and 120 | `controller.localnet.c:56,83-84` |

### 2.2 State layout

From `token.localnet.h:27-35` (`_Static_assert(sizeof(State) == 288)`), with the offsets the verifier reads (`controller.synthetic.ts:85-90`).

| Offset | Field | Meaning |
| --- | --- | --- |
| 0 | `initialized` (u64) | Phase: 0 none, 2 sealed, 1 funded, 3 cancelled (`controller.localnet.c:12`) |
| 8 | `remaining` (u64) | Fee allowance not yet paid out |
| 16 | `floor` (u64) | Principal: the whole source balance at the seal, moved at deposit |
| 24 to 215 | six keys | Position vault, principal mint, fee reserve, fee mint, intake, intake authority |
| 216 | `bump` | Custody authority bump |
| 217 to 219 | `synthetic`, `profile_test`, `cluster_localnet` | Always 1 (`controller.localnet.c:82`) |
| 220 | `source` | Source token account |
| 252 | `refreshed` | 1 after the cliff refresh |
| 256 | `timed_units` (u64) | floor(11 × principal / 100) (`controller.localnet.c:13-15`) |
| 264 | `cliff_seconds` (u64) | 90,000 |
| 272 | `migration_time` (u64) | Cluster clock at the deposit |
| 280 | `fee_cap` (u64) | Fee allowance fixed at the seal |

### 2.3 Instructions

The first data byte selects the instruction. Any other byte refuses with 10 (`controller.localnet.c:141`).

| Byte | Instruction | Who may call | What changes | Source |
| --- | --- | --- | --- | --- |
| 0 | seal | state signer | Writes the state; no token moves | `controller.localnet.c:29-30,55-85` |
| 4 | deposit | state signer | Whole source balance moves to the empty position vault; phase funded | `controller.localnet.c:62-72` |
| 6 | cancel | state signer, sealed and unfunded only | Phase cancelled (terminal); no token moves | `controller.localnet.c:45-53` |
| 5 | refresh | anyone, after the cliff | `refreshed` = 1; no token moves | `controller.localnet.c:87-94` |
| 1 | claim fees (standalone build) | anyone | Fee mint, reserve to intake, at most `remaining` | `controller.localnet.c:95-106` |
| 2 | replace successor | state signer | Whole position moves to another empty vault of the same mint and custody authority; `position` updated | `controller.localnet.c:107-115` |
| 3 | collect and forward (paired settlement build only) | anyone | Fee units, reserve to intake, then forwarded through the settlement program | `controller.localnet.c:116-140` |

## 3. What an outside observer can verify

Everything in this section is a check on public account bytes at one slot. It needs no Bark service. Bark's own localnet verifier does the same checks (`controller.synthetic.ts:40-123`).

- **V-1. No upgrade authority, and which binary runs.** The program account is executable, owned by the loader, 36 bytes, tag 2, and links to the derived ProgramData. ProgramData has tag 3 and its authority option byte (offset 12) is 0. SHA-256 over every ProgramData byte from offset 45 to the end equals the built ELF pin. Trailing allocation bytes are part of the hash (`controller.synthetic.ts:40-51`; [F7 packet A35](../../../frontier/F7-AUDIT-PACKET.md), "Deployment identity"). The controller itself refuses every instruction with 4 while ProgramData carries an authority (`controller.localnet.c:24-26`), so every state change shows the program had no upgrade authority when that instruction ran.
- **V-2. The binary matches the source.** `bash programs/bark-liquidity-controller/build.localnet.sh --check` rebuilds the ELF with the pinned toolchain and compares it with the pin (F7 packet A35, "Build inputs").
- **V-3. The launch terms.** The state account (§2.2) shows the phase, the principal floor, the fee cap and the allowance left, the vault and mint keys and the timer fields. Fees paid out so far are `fee_cap − remaining`.
- **V-4. The LP is in program custody.** The position vault is a 165-byte legacy SPL account of the principal mint, owned by the custody authority, initialised, with no delegate, not native and no close authority (`token.localnet.h:43-47`). The seal and the deposit both require this for every vault (`controller.localnet.c:55-59`). The principal mint has no mint authority and no freeze authority (`token.localnet.h:48-51`), so the LP supply cannot grow and the vault cannot be frozen. The vault balance at or above `floor` shows the principal is still there.
- **V-5. Only a fee path leaves custody, and only to the intake.** No instruction moves the principal mint out of the custody authority's accounts. Claim and collect move only the fee mint, only from the recorded reserve to the recorded intake, and each subtracts its amount from `remaining` (`controller.localnet.c:95-106,116-140`). Nothing raises `remaining`.
- **V-6. Where the position is now.** Replace moves the whole position to another empty vault with the same mint and custody authority (`controller.localnet.c:107-115`). An observer follows state offset 24, not one token account. A retired vault that later holds units received them from someone else ([F7 packet](../../../frontier/F7-AUDIT-PACKET.md), A34; `controller.synthetic.ts:109-112`).
- **V-7. The account labels itself as a test fixture.** Every state account carries `synthetic`, `profile_test` and `cluster_localnet` = 1, and every instruction after the seal refuses without them (`controller.localnet.c:32-33,82`). Any state account this program makes says so in its own bytes.
- **V-8. Cancelled is visible and final.** Phase 3 is terminal. The sealed rights stay readable in the state account ([F7 design §4.6](../../../frontier/liquidity-controller-and-lp-locks.md)).

## 4. What an outside observer cannot verify

- **N-1. Anything at all today.** No public deployment exists (§1). The localnet records come from a throwaway genesis, and the current ELF has no deployment record yet.
- **N-2. Where the LP came from.** In the fixture the LP units come from a mint the test issues itself, and the fixture funds its own deposits ([F7 packet](../../../frontier/F7-AUDIT-PACKET.md), A34). No venue migration feeds the controller. The real lineage from a venue migration into the vault is open (F7-12). The controller accepts only legacy SPL Token accounts (`token.localnet.h:43-51`). RLC records DAMM v2 positions (the planned successor under the Meteora DBC default, owner decision Money 1 of 10 Dec 2026) as Token-2022 NFTs, so the fixture as written could not hold one. Controller-held DAMM positions are open (F7-13).
- **N-3. Principal against stray units.** Anyone can send SPL units into a custody account, and no instruction removes them (F7 packet A12b; `controller.synthetic.ts:53-58`). For the position vault, `floor` is in the state, so the surplus is `balance − floor`. For the fee reserve, the starting balance is not stored in the state, so a reader needs the deposit history to tell an unsolicited unit from the fixture's fee lot.
- **N-4. Whether fee units are earned fees.** The fee lot is artificial, and the intake authority has no production settlement binding ([F7 packet](../../../frontier/F7-AUDIT-PACKET.md), A12b). Units above the fee cap can never leave the reserve (owner pick O5, fixture-only; no earned fee may be stranded in any real use).
- **N-5. What the timer means.** `timed_units`, `cliff_seconds` and `refreshed` are bookkeeping only. No instruction reads them to release principal, and the whole position stays restricted on both sides of the cliff (rev12d-w-004; [F7 design §4.6](../../../frontier/liquidity-controller-and-lp-locks.md); `controller.synthetic.ts:125-132`). The 90,000 s and the 11% rounding are fixture values (O4).
- **N-6. Who the creator is.** The state account's own key is the only authority. Nothing on chain ties it to a person, a Bark profile or a token page.
- **N-7. How the build tools were made.** The toolchain pins name the tools observed on one host. Independent release provenance is open (F7 packet A35, "Build inputs").
- **N-8. Upstream authorities.** The authority graph is a localnet graph with no production selection (`docs/frontier/F7-AUTHORITY-GRAPH.localnet.json`, `productionSelection: null`). Venue, token and loader authorities on a real cluster are open (F7-16, F7-23).
- **N-9. That the code is right.** Reading bytes proves which code is deployed, not that it behaves as intended. Independent (G7) and outside (G8) review are open ([F7 packet](../../../frontier/F7-AUDIT-PACKET.md)).
- **N-10. Decoded history.** The controller writes no program logs (no log call in `controller.localnet.c`) and ships no IDL ([F7 packet](../../../frontier/F7-AUDIT-PACKET.md), A35 "Source and ABI"). A reader rebuilds history from the opcode byte and account changes, using §2. How an explorer renders this is **unverified**.

## 5. What third-party tools are expected to show

From RLC (public docs and keyless reports read on 9 Dec 2026). **Not re-checked for this document.**

| Tool | Expected reading for a Bark launch | What it means | Basis |
| --- | --- | --- | --- |
| GoPlus | `is_locked` 0 for the controller vault | Not a locker GoPlus recognises. GoPlus lists only Raydium and Streamflow lockers. | RLC L2; [SPEC](SPEC.md) L-4 |
| RugCheck | No locker entry, low or 0% `lpLockedPct` for the controller vault | Not recognised. RugCheck publishes no locker list. | RLC L2, L8 |
| RugCheck on DAMM v2 markets | 0% locked | Whether RugCheck reads DAMM v2 lock buckets is **unverified** | RLC L3 |
| RugCheck on a pre-graduation curve | `lpLockedPct` 100 | No LP exists yet; the 100 is an artefact | RLC L1 |
| Any holder-based scan | LP held by an unknown program address | Custody by a PDA nobody lists | RLC L2, L8 |
| Explorers | Raw instruction bytes and account data | No IDL and no logs (N-10) | **unverified** |

So third-party tools and Bark's page can disagree. That is expected while F7 is unqualified. Bark does not resolve it by asking providers to list the controller (M5).

## 6. How Bark presents it

What `main` does today:

- **B-1. Protection is pending.** The R1 lifecycle view sets `protection` and `pause` to `pending("F7")` (`packages/api/src/views/r1/lifecycle.ts:65-66`). No Bark surface makes a lock, burn or protection claim for a Bark launch.
- **B-2. Provider lock figures stay the provider's.** The RugCheck adapter keeps `lpLockedPct` and `lockers` under `providerView`, RugCheck's own interpretation, never a Bark verdict (`packages/venues/src/rugcheck.ts:33-35,138-140,299-306`). Nothing user-facing uses RugCheck before the legal answers (M4, B9). The GoPlus adapter reads no LP or lock field (RLC, "What bark-recon already gets right").
- **B-3. Gap, not fixed here.** The RugCheck adapter keeps an in-range `lpLockedPct`, 0 and 100 included, as an observed provider value. It does not know the venue stage. Before any display it has to go through [SPEC](SPEC.md) L-3, L-4 and L-6: a curve-stage token is unavailable `no-lp-token` whatever the provider says, and a provider 0% is never "unlocked". Nothing on `main` displays it, so this is a note for the page-model item ([SPEC](SPEC.md) §5), not a code change.

Rules that apply when a controller exists on a cluster Bark reads (requirements from owner decisions and [SPEC](SPEC.md); not built):

- **B-4. Facts only (M1).** A controller hold is listed with pool, share, the controller state address, the slot of the read, whether it can be cancelled (§2.3: only while sealed and unfunded) and who holds the fee rights (the intake). No "safe", "protected" or "locked" badge.
- **B-5. A named lock only from Bark's own read ([SPEC](SPEC.md) L-10).** The hold counts as a named lock only when Bark reads the state account and the checks V-1 and V-4 pass at that slot. The line adds "same-model reviewed, not externally audited" until the outside audit. A read that fails any check is unknown, never "not locked".
- **B-6. Provider readings next to Bark's.** A provider's 0% or "not locked" for a Bark launch may appear only in the expanded view as that provider's view, with its fetch time ([SPEC](SPEC.md) S-7, S-11). Bark's line does not repeat it and does not argue with it.
- **B-7. Pause is not a lock.** A venue pause or disabled withdrawal is a separate fact ([UI-SPEC](../../../frontier/UI-SPEC.md) R1-06).
- **B-8. Publishing the method (M5).** When F7 qualifies, the token page publishes Bark's own on-chain way to verify the lock. §3 is the proposed basis for that text. It becomes binding only when that later item is reviewed and merged.

## 7. Not done here

- No code, test, fixture, gate or fee change.
- RLC proposed an F7 OPEN row in `docs/frontier/liquidity-controller-and-lp-locks.md` §8 for third-party visibility. That file is outside this item's area. The row stays a proposal.
- Re-checking provider and explorer behaviour belongs to the deferred research item `res-lp-lock-live-qualification`.
- No request to GoPlus, RugCheck or any explorer (M5).
