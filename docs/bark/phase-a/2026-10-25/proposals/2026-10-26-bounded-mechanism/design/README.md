# PS04-A01 position and earned-fee authority design preparation

26 October 2026. **Design documents only. Qualified verdict: `BLOCKED_NO_APPOINTED_REVIEWER`.** No P1/P2 code, SDK execution, deployed mechanism or security acceptance is delivered.

This prepares the concrete account/action contract proposed in [RESPONSE.md](../RESPONSE.md) under the new [PS04 owner authority](../../../../../workstreams/2026-10-26-ps04/received/PS04.txt). It preserves protection Option 2, primary settlement Option 3 and fallback Option 2. P1 and P2 are logical enforcement responsibilities, not deployed programs, a selected custody arrangement or an implementation dispatch.

The bounded candidate check supports **DAMM v2 protocol primitives plus its separately licensed client interface as components only**. It does not supply a restricted position owner or authentic exact-claim enforcement. Squads v4 remains a governance comparator, insufficient as sole protected-principal owner. The design therefore isolates the smallest missing original work: P1 typed position/lineage/migration policy and P2 authenticated funding/obligation/beneficiary claim enforcement. Neither is authorized to be built. No new AMM, general custody service, discretionary treasury, arbitrary CPI, new oracle or copied restricted program implementation belongs in this proposal.

Read:

- [Concrete account and authority manifest](AUTHORITY-MANIFEST.json): proposed owner/signer/delegate and destination bindings, with actual identities explicitly null.
- [Typed actions and native account interface](TYPED-ACTIONS.md): exact action responsibilities and narrowly admitted CPI shapes; every action is unimplemented.
- [Curve/direct and primary/fallback invariants](PATH-INVARIANTS.md): conservation, beneficiary, funding, timing and mechanism exclusivity requirements.
- [Migration, recovery and upgrades](MIGRATION-RECOVERY-UPGRADE.md): proposed state/authority diagrams and explicit compatibility stops.
- [Cached component and source-rights outcome](REUSE-AND-RIGHTS.md): exact pins, permitted evidence use and unresolved adoption/deployment requirements.
- [D/W/O quantity contract](COST-INPUTS.json): structural drivers and unknown inputs; cash/rates remain null.
- [Exact remaining review inputs](REVIEW-INPUTS.md): compatibility questions and future NOT RUN evidence.
- [PS05 ownership update](PS05-DISPOSITION.md) and [full-map frontier disposition](FRONTIER-DISPOSITION.md): legal team ownership, unchanged ceilings and independent successors.
- [Evidence inventory](EVIDENCE.json), [documentation checks](VALIDATION.json), [preparation/stop receipt](PREPARATION-RECEIPT.json).

## Decision-ready boundary

Recommend freezing a reviewed per-position protection/lineage contract and a per-asset entitlement/funding contract before any implementation. A versioned immutable protection kernel is a **design recommendation for review**, not a newly selected upgrade policy. Ordinary admin/quorum powers must not be able to weaken existing terms. An invariant-preserving recovery route must exist without a rescue withdrawal key. If no such route survives bug loss or the actual upstream upgrade graph, stop that candidate and report the concrete incompatibility; monitoring or a timelock cannot repair an authority that can already seize existing assets.

P2 also has an unresolved authenticity boundary. A local database or operator-signed root alone does not prove exact earned obligations, authentic collection or beneficiary rights. An atomic native collection plus verified account deltas may support collection provenance; it does not automatically establish historical trade accrual. The exact provider/account proof connecting accrual to enforceable claims remains null. This proposal neither assumes a new oracle nor disguises an operator trust grant as verification.

PS05 now records the owner’s hired legal team; legal/adviser work belongs to the owner and that team, with no legal research/task or unrelated-product blocker created here. No entity, clearance or release is inferred.

Next required inputs: appointed qualified uninvolved Solana/security reviewer; exact program/config/token/upgrade/account identities and compatible deployed authority evidence under separate permission; cleared source-use/integration rights; a supported accrual/collection proof mechanism; exact rounding/carry/finality and migration/recovery configuration; cost quantities and binding operating/security inputs. See the detailed stop and permission boundaries in [the diagram document](MIGRATION-RECOVERY-UPGRADE.md#smallest-later-boundary).

## Preserved scope, funding and status

Both curve and separately funded direct creation remain required. Candidate A's 11% timed/25-hour plus 89% protected allocation, protection after expiry, residual/successor coverage, 1bn maximum supply, 200m net base/25k net quote curve targets and provisional Configuration A remain unchanged. The 0.68% gross curve illustration is not a production tariff. Creator/other earned rights, qualified charity/holder adapters, wallet control, independent exit, support/disputes and recovery remain obligations.

PS04 B1 newly selects a dedicated liquid Bark compensation reserve and replenishment as **planning direction**; this supersedes only the old recommendation-only reserve wording in RESPONSE.md. Amount, assets, available cash, funding and replenishment controls remain unknown. Operating coverage Option 2 is a separate existing selection; no operators or reviewer are appointed. Three- and six-month runway are comparison horizons, not a selected funded runway. Root owns the consolidated D/O/W/R/J/C/Q/A funding schedule; this directory supplies D/W/O quantity dependencies only.

The earlier 38–66 person-week scenario excludes original enforcement and external production qualification and remains neither a programme budget nor a GPT delivery forecast. The 3.5–6-day local-slice estimate remains separate. PS04's eight aggregate architecture hours are a shared stopping ceiling, not an estimate, eight hours per contributor or build authority. The source subset is separately bounded; actual/conservative intervals are in the receipt and root ledger. Existing compute cash use is unknown. No financial stage, source adoption, supplier award, installation, network/provider/chain call, signing, fund movement, hiring, deployment, merge or publication follows.
