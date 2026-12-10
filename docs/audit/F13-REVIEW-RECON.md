# F13 independent review of recon waves 1–3

Date: 2026-12-05. Reviewer: GPT-6.2-Astra. Review head: `0f64a6a`. Sol wave cutoff: `612c1bd` (79).

| Gate | Recon verdict | Evidence required to change the verdict |
| --- | --- | --- |
| G6 | **Pass-with-conditions** for the reviewed recon boundaries. Synthetic discovery loses its evidence label. | Carry provenance through discovery and its HTTP contract, including an empty page, and independently verify the correction. Overall G6 also requires the separate frontier review and Charlie's assumption confirmation. |
| G11, recon part | **Fail** for release. Open F16 money-path dispositions include replacement-order evidence (AUD-006) and recipient rate basis (AUD-050). Review completion does not close either issue. | Owning teams must resolve or explicitly fence the open paths, close or disposition the two findings below, and supply independently reviewed release evidence to Charlie. |

The decisions above apply to the recon component. Existing decision gates stay in force. G8 still requires an external human or third-party review before funded use. No provider, chain execution or payout was qualified. [Gate register](../frontier/GATES.md) · [Open findings](OPEN.md)

## Independence and scope

The runner assigns Sol to `recon prompt`, `harden harden-`, `wave2-` and `wave3-` subjects, and Astra to `astra-`. Git records one shared account in the wave range. The subject-to-model convention and runner provenance are necessary to identify the model. The ledger contains 14 recon, six harden, 26 wave-2 and 41 wave-3 commits through 79. Wave 2 includes both prompt-15 commits. There are 35 reachable Astra prompt commits through the review head. No Astra commit belongs to the four Sol prefix groups.

The following read-only commands reproduce the path test from the repository root. First-parent diffs include merge introductions. The intersection is empty even before restricting to the named review surfaces. The 1,114 recon package paths in the Sol footprint include manifests, schemas and tests as well as implementation. This is a scope count, not a count of reviewed files.

```bash
footprint() {
  git log "$1" --format='%H %s' |
    awk -v pattern="$2" 'substr($0,42) ~ pattern {print $1}' |
    while read -r sha; do git diff --no-renames --name-only "$sha^1" "$sha"; done |
    awk '/^packages\// && !/^packages\/frontier-/' | LC_ALL=C sort -u
}
LC_ALL=C comm -12 \
  <(footprint 612c1bd '^(recon prompt |harden harden-|wave[23]-)') \
  <(footprint 0f64a6a '^(STOP-RECORDED )?astra-')
```

Excluded all Astra-touched paths. The five non-frontier package paths on the Astra side were `auth/src/binding-store-file.ts`, `auth/test/persistence.synthetic.test.ts`, `launch/test/fee-basis.synthetic.test.ts`, `simulate/src/honeypot.ts` and `simulate/test/result.synthetic.test.ts`, relative to `packages/`. Frontier implementations, later Sol prompts 80–82 and the runner's integration edits are outside the verdict. The 59 `audit fix-` commits reachable at the cutoff each have a hash in FIX-REVIEW. Its historical verdicts apply to those fixes only. Later wave changes to those surfaces remain in scope. [Fix review](2026-12-FIX-REVIEW.md) · [Wave handoff index](../handoff/INDEX.md)

## Findings

### F13-RECON-001

**Medium · read only.** A synthetic fixture becomes an explicitly labelled projection in `projectEvents`. Calling `discover` returns the generic pagination shape, which carries neither the projection label nor a label on its rows. The launchpad port accepts this shape. Its serializer emits the flag only if the host separately supplies it on the scoped record, and the wire schema permits omission. A correctly authenticated reader can therefore receive fixture observations without a machine-readable indication of their origin. An empty page loses the same information. A host that labels the envelope explicitly preserves the HTTP label. This review found no evidence of an actual provider or funding decision based on such a response.

**Suggested fix.** Make provenance required on the discovery page from the fold through the port. Derive and validate the response label there. Pin empty and populated pages in the wire schema and serializer tests. Preserve the label on rows consumed separately. Ownership spans projection, server and API. [Source locations](F13-FINDINGS.json) · [Non-executed regression](f13-repros/F13-RECON-001.repro.md)

### F13-RECON-002

**Low · read only.** Project-ID admission checks a UTF-8 round trip. Cursor encoding also imposes a 4,096-character limit after JSON and base64url encoding. A project can pass replay validation and appear on a complete page, yet discovery throws when that same project ends a page with more rows to read. The pipeline's internal discovery collector uses this operation too. The defect concerns availability of a bounded synthetic read model. It has no demonstrated remote or financial effect.

