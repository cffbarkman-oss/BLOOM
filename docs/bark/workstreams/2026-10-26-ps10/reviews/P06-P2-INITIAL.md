# PS10-P06 initial independent P2 — queued retention undoes newer native pan

**OPEN; P06 not accepted.** Exact candidate `2ef75a226fe4d6b68ba259c4491dd107a96d378f`, app SHA256 `83a9168e100129874fbf6e52dcca6a59892c7a8341d0c98f3aae93c17b5f9d33`. First independent tool2026-10-26T18:54:19Z. Same context/configuration/resources; effective settings unobservable.

A newer native horizontal wheel is lost when it occurs while the manual EMA update's renderer frames are held. Three cases use the same actual Moss canvas and trusted70px horizontal wheel:

1. Plain wheel:30.345..88.655 becomes32.968507109..91.278507109 and stays there.
2. Held wheel-only: same pan survives after frames release. This is the necessary positive control that frame holding itself does not prevent panning.
3. Held EMA toggle then wheel: the native API immediately reports32.968507109..91.278507109, but after releasing renderer frames it reverts30.345..88.655. Four later two-frame samples remain at the wrong older range. Trusted canvas wheel is observed in both capture and bubble phases.

Source boundary: app.js refresh/schedule viewport restoration. The public renderer's earlier queued logical-range assignment appears to outlive the later presentation-intent guard, but no final causal/fix award is made. The actual requirement is to retain the newer user pan through pending manual display/alignment work. No vendor or schema/math/account/journal change is requested. This is a deterministic held-renderer local fixture, not a claim that every ordinary pan fails or a performance/native-device claim.

Canonical repro `p06-wheel-order-controls.mjs` SHA256 **93dabe7467fd524475f527b8da04e2cb586511a239d49ea70119243c99ef3476**. Run `node SCRIPT EXACT_EXPORT ADMITTED_BUNDLE`. It holds actual RAF callbacks, preserves bound native request/cancel methods, emits full range/event/late-frame evidence and asserts both positive controls before asserting latest pan equality. Initial `P06-WHEEL-ORDER-CONTROLS.json/.txt` records expected exit1. Candidate identity comes from supplied Git HEAD; unchanged replay can bind a corrected source honestly.

Completed checks remain separate: original proof53a4743 reproduces manual same-interval reset (expected exit1); exact same original repro on2ef passes. Full current four Moss/project1440/390 scenarios and2/8-pane compatibility pass, but do not cover this ordering. Source/artifact audit passes51 hashes, app-only runtime delta,23 unchanged inputs and4 check sources; original/current resource3-sample arithmetic verifies with no threshold/statistical/FPS award. The resource cases do not hold equal visible ranges across versions, so their deltas cannot establish controlled steady-state performance equivalence. Existing CH22 pilot targets remain unqualified.

Earlier exploratory P06-INDEPENDENT-INTENT probe also observed the failure. Its first driver error was unbound native RAF invocation; raw driver error is retained and corrected only in reviewer code. The final separate three-control repro above removes that ambiguity. Remaining held-frame Fit/interval/restore checks continue independently. No current I02 CSS defect is reopened: P06 baseff intentionally has older CSS, excluded from this app-only review and requiring explicit later root composition.
