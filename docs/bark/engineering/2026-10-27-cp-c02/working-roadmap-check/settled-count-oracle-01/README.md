# Settled-count wait correction

The original8cd2 browser driver failed before its first group against candidate02 `c54ab4d66fcc5f412469b8d9c4701e1d7cdc22b0`. The exact failure is retained as `ORIGINAL-FAILURE.json`: native input already exposed the correct plain count guidance and aria-invalid, while the global async alert was still hidden.

The candidate deliberately supplies immediate field feedback, then runs the existing120ms debounced validation/catch. Two animation frames after synchronous aria-invalid is not a completion barrier for that catch. The settled `countError` helper now also waits for the visible current count-error global alert before asserting the unchanged global role, field/hint association, export blocking, focus, inert text and other invariants. This does not replace or delay the immediate pending/debounce-clear tests in `clearCount`; those and all race/classification/layout/source checks remain exact.

No implementation, validator, source limit, source pin or other runtime file changes. The original driver/receipt/failure remain historical. `node --check` passes. No browser was run concurrently by this test owner; root owns the next actual run against the frozen candidate. This correction is not product acceptance.
