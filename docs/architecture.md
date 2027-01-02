# Bark architecture

Round-3 consolidation (2026-12-07). Start with the current boundary diagram,
[package graph](#current-workspace-package-graph),
[state of the project](state-of-the-project.md) and
[ADR history](#architecture-decisions). The original integration sketch
is retained below the generated graph for historical context only.

## Round-3 boundaries and gates

The arrows between npm workspaces show permitted dependency direction,
not transaction routing or an assertion that every indicated edge exists.
The separate program boundary represents local test composition, not
a production deployment or npm dependency. Dotted links show checks
or evidence relationships.

```mermaid
flowchart TD
    subgraph Workspaces["npm workspaces (strict TypeScript ESM)"]
        App["apps/* — UI and API composition"]
        Impl["packages/frontier-* — isolated implementations"]
        Recon["Recon packages — read/reference contracts and stubs"]
        Contract["@bark/frontier — shared recon contract and decision fence"]
        App --> Impl
        App --> Recon
        Impl -->|"recon public index only"| Recon
        Recon --> Contract
        Impl --> Contract
    end
    Prog["programs/* — controller, settlement, wallet receipt"]
    Impl -.->|"localnet/test composition"| Prog
    Import["Static import and dependency boundary gate"]
    Import -.-> Workspaces
    Scope["Commit scope and per-region digest gates"]
    Scope -.-> Workspaces
    Scope -.-> Prog
    Fence["Owner-decision and frontier profile/assumption fences"]
    Fence -.-> Contract
    Fence -.-> Impl
    Evidence["Synthetic and localnet tests / recorded third-party reads"]
    Workspaces -.-> Evidence
    Prog -.-> Evidence
    CI["Offline CI: build, types, suites, supply chain, provenance"]
    Evidence -.-> CI
    Review["Independent reviews + G1–G11 evidence and signers (open)"]
    CI -.->|"test evidence only"| Review
```

- **Dependency direction:** recon cannot depend on implementation packages
  or apps, even for types or development dependencies. Frontier can consume
  the public recon index, not private internals. Apps are the composition
  layer. Recon retains zero third-party runtime dependencies; isolated
  frontier/app dependencies are still subject to supply-chain checks.
  See the [boundary rules](frontier-boundary.md).
- **Edit and provenance boundaries:** Sol/Astra prompt scopes and named
  region/per-package seals are separate from dependency direction.
  Runner authorization, exact digest records and parent-edge checks
  govern protected changes; candidate declarations are not authority.
  See the [runner protocol](runbooks/runner-commit-protocol.md).
- **Runtime authority:** the recon decision fence and frontier profile
  guards deny pending effects. Unanswered questions and explicit
  assumptions remain distinct. Test profiles permit labelled synthetic
  scenarios, not production authority. See [decisions and assumptions](frontier/ASSUMPTIONS.md).
- **Verification:** offline [CI](ci.md) exercises build, types, unit,
  system and E2E suites, plus dependency, lockfile, licence, secret,
  source, recorded-fixture and other checks in the
  [verification manifest](verification.md). Network and localnet work
  is opt-in. Synthetic/localnet evidence and recorded third-party
  observations are not Bark-controlled qualification.
- **Review and release:** the [gate register](frontier/GATES.md) lists
  all G1–G11 as open. [Review findings](audit/R3-OPEN.md) and
  [frontier status](frontier/STATUS.md) track different evidence:
  bounded independent finding verdicts versus prompt dispositions.
  Passing repository checks does not sign any qualification gate.

## Architecture decisions

Earlier ADRs remain in force except for the scoped extensions documented
in the round-3 records:

| ADR | Decision |
| --- | --- |
| [0001](adr/0001-zero-runtime-dependencies.md) | Zero external runtime dependencies in recon |
| [0002](adr/0002-bigint-base-units.md) | Bigint base units with denomination |
| [0003](adr/0003-append-only-stores.md) | Append-only histories and replay |
| [0004](adr/0004-fail-closed-frontier-stubs.md) | Fail-closed frontier stubs |
| [0005](adr/0005-frontier-package-boundary.md) | Separate implementation packages |
| [0006](adr/0006-function-scoped-protection.md) | Function-scoped protection |
| [0007](adr/0007-f17-keep-pending-review.md) | Retained F17 review requirement |
| [0008](adr/0008-opt-in-network-sources.md) | Off-by-default network ingestion |
| [0009](adr/0009-self-referencing-registers.md) | Stable register provenance |
| [0010](adr/0010-recon-owner-decision-fence.md) | Recon owner-decision fence |
| [0011](adr/0011-per-package-protected-regions.md) | Per-package protected regions and authorization |
| [0012](adr/0012-skip-records.md) | Skip records and STOP taxonomy |
| [0013](adr/0013-recorded-corpus-lane.md) | Separate recorded corpus lane |
| [0014](adr/0014-author-split-reviews.md) | Author-split independent review |

## Current workspace package graph

<!-- workspace-graph:start -->

Generated from `packages/*/package.json` and registered `apps/*/package.json` by `node scripts/arch-graph.mjs --write`.
CI checks this graph with `--check`.
Read each row as directed edges from the package on the left to its direct workspace
dependencies on the right; a dash means no edges in that manifest field. All workspace
packages are included, even if they have no edges. The root workspace container and
external dependencies are not nodes; see [development dependencies](dev-dependencies.md)
and [licences](licences.md) for the external inventory. Development edges are distinct from runtime dependencies.
This is a package graph, not a runtime call graph or production-readiness claim.

| Workspace package | Dependencies | Optional dependencies | Peer dependencies | Dev dependencies |
| --- | --- | --- | --- | --- |
| [@bark/alerts](../packages/alerts/package.json) | [@bark/compliance](../packages/compliance/package.json), [@bark/i18n](../packages/i18n/package.json) | — | — | — |
| [@bark/api](../packages/api/package.json) | [@bark/i18n](../packages/i18n/package.json) | — | — | — |
| [@bark/api-client](../packages/api-client/package.json) | — | — | — | — |
| [@bark/auth](../packages/auth/package.json) | [@bark/frontier](../packages/frontier/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/authenticity](../packages/authenticity/package.json) | [@bark/txbuilder](../packages/txbuilder/package.json) | — | — | — |
| [@bark/bags](../packages/bags/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/chart](../packages/chart/package.json) | [@bark/launch](../packages/launch/package.json) | — | — | — |
| [@bark/cli](../packages/cli/package.json) | [@bark/alerts](../packages/alerts/package.json), [@bark/api](../packages/api/package.json), [@bark/chart](../packages/chart/package.json), [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/eval](../packages/eval/package.json), [@bark/frontier](../packages/frontier/package.json), [@bark/harness](../packages/harness/package.json), [@bark/market-intel](../packages/market-intel/package.json), [@bark/notify](../packages/notify/package.json), [@bark/pnl](../packages/pnl/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json), [@bark/pumpfun](../packages/pumpfun/package.json), [@bark/pumpswap](../packages/pumpswap/package.json), [@bark/runner](../packages/runner/package.json), [@bark/search](../packages/search/package.json), [@bark/series](../packages/series/package.json), [@bark/solana](../packages/solana/package.json), [@bark/stream](../packages/stream/package.json), [@bark/support](../packages/support/package.json), [@bark/tokenpage](../packages/tokenpage/package.json), [@bark/venues](../packages/venues/package.json) | — | — | — |
| [@bark/community](../packages/community/package.json) | [@bark/api](../packages/api/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/project](../packages/project/package.json) | — | — | [@bark/auth](../packages/auth/package.json), [@bark/stream](../packages/stream/package.json) |
| [@bark/compliance](../packages/compliance/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | — |
| [@bark/costs](../packages/costs/package.json) | [@bark/embedded](../packages/embedded/package.json) | — | — | — |
| [@bark/curve](../packages/curve/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | — |
| [@bark/embed](../packages/embed/package.json) | — | — | — | — |
| [@bark/embedded](../packages/embedded/package.json) | — | — | — | — |
| [@bark/eval](../packages/eval/package.json) | [@bark/stream](../packages/stream/package.json) | — | — | — |
| [@bark/evidence](../packages/evidence/package.json) | — | — | — | [@bark/eval](../packages/eval/package.json), [@bark/labels](../packages/labels/package.json), [@bark/market-intel](../packages/market-intel/package.json), [@bark/tokenpage](../packages/tokenpage/package.json) |
| [@bark/execution](../packages/execution/package.json) | [@bark/alerts](../packages/alerts/package.json), [@bark/frontier](../packages/frontier/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/frontier](../packages/frontier/package.json) | — | — | — | — |
| [@bark/frontier-compliance](../packages/frontier-compliance/package.json) | [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/market](../packages/market/package.json) | — | — | — |
| [@bark/frontier-curve](../packages/frontier-curve/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json) | — | — | [@bark/curve](../packages/curve/package.json), [@bark/harness](../packages/harness/package.json) |
| [@bark/frontier-e2e](../packages/frontier-e2e/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json) | — | — | [@bark/frontier-curve](../packages/frontier-curve/package.json), [@bark/frontier-fees](../packages/frontier-fees/package.json), [@bark/frontier-ledger](../packages/frontier-ledger/package.json), [@bark/frontier-migration](../packages/frontier-migration/package.json), [@bark/frontier-reconcile](../packages/frontier-reconcile/package.json) |
| [@bark/frontier-fees](../packages/frontier-fees/package.json) | [@bark/frontier-compliance](../packages/frontier-compliance/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/quote](../packages/quote/package.json) | — | — | — |
| [@bark/frontier-gates](../packages/frontier-gates/package.json) | [@bark/frontier](../packages/frontier/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/frontier-ledger](../packages/frontier-ledger/package.json) | [@bark/frontier-compliance](../packages/frontier-compliance/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/ledger](../packages/ledger/package.json) | — | — | — |
| [@bark/frontier-liquidity](../packages/frontier-liquidity/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/solana](../packages/solana/package.json) | — | — | [@bark/frontier-localnet](../packages/frontier-localnet/package.json), [@bark/txbuilder](../packages/txbuilder/package.json) |
| [@bark/frontier-localnet](../packages/frontier-localnet/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/frontier-migration](../packages/frontier-migration/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/projection](../packages/projection/package.json) | — | — | [@bark/frontier-curve](../packages/frontier-curve/package.json), [@bark/frontier-liquidity](../packages/frontier-liquidity/package.json), [@bark/frontier-localnet](../packages/frontier-localnet/package.json), [@bark/solana](../packages/solana/package.json), [@bark/txbuilder](../packages/txbuilder/package.json) |
| [@bark/frontier-reconcile](../packages/frontier-reconcile/package.json) | [@bark/frontier-fees](../packages/frontier-fees/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/lifecycle](../packages/lifecycle/package.json) | — | — | [@bark/auth](../packages/auth/package.json), [@bark/launch](../packages/launch/package.json), [@bark/venues](../packages/venues/package.json) |
| [@bark/frontier-settlement](../packages/frontier-settlement/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/frontier-migration](../packages/frontier-migration/package.json) | — | — | [@bark/frontier-ledger](../packages/frontier-ledger/package.json), [@bark/frontier-localnet](../packages/frontier-localnet/package.json), [@bark/solana](../packages/solana/package.json), [@bark/txbuilder](../packages/txbuilder/package.json) |
| [@bark/frontier-solana](../packages/frontier-solana/package.json) | [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/projection](../packages/projection/package.json) | — | — | [@bark/txbuilder](../packages/txbuilder/package.json) |
| [@bark/frontier-wallet](../packages/frontier-wallet/package.json) | [@bark/frontier-compliance](../packages/frontier-compliance/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/server](../packages/server/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/harness](../packages/harness/package.json) | — | — | — | [@bark/api](../packages/api/package.json), [@bark/community](../packages/community/package.json), [@bark/curve](../packages/curve/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/execution](../packages/execution/package.json), [@bark/frontier](../packages/frontier/package.json), [@bark/ledger](../packages/ledger/package.json), [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/market](../packages/market/package.json), [@bark/orderentry](../packages/orderentry/package.json), [@bark/paper](../packages/paper/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json), [@bark/quote](../packages/quote/package.json), [@bark/runner](../packages/runner/package.json), [@bark/server](../packages/server/package.json), [@bark/support](../packages/support/package.json) |
| [@bark/i18n](../packages/i18n/package.json) | — | — | — | — |
| [@bark/indexer](../packages/indexer/package.json) | [@bark/stream](../packages/stream/package.json) | — | — | — |
| [@bark/integration](../packages/integration/package.json) | [@bark/authenticity](../packages/authenticity/package.json), [@bark/bags](../packages/bags/package.json), [@bark/chart](../packages/chart/package.json), [@bark/indexer](../packages/indexer/package.json), [@bark/labels](../packages/labels/package.json), [@bark/market-intel](../packages/market-intel/package.json), [@bark/orders](../packages/orders/package.json), [@bark/pnl](../packages/pnl/package.json), [@bark/pumpfun](../packages/pumpfun/package.json), [@bark/pumpswap](../packages/pumpswap/package.json), [@bark/runner](../packages/runner/package.json), [@bark/solana](../packages/solana/package.json), [@bark/stream](../packages/stream/package.json), [@bark/tokenpage](../packages/tokenpage/package.json), [@bark/txbuilder](../packages/txbuilder/package.json), [@bark/venues](../packages/venues/package.json) | — | — | [@bark/alerts](../packages/alerts/package.json), [@bark/api](../packages/api/package.json), [@bark/api-client](../packages/api-client/package.json), [@bark/auth](../packages/auth/package.json), [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/costs](../packages/costs/package.json), [@bark/curve](../packages/curve/package.json), [@bark/embed](../packages/embed/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/execution](../packages/execution/package.json), [@bark/i18n](../packages/i18n/package.json), [@bark/launch](../packages/launch/package.json), [@bark/ledger](../packages/ledger/package.json), [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/market](../packages/market/package.json), [@bark/messaging](../packages/messaging/package.json), [@bark/notify](../packages/notify/package.json), [@bark/orderentry](../packages/orderentry/package.json), [@bark/paper](../packages/paper/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json), [@bark/quote](../packages/quote/package.json), [@bark/rpc](../packages/rpc/package.json), [@bark/search](../packages/search/package.json), [@bark/series](../packages/series/package.json), [@bark/server](../packages/server/package.json), [@bark/simulate](../packages/simulate/package.json), [@bark/support](../packages/support/package.json), [@bark/wallet-tracking](../packages/wallet-tracking/package.json), [@bark/webhooks](../packages/webhooks/package.json) |
| [@bark/labels](../packages/labels/package.json) | [@bark/telemetry](../packages/telemetry/package.json) | — | — | — |
| [@bark/launch](../packages/launch/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | — |
| [@bark/ledger](../packages/ledger/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | [@bark/launch](../packages/launch/package.json), [@bark/project](../packages/project/package.json), [@bark/rewards](../packages/rewards/package.json) |
| [@bark/lifecycle](../packages/lifecycle/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | [@bark/project](../packages/project/package.json) |
| [@bark/market](../packages/market/package.json) | [@bark/compliance](../packages/compliance/package.json) | — | — | [@bark/alerts](../packages/alerts/package.json), [@bark/api](../packages/api/package.json), [@bark/chart](../packages/chart/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/pnl](../packages/pnl/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json), [@bark/solana](../packages/solana/package.json), [@bark/tokenpage](../packages/tokenpage/package.json), [@bark/venues](../packages/venues/package.json) |
| [@bark/market-intel](../packages/market-intel/package.json) | [@bark/solana](../packages/solana/package.json), [@bark/stream](../packages/stream/package.json) | — | — | — |
| [@bark/messaging](../packages/messaging/package.json) | [@bark/api](../packages/api/package.json), [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/support](../packages/support/package.json) | — | — | — |
| [@bark/notify](../packages/notify/package.json) | [@bark/alerts](../packages/alerts/package.json), [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/i18n](../packages/i18n/package.json), [@bark/ledger](../packages/ledger/package.json), [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/projection](../packages/projection/package.json), [@bark/support](../packages/support/package.json) | — | — | — |
| [@bark/orderentry](../packages/orderentry/package.json) | — | — | — | — |
| [@bark/orders](../packages/orders/package.json) | — | — | — | — |
| [@bark/paper](../packages/paper/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | [@bark/execution](../packages/execution/package.json), [@bark/orderentry](../packages/orderentry/package.json), [@bark/pnl](../packages/pnl/package.json), [@bark/project](../packages/project/package.json), [@bark/rewards](../packages/rewards/package.json) |
| [@bark/pnl](../packages/pnl/package.json) | — | — | — | — |
| [@bark/project](../packages/project/package.json) | — | — | — | — |
| [@bark/projection](../packages/projection/package.json) | [@bark/api](../packages/api/package.json), [@bark/bags](../packages/bags/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/market-intel](../packages/market-intel/package.json), [@bark/pumpfun](../packages/pumpfun/package.json), [@bark/pumpswap](../packages/pumpswap/package.json), [@bark/rpc](../packages/rpc/package.json), [@bark/runner](../packages/runner/package.json), [@bark/stream](../packages/stream/package.json), [@bark/telemetry](../packages/telemetry/package.json), [@bark/venues](../packages/venues/package.json) | — | — | [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/project](../packages/project/package.json), [@bark/solana](../packages/solana/package.json) |
| [@bark/pumpfun](../packages/pumpfun/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/pumpswap](../packages/pumpswap/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/quote](../packages/quote/package.json) | [@bark/frontier](../packages/frontier/package.json) | — | — | [@bark/execution](../packages/execution/package.json), [@bark/orderentry](../packages/orderentry/package.json) |
| [@bark/rewards](../packages/rewards/package.json) | — | — | — | — |
| [@bark/rpc](../packages/rpc/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/runner](../packages/runner/package.json) | [@bark/chart](../packages/chart/package.json), [@bark/indexer](../packages/indexer/package.json), [@bark/stream](../packages/stream/package.json), [@bark/telemetry](../packages/telemetry/package.json), [@bark/tokenpage](../packages/tokenpage/package.json) | — | — | — |
| [@bark/search](../packages/search/package.json) | [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/market](../packages/market/package.json), [@bark/messaging](../packages/messaging/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json) | — | — | — |
| [@bark/series](../packages/series/package.json) | — | — | — | — |
| [@bark/server](../packages/server/package.json) | [@bark/alerts](../packages/alerts/package.json), [@bark/api](../packages/api/package.json), [@bark/auth](../packages/auth/package.json), [@bark/chart](../packages/chart/package.json), [@bark/community](../packages/community/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/execution](../packages/execution/package.json), [@bark/frontier](../packages/frontier/package.json), [@bark/i18n](../packages/i18n/package.json), [@bark/labels](../packages/labels/package.json), [@bark/market-intel](../packages/market-intel/package.json), [@bark/messaging](../packages/messaging/package.json), [@bark/notify](../packages/notify/package.json), [@bark/paper](../packages/paper/package.json), [@bark/pnl](../packages/pnl/package.json), [@bark/runner](../packages/runner/package.json), [@bark/search](../packages/search/package.json), [@bark/stream](../packages/stream/package.json), [@bark/telemetry](../packages/telemetry/package.json), [@bark/tokenpage](../packages/tokenpage/package.json), [@bark/wallet-tracking](../packages/wallet-tracking/package.json), [@bark/webhooks](../packages/webhooks/package.json) | — | — | [@bark/evidence](../packages/evidence/package.json), [@bark/ledger](../packages/ledger/package.json), [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/market](../packages/market/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json), [@bark/quote](../packages/quote/package.json) |
| [@bark/simulate](../packages/simulate/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/solana](../packages/solana/package.json) | — | — | — | — |
| [@bark/stream](../packages/stream/package.json) | [@bark/chart](../packages/chart/package.json) | — | — | — |
| [@bark/support](../packages/support/package.json) | [@bark/compliance](../packages/compliance/package.json), [@bark/frontier](../packages/frontier/package.json), [@bark/project](../packages/project/package.json) | — | — | [@bark/community](../packages/community/package.json), [@bark/ledger](../packages/ledger/package.json), [@bark/lifecycle](../packages/lifecycle/package.json), [@bark/quote](../packages/quote/package.json) |
| [@bark/telemetry](../packages/telemetry/package.json) | [@bark/api](../packages/api/package.json), [@bark/support](../packages/support/package.json) | — | — | — |
| [@bark/tokenpage](../packages/tokenpage/package.json) | [@bark/chart](../packages/chart/package.json) | — | — | — |
| [@bark/txbuilder](../packages/txbuilder/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/venues](../packages/venues/package.json) | [@bark/frontier](../packages/frontier/package.json), [@bark/i18n](../packages/i18n/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/wallet](../packages/wallet/package.json) | [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/wallet-tracking](../packages/wallet-tracking/package.json) | [@bark/api](../packages/api/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/notify](../packages/notify/package.json), [@bark/projection](../packages/projection/package.json), [@bark/solana](../packages/solana/package.json) | — | — | — |
| [@bark/web](../apps/web/package.json) | [@bark/api-client](../packages/api-client/package.json), [@bark/community](../packages/community/package.json), [@bark/evidence](../packages/evidence/package.json), [@bark/frontier-gates](../packages/frontier-gates/package.json), [@bark/market](../packages/market/package.json), [@bark/paper](../packages/paper/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json) | — | — | — |
| [@bark/webhooks](../packages/webhooks/package.json) | [@bark/alerts](../packages/alerts/package.json), [@bark/compliance](../packages/compliance/package.json), [@bark/market](../packages/market/package.json), [@bark/notify](../packages/notify/package.json), [@bark/project](../packages/project/package.json), [@bark/projection](../packages/projection/package.json) | — | — | — |

<!-- workspace-graph:end -->

---

## Historical integration sketch

The following original notes predate the frontier boundary and round-3
process. They are not current integration recommendations, selected
economic policies, provider approvals or evidence of readiness. Consult
the current diagram and registers above instead.

### The short version

Vendor the four packages into Bark's monorepo, keep the package boundaries, and keep the rule
that only one layer talks to the network.

~~~text
            Bark UI / API
                 |
        @bark/market-intel      judgment, pure functions
                 |
           @bark/pumpfun        protocol truth, pure functions
                 |
           @bark/solana         bytes, addresses, money, RPC
                 |
        @bark/venues  ->  external HTTP
                 |
         @bark/cli           operator tooling over all of it
~~~

Two rules make the layering worth having:

1. **Pure layers stay pure.** @bark/pumpfun and @bark/market-intel never open a socket. That is
   what makes them testable against committed fixtures and safe to call from a request handler.
2. **Networks are injected.** Every client accepts a fetch implementation. Bark can route through
   its own proxy, add tracing, or replay captured traffic in tests without touching domain code.

---

### Why zero dependencies

The solana package has no runtime dependencies at all; the rest depend only on each other.

- No supply-chain surface in the hottest path of the product.
- No version skew with whatever web3.js Bark ends up on.
- Byte-level control: this code decodes accounts that a generic SDK does not model.

The cost is that Bark still needs a signer and transaction builder elsewhere. That is fine -
those belong to the execution layer, not to the decoding layer.

---

### The explainability contract

This is a product requirement expressed as an API shape.

~~~ts
const risk = assessRisk({ concentration, bundles, dev, liquidityUsd, holderCount });
~~~

Every assessment returns:

~~~ts
{
  score: 78,
  level: "critical",
  factors: [
    { id: "holder-concentration", weight: 0.25, severity: 0.93, detail: "Top 10 wallets hold 76.2% of supply" },
    { id: "bundled-entry", weight: 0.25, severity: 0.88, detail: "6 wallets bundled for 44.1% of observed tokens" }
  ]
}
~~~

Bark's stated standard is that AI-generated explanation must distinguish verified information
from estimates and speculation. The same standard should apply to numbers the product itself
computes. A score with no factors is a vendor opinion wearing a percentage sign.

---

### Where each package plugs in

**Launchpad service**

- quoteBuy / quoteSell for pricing previews and slippage bounds
- initialCurveState + DEFAULT_CURVE_PARAMS as the specification for Bark's own curve
- decodeBondingCurve for reconciliation jobs that verify on-chain state against the database

**Indexer**

- parsePumpTransaction for every signature touching a tracked mint
- decodeTradeEvent when replaying historical logs
- reconcile fees from balance deltas, never from the event's fee field

**Discovery**

- PumpLaunchWatcher over a websocket for a launch feed that needs no indexer: a create event
  arrives decoded, with mint, curve, creator and mayhem flag
- one subscription per program, because public endpoints reject multi-address subscriptions

**Terminal API**

- analyseConcentration behind the holders panel
- WalletClusterer behind "related wallets"
- detectBundles + assessRisk behind the risk badge, with factors exposed in the same response
- findLookalikes over the live launch feed: homoglyph folding and edit distance, returning the
  rule that matched so the UI can say *why* a token looks like another

**Venue layer**

- Jupiter and DexScreener for bootstrap data
- capability flags drive which panels render at all

---

### Testing strategy

The current generated source declaration inventory is **14869 tests, no network**.
It excludes standalone script tests; use the test runner for actual counts.
The following original three-tier sketch is historical.

Three tiers:

1. **Property tests** - base58 round-trips, curve invariants, PDA derivation against a known
   account.
2. **Golden fixtures** - a real mainnet transaction, a real curve account and the real global
   account, committed as hex and asserted field by field.
3. **Behaviour tests** - retry semantics with an injected fetch, bundle detection on synthetic
   buy sets, risk scoring on constructed extremes.

When the protocol changes, tier 2 fails first. That is the point.

---

### Suggested next steps (historical)

1. **Model rent in PnL.** Fees and rent are both deducted from a trader's balance; on the
   captured trade rent was 265,403 lamports against 35,897,834 of fees. Reconcile from balance
   deltas rather than summing fee fields.
2. **Version the decoders.** TradeEvent now ends in a variable-length ix_name and can carry a
   shareholder vector, so offsets are not stable past a point. Keep the length-keyed dispatch.
3. **Settle v2 curve derivation.** Either find the seed namespace or make curve discovery
   event-driven everywhere.
4. **Build a reconciler.** For every tracked mint, compare indexer state to on-chain reserves on
   a schedule. Divergence is the earliest signal of a decoder bug.
5. **Replace public RPC.** Everything here works against it, but the product should not.
