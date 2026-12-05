# @bark/launch

This is the package README for [@bark/launch](../../../packages/launch/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Hold the protected legacy launch configuration, reserved supply, fee-route, claim and migration reference contracts.

## Public API

The [package manifest](../../../packages/launch/package.json) identifies the [public source entry](../../../packages/launch/src/index.ts).
`LaunchConfig`, `validateLaunchConfig`, `ReservedSupply`, `FeeRoute`, `MigrationConfig`, `ClaimPolicy` and `RiskFinding` are representative configuration and report types.

## Stability

Whole-path protected reference with money-moving audit findings. Existing numerical fixtures and plans are not owner decisions, authoritative economic calculations or deployable effects. F1–F8/F10 qualification and F16 audit review remain separate; no transaction execution is authorized.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md)
for upstream and related review obligations.

## Tests

Offline reference configuration, reserve, fee, route, migration and claim tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/launch/dist/test/*.test.js
```

## Further reading

- [launch parameters](../../launch-parameters.md)
- [fee routes](../../fee-routes.md)
- [economic risk](../../economic-risk.md)
- [frontier/README](../../frontier/README.md)
- [audit/OPEN](../../audit/OPEN.md)
