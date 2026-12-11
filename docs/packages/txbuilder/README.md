# @bark/txbuilder

This companion README lives outside the [protected package](../../../packages/txbuilder)
under the whole-path protection established in [prompt 40](../../../docs/handoff/wave3-40-protected-regions.md).

## Purpose

Retain existing spec-derived instruction and unsigned-message encoding interfaces for launch research. See [launch-write-path.md](../../../docs/launch-write-path.md).

## Public API

The package root resolves to the [public source index](../../../packages/txbuilder/src/index.ts). Representative exports: `Instruction`, `AccountMeta`, `LaunchPlanParams`, `PlanStep` and `CompiledMessage` describe the protected package interface.

## Stability

Private 0.1.0 workspace; Wholly protected: reference/spec-derived layouts and offline tests are not validator qualification. Transaction construction, signing, real keys and submission remain outside recon work. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/txbuilder/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
