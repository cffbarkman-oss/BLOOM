# @bark/labels

## Purpose

Model wallet labels with explicit source, confidence and evidence links; retain label observations in a file store.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`LabelRecord`, `validateLabel`, `resolve`, `FileLabelStore`, `labelsFromLaunches`, `labelsFromTrades` and `toArkhamRecords` expose provenance validation, storage and adapters.

## Stability

Recorded claims and derived observations, not verified identity attribution, affiliation or safety. Unavailable, conflicting or unverified evidence is not a negative finding. External label formats do not provide authority or consent to publish private information.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline validation, persistence, provenance, derived label and export format tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/labels/dist/test/*.test.js
```

## Further reading

- [labels](../../docs/labels.md)
- [attribution](../../docs/attribution.md)
- [evidence](../../docs/evidence.md)
