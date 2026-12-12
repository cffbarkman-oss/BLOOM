# R4 exact-instant timestamp repair and explicit no-PUT recovery

Source preparation only. The original R3 adapter, normal entry, intent, five protected records and failed ADMITTED/FAILURE markers remain unchanged.

The actual read-only App diagnostic found two samples with all seven structural policy fields equal, actual App branch bypass always and tag/immutable bypass never. The owner rule dates use +01:00 while the App dates use Z. Branch20:47:00.296+01:00 equals19:47:00.296Z; immutable01:42:12.455+01:00 equals00:42:12.455Z. R3 compared raw strings and rejected the branch version. Its old generic MERGED_COMMIT phase also covered policy reads; it never proved a merge-commit read.

R4 compares exact timezone-aware instants for rule updated_at fields only. The grammar requires a complete date/time and explicit Z or numeric offset, supports at most six fractional digits without truncation, and rejects invalid, naive, missing and unknown-negative-zero offset values. Different microseconds still reject. Every other rule field, exclusion, bypass actor/scope, classic rule, review, CI, source, hold and postmerge check remains unchanged.

The current R3 merge_once and pr_identity functions are AST-identical. No PUT body or route is changed. Policy-read diagnostics now distinguish FIRST/FINAL and four fixed read names even when a request fails. Failure metadata gains a predefined reason class; arbitrary exception text is never saved.

The eight new timestamp/diagnostic regressions use the actual observed safe projection as input, together with exact pinned owner fields. They do not claim that R4 has performed a real App merge. All original thirteen adapter and seven normal-entry checks still pass unchanged. A separate recovery entry must reconcile the exact old no-PUT attempt; normal entry continues to reject any previous attempt.

No original intent is refreshed or replayed, no marker is cleared, and no live source is installed here. Actual recovery requires its own reviewed operation, current evidence/hold and fresh owner confirmation.
