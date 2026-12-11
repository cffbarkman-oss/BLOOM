# @bark/simulate

This companion README lives outside the [protected package](../../../packages/simulate)
under the whole-path protection established in [prompt 40](../../../docs/handoff/wave3-40-protected-regions.md).

## Purpose

Retain sell-path simulation request/result interfaces for honeypot evidence. See [simulation.md](../../../docs/simulation.md).

## Public API

The package root resolves to the [public source index](../../../packages/simulate/src/index.ts). Representative exports: `SimulationRequest`, `SimulationResponse`, `VerdictDetail` and simulation classification exports.

## Stability

Private 0.1.0 workspace; Wholly protected reference package; fixture classifications are not live provider qualification, proof of sellability or a safety guarantee. No signing or funded-account use is authorized. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/simulate/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
