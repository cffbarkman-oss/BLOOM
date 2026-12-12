PS01-S — owner-supplied sBPF reuse candidate
Source: https://github.com/blueshift-gg/sbpf
Inspected commit: a161bf149e2265b2db79a443afc5c42fcfacc0a0 (2026-10-22T21:06:15Z)
Disposition recommendation: future qualified analysis-tool candidate; no new task or installation now.

Observed from pinned source:
- Version 0.3.2; workspace Rust minimum 1.90. Cargo workspace declares MIT; root contains MIT and Apache license files. Retain applicable notices and review dependency licenses before adoption.
- Disassembler converts Solana ELF executables to assembly; debugger, runtime, compute meter, control-flow/stack-analysis components and assembler are present.
- Runtime test source contains an escrow setup using Mollusk and its token/associated-token program fixtures. CI configuration includes lint, workspace tests and coverage; this inspection did not execute tests or establish passing CI/runtime fidelity.
- IMPORTANT: src/commands/test.rs invokes deploy for the TypeScript/package.json branch; build/test/e2e commands must not be assumed offline or harmless.

Recommendation: category D source study now; category C narrowly scoped tool integration later if qualified. Potential uses: inspect deployed-bytecode candidates supplied through an authorized process, trace authorization/branch/CPI behaviour, diagnose local failures, and benchmark compute changes against an independent Solana-compatible runtime. This complements the pumpfun-source reference; it does not establish that reconstructed code matches live binaries.
Admission evidence later: pinned input ELF hashes, supported sBPF/runtime versions, account/CPI/rollback and compute parity, deterministic results against independent fixtures/runtime, dependency/toolchain review, isolated offline operation and measurable benefit over existing tools.
No evidence here of an audit, full runtime equivalence, production suitability or performance gains. Lower compute does not establish sub-half-second end-to-end or cross-chain settlement.

Authority: no installs, executions, financial P1/P2 work, SDK/provider calls, signing, deployment, spending or permission expansion. Preserve Candidate A, Configuration A, rights/economics and the fixed 2026-10-26T11:43:19Z deadline. Keep executing the existing approved queue. At a natural checkpoint, preserve this reference or map it to the existing reuse register; defer if no current eligible gap. Do not create duplicate research, agents or a new implementation turn merely for this note.
Pinned source pointers:
https://github.com/blueshift-gg/sbpf/blob/a161bf149e2265b2db79a443afc5c42fcfacc0a0/Cargo.toml
https://github.com/blueshift-gg/sbpf/blob/a161bf149e2265b2db79a443afc5c42fcfacc0a0/src/commands/test.rs
https://github.com/blueshift-gg/sbpf/blob/a161bf149e2265b2db79a443afc5c42fcfacc0a0/crates/runtime/src/lib.rs
