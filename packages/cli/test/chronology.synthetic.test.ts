import test from "node:test";

// CLI imports and replay projection live in the protected main.ts. The existing tests for
// distinct records in alerts.test.ts continue to cover event-time throttling and transaction ties.
test.todo("TODO(frontier: F16) AUD-066: validate and canonicalize replay identities before evaluating alerts, retaining distinct valid occurrences");
test.todo("TODO(frontier: F16) AUD-153: conflicting replay observations use first-accepted occurrence parity or explicit incomplete history before sorting by event time");
test.todo("TODO(frontier: F16) AUD-153: historical alert summary marks ambiguous equal-time fallback order rather than claiming authoritative chronology");
