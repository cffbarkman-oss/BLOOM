# @bark/integration

## Purpose

Exercise reference workflows end-to-end across packages with local and recorded fixtures.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`ScenarioReport`, `runScenario`, `FailureReport`, `runFailureScenario`, `MigrationReport` and `runMigrationScenario` expose reference scenario/report contracts.

## Stability

Private integration test support. Successful local reference scenarios establish only the executed assertions; they are not independent review, actual provider parity, or permission to sign, settle, claim or migrate.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

System suite: synthetic scenarios, partial/failure paths, API/store parity, fixture decoding and cross-package contracts.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/integration/dist/test/*.test.js
```

## Further reading

- [system test](../../docs/system-test.md)
- [e2e](../../docs/e2e.md)
- [verification](../../docs/verification.md)
