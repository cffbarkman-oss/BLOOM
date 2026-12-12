# R2 source-only review revision

Root authorized this grouped repair after independent R1 review. The original
30-file R1 packet and exact manifest25e19fce0a6dc7d3db86234cb94863d36aa2d266800bfb65db0315da06cabae5
remain under superseded-r1-accepted-binding-gap. R1 was never installed/admitted.

R2 changes:

- Captures the complete canonical protected binding hash before owner/key entry;
  repeats protected admission plus driver task/base/lease preflight after entry
  and before native effects; rejects mutated in-memory, prompt or plan bindings.
- Supplies the captured hash separately to Factory. Its public read-only
  accepted_binding_sha256 property/record support the independently pinned fresh
  recovery check. The immutable hash is not taken from an inner worker field.
- Pre-arms FIFO/active-record creation attempts. A create-then-raise/interrupt
  remains an unknown preserved effect; cleanup cannot claim completion or release
  the role lock merely because no returned identity was assigned.
- Defers supported SIGINT/SIGTERM during cleanup and executes the child-ownership
  fence from a finally block even if close/join entry raises. No automatic kill,
  restart, timeout or SIGKILL guarantee is added.
- Preserves actual no-tool response numeric usage, including zero; missing stays
  unknown. Native usage is collected separately by the reviewed driver. No invoice
  or actual provider cost is inferred from a missing field.
- States that the deterministic reviewed driver shares the trusted credential
  parent memory domain. No isolation from malicious Python driver code is claimed.
- Uses frozen pure adapter R3 ec2fc85f… and its independent review. Specification
  and executable assignment remain distinct; approved recovery plans/prompts may
  differ under a new external phase admission without changing the task/lease.
- Clarifies unchanged parsed permission entries/values rather than unchanged raw
  TOML serialization. All five live profiles remain unchanged.

The final53 offline methods pass, including full-entry hidden-input drift,
created-then-raised effects, exact signal-cleanup ordering and uncertainty lock
preservation. A first expanded test run had one test-fixture error (missing worker
field in the synthetic admission); its raw receipt is retained. No R2 native,
provider, model, real key, installation, permission or canonical task action ran.
