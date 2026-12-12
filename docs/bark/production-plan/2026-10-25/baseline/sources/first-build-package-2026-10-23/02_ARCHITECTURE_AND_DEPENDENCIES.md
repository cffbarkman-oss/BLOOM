# Architecture dependencies and delivery sequence

## Proposed implementation baseline

Use a TypeScript workspace with Next.js/React for desktop web and React Native/Expo development builds for mobile. Share domain schemas, fixed-point accounting, permission policies, transport contracts and design tokens; retain separate web/native components. A TypeScript application service with PostgreSQL is the proposed persistent authority for test profiles, events and paper ledgers. Keep execution workers separate from request handlers and client lifetimes. This is a recommendation, not a selected stack or an installation instruction.

[Next.js App Router documentation](https://nextjs.org/docs/app) supports the proposed React web structure. [Expo development-build documentation](https://docs.expo.dev/develop/development-builds/introduction/) provides a native development path. These sources do not establish compatibility of unselected wallet/media SDKs. Use development builds rather than relying on a limited generic preview client as proof of production integration. Choose pinned compatible versions during preflight; no latest-version assumption or automatic upgrade is authorized.

Start with a modular service rather than many separately deployed services. Boundaries: identity/profile; asset/evidence; paper/performance; authorization/mandates; execution/funding; social/entitlements; launchpad; notifications/operations. Persist one action identifier and per-step outcomes with transactional accounting. Monetary calculations use explicit denomination/precision and fixed-point arithmetic, not display-rounded floats. Provider adapters cannot authorize an action themselves; models propose actions and deterministic checks govern execution.

Recommended package shape, to create only after approval: apps/web, apps/mobile, services/api, services/worker, packages/domain, packages/design-tokens, packages/provider-contracts, fixtures and acceptance. The worker is a local scripted test process in Checkpoint 1, not unattended cloud infrastructure. A PostgreSQL local instance or separately approved isolated equivalent is needed; do not install or repurpose an existing service silently.

## Interfaces before providers

| Contract | Required information and behavior |
| --- | --- |
| Evidence | chain/asset identity, source, observation time, validity/freshness, method version, limitations, rights/retention tags |
| Wallet | account versus wallet identity, watch-only versus ownership, signing authority, recovery/exit status; test substitute cannot sign |
| Quote | exact assets/chains, amounts, minimum net receipt, gas/fees, validity, route identity, finality and recovery conditions |
| Action | immutable user intent, mandate version, allowed scope, aggregate budget, deduplication identifier, step receipts and actual outcome |
| Paper fill | source snapshot, simulator version, costs/impact/failure assumptions, fill quantities and attribution |
| Social | author/source identity, native versus X, audience, moderation state, holder/rank proof freshness and notification permission |
| Model | eligible plan, task type, evidence references, tool permissions, response schema, measured latency/cost fields; no signing authority |

Freeze fixtures and interfaces by version. New sources may add data without converting unknown states into false certainty. Account recovery cannot restore revoked trading authority silently. Shared mobile/desktop controls call the same authorization service.

## Dependency order and responsibilities

Roles below are functions to assign in implementation preflight, not people already appointed. One Bloom integrator owns merge/release decisions; individual work owners have bounded files/interfaces. Separate worktrees do not isolate services or provider budgets. This package does not dispatch agents or create another chat.

| Work | Depends on | Responsible function | Exit evidence |
| --- | --- | --- | --- |
| Repository and toolchain preflight | Owner review of stack and first-build scope | Integrator | authoritative checkout, preserved existing work, version/tooling plan, local ports/storage |
| Domain and design contract | preflight, current approved decisions | Integrator + product/design | schemas, mode labels, fixture inventory, desktop/mobile journeys |
| Paper and permission kernel | domain contract | Backend/accounting | golden ledger and permission invariants |
| Web/native clients and local social | domain contract, kernel | Client + backend | functioning persistent user journey and access controls |
| Funding/recovery and creator simulator | action contract, approved numerical fixtures | Execution/contract specialist | stage-aware accounting and recovery scenarios |
| Checkpoint review | preceding components | QA + integrator | acceptance report, limitations, reproducible setup and preserved changes |
| Live sources, custody and external adapters | ownership/rights/provider qualifications | Assigned integration/security owners | named tested capabilities and costs |
| Controlled live validation | independent review + explicit scope/budget | Security + operations + owner | bounded results and incident/recovery evidence |

## Blocking and nonblocking unknowns

Before scaffolding: reconcile the actual authoritative Bloom checkout/branch and existing cloud work; confirm no competing implementation; ratify the stack and iOS/Android target; verify local tools, licensing and isolated runtime; approve the concrete build authorization. The inspected local directory is documentation-only and is not proof that the remote repository is empty. Do not initialize a competing repository merely to remove this uncertainty.

Before dependent production features: recover exact approved strategy menu, seven mandate templates, rank ladder/thresholds/caps and earlier governance numbers. Existing local records explicitly mark recovery gaps. Continue unrelated foundation work using unscored/unavailable policy fields. Do not invent values or ask the owner to repeat decisions if the evidence can be retrieved.

Before real intelligence: settle shared-interface governance, field/source/rights inventory, permitted historical capture and prospective observations. Source availability and history requirements should be investigated early; they cannot be solved by choosing a better language model at the end. Robinhood receives its own highest-depth audit, not renamed Ethereum results.

Before real funds: select wallet/sign-in/recovery stack and enforceable exit/delegation design; bind exact route/provider/assets; qualify both launch paths, BNB stablecoin, native quotes and fee math; complete regional/access, security and economic reviews; fund operations and assign support/incident ownership. No source listing, code presence or provider audit alone passes these gates.

## Existing operating instruction reconciliation

Local CLAUDE.md contains older Home of Memecoins, Solana-first and late-launchpad statements. The owner's later explicit Home of DeFi, Solana/Robinhood and integrated eight-network scope supersede those product statements. Its isolation, no duplicate intelligence and current no-install/no-spend/no-signing boundaries remain. Before approved coding, add a precise current instruction/supersession map in the authoritative checkout; do not erase history or infer permission to inspect AstraSol. The user explicitly requested full-quality focus while doing authorized Bloom work; do not reduce effort based on stale waiting-state language.

## Model experiment trigger

Preserve the existing experiment/preflight artifacts and their later workload extension. Recommend notifying the owner during active project review when representative five-area research, portfolio questions, token descriptions and permission-checked agent workflows exist; tier entitlements and instrumented quality/cost/latency tests are ready; sources/rights are adequate; current candidates/prices and held-out evaluation are refreshed. Allow remediation time before release. This package creates no scheduled monitor or paid run. The prospective data-availability pilot is a separate earlier dependency, not the broad model experiment.
