# Protected source changes: w53-05-launch-u64-bounds

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/launch/src/config.ts#validateLaunchConfig | 233f3b93412437a18f6349444d2c3e0c1db7d6014c10e696b6b52b8935697018 | self | w53-05 (LA-6): a total supply or a target above the largest u64 (18446744073709551615) is refused at validation under the existing codes supply-invalid and target-invalid, because no launch transaction can carry it; the largest u64 itself stays valid; zero, negative and non-bigint amounts keep their codes and messages; BOUNDS, the fee checks and the schedule checks are unchanged and a 0% rate stays valid | frontier review: pending |
| whole:packages/launch/ | 3818a06e4553f962a367f0feb2c231b4f3c64a2ea8a342072174b5f051d23e62 | self | w53-05 (LA-6): validateLaunchConfig refuses a total supply or target that does not fit in a u64, with a synthetic test file for the limit, wrap-around amounts, both fields together, the thrown text and the unchanged reasons; no other launch source changes and no fee amount, rate or split changes | frontier review: pending |
