# Wave 2 — 33: CLI read tools

**Status:** DONE — implementation and local verification pass on
`build/wave2-2026-12`, starting at `1f32ba8`. This is not independent
security review, provider qualification or production readiness. The
runner owns the single commit and push.

## Steps completed

1. **Commands:** added an isolated entrypoint for all ten requested
   subcommands: `project list`, `project show`, `discovery list`,
   `evidence token`, `evidence creator`, `ledger status`, `support case`,
   `harness run`, `seed inspect`, `frontier todos`. The legacy CLI and
   the existing project-index/status command contracts are unchanged.
   Discovery groups **synthetic stage labels**, not confirmed/finalized
   chain evidence or inferred recency/graduation thresholds. Creator
   evidence uses the explicit developer subject, not a project creator
   ID interpreted as an address. Ledger passes only the supplied records
   to the existing `claimStatus` query; presence of a receipt record is
   not a settlement, payable amount or entitlement. Support displays the
   supplied audit replay and unknown financial impact. Harness executes
   the existing synthetic scenarios and retains assertions and all
   not-covered reasons; `--scenario` selects an exact ID.
2. **Output:** default tables show unknowns explicitly, omit assurance
   terms (including those in imported identifiers), and distinguish
   requested fixed supply from observations. JSON gives exact decimal
   base-unit strings, the stored asset identity and decimals, and mint
   only where a project-token observation supplies it (otherwise null,
   including opaque chain asset IDs). Evidence state, coverage and
   unknown finality are retained; no missing balance is turned into zero.
   Scenario assertion values remain harness assertions, not monetary
   observations. Frontier output reads the generated prompt-16 registry
   rather than treating open work as approval.
3. **Inputs:** `node:util.parseArgs` with strict per-subcommand schemas,
   exact positional arity, rejection of unknown/duplicate options and
   invalid group/scenario IDs. Optional list `--limit` accepts only decimal
   integers 1–1000, with no NaN, exponent, fractional, overflow or
   fallback behavior.
4. **Read APIs and synthetic boundary:** `@bark/harness.openSeedReadModel`
   admits only a byte-exact, recognized synthetic export with all nested
   markers. Linked/non-regular datasets and malformed or modified exports
   fail closed. The existing deterministic seed builder/serializer moved
   into the harness package so there is one validation source and no
   duplicated domain schema. Seed schema v2 supplies one additional
   developer evidence bundle and one inert ledger receipt record (unknown
   evidence); the original token-bundle states and other records are
   unchanged. Recognized schema v1 remains readable, with absent
   collections explicitly unknown/unavailable; the seed writer can
   replace only a genuine v1 export with v2 using its existing safe local
   export procedure. The original Configuration A v1 SHA-256 remains
   `6a808c132252862cbeb3cd17dac84bf73e9725107d981af77cc2a5279ea22acb`,
   matching prompt 13. The optional local `ledger.synthetic.jsonl` is read
   through the existing ledger store/codec and must contain marked records;
   it takes precedence rather than merging independent histories.
   A missing journal does not imply an empty ledger. No read command
   writes the dataset or journal, creates a provider effect, or uses a
   signing or write RPC path. `--data-dir` or `BARK_DATA_DIR` chooses
   the snapshot; without a directory only the bundled synthetic harness
   and repository frontier registry are available. `--allow-real-data`
   is an explicit opt-in, not qualification of a real-data storage or
   access contract: unmarked data still returns unavailable under F14
   rather than admitting an unsupported format. No such opt-in or real
   data is used in tests. Local snapshot handling is not a production
   multi-writer/host concurrency guarantee.
5. **Exits:** 0 read completed (including a present ledger with no
   matching record, explicitly unknown); 2 usage; 3 missing/unavailable
   data; 4 malformed, tampered or unmarked data/integrity failure.
   Failures never print unadmitted source contents.
