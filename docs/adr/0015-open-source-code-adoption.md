# ADR 0015 — Adopting open-source source code

## Status

Accepted by owner decision of 15 Dec 2026 (Charlie, t250u). It
clarifies the scope of ADR 0001 and ADR 0005 and does not change either
of them. It approves no particular component, and it does not weaken any
gate.

## Context

ADR 0001 keeps recon free of third-party runtime dependencies, and
AGENTS.md says new dependencies need a scoped PR that passes the
supply-chain checks. Queue prompts carry the line "no new package
dependencies". None of these texts bans copying source code. Read
together with the other rules below, they still made agents treat any
outside code as off limits, and made each copy wait for a licence
decision from Charlie:

- the 6 Dec 2026 decision N2 (#6) asked for programme-specific licence
  clearance before copying;
- the licence gate fails closed on any file that carries a licence text,
  header or notice outside a workspace vendor/IDL directory with a NOTICE
  inventory or the retained, not-shipped register
  (`docs/licences-retained.json`);
- the forbidden-source gate flags provenance markers of three excluded
  sources (Meteora on-chain program repositories, Raydium SDK V2 and
  Hyperliquid source).

Charlie wants applicable open-source code to be addable, unchanged or
adapted, without a per-case approval, as long as the licence lets Bark
keep its own code private and sell it.

## Decision

1. **Copying source is not adding a dependency.** ADR 0001 and the "no new
   package dependencies" line in prompts limit the npm dependency closure
   only. They do not forbid copying source. Copied code must not bring in
   a new runtime dependency of its own: if the upstream code imports a
   third-party package that is not already in the closure, that is a
   dependency and the dependency rules apply. Copying a whole SDK or
   package to get around them is not allowed.

2. **Permissive code is adopted automatically.** Any agent may copy
   applicable code into a normal task PR, unchanged or adapted, without
   asking Charlie, when all of these hold:
   - The licence is exactly one of MIT, ISC, BSD-2-Clause, BSD-3-Clause,
     Apache-2.0 or 0BSD, the same list as the licence gate. It is read from
     the licence file of the upstream repository at the pinned commit, not
     from a registry page, the hosting sidebar or a `package.json` field
     alone. A declared licence with no licence file, a dual licence, a
     directory with its own licence, or bundled third-party components in
     the copied part is not cleared.
   - The source is pinned: https URL at a commit SHA (and tag if any), the
     retrieval date, and the SHA-256 of each copied file as retrieved.
   - The upstream copyright notice and licence text stay in the repository.
     For Apache-2.0 the upstream NOTICE text stays too, and modified files
     are marked as modified with a short statement of what changed.
   - A register entry exists (see "Where it is recorded").
   - The code makes no network call, has no install script or telemetry,
     and carries no secret, key or wallet material. Tests stay offline and
     deterministic.
   - Only what the task needs is copied (a function or module), never an
     archive or a whole repository.

3. **Adapting changes nothing about the obligations.** Modified code keeps
   its notice and register entry. Adopted code gets no review discount:
   it is reviewed at the tier of what it does (money, wallet, on-chain and
   security code stay CRITICAL), and the reviewer also checks the pin, the
   licence file and the register entry.

4. **Not automatic: owner decision first.** These are not the same as
   permissive open source and are not cleared by this ADR: MPL-2.0, LGPL,
   EPL and other weak copyleft; Ms-PL; CC-BY and other content licences
   for code (CC-BY for factual documentation stays under 6 Dec decision
   N3 (#11)); Unlicense and CC0; no licence file; custom or
   project-specific licences (for example Orca Whirlpools and the Metaplex
   repositories); unknown provenance. The agent stops, records the
   candidate and its licence in the PR or a report, and asks. Adding an
   identifier to the gate's allowlist is a separate gate change that needs
   Charlie's merge.

5. **Never copied.** GPL and AGPL code (for example Raydium SDK V2,
   Yellowstone gRPC, PancakeSwap GPL venues: invoke only, owner decision
   P7), SSPL, BUSL and similar source-available licences, any
   non-commercial or no-derivatives licence (the Meteora on-chain program
   repositories, held under 6 Dec decision N2), leaked or proprietary
   code, and AstraSol source (AGENTS.md). Copyleft would force Bark to
   publish its own source under the same licence, and non-commercial terms
   forbid Bark's business. Reading such code to understand behaviour stays
   allowed; copying or translating it does not. The forbidden-source gate
   is unchanged.

6. **Licensing of the result.** Bark's own code stays "all rights
   reserved". Adopted files keep their upstream licence, as the README
   already says ("Third-party components keep their own licences"). A
   file's upstream licence applies to that file, not to the rest of the
   repository.

## Where it is recorded

Today, with no gate change: adopted files live in a `vendor/` directory
inside the package that uses them (`packages/<pkg>/vendor/`), because
that is the only place the licence gate accepts a licence text or notice
next to shipped files. The layout is the one `packages/bags/idl/` and
`packages/venues/idl/` already use, because `scripts/licence-check.mjs`
treats the `vendor/` directory itself as the root:

- the JSON `NOTICE`, the licence texts and one `README.md` sit directly
  in `packages/<pkg>/vendor/` itself, never in a subfolder;
- copied files may sit in subfolders (for example
  `vendor/<upstream-name>/file.ts`);
- one row for each copied file in `vendor/NOTICE` (`path` relative to
  `vendor/`, such as `<upstream-name>/file.ts`; `source` with the pinned
  https URL; `version` with the tag or commit; `licence`);
- the upstream licence text as `vendor/LICENSE`, or as
  `vendor/LICENSE.<name>` when a second upstream needs its own licence text;
- an upstream Apache-2.0 `NOTICE` file cannot keep that name, since
  `vendor/NOTICE` is the JSON inventory: put its text in
  `vendor/LICENSE.<name>` or list it as its own artifact row;
- the `README.md` records the retrieval date, the file hashes, and also what
  was changed and why when the code is adapted;
- no licence header or SPDX line in files outside `vendor/` (the gate
  would flag it); own code refers to the vendor README instead;
- regenerate `docs/licences.md` with `node scripts/licence-check.mjs`.
- package tsconfigs are composite and include only `src/` and `test/`
  (plus a few named files), so importing a `vendor/` `.ts` file from
  package code fails the build with TS6307. The PR that adds such an
  import must also add `vendor/**/*.ts` to that package's tsconfig
  `include`. A copied `.js` file needs a typed wrapper and is not
  covered by this ADR.

`docs/licences-retained.json` stays the register for retained research
excerpts that are not shipped. Adopted code that ships does not go there.

Follow-up, not part of this ADR's PR (it would change a gate script and
must not compete with CI work): a licence-gate lane so adopted code can sit
next to its package's own source, with the same per-file register data.

## Consequences

- Agents no longer need Charlie's approval to reuse permissively licensed
  code; they do need the pin, the notice and the register entry.
- The dependency, lockfile, SBOM, secret-scan and forbidden-source gates
  keep their current behaviour.
- A licence outside section 2 is a stop-and-ask, never a silent allowance.
- This ADR is not legal advice, and it does not clear public release (B9).

See [ADR 0001](0001-zero-runtime-dependencies.md),
[ADR 0005](0005-frontier-package-boundary.md), [licences](../licences.md)
and the [licence gate runbook](../runbooks/licence-gate.md).
