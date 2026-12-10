# @bark/frontier

## Purpose

Share the recon-owned interface for identifying pending frontier work, denied effects and recorded owner-decision status.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`FrontierItem`, `FrontierQuestion`, `OwnerQuestionN`, `FrontierPendingError`, `isFrontierPending`, `frontierDeny`, `readFrontierRegistry`, `FrontierGate`, `OwnerDecision`, `isAnswered` and `requireOwnerDecision` are exported.

### Owner-decision fence

```ts
import { requireOwnerDecision } from "@bark/frontier";

requireOwnerDecision("Q14", "example.effect");
```

`requireOwnerDecision(question, site, expectedDecisionId?)` is a synchronous,
fail-closed guard available to recon without importing any frontier implementation.
`FrontierQuestion` covers Q01–Q17, extended at the fence by the separate
`OwnerQuestionN` union N1–N9. The existing Q-only assumption seam is unchanged.
Use a stable, reviewable site identifying the fenced behavior. While the
question is unanswered, the guard throws the shared `FrontierPendingError`
with `question` and `site`; its legacy diagnostic name is
`NotImplementedError`. A question-only fence has no inferred F-item
(`item === undefined`); existing F-item stubs keep their error shape and marker.

The root build copies the checked-in decision register into the compiled
package (`dist/src/decisions.json`); a gate checks its exact bytes. A missing,
unreadable, incomplete or invalid register denies. There are no environment,
profile or assumption overrides, including in test. Answered register rows
must include a unique nonempty `decisionId`, explicit source, and calendar
date; a caller must pin the expected decision ID. Even a matching ID does
not release this fence today: independent G6 review and explicit authorization
to implement the decision are still required. This API evaluates recorded
metadata only and must not interpret decision contents in recon.

Review the generated [recon fence sites](../../docs/frontier/recon-fences.md).
The example above is illustrative, not an installed runtime fence.

## Stability

Shared contract, not a frontier implementation workspace. An answered record reports recorded status only, not validated authorization or release; the owner register is not an inferred policy. Implementation and app packages must remain behind the documented import boundary.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F3, F4, F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline error identity, denial, registry, strict decision schema and
profile-independent owner-decision refusal tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test --test-reporter=tap packages/frontier/dist/test/*.test.js
```

## Further reading

- [frontier boundary](../../docs/frontier-boundary.md)
- [frontier/README](../../docs/frontier/README.md)
- [frontier/decisions.json](../../docs/frontier/decisions.json)
