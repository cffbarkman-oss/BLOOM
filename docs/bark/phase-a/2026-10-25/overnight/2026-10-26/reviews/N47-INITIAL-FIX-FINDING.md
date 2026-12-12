# N47 P3 — poisoned storage misclassified as actor failure

Correction candidate `1946c65fb167f32184deb3238aaff8af124debd9`; acceptance held for this narrow status-contract correction.

After actual manifest-byte corruption, the first valid `mock-reader` preference POST correctly returns HTTP503 / `JOURNAL_WRITE_UNCERTAIN`. The journal is then poisoned. Repeating the identical request and refreshing `/api/view` both return HTTP403 / `KNOWN_FIXTURE_ACTOR_REQUIRED`, despite the actor remaining valid. `notification-study/server.mjs` catches the preprojection `journal.getState()` storage exception together with unknown actor selection, before reaching the new typed dispatch catch.

This conflicts with the stated storage-unknown versus authorization/rejection distinction. It does not demonstrate an authorization bypass, privacy leak, accepted duplicate or loss of the client's exact unresolved request: the adapter rejects the unsupported403 response and keeps uncertainty. Preserve true unknown-actor403 while mapping valid-actor poisoned/closed storage to503 without a state/acceptance receipt.

`n47-uncertain-retry-repro.mjs` performs only this two-POST/one-GET check against a temporary synthetic journal. `N47-UNCERTAIN-OLD.json` and `N47-UNCERTAIN-OLD-ERROR.txt` preserve its actual exit1. No owned runtime/evidence was edited.
