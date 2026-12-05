# @bark/frontier

## Purpose

Share the recon-owned interface for identifying pending frontier work, denied effects and recorded owner-decision status.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`FrontierItem`, `FrontierQuestion`, `FrontierPendingError`, `isFrontierPending`, `frontierDeny`, `readFrontierRegistry`, `FrontierGate`, `OwnerDecision` and `isAnswered` are exported.

## Stability

Shared contract, not a frontier implementation workspace. An answered record reports recorded status only, not validated authorization or release; the owner register is not an inferred policy. Implementation and app packages must remain behind the documented import boundary.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F3, F4, F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline error identity, denial, registry and owner-decision state tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/frontier/dist/test/*.test.js
```

## Further reading

- [frontier boundary](../../docs/frontier-boundary.md)
- [frontier/README](../../docs/frontier/README.md)
- [frontier/decisions.json](../../docs/frontier/decisions.json)
