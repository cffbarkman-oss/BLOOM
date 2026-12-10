# @bark/cli

## Purpose

Expose operator and research commands for recorded market inspection, evidence views, local project/data tooling, dry-run journal replay, offline synthetic checkpoint recovery and repository operator diagnostics.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/entry.ts).
The manifest declares both `bark` and `bark-recon` binaries at [dist/src/entry.js](src/entry.ts). The documented command/flag contract is the public surface, not the internal command modules. At the workspace root use `npm run recon -- --help` for local help, and consult the command reference. Backups use the isolated `bark backup create|verify|restore` commands with an explicit test profile and checkpoint ID; see the recovery runbook. From the repository root, `bark doctor` checks local environment metadata and `bark status --json` summarizes recorded gate, audit and handoff evidence, without network access or application data reads. See the command reference for unknowns, exit codes and synthetic labels.

## Stability

Private CLI scaffold. Some legacy commands can access host-configured external sources; tests use synthetic fixtures or injected transports. Local dry-run replay is isolated from live stores, and authenticated/live execution is not established by an inspection command. Do not infer completeness from absent data.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F4, F14, F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline flag/amount parsing, output and page contracts, exact denomination, replay validation/isolation, checkpoint integrity and recovery, and synthetic repository diagnostics.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/cli/dist/test/*.test.js
```

## Further reading

- [commands](../../docs/commands.md)
- [cli check](../../docs/cli-check.md)
- [runbooks/replay](../../docs/runbooks/replay.md)
- [runbooks/backup-restore](../../docs/runbooks/backup-restore.md)
- [frontier boundary](../../docs/frontier-boundary.md)
