> **Current applicability —25October2026:** this directory's CAPSULE/EVIDENCE/CHECKS are frozen source records. Original LP02/H13/ID143 research/tools wording is historical and superseded for current meaning. Read `docs/bark/CURRENT-PLAN.json` and `docs/bark/amendments/2026-10-25-launchpad-first/EFFECTIVE-LAUNCHPAD-POLICY.json` before applying any rule. Marketplace second means token discovery/buying/selling. The far-future research/tools store is separate planning;15%/85% is never token economics. Hash verification does not reactivate superseded authority.

# Read-only launchpad history capsule

This is exact-source recovery and a proposed provider-neutral local mock contract, not application/protocol implementation. See `docs/bark/phase-a/2026-10-25/launchpad/HISTORY-AND-LOCAL-CONTRACT.md` for the concise handoff.

- `CAPSULE.json`: 27 sourced rules; explicit provisional parameters; marketplace ID143; complete planning-instance IDs/status; proposed local field/state/operation/acceptance contract; gaps and narrow supersessions.
- `EVIDENCE.json`: 64 exact raw-message quotations with full message SHA-256, role, source line and character offsets; 28 explicit owner/proposal bindings; relevant 149/P overlays. Proposal qualification text is retained so a short “Option2” reply cannot silently become final numbers/provider authority.
- `SOURCES.json`: 37 source hashes and local recovery paths. No private whole-conversation dump, runtime packages or third-party executable samples are copied.
- `verify.py` / `CHECKS.json`: read-only integrity verification, arithmetic boundary checks and deliberate quotation/hash-mutation controls. No network or provider execution.

Reproduce from repo root:

```sh
python3 phase-a/launchpad/history/verify.py
```

Defaults use existing read-only `/workspace/BARK` source packs and the coordinator's canonical owner directive. Alternative already-verified local locations can be set with `BARK_HISTORY_SOURCE_ROOT` and `BARK_HISTORY_COORDINATOR_ROOT`; all recorded bytes must still match. `--write` deliberately refreshes CHECKS only after actual evidence changes are reviewed; ordinary verification changes no file.

The original common/provider/qualification files and full registry were read/parsed; relevant proposal/raw-choice/overlay history was substantively reconciled. This is not a complete semantic audit of every archive file or every inaccessible historical chat. Missing production choices remain null/blocked; local MOCK fixture IDs are explicitly proposed, not historical provider qualifications. Root owns the next implementation, roadmap and canonical owner overlays. Same existing evaluator settings, no speed claim, $0 new spending, no agents or application code.