**Suggested fix.** Use a shared cursor-representability check when binding project identity, accounting for the cursor scope, JSON escaping and encoded byte length. Alternatively support a bounded, collision-checked stable position for all admitted IDs. Verify old snapshots, direct reads and multi-page rebuilds before changing the contract. Keep the existing wire limit. [Source locations](F13-FINDINGS.json) · [Non-executed regression](f13-repros/F13-RECON-002.repro.md)

## Review coverage

The surface inventory and six data-flow maps supplied entry points. The checks below trace selected implementations at the review head. The 77 packet inventories 169 routes at its own baseline. This review sampled the authorization and serialization boundaries using the handler and view code cited below. [Packet](../handoff/wave3-77-f13-review-packet.md) · [Threat model](../review/threat-model.md) · [Frontier seams](../review/frontier-seams.md)

| Surface | What the implementation establishes | Remaining boundary |
| --- | --- | --- |
| Quote and consent | Disclosure construction validates data descriptors, clones the input and freezes the result. Canonical encoding orders fields, preserves array order and converts bigint to decimal strings. The recon consent stub returns false or throws on consumption. [Disclosure](../../packages/quote/src/disclosure.ts) · [Hash](../../packages/quote/src/hash.ts) · [Stubs](../../packages/quote/src/stubs.ts) | The hash fingerprints reviewed fields. Authorization, fee policy and durable single consumption need their own evidence. |
| Ledger | Append validates the snapshot, compares complete records on replay, enforces kind-local uniqueness and persists before publishing in memory. A failed file append disables subsequent reads and writes on that instance. Status filters project and beneficiary and returns detached facts. [Store](../../packages/ledger/src/store.ts) · [Status](../../packages/ledger/src/status.ts) | Record presence cannot establish entitlement, delivery or balance. The synthetic ledger kit supplies its own accounting inputs. |
| Lifecycle | Log identity binds launch and idempotency key. A conflicting replay throws. Transition membership is separate from the guard lookup, and every recon guard denies. [Log](../../packages/lifecycle/src/log.ts) · [Transition](../../packages/lifecycle/src/transition.ts) · [Guards](../../packages/lifecycle/src/guards.ts) | Neither a recorded event nor graph membership admits a second effect or proves migration finality. |
| Projection, RPC and decoders | The pipeline snapshots the registry, validates fixture provenance and saves decoded/quarantined records before checkpoint advancement. The RPC port emits separate provider-shaped observations, records unavailable reads and leaves unknown transaction positions unset. Registry dispatch binds account/instruction parsing to the program. [Pipeline](../../packages/projection/src/pipeline.ts) · [RPC source](../../packages/projection/src/sources/rpc.ts) · [Venue dispatch](../../packages/projection/src/accounts.ts) | Discovery has the two findings above. A checkpoint bounds local observations. No deployed layout, provider history or transaction success was established here. |
| API/server | The launchpad handler requires authentication, the exact grant and matching account mode. The view validates account scope and filters claim facts by project and beneficiary before serialization. [Identity](../../packages/server/src/routes/launchpad/identity.ts) · [Handler](../../packages/server/src/routes/launchpad/http.ts) · [Views](../../packages/server/src/routes/launchpad/view.ts) | These checks rely on host-issued bindings. Authorization does not supply missing provenance. |
| Compliance and social privacy | Compliance accepts only loaded matrices and synthetic contexts, checks effective time and expiry, then requires a matching row. Room eligibility checks fresh principal-bound holder or subscription evidence. Social pagination scopes include the reader. [Evaluator](../../packages/compliance/src/evaluate.ts) · [Room gates](../../packages/messaging/src/gates.ts) · [Social HTTP](../../packages/server/src/routes/social/http.ts) | These are content and synthetic policy predicates. Real eligibility, identity assignment, retention and deletion remain open. [Social privacy review](../handoff/wave3-54-verify-social-privacy.md) |
| Stores and SQL | The reference ledger schema has unique kind-local IDs/keys and append positions. Triggers cover update, delete and truncate. The projection schema instead represents a replaceable snapshot with explicit positions. [Ledger SQL](../../packages/ledger/sql/0001_ledger_records.sql) · [Projection SQL](../../packages/projection/sql/0001_projection_checkpoints.sql) | Static migration checks and file reopen tests establish neither runtime SQL grants nor transactional crash recovery. [SQL handoff](../handoff/wave3-59-sql-repository-parity.md) |

At this head the legacy catalog has 134 fixed and 53 unresolved entries. Its regression map covers 143 fixed or partial IDs. The 15 historical mutation candidates have no executed mutation results. Passing fixed-build tests support the named behavior only. This review adds two open records to the separate F13 catalog. [Regression map](regressions.json) · [Mutation disposition](MUTATION-CHECK.md) · [Known gaps](../review/known-gaps.md)
