# Protected source changes

The baseline in [protected-regions.json](protected-regions.json) records source
boundaries for money-moving findings, not permission to implement them. Entire
packages and the keeper and market files retain their broader protection.
A matching digest means only that the protected text is unchanged; adjacent
edits still require scope review. F17 remains in effect.

The gate does not authorize any change. A separately authorized frontier
change must have an explicit row below identifying the registry region,
the exact new SHA-256, an existing Git commit, a nonempty reason, and the
literal pending-review disposition. The approval is scoped to that digest;
a subsequent digest requires a new row. No approvals are needed for prompt
40's pure move. No existing region hash may be updated to hide a change.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
