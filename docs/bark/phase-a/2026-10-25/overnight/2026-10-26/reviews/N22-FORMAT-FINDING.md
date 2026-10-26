# N22 P3: exact derived amount exceeds formatter's input-digit bound

Candidate `4c302f6dd76738266478694fdee97b31e034c209`. Valid statement records have canonical signed strings of at most60 characters. An allowed negative59-digit beginning mark and positive60-digit ending mark produce an exact61-digit cash-PnL result, but exported formatUnits(result) rejects it with STATEMENT_EXACT_SIGNED_INTEGER_REQUIRED. A64-record vector with62 distinct60-digit deposits yields a63-character negative result and the same failure. Source equation remains mathematically correct.

Fixed15 scenario values and browser money renderer are unaffected. This is a low-impact exported formatter/helper contract defect, not an incorrect A01/A02 result, posting, execution or actual funds issue. Retain input bounds and exact arithmetic while allowing derived carry/sign outputs to format, with regression coverage.

`node n22-format-repro.mjs /tmp/bark-n22-review` exits1; script SHA256 `2855a99722d294f6850dcfff57a5aad377d8c391afbf9fc82fb2374e065431db`. Exact two old vectors/results/errors preserved. Root notified; final bounded arithmetic/presentation acceptance pending the narrow fix and remaining independent checks.
