# @bark/project

## Purpose

Define launchpad identity, modes, configuration and append-only versioned project records. See [project-model.md](../../docs/project-model.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `Project`, `ProjectConfiguration`, `validateProjectConfig`, `Repository`, `InMemoryRepository` and `FileRepository`; the test-kit subpath is fixture-only.

## Stability

Private 0.1.0 workspace; Structural validation and local reference repositories do not authorize launch or movement of funds; deployment/storage choices remain open. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/project/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
