# ADR 0001 — Zero external runtime dependencies in recon

## Status

Accepted; enforced for the root and recon workspaces. The frontier
implementation dependency policy is separate (ADR 0005). This records
the existing repository rule, not a selection of a production stack.

## Context

Recon packages are reusable, evidence-driven reference building blocks.
External libraries introduce a transitive licence, provenance, installation
and compatibility surface. The repository began with strict TypeScript and
zero runtime dependencies, using Node primitives and local workspaces.

## Decision

Keep the recon runtime free of third-party dependencies, including peer,
optional and bundled dependencies. Use Node built-ins and pinned versions
of internal workspaces. Compile strict ESM on the repository's supported
Node version; build and test tools are separately inventoried development
dependencies, not runtime exceptions.

## Scope

This ADR limits the dependency closure: npm packages and anything that
resolves to one (peer, optional, bundled). It does not forbid copying or
adapting source code under a permissive licence; that is governed by
[ADR 0015](0015-open-source-code-adoption.md). Copied code must not
import a third-party package that is not already in the closure.

## Consequences

- Keep small primitives and contracts local; new code must not quietly
  introduce an external SDK or indirect runtime dependency.
- Check the locked install, installed licence metadata and applicable
  notices; keep development dependencies justified.
- The dependency/lockfile/licence checks and SBOM represent the recorded
  supply-chain inventory, not independent source or security certification.
  No change to the licence or provider-qualification policy is implied.

## Source commits

- `9a2680c` — established the zero-runtime-dependency rationale in the
  original README.
- `586bab7` — [wave 2 prompt 36](../handoff/wave2-36-supply-chain-ci-security.md)
  added dependency closure, lockfile and licence gates.
- `c414511` — [wave 3 prompt 41](../handoff/wave3-41-frontier-boundary-gate.md)
  retained the recon rule with separately isolated frontier/app closure.

See [licences](../licences.md), [development inventory](../dev-dependencies.md)
and [frontier boundary](../frontier-boundary.md).
