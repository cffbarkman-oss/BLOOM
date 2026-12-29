# Protected source changes: w37-20-c3-embedded-cost-provider-guards

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/embedded/src/cost.ts#estimateMonthlyCost | cd22b16aa34970945a0c92d2277d6528d13dcfcf1bc2cc9d26fed26ec920367b | self | w37-20: only an own string key of COST_TERMS names a vendor; a user count above the safe integer limit is refused; each usage field is read once; prices for valid input are unchanged; no Bark fee code | frontier review: pending |
| whole:packages/embedded/ | 92d2d243e212c7de3983820343c8fc04619f4c2af9b35fb37fae87653bd200ed | self | w37-20: estimateMonthlyCost guards as in the row for that symbol; REQUIREMENTS is frozen; chooseProvider skips a record without a visible string name, and its tiebreak uses the checked name; tests updated and added; price terms, rounding and the Failure type are unchanged; no keys, signing or network | frontier review: pending |
