# Netcup T3 operating note

Short operator note. It does not change any contract document; [AUTHORITY.md](AUTHORITY.md), [TASK-PROTOCOL.md](TASK-PROTOCOL.md), [WORKER-CONTRACT.md](WORKER-CONTRACT.md) and [REVIEW-PROTOCOL.md](REVIEW-PROTOCOL.md) govern.

- **Pipeline in use:** the netcup T3 pipeline (`~/.t3/workflows/bark-pipeline.js`) runs the flow PROMPTS spec → implementer PR → review → CONTROL final check.
- **Environment:** netcup is primary. The HP is backup only.
- **Merge authority:** Charlie (the owner) merges. Agents and workflows never merge, and PRs do not target `main`.
- **Models:** each seat's model is set in the `MODELS` map in `~/.t3/workflows/bark-pipeline.js` (`prompts`, `implementer`, `reviewSol`, `reviewOpus`, `control`). Seat models can be changed there later; changing a model does not change any seat's authority.
- **Workspace-index tests need restored history objects:** `workspace-index/index.test.mjs` reads pinned historical commits that exist only in the offline history pack. Locally, first run `python3 scripts/restore_bark_source_objects.py --destination "$(mktemp -d)/bark-source-history.git"` (the destination is required and must not exist yet), then run the tests with `GIT_ALTERNATE_OBJECT_DIRECTORIES=<destination>/objects GIT_NO_REPLACE_OBJECTS=1`. Full sequence: [workspace-index README, Validation](../../../phase-a/launchpad/overnight/workspace-index/README.md).