6. **Docs/gates:** generated [commands](../commands.md) now describe all
   33 top-level commands. The command reference gate checks the new
   parser's strictness, subcommand/usage/flag/exit-code parity and an
   individual JSON case for every requested subcommand, retaining both
   prior legacy guards. Added two negative gate self-tests (missing
   sibling JSON case and non-strict parser); CLI harness expanded to
   80 cases with the actual seed script, JSON keys, table, bad flags,
   missing file and unmarked export. Updated
   [seed and harness documentation](../launchpad-harness.md#mock-provider-and-seed-data).
7. **Tests:** exact JSON key snapshots for all ten subcommands, all three
   discovery groups, known and unknown mint, evidence states and coverage,
   creator subject isolation, ledger base units beyond JS safe integer
   range, no entitlement interpretation, support replay, selected harness
   assertions, source registry count, default table restrictions, strict
   flags/limits, all data commands' missing-dir and marker refusal,
   tampered/linked exports, v1 compatibility and genuine v1-to-v2 seed
   upgrade. Tests assert input dataset/journal bytes unchanged by reads.
   Added 19 passing registrations and one F14 TODO. New CLI scenarios use
   the network-free `missing-evidence` scenario; the pre-existing full
   harness's two isolated synthetic loopback server checks remain intact,
   with no external calls or provider effects. No existing test was
   removed, weakened, skipped or had its expectation changed.

## Audit status

| Audit ID | Status and disposition |
| --- | --- |
| AUD-039 | Previously fixed per `docs/audit/FIX-STATUS.md` and commit `b378b74` (invalid polling interval). Used its strict numeric-input pattern only; new list-limit tests pin new CLI input behavior. No audit status change. |
| AUD-091 | Previously fixed per `docs/audit/WAVE2-STATUS.md` (prompt 18, `7498586`; no separate AUD-091 commit subject, and FIX-STATUS covers medium and above). Existing invalid-watch-duration regression retained; applied the same reject-not-fallback rule to new limit options. No audit status change. |
| AUD-048/102/103 | Protected legacy CLI files remain unchanged; new dispatch isolated from `main.ts` and `providers.ts`. No remediation or closure claimed. |

No additional audit IDs were assigned a fix in this prompt. Protected
money-moving inventory intersection, including all explicit directory
and file exclusions: empty. F17 decision remains keep; no edits to
`packages/runner/src/market.ts`.

## Files changed

- `packages/cli/{package.json,tsconfig.json,src/entry.ts,src/read-cmd.ts,test/read-cmd.synthetic.test.ts}`
- `packages/harness/src/{index,seed,seed-read}.ts`, `packages/harness/test/seed.test.ts`
- `packages/frontier/src/{index,registry}.ts`
- `scripts/{seed,commands-doc,cli-check,selftest}.mjs`, `package-lock.json`
- `docs/{commands.json,commands.md,launchpad-harness.md,frontier-todos.md}`
- Generated package/count views: `README.md`, `docs/{architecture,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`
- This handoff.

Only existing workspace package references were added; no new external
runtime dependency. No curve/fee/claim/migration mathematics,
transactions, signing, wallet, key or secret handling, write RPC,
UI, authoritative ledger/finality or real-data collection was added.

## Verification

Baseline from [prompt 32](wave2-32-observability-logging-metrics.md)'s
exact runner verification at the starting commit; after counts from
this prompt's actual full command. Node v22.23.5 / npm 10.9.9.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,487 / 2,408 / 79 / 0 | 2,507 / 2,427 / 80 / 0 |
| System (included in workspace) | 40 / 40 / 0 / 0 | 40 / 40 / 0 / 0 |
| Offline E2E | 19/19 steps | 19/19 steps |
| Aggregate | 28/28 gates | 28/28 gates |

Affected CLI + harness suites: 233 registered / 203 pass / 30 TODO /
0 fail. Zero workspace skips or cancellations. Static source test count
regenerated from 2,475 to 2,495 (existing 12 runtime loop registrations
remain); packages 49, API routes unchanged. Regenerated counts with
`node scripts/index.mjs`, command docs with
`node scripts/commands-doc.mjs`, and frontier registry with
`node scripts/frontier-todos.mjs --write` (168 to 170 markers, both new
markers F14). `git diff --check` passed.

Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** Install, build, typecheck, all workspace/system tests,
19/19 offline E2E steps and all 28 aggregate gates passed, including
the strengthened command docs, CLI and negative selftest gates. The
runner independently re-verifies.

## Open frontier / STOP notes

- [F14 compliance-sensitive features](../frontier/compliance.md):
  [fail-closed real-data read boundary](../../packages/harness/src/seed-read.ts#L58)
  and [named TODO test](../../packages/cli/test/read-cmd.synthetic.test.ts#L311).
  The flag alone does not settle Q05/Q08/Q09 access, data format,
  retention, provenance or deployment decisions.
- [F5 authoritative claims ledger](../frontier/claims-ledger.md):
  existing [denied settlement/entitlement stubs](../../packages/ledger/src/stubs.ts)
  and [TODO tests](../../packages/ledger/test/stubs.test.ts) unchanged.
  A supplied record is not a claimable balance or payment authority.
- [F4 reconciliation/lifecycle](../frontier/reconciliation.md):
  discovery's fixture label is not actual stage/finality. Existing
  [projection boundary](../../packages/cli/src/project-cmd.ts#L97) and
  [TODO test](../../packages/cli/test/project-cmd.synthetic.test.ts#L131)
  unchanged. All remaining prompt-16 items are in
  [frontier-todos.md](../frontier-todos.md).
- [F13 independent security review](../frontier/README.md#f13-independent-security-review)
  remains open; no production approval claimed.

No STOP condition. Initial incremental build typing issues and one
new registry-test expectation (F17's keep decision is in the handoff,
not a literal registry marker) were corrected during iteration; all
affected tests and the exact full command subsequently passed. No
command failed three times. Only this session's edits are present;
read-only investigation agents made no file changes. No Git writes
were attempted.
