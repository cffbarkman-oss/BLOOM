# Netcup T3 operating note

Short operator note. It does not change any contract document; [AUTHORITY.md](AUTHORITY.md), [TASK-PROTOCOL.md](TASK-PROTOCOL.md), [WORKER-CONTRACT.md](WORKER-CONTRACT.md) and [REVIEW-PROTOCOL.md](REVIEW-PROTOCOL.md) govern.

- **Pipeline in use:** the netcup T3 pipeline (`~/.t3/workflows/bark-pipeline.js`) runs the flow PROMPTS spec → implementer PR → review → CONTROL final check.
- **Environment:** netcup is primary. The HP is backup only.
- **Merge authority:** Charlie (the owner) merges. Agents and workflows never merge, and PRs do not target `main`.
- **Models:** each seat's model is set in the `MODELS` map in `~/.t3/workflows/bark-pipeline.js` (`prompts`, `implementer`, `reviewSol`, `reviewOpus`, `control`). Seat models can be changed there later; changing a model does not change any seat's authority.
