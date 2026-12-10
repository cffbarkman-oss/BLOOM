# @bark/execution

This is the package README for [@bark/execution](../../../packages/execution/package.json), stored
outside its wholly protected package directory to preserve the wave-3
[protected-path boundary](../../audit/protected-regions.json).

## Purpose

Hold legacy reference order lifecycle, settlement observations, confirmation, and policy contracts.

## Public API

The [package manifest](../../../packages/execution/package.json) identifies the [public source entry](../../../packages/execution/src/index.ts).
`OrderRecord`, `OrderState`, `OrderReconciler`, `FileOrderStore`, `SettlementReport` and `GateContext` describe reference state, persistence and gate reporting.

## Stability

Whole-path protected money-path code. These are reference artifacts under the audit/frontier boundary, not an approved execution or settlement implementation. No production trading, transaction building, signing or payout authority is granted. Open F16 findings and independent review constraints remain in force.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../frontier/README.md)
for upstream and related review obligations.

## Tests

Offline reference order states, persistence, observed settlement and policy/confirmation fixture tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/execution/dist/test/*.test.js
```

## Further reading

- [execution](../../execution.md)
- [execution gates](../../execution-gates.md)
- [frontier/reconciliation](../../frontier/reconciliation.md)
- [audit/OPEN](../../audit/OPEN.md)
