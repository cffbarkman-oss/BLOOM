# @bark/cli

## Purpose

Expose operator and research commands for recorded market inspection, evidence views, local project/data tooling and dry-run journal replay.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/entry.ts).
The manifest declares both `bark` and `bark-recon` binaries at [dist/src/entry.js](src/entry.ts). The documented command/flag contract is the public surface, not the internal command modules. At the workspace root use `npm run recon -- --help` for local help, and consult the command reference.

## Stability

Private CLI scaffold. Some legacy commands can access host-configured external sources; tests use synthetic fixtures or injected transports. Local dry-run replay is isolated from live stores, and authenticated/live execution is not established by an inspection command. Do not infer completeness from absent data.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F4, F14, F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline flag/amount parsing, output and page contracts, exact denomination, replay validation/isolation and recovery.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/cli/dist/test/*.test.js
```

## Further reading

- [commands](../../docs/commands.md)
- [cli check](../../docs/cli-check.md)
- [runbooks/replay](../../docs/runbooks/replay.md)
- [frontier boundary](../../docs/frontier-boundary.md)
