# Pinned repository investigation

Observed 2026-10-25. **38 repositories, 336 saved source/configuration/license files. Static inspection only; no repository was installed or executed and no runtime/security benchmark passed.** The file inventory records what was available, not an assertion every line was audited. Deep review concentrated on the four foundation candidates and security-sensitive signing/agent/protocol paths.

Classes: A whole-application fork; B extract/adapt; C library/SDK/tool integration; D study and independently implement; E original implementation justified by requirements. No A candidate is currently selected. All C/B choices remain conditional on exact release, compatibility, provenance and tests. [Foundation comparison](04-FOUNDATIONS.md) and [reuse rules](03-OWNERSHIP-AND-REUSE.md) govern adoption.

## 0xfnzero/pumpfun-sdk
- Source: [c3064a71cbd2](https://github.com/0xfnzero/pumpfun-sdk/tree/c3064a71cbd26be86d2e0d001f4f9b32a37ea70b); [saved inventory](research/repositories/0xfnzero__pumpfun-sdk/record.json).
- Observed license: MIT. Recommended class: **C/D**.
- Reuse value: Rust protocol transaction construction.
- Qualification / tradeoff: Payer is Arc<Keypair>; cannot import its signing architecture wholesale; verify maintained upstream and current instruction compatibility.
- Saved evidence: [src/accounts/bonding_curve.rs](research/repositories/0xfnzero__pumpfun-sdk/files/src/accounts/bonding_curve.rs), [src/accounts/global.rs](research/repositories/0xfnzero__pumpfun-sdk/files/src/accounts/global.rs), [src/accounts/mod.rs](research/repositories/0xfnzero__pumpfun-sdk/files/src/accounts/mod.rs), [src/lib.rs](research/repositories/0xfnzero__pumpfun-sdk/files/src/lib.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## ErTasselli/OpenTerminal
- Source: [aed097c680cd](https://github.com/ErTasselli/OpenTerminal/tree/aed097c680cd8ec1c391ae06966babe7d6d91fc6); [saved inventory](research/repositories/ErTasselli__OpenTerminal/record.json).
- Observed license: MIT. Recommended class: **B**.
- Reuse value: Workspace/chart/cache patterns.
- Qualification / tradeoff: Shared API key and SQLite REAL portfolio schema need replacement; see foundation comparison.
- Saved evidence: [server/src/auth.ts](research/repositories/ErTasselli__OpenTerminal/files/server/src/auth.ts), [server/src/cache.test.ts](research/repositories/ErTasselli__OpenTerminal/files/server/src/cache.test.ts), [server/src/cache.ts](research/repositories/ErTasselli__OpenTerminal/files/server/src/cache.ts), [server/src/concurrency.test.ts](research/repositories/ErTasselli__OpenTerminal/files/server/src/concurrency.test.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## MeteoraAg/dlmm-sdk
- Source: [af36dd53ab18](https://github.com/MeteoraAg/dlmm-sdk/tree/af36dd53ab180783ccecda306926189a4700953c); [saved inventory](research/repositories/MeteoraAg__dlmm-sdk/record.json).
- Observed license: ts-client package declares ISC; no root license file found. Recommended class: **C conditional**.
- Reuse value: DLMM pool and liquidity math.
- Qualification / tradeoff: Resolve exact distribution license/notice and dependencies; pinned package 1.9.15 uses Anchor 0.31 and web3 1.x.
- Saved evidence: [cli/src/args.rs](research/repositories/MeteoraAg__dlmm-sdk/files/cli/src/args.rs), [cli/src/instructions/add_liquidity.rs](research/repositories/MeteoraAg__dlmm-sdk/files/cli/src/instructions/add_liquidity.rs), [cli/src/instructions/admin/close_claim_protocol_fee_operator.rs](research/repositories/MeteoraAg__dlmm-sdk/files/cli/src/instructions/admin/close_claim_protocol_fee_operator.rs), [commons/src/lib.rs](research/repositories/MeteoraAg__dlmm-sdk/files/commons/src/lib.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## TanStack/query
- Source: [7151c20f6f78](https://github.com/TanStack/query/tree/7151c20f6f78de92697e92df63260ee986246b15); [saved inventory](research/repositories/TanStack__query/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Server-state cache/retry/invalidation.
- Qualification / tradeoff: Never retry economic writes blindly or treat stale cache as financial authority.
- Saved evidence: [examples/angular/auto-refetching/src/app/app.component.ts](research/repositories/TanStack__query/files/examples/angular/auto-refetching/src/app/app.component.ts), [examples/angular/auto-refetching/src/app/app.config.ts](research/repositories/TanStack__query/files/examples/angular/auto-refetching/src/app/app.config.ts), [examples/angular/auto-refetching/src/app/components/auto-refetching.component.ts](research/repositories/TanStack__query/files/examples/angular/auto-refetching/src/app/components/auto-refetching.component.ts), [packages/angular-query-experimental/src/__tests__/infinite-query-options.test-d.ts](research/repositories/TanStack__query/files/packages/angular-query-experimental/src/__tests__/infinite-query-options.test-d.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## TanStack/table
- Source: [c14e0221b1e6](https://github.com/TanStack/table/tree/c14e0221b1e656c7bb35e7b3d4cdf188719a3599); [saved inventory](research/repositories/TanStack__table/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Headless dense table state/model.
- Qualification / tradeoff: Virtualization, streaming and accessibility remain integration work.
- Saved evidence: [examples/alpine/aggregation/src/main.ts](research/repositories/TanStack__table/files/examples/alpine/aggregation/src/main.ts), [examples/alpine/aggregation/src/makeData.ts](research/repositories/TanStack__table/files/examples/alpine/aggregation/src/makeData.ts), [examples/alpine/aggregation/src/vite-env.d.ts](research/repositories/TanStack__table/files/examples/alpine/aggregation/src/vite-env.d.ts), [examples/alpine/aggregation/tests/e2e/smoke.spec.ts](research/repositories/TanStack__table/files/examples/alpine/aggregation/tests/e2e/smoke.spec.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## Valkey-io/valkey
- Source: [668d875ca40d](https://github.com/Valkey-io/valkey/tree/668d875ca40dce5c6aff52a33112e0ef26a253fd); [saved inventory](research/repositories/Valkey-io__valkey/record.json).
- Observed license: BSD-3-Clause. Recommended class: **C conditional**.
- Reuse value: Disposable cache/rate coordination.
- Qualification / tradeoff: Not financial source of truth; fail/restart and queue durability semantics explicitly tested.
- Saved evidence: [deps/gtest-parallel/gtest_parallel.py](research/repositories/Valkey-io__valkey/files/deps/gtest-parallel/gtest_parallel.py), [deps/gtest-parallel/gtest_parallel_mocks.py](research/repositories/Valkey-io__valkey/files/deps/gtest-parallel/gtest_parallel_mocks.py), [deps/jemalloc/src/ticker.py](research/repositories/Valkey-io__valkey/files/deps/jemalloc/src/ticker.py), [src/modules/lua/engine_lua.c](research/repositories/Valkey-io__valkey/files/src/modules/lua/engine_lua.c).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## anza-xyz/agave
- Source: [fc97277140a7](https://github.com/anza-xyz/agave/tree/fc97277140a71d16ea3cfe7e14057690011d8374); [saved inventory](research/repositories/anza-xyz__agave/record.json).
- Observed license: Apache-2.0. Recommended class: **D**.
- Reuse value: Current validator/runtime semantics.
- Qualification / tradeoff: Do not run a validator merely to build Bark; infrastructure operations separate.
- Saved evidence: [account-decoder/src/lib.rs](research/repositories/anza-xyz__agave/files/account-decoder/src/lib.rs), [account-decoder-client-types/src/lib.rs](research/repositories/anza-xyz__agave/files/account-decoder-client-types/src/lib.rs), [account-decoder-client-types/src/token.rs](research/repositories/anza-xyz__agave/files/account-decoder-client-types/src/token.rs), [accounts-db/src/accounts_db/tests/append_vec.rs](research/repositories/anza-xyz__agave/files/accounts-db/src/accounts_db/tests/append_vec.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## anza-xyz/kit
- Source: [252cca885dda](https://github.com/anza-xyz/kit/tree/252cca885dda6b95a77b6e548b33ef0a2e7f1148); [saved inventory](research/repositories/anza-xyz__kit/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Modern Solana transaction/RPC primitives.
- Qualification / tradeoff: Qualify adapter/SDK version interoperability; no automatic transaction authorization.
- Saved evidence: [docs/src/app/(home)/layout.tsx](research/repositories/anza-xyz__kit/files/docs/src/app/%28home%29/layout.tsx), [docs/src/app/(home)/page/code.tsx](research/repositories/anza-xyz__kit/files/docs/src/app/%28home%29/page/code.tsx), [docs/src/app/(home)/page.tsx](research/repositories/anza-xyz__kit/files/docs/src/app/%28home%29/page.tsx), [examples/react-app/src/__test-utils__/render.tsx](research/repositories/anza-xyz__kit/files/examples/react-app/src/__test-utils__/render.tsx).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## anza-xyz/wallet-adapter
- Source: [3663416165b9](https://github.com/anza-xyz/wallet-adapter/tree/3663416165b9a1af734c451e588b40cacd7091c1); [saved inventory](research/repositories/anza-xyz__wallet-adapter/record.json).
- Observed license: Apache-2.0. Recommended class: **C**.
- Reuse value: External wallet connection UI/adapters.
- Qualification / tradeoff: Connection is not permission for unattended trades; mobile/provider support separately tested.
- Saved evidence: [packages/core/base/src/adapter.ts](research/repositories/anza-xyz__wallet-adapter/files/packages/core/base/src/adapter.ts), [packages/core/base/src/errors.ts](research/repositories/anza-xyz__wallet-adapter/files/packages/core/base/src/errors.ts), [packages/core/base/src/index.ts](research/repositories/anza-xyz__wallet-adapter/files/packages/core/base/src/index.ts), [packages/core/base/src/types.ts](research/repositories/anza-xyz__wallet-adapter/files/packages/core/base/src/types.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## blixvip/blixtrade
- Source: [f37ddcc89557](https://github.com/blixvip/blixtrade/tree/f37ddcc89557a2eeb4de8e30ac916bffc547d015); [saved inventory](research/repositories/blixvip__blixtrade/record.json).
- Observed license: MIT root. Recommended class: **B/D**.
- Reuse value: UI, freshness and fee-test patterns.
- Qualification / tradeoff: Exclude third-party signed-in session relay; vault recovery/control not qualified.
- Saved evidence: [server/accounts.js](research/repositories/blixvip__blixtrade/files/server/accounts.js), [server/chart-data.js](research/repositories/blixvip__blixtrade/files/server/chart-data.js), [server/fee-ledger.js](research/repositories/blixvip__blixtrade/files/server/fee-ledger.js), [server/fomorelay.js](research/repositories/blixvip__blixtrade/files/server/fomorelay.js).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## cytoscape/cytoscape.js
- Source: [9aab1b448964](https://github.com/cytoscape/cytoscape.js/tree/9aab1b4489645c15e82fce71fdce738f58d8165d); [saved inventory](research/repositories/cytoscape__cytoscape.js/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Wallet/project relationship graph.
- Qualification / tradeoff: Graph edges must preserve uncertain versus established relationships; large graph performance qualify.
- Saved evidence: [src/extensions/renderer/canvas/webgl/misc-upscaler.js](research/repositories/cytoscape__cytoscape.js/files/src/extensions/renderer/canvas/webgl/misc-upscaler.js).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## dexterm-xyz/dexterm
- Source: [4d59eb617f54](https://github.com/dexterm-xyz/dexterm/tree/4d59eb617f54cfc81ad70935d09437e0472d2f20); [saved inventory](research/repositories/dexterm-xyz__dexterm/record.json).
- Observed license: AGPL-3.0-only root. Recommended class: **D**.
- Reuse value: Agent gate and audit/replay design.
- Qualification / tradeoff: CLI-first and copyleft review needed before any extraction.
- Saved evidence: [packages/agents/src/audit.ts](research/repositories/dexterm-xyz__dexterm/files/packages/agents/src/audit.ts), [packages/agents/src/bus.ts](research/repositories/dexterm-xyz__dexterm/files/packages/agents/src/bus.ts), [packages/agents/src/executor.ts](research/repositories/dexterm-xyz__dexterm/files/packages/agents/src/executor.ts), [packages/agents/src/gate.ts](research/repositories/dexterm-xyz__dexterm/files/packages/agents/src/gate.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## grafana/k6
- Source: [0b531ff2325b](https://github.com/grafana/k6/tree/0b531ff2325b29e195d1e9eae31e1d159d0b53ea); [saved inventory](research/repositories/grafana__k6/record.json).
- Observed license: AGPL-3.0. Recommended class: **C development tool**.
- Reuse value: Load and fault scenarios.
- Qualification / tradeoff: Use as separate qualified test tool; cloud pricing and redistributed modifications separately reviewed.
- Saved evidence: [examples/source_map/typescript_template/test1.ts](research/repositories/grafana__k6/files/examples/source_map/typescript_template/test1.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## helius-labs/helius-sdk
- Source: [8560889fffe1](https://github.com/helius-labs/helius-sdk/tree/8560889fffe1af14d69e99d001cec29196756b87); [saved inventory](research/repositories/helius-labs__helius-sdk/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Read RPC, streams and normalized observations.
- Qualification / tradeoff: SDK also exposes account/payment tools; expose only approved operations and qualify paid limits.
- Saved evidence: [examples/helius/getLatestBlockhash.ts](research/repositories/helius-labs__helius-sdk/files/examples/helius/getLatestBlockhash.ts), [examples/zk/getLatestCompressionSignatures.ts](research/repositories/helius-labs__helius-sdk/files/examples/zk/getLatestCompressionSignatures.ts), [src/admin/client.eager.ts](research/repositories/helius-labs__helius-sdk/files/src/admin/client.eager.ts), [src/admin/client.ts](research/repositories/helius-labs__helius-sdk/files/src/admin/client.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## laanito/OpenTerminalUI
- Source: [2aa8747c246e](https://github.com/laanito/OpenTerminalUI/tree/2aa8747c246ef2191985b218463c13c9a215724b); [saved inventory](research/repositories/laanito__OpenTerminalUI/record.json).
- Observed license: MIT. Recommended class: **B/D**.
- Reuse value: Provider abstraction and analytical UI.
- Qualification / tradeoff: Equities-oriented contracts and float conversions; not a financial ledger.
- Saved evidence: [backend/adapters/base.py](research/repositories/laanito__OpenTerminalUI/files/backend/adapters/base.py), [backend/adapters/crypto.py](research/repositories/laanito__OpenTerminalUI/files/backend/adapters/crypto.py), [backend/adapters/provider_contracts.py](research/repositories/laanito__OpenTerminalUI/files/backend/adapters/provider_contracts.py), [backend/api/routes/backtest.py](research/repositories/laanito__OpenTerminalUI/files/backend/api/routes/backtest.py).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## lalalune/daosfun-source
- Source: [a39151699bcf](https://github.com/lalalune/daosfun-source/tree/a39151699bcf1479c1a7a9e09daf522e91794831); [saved inventory](research/repositories/lalalune__daosfun-source/record.json).
- Observed license: No license file found. Recommended class: **D**.
- Reuse value: Protocol/security behavior study.
- Qualification / tradeoff: Security document retains audit findings; not a secured production fork.
- Saved evidence: [programs/dao-v1/src/bonding_handlers.rs](research/repositories/lalalune__daosfun-source/files/programs/dao-v1/src/bonding_handlers.rs), [programs/dao-v1/src/cosign_instructions/cosign_init.rs](research/repositories/lalalune__daosfun-source/files/programs/dao-v1/src/cosign_instructions/cosign_init.rs), [programs/dao-v1/src/cosign_instructions/cosign_update_signer.rs](research/repositories/lalalune__daosfun-source/files/programs/dao-v1/src/cosign_instructions/cosign_update_signer.rs), [programs/dao-v1/src/lib.rs](research/repositories/lalalune__daosfun-source/files/programs/dao-v1/src/lib.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## lalalune/pumpfun-source
- Source: [b4e344536977](https://github.com/lalalune/pumpfun-source/tree/b4e344536977d45e982259f1d7690c751c57b423); [saved inventory](research/repositories/lalalune__pumpfun-source/record.json).
- Observed license: No license file found. Recommended class: **D**.
- Reuse value: Reconstructed protocol hypotheses.
- Qualification / tradeoff: README explicitly incomplete/not deployable; independent validation required, never deploy reconstructed contracts.
- Saved evidence: [programs/mayhem/src/lib.rs](research/repositories/lalalune__pumpfun-source/files/programs/mayhem/src/lib.rs), [programs/pump/src/lib.rs](research/repositories/lalalune__pumpfun-source/files/programs/pump/src/lib.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## microsoft/playwright
- Source: [8c1b148f3d73](https://github.com/microsoft/playwright/tree/8c1b148f3d73120aa90f10119920358062fda177); [saved inventory](research/repositories/microsoft__playwright/record.json).
- Observed license: Apache-2.0. Recommended class: **C**.
- Reuse value: Browser journeys, screenshots and accessibility integration.
- Qualification / tradeoff: Browser emulation does not certify native iOS/Android hardware behavior.
- Saved evidence: [examples/github-api/tests/test-api.spec.ts](research/repositories/microsoft__playwright/files/examples/github-api/tests/test-api.spec.ts), [examples/svgomg/tests/example.spec.ts](research/repositories/microsoft__playwright/files/examples/svgomg/tests/example.spec.ts), [packages/dashboard/src/annotateView.tsx](research/repositories/microsoft__playwright/files/packages/dashboard/src/annotateView.tsx), [packages/dashboard/src/annotationImage.ts](research/repositories/microsoft__playwright/files/packages/dashboard/src/annotationImage.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## morluto/rea
- Source: [a0ddb83e453a](https://github.com/morluto/rea/tree/a0ddb83e453aab10163dea75f514d3cc7a1c95d5); [saved inventory](research/repositories/morluto__rea/record.json).
- Observed license: MIT root; transitive licenses vary. Recommended class: **C optional**.
- Reuse value: Authorized artifact inspection.
- Qualification / tradeoff: Isolated version-pinned tool with narrow filesystem/network scope; no session extraction, access bypass or blind install scripts.
- Saved evidence: [bridge/mitmproxy/test_capture.py](research/repositories/morluto__rea/files/bridge/mitmproxy/test_capture.py), [bridge/native/test_rea_lldb_tracer.py](research/repositories/morluto__rea/files/bridge/native/test_rea_lldb_tracer.py), [src/adb/AdbCommand.ts](research/repositories/morluto__rea/files/src/adb/AdbCommand.ts), [src/adb/AdbConfiguration.ts](research/repositories/morluto__rea/files/src/adb/AdbConfiguration.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## motiondivision/motion
- Source: [fa2079f10135](https://github.com/motiondivision/motion/tree/fa2079f101353f1fa1c9463f5ba9709a0ca3d3bf); [saved inventory](research/repositories/motiondivision__motion/record.json).
- Observed license: MIT core. Recommended class: **C**.
- Reuse value: Web interactions and layout transitions.
- Qualification / tradeoff: Load selectively, reduced motion and frame budgets; not automatically native-mobile compatible.
- Saved evidence: [dev/next/app/arcs/page.tsx](research/repositories/motiondivision__motion/files/dev/next/app/arcs/page.tsx), [dev/next/app/client-boundary.tsx](research/repositories/motiondivision__motion/files/dev/next/app/client-boundary.tsx), [dev/next/app/layout-id/page.tsx](research/repositories/motiondivision__motion/files/dev/next/app/layout-id/page.tsx), [dev/react/src/tests/animate-autoplay-false.tsx](research/repositories/motiondivision__motion/files/dev/react/src/tests/animate-autoplay-false.tsx).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## pump-fun/pump-public-docs
- Source: [639b87fb45c3](https://github.com/pump-fun/pump-public-docs/tree/639b87fb45c3adeffa6f7c4a1bf0cb85e392bf22); [saved inventory](research/repositories/pump-fun__pump-public-docs/record.json).
- Observed license: No repository license file found. Recommended class: **C/D**.
- Reuse value: Official protocol documentation and IDL.
- Qualification / tradeoff: Pinned IDL exposes 56 instructions including buy/create/migrate and reward variants; match deployed program and obtain needed usage rights.
- Saved evidence: [idl/pump.json](research/repositories/pump-fun__pump-public-docs/files/idl/pump.json).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## radix-ui/primitives
- Source: [eb3a2b709129](https://github.com/radix-ui/primitives/tree/eb3a2b7091293e27df8f9ba906632d8daa3d81a3); [saved inventory](research/repositories/radix-ui__primitives/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Accessible low-level interactive components.
- Qualification / tradeoff: Actual combinations, dense shortcuts and modals still need user testing.
- Saved evidence: [apps/ssr-testing/app/accessible-icon/page.tsx](research/repositories/radix-ui__primitives/files/apps/ssr-testing/app/accessible-icon/page.tsx), [apps/ssr-testing/app/accordion/page.tsx](research/repositories/radix-ui__primitives/files/apps/ssr-testing/app/accordion/page.tsx), [packages/core/env-check/src/index.ts](research/repositories/radix-ui__primitives/files/packages/core/env-check/src/index.ts), [packages/core/env-check/src/internal/is-development.false.ts](research/repositories/radix-ui__primitives/files/packages/core/env-check/src/internal/is-development.false.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## raydium-io/raydium-sdk-V2
- Source: [e2e8bcd86518](https://github.com/raydium-io/raydium-sdk-V2/tree/e2e8bcd865189c994682a9477ec8eaf1e2da8aaf); [saved inventory](research/repositories/raydium-io__raydium-sdk-V2/record.json).
- Observed license: GPL-3.0 license text. Recommended class: **C/D conditional**.
- Reuse value: Raydium routing/pool API patterns.
- Qualification / tradeoff: Official SDK is not automatically permissive; license compatibility and current fee/program behavior must pass before adoption.
- Saved evidence: [src/api/api.ts](research/repositories/raydium-io__raydium-sdk-V2/files/src/api/api.ts), [src/api/index.ts](research/repositories/raydium-io__raydium-sdk-V2/files/src/api/index.ts), [src/api/type.ts](research/repositories/raydium-io__raydium-sdk-V2/files/src/api/type.ts), [src/index.ts](research/repositories/raydium-io__raydium-sdk-V2/files/src/index.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## rckprtr/pumpdotfun-sdk
- Source: [3507b88e7c63](https://github.com/rckprtr/pumpdotfun-sdk/tree/3507b88e7c6371ec42cc111226b6e07bc599b867); [saved inventory](research/repositories/rckprtr__pumpdotfun-sdk/record.json).
- Observed license: MIT. Recommended class: **C/D**.
- Reuse value: TypeScript protocol construction.
- Qualification / tradeoff: Anchor/web3 dependency and old API assumptions require replay against current IDL.
- Saved evidence: [src/IDL/index.ts](research/repositories/rckprtr__pumpdotfun-sdk/files/src/IDL/index.ts), [src/IDL/pump-fun.ts](research/repositories/rckprtr__pumpdotfun-sdk/files/src/IDL/pump-fun.ts), [src/amm.ts](research/repositories/rckprtr__pumpdotfun-sdk/files/src/amm.ts), [src/pumpfun.ts](research/repositories/rckprtr__pumpdotfun-sdk/files/src/pumpfun.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## react-grid-layout/react-grid-layout
- Source: [866f646fe998](https://github.com/react-grid-layout/react-grid-layout/tree/866f646fe9989f604a0d26dba756fab630f07d23); [saved inventory](research/repositories/react-grid-layout__react-grid-layout/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Desktop saved/resizable workspace.
- Qualification / tradeoff: Separate mobile layout; keyboard/resizing/serialization migration require tests.
- Saved evidence: [src/core/calculate.ts](research/repositories/react-grid-layout__react-grid-layout/files/src/core/calculate.ts), [src/core/collision.ts](research/repositories/react-grid-layout__react-grid-layout/files/src/core/collision.ts), [src/core/compact-compat.ts](research/repositories/react-grid-layout__react-grid-layout/files/src/core/compact-compat.ts), [src/core/index.ts](research/repositories/react-grid-layout__react-grid-layout/files/src/core/index.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## recharts/recharts
- Source: [bb1a3751c683](https://github.com/recharts/recharts/tree/bb1a3751c683468b9349956c958413956acc92f1); [saved inventory](research/repositories/recharts__recharts/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Portfolio/analytics charts.
- Qualification / tradeoff: Not tick-level trading renderer; financial precision remains in domain layer.
- Saved evidence: [omnidoc/confusing-defaults.spec.ts](research/repositories/recharts__recharts/files/omnidoc/confusing-defaults.spec.ts), [omnidoc/cross-component-prop-comments.spec.ts](research/repositories/recharts__recharts/files/omnidoc/cross-component-prop-comments.spec.ts), [src/animation/AnimatedItems.tsx](research/repositories/recharts__recharts/files/src/animation/AnimatedItems.tsx), [src/animation/AnimationController.ts](research/repositories/recharts__recharts/files/src/animation/AnimationController.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## sendaifun/solana-agent-kit
- Source: [1254fe550872](https://github.com/sendaifun/solana-agent-kit/tree/1254fe550872ee48d42f168fc8ca854c87ab6eff); [saved inventory](research/repositories/sendaifun__solana-agent-kit/record.json).
- Observed license: Apache-2.0. Recommended class: **C/D**.
- Reuse value: Action vocabulary and tool adapters.
- Qualification / tradeoff: Raw transaction executors/key-bearing examples must sit behind Bark deterministic policy, never agent-held root authority.
- Saved evidence: [examples/defi/wormhole-nextjs-agent/app/api/chat/route.ts](research/repositories/sendaifun__solana-agent-kit/files/examples/defi/wormhole-nextjs-agent/app/api/chat/route.ts), [examples/defi/wormhole-nextjs-agent/app/layout.tsx](research/repositories/sendaifun__solana-agent-kit/files/examples/defi/wormhole-nextjs-agent/app/layout.tsx), [examples/defi/wormhole-nextjs-agent/app/page.tsx](research/repositories/sendaifun__solana-agent-kit/files/examples/defi/wormhole-nextjs-agent/app/page.tsx), [examples/misc/privy-server-wallet-agent/lib/ai/models.test.ts](research/repositories/sendaifun__solana-agent-kit/files/examples/misc/privy-server-wallet-agent/lib/ai/models.test.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## shadcn-ui/ui
- Source: [481d52337474](https://github.com/shadcn-ui/ui/tree/481d523374745e77d0cf9c53a4115ab5dd7c8481); [saved inventory](research/repositories/shadcn-ui__ui/record.json).
- Observed license: MIT. Recommended class: **B**.
- Reuse value: Accessible composable UI starting points.
- Qualification / tradeoff: Own copied component updates, accessibility and art; default theme is not Bark design.
- Saved evidence: [apps/v4/app/(app)/(create)/components/accent-picker.tsx](research/repositories/shadcn-ui__ui/files/apps/v4/app/%28app%29/%28create%29/components/accent-picker.tsx), [apps/v4/app/(app)/(create)/components/action-menu.tsx](research/repositories/shadcn-ui__ui/files/apps/v4/app/%28app%29/%28create%29/components/action-menu.tsx), [apps/v4/app/(app)/(create)/components/base-color-picker.tsx](research/repositories/shadcn-ui__ui/files/apps/v4/app/%28app%29/%28create%29/components/base-color-picker.tsx), [apps/v4/app/(app)/(create)/init/route.test.ts](research/repositories/shadcn-ui__ui/files/apps/v4/app/%28app%29/%28create%29/init/route.test.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## solana-foundation/explorer
- Source: [d2fa02c0a88e](https://github.com/solana-foundation/explorer/tree/d2fa02c0a88ed0f516b285f2df7ca86ceed041bc); [saved inventory](research/repositories/solana-foundation__explorer/record.json).
- Observed license: MIT. Recommended class: **B/D**.
- Reuse value: Transaction inspection and account views.
- Qualification / tradeoff: Explorer RPC assumptions and data services are not a redistribution contract.
- Saved evidence: [app/@analytics/WebVitalsReporter.tsx](research/repositories/solana-foundation__explorer/files/app/%40analytics/WebVitalsReporter.tsx), [app/@analytics/__tests__/default.spec.tsx](research/repositories/solana-foundation__explorer/files/app/%40analytics/__tests__/default.spec.tsx), [app/@analytics/default.tsx](research/repositories/solana-foundation__explorer/files/app/%40analytics/default.tsx), [app/__tests__/card-harness.tsx](research/repositories/solana-foundation__explorer/files/app/__tests__/card-harness.tsx).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## solana-labs/solana
- Source: [7700cb3128c1](https://github.com/solana-labs/solana/tree/7700cb3128c1f19820de67b81aa45d18f73d2ac0); [saved inventory](research/repositories/solana-labs__solana/record.json).
- Observed license: Apache-2.0; archived. Recommended class: **D**.
- Reuse value: Historical behavior and compatibility reference.
- Qualification / tradeoff: Archived repository; do not select as maintained current SDK/runtime.
- Saved evidence: [account-decoder/src/lib.rs](research/repositories/solana-labs__solana/files/account-decoder/src/lib.rs), [account-decoder/src/parse_account_data.rs](research/repositories/solana-labs__solana/files/account-decoder/src/parse_account_data.rs), [account-decoder/src/parse_address_lookup_table.rs](research/repositories/solana-labs__solana/files/account-decoder/src/parse_address_lookup_table.rs), [accounts-db/src/append_vec/test_utils.rs](research/repositories/solana-labs__solana/files/accounts-db/src/append_vec/test_utils.rs).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## solana-program/token
- Source: [57bd873fdec3](https://github.com/solana-program/token/tree/57bd873fdec3f6c7585068b190f6122e998cd4df); [saved inventory](research/repositories/solana-program__token/record.json).
- Observed license: Apache-2.0. Recommended class: **C/D**.
- Reuse value: Canonical token instruction behavior.
- Qualification / tradeoff: Token-2022 extensions and authority decoding need separate exact program/version coverage.
- Saved evidence: [clients/js/src/batch.ts](research/repositories/solana-program__token/files/clients/js/src/batch.ts), [clients/js/src/createMint.ts](research/repositories/solana-program__token/files/clients/js/src/createMint.ts), [clients/js/src/index.ts](research/repositories/solana-program__token/files/clients/js/src/index.ts), [clients/js/test/_setup.ts](research/repositories/solana-program__token/files/clients/js/test/_setup.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## temporalio/sdk-typescript
- Source: [9c0cd81842fa](https://github.com/temporalio/sdk-typescript/tree/9c0cd81842fa40b9a1be5d6a68500b04bb1e7cbc); [saved inventory](research/repositories/temporalio__sdk-typescript/record.json).
- Observed license: MIT SDK. Recommended class: **C later if justified**.
- Reuse value: Durable long-running workflow coordination.
- Qualification / tradeoff: Requires service/operations; workflow replay cannot substitute financial idempotency and reconciliation.
- Saved evidence: [contrib/ai-sdk/src/index.ts](research/repositories/temporalio__sdk-typescript/files/contrib/ai-sdk/src/index.ts), [contrib/ai-sdk/src/workflow.ts](research/repositories/temporalio__sdk-typescript/files/contrib/ai-sdk/src/workflow.ts), [contrib/external-storage-gcs/src/__tests__/test-driver.ts](research/repositories/temporalio__sdk-typescript/files/contrib/external-storage-gcs/src/__tests__/test-driver.ts), [contrib/external-storage-gcs-google-sdk/src/__tests__/test-google-cloud-client.ts](research/repositories/temporalio__sdk-typescript/files/contrib/external-storage-gcs-google-sdk/src/__tests__/test-google-cloud-client.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## tradingview/lightweight-charts
- Source: [c9ec1cec2558](https://github.com/tradingview/lightweight-charts/tree/c9ec1cec25583a0200f3c85ad9019d19c1d65f97); [saved inventory](research/repositories/tradingview__lightweight-charts/record.json).
- Observed license: Apache-2.0 plus NOTICE/attribution requirements. Recommended class: **C**.
- Reuse value: Fast financial series renderer.
- Qualification / tradeoff: Not full TradingView Trading Platform; implement/qualify approved Bark-native tools and preserve required notices/link attribution.
- Saved evidence: [indicator-examples/src/helpers/assertions.ts](research/repositories/tradingview__lightweight-charts/files/indicator-examples/src/helpers/assertions.ts), [indicator-examples/src/helpers/closest-index.ts](research/repositories/tradingview__lightweight-charts/files/indicator-examples/src/helpers/closest-index.ts), [indicator-examples/src/helpers/merge.ts](research/repositories/tradingview__lightweight-charts/files/indicator-examples/src/helpers/merge.ts), [packages/lwc-plugin-accessibility/tests/type-checks/api.ts](research/repositories/tradingview__lightweight-charts/files/packages/lwc-plugin-accessibility/tests/type-checks/api.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## vitest-dev/vitest
- Source: [d7c7ffca1452](https://github.com/vitest-dev/vitest/tree/d7c7ffca1452b6d910b02a38a80e824f4fba1293); [saved inventory](research/repositories/vitest-dev__vitest/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Unit/property/contract test harness.
- Qualification / tradeoff: Tests must exercise outcomes and adversarial cases, not just implementation shape.
- Saved evidence: [examples/basic/src/basic.ts](research/repositories/vitest-dev__vitest/files/examples/basic/src/basic.ts), [examples/basic/test/basic.test.ts](research/repositories/vitest-dev__vitest/files/examples/basic/test/basic.test.ts), [examples/basic/test/suite.test.ts](research/repositories/vitest-dev__vitest/files/examples/basic/test/suite.test.ts), [examples/fastify/src/app.ts](research/repositories/vitest-dev__vitest/files/examples/fastify/src/app.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## wagmi-dev/wagmi
- Source: [c1cc6c93d3d4](https://github.com/wagmi-dev/wagmi/tree/c1cc6c93d3d4c102dc29ebb47c4ebb5b272998d0); [saved inventory](research/repositories/wagmi-dev__wagmi/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: React EVM wallet/session hooks.
- Qualification / tradeoff: External connection and embedded signing remain distinct user-controlled permissions.
- Saved evidence: [packages/cli/src/cli.ts](research/repositories/wagmi-dev__wagmi/files/packages/cli/src/cli.ts), [packages/cli/src/commands/generate.test.ts](research/repositories/wagmi-dev__wagmi/files/packages/cli/src/commands/generate.test.ts), [packages/cli/src/commands/generate.ts](research/repositories/wagmi-dev__wagmi/files/packages/cli/src/commands/generate.ts), [packages/cli/src/commands/init.test.ts](research/repositories/wagmi-dev__wagmi/files/packages/cli/src/commands/init.test.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## wevm/viem
- Source: [2867b2a88458](https://github.com/wevm/viem/tree/2867b2a88458044af6aa84fc5494539eab05e143); [saved inventory](research/repositories/wevm__viem/record.json).
- Observed license: MIT. Recommended class: **C**.
- Reuse value: Typed EVM RPC/ABI and transaction primitives.
- Qualification / tradeoff: Chain-specific semantics and simulation differences must qualify; no automatic chain support claim.
- Saved evidence: [environments/next/src/app/client.tsx](research/repositories/wevm__viem/files/environments/next/src/app/client.tsx), [environments/next/src/app/layout.tsx](research/repositories/wevm__viem/files/environments/next/src/app/layout.tsx), [environments/next/src/app/page.tsx](research/repositories/wevm__viem/files/environments/next/src/app/page.tsx), [environments/next/tests/default.spec.ts](research/repositories/wevm__viem/files/environments/next/tests/default.spec.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## wwwwwwworld/solana-trading-bot-v3
- Source: [b93782848dff](https://github.com/wwwwwwworld/solana-trading-bot-v3/tree/b93782848dff0c259360ca17eeb0a7018ad898a0); [saved inventory](research/repositories/wwwwwwworld__solana-trading-bot-v3/record.json).
- Observed license: Ms-PL. Recommended class: **D**.
- Reuse value: Transaction submission and bot workflow comparison.
- Qualification / tradeoff: Key/mnemonic helpers and external Warp transaction service must not become Bark custody or provider policy.
- Saved evidence: [bot.ts](research/repositories/wwwwwwworld__solana-trading-bot-v3/files/bot.ts), [helpers/wallet.ts](research/repositories/wwwwwwworld__solana-trading-bot-v3/files/helpers/wallet.ts), [transactions/jito-rpc-transaction-executor.ts](research/repositories/wwwwwwworld__solana-trading-bot-v3/files/transactions/jito-rpc-transaction-executor.ts), [transactions/warp-transaction-executor.ts](research/repositories/wwwwwwworld__solana-trading-bot-v3/files/transactions/warp-transaction-executor.ts).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## xyflow/xyflow
- Source: [8523d8dd9f15](https://github.com/xyflow/xyflow/tree/8523d8dd9f1551954bc221dccabd6a3119ef9e22); [saved inventory](research/repositories/xyflow__xyflow/record.json).
- Observed license: MIT core. Recommended class: **C**.
- Reuse value: Strategy/dependency visual editor.
- Qualification / tradeoff: Validate semantic strategies server-side; optional paid examples/support are separate.
- Saved evidence: [examples/astro-xyflow/src/components/ReactFlowExample/CustomNode.tsx](research/repositories/xyflow__xyflow/files/examples/astro-xyflow/src/components/ReactFlowExample/CustomNode.tsx), [examples/astro-xyflow/src/components/ReactFlowExample/index.tsx](research/repositories/xyflow__xyflow/files/examples/astro-xyflow/src/components/ReactFlowExample/index.tsx), [examples/astro-xyflow/src/components/ReactFlowInitialExample/CustomNode.tsx](research/repositories/xyflow__xyflow/files/examples/astro-xyflow/src/components/ReactFlowInitialExample/CustomNode.tsx), [examples/react/src/examples/DevTools/DevTools/NodeInspector.tsx](research/repositories/xyflow__xyflow/files/examples/react/src/examples/DevTools/DevTools/NodeInspector.tsx).
- Runtime tests, performance, integration and security acceptance: **NOT RUN**.

## Mandatory adoption record
For each chosen exact version: license/notice and transitive inventory; source hash; maintainer/activity and unresolved vulnerability review; upstream upgrade/exit plan; required feature coverage; actual installation/build/test output; dependency footprint; performance on target devices; security and data-rights boundary; own versus upstream modifications. Repository freshness is not a security guarantee. Missing license evidence is unresolved, not permission.

For protocol reconstruction, compare independently against official IDLs, deployed program identifiers and authorized fixtures. Do not take reconstructed function names or audit comments as proof of deployed behavior. Research could save design time without yielding a single safely reusable line of code.
