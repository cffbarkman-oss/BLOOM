# A22c · F1 engine reintegration and continuous synthetic balances

Date: 2026-12-05

Gate: G4 (synthetic lane only)

Disposition: pass — all A22 scenarios run under both F1 policies and the A10b adapter. F13-ASTRA-002 has a passing runtime regression.

| Previous result | A22c treatment |
| --- | --- |
| A22 passed with limitations because F1 was absent. | A02c supplies both policies. The final-fill leg now takes its prediction from the selected column and compares it with the matched F4 worksheet. |
| A22 awaited G4 review. | Sol’s independent review of lane propagation, fail-closed paths and balance continuity and human G4 sign-off remain outstanding. |

## Results

Both routes use a fixed exact-out purchase. Both F1 policies have integral opening reserves on this fixture. Their disclosed overshoot and observed debit discrepancy are zero. Each column reconciles a 10,000-unit quote debit, 9,920 principal, 77 in other fees and a three-unit creator liability. Migration deposit planning still uses the A10b adapter. The claim projects synthetic status exclusively.

The history binds each physical account and asset to its preceding closing at nine boundaries. The checker reconciles transfers, including collection, migration costs and vault delivery. The runtime reproduction repeats the previous setup gas pair while preserving its local ten-unit delta. The checker rejects that reset, an omitted account and an omitted boundary. The seven interruption scenarios replay to identical histories and a single claim. All evidence is synthetic, profile test. The fixture funds its own payouts and exercises mechanics only. Devnet transaction evidence is unavailable. No provider qualification or G7/G8 evidence was produced.

Assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3

Seeds are inapplicable. The worksheet, split times and interruption points are deterministic. No owner decision was assumed.

## Files and verification

The frontier-e2e private ports, flow test and new history checker implement the comparison. The E2E seam inventory, F13 finding, protected-change row, assumption generator and generated registers record the change. Existing test expectations are retained across all three columns. The declaration test adds engine and policy pins to the existing contracts. The interruption test also compares every balance and movement with an uninterrupted run.

| Suite | Before | After |
| --- | --- | --- |
| Frontier E2E | 8 passed | 9 passed |
| Workspace | 3,932 registered, 3,798 passed, 134 TODO | 3,933 registered, 3,799 passed, 134 TODO |
| System | 76 passed | 76 passed |
| Offline E2E | 19 steps | 19 steps |

The full pre-commit command exited 0, including the clean install, build, typecheck, workspace and system suites, offline E2E and repository checks. The original F13 static reproduction also passed. The runner owns the post-commit check.
