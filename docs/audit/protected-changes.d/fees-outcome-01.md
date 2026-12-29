# Protected source changes: fees-outcome-01

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-fees/ | 393012b361d3c497de01c811016a38a89cab1cc3ac6f591b581c33736a0b734d | self | Refuse a principal that is not an array, so missing data cannot read as zero exposure; no amount, rate or split changes | frontier review: pending |
| whole:packages/frontier-fees/ | 1de187efd0c0bbebb5b6c3622a771b7303aa963eb224da8a5805af8504aebd83 | self | Read the principal once, so the list that is checked is the list that is counted; no amount, rate or split changes | frontier review: pending |
