# Protected source changes: w17-02-frontier-curve-rational-divide-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-curve/ | a0e63f36c231e6adb0f64766315e39daa771e060eb656d64ed8baf8ea212648b | self | w17-02: every rational helper refuses an operand whose denominator is not a bigint above zero; before, 1/1 divided by 1/0 gave 0, floor of 1/-2 gave 0 and not -1, compare put 1/-2 above 0, two negative denominators cancelled, and rational never returned for two plain numbers; divide still refuses a zero or negative divisor, as the existing test pins, by its own check; results for valid operands are unchanged, so no price, quote, fee or rounding changes; synthetic tests for each guard | frontier review: pending |
