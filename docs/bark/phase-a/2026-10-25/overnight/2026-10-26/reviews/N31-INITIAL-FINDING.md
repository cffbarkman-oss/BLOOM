# N31 initial source-binding finding

Original source candidate`39f3fd8f7ecb192aa686b94b339411624f8c85d8`; current-run evidence`a67415982578ea9d7212962748472a937a371939`, testing runtime`b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d`. Independent review identified P3 provenance incompleteness in the runtime verifier. No product/kernel change or financial flow defect was found.

`verifyRuntime()` selected53 current top-level files but omitted`phase-a/src/kernel.ts`, imported by the tested local monetary primitives. A supplied reader that corrupts the listed interface app is rejected, while a reader that corrupts the kernel is never called for it and verification returns success. This weakens the broad exact-tested-runtime integrity claim. The actually present kernel did match both the selected Git commit and the prior accepted SHA`4830b32d834780b4861470d1ff2ca9670b43521829ddd15c4ee27a4eca2b309a`.

Required correction: include the actual shared kernel in current/baseline source pinning and a meaningful corruption control, retaining original48/53-file evidence as historical. The served original artwork should likewise be covered explicitly if claiming the tested visual runtime. Do not relabel old receipts or infer an application defect. Parent accepted this narrow test/source-verifier finding and supplied a separate correction checkpoint.

The unchanged `n31-kernel-binding-repro.mjs` exits1 at the old current candidate; `N31-KERNEL-OLD.json` preserves the exact53-file omission, effective listed-file negative control and accepted kernel equality. Two supplied source tests passed but did not cover this dependency. Actual independent touch rerun/visual verdict was still pending when this finding was frozen. Correction closure is separate; no N31 acceptance is recorded here.

Only exact disposable/read-only sources and input-reader controls were used; no product/cache bytes changed. No new model/effort/tier, agent, installation, provider/network spending, financial authority or production claim.
