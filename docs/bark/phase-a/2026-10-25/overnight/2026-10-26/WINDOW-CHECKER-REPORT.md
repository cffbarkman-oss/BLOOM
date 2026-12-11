# N25 read-only window consistency check

26 October 2026. This small checker validates the declared overnight register; it does not admit, start, assign or cancel work. Before implementation, the existing `phase-a/evaluation/coordinator/check_dag.py` was inspected and its read-only graph/lease pattern reused. The historical Phase-A checker and register are unchanged. No orchestration framework or persistent controller is added.

`python phase-a/launchpad/overnight/check_window.py` reads the current register and reports structural consistency. It rejects changed window/spending/financial-stage flags, duplicate task IDs, missing/cyclic dependencies, accepted tasks without a clean recorded review or retained Git commits, incomplete accepted/build dependencies, simultaneous ownership and overlapping active file scopes. It checks declared limits, not real host-agent state or the semantic truth of a task's authorization. Dependency-ready output still requires manual admission; expired windows produce no candidates and history remains untouched.

Eight supplied corruption-control tests pass. They exercise duplicate/unknown/cyclic tasks, missing/open/mismatched review receipts, absent Git objects, conflicting owners and nested paths, context/implementer limits, changed spending/stage/deadline, incomplete prerequisites and expired-window behavior. Every test verifies that its input remains unchanged. The actual current-register run also passes; its captured result predates changing N25 from active to review-pending and is retained as an observation, not a live agent census.

Commands actually run:

```sh
python -m unittest discover -s phase-a/launchpad/overnight -p test_window_check.py -v
python phase-a/launchpad/overnight/check_window.py
```

The checker does not inspect private credentials, call a provider, rerun financial models, alter source flags, reset capacity, authenticate review content or qualify production. Its commit-existence checks are local Git reads. Independent review of this bounded tool remains pending.


## Source-binding correction

Independent review found that a present but false-like `review.candidate` was skipped and the legacy `source_candidate` field was ignored. The checker now requires every present binding to be a nonempty hexadecimal reference matching the task candidate. If both are present, both must match. A distinct integration `assembly` is deliberately not compared. Legacy receipts with neither source-binding field remain accepted under the existing documented schema; this checker does not authenticate review prose.

Ten test groups pass, including invalid null/empty/boolean/number/collection values, malformed references, matching/mismatching aliases, dual fields, unchanged-input assertions and a distinct assembly. The current real register also passes. No actual incorrect acceptance is inferred from the defect, and the tool still never dispatches or authorizes work. Original eight-group evidence remains preserved separately. Independent closure is pending.
