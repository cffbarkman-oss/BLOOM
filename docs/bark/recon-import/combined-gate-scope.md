# Combined-tree gate scope (import-02b, re-pinned in import-02c)

Scope rules that let five bark-recon gates run on the combined BLOOM + bark-recon tree. One gate
family, made in bark-recon before the import (owner rule G10). Written 10 December 2026; the pin was
moved to BLOOM `main` at `53952039` on 11 December 2026 (import-02c, see "Moving the pin at import").

A green gate is never an approval. Same-model review only; not an audit; nothing here is cleared for
real funds.

## What this is for

The planned import puts bark-recon at the root of BLOOM and keeps both histories. bark-recon's gates
walk the whole repository, so on the combined tree five of them fail on BLOOM files and on nothing
else. This document lists every rule that was added to make them pass, why each rule is sound, what
still fails under it, and what a rule does not prove.

Two principles hold for every rule below:

- **No blanket.** A rule names an exact set (the pinned BLOOM path list, a list of exact entries) or
  decides on the content in front of it. There is no directory rule, no glob and no file-type skip.
- **Nothing changes for bark-recon alone.** Every rule needs the pinned BLOOM commit in the local
  object store and in the history of `HEAD`. Without both, the BLOOM-owned set is empty and the
  gates behave exactly as before.

## How it was measured

The combined tree was rebuilt read-only in a scratch clone and never pushed: BLOOM `main` at the
first pin (`cacf144d`) merged at root level with bark-recon trunk `5017f9c4b5652b1abab321ae26b06771a9d12dca`,
histories kept, `.gitignore` taken from the rehearsal branch (the union of both files). The
rehearsal branch itself (BLOOM `rehearsal/recon-import-20261210` at `8b259c5f`, built on an older
trunk) was read only and gave the same picture: the same failures in four gates, and 2,127 tree
findings from its older secret scanner. The secret scan was run with BLOOM `main` as the base ref,
which is what the import pull request will use.

Re-measured on 11 December 2026 for the re-pin (import-02c), the same way: BLOOM `main` at the new
pin `539520391e13d49e01e28cf3bb03902fb4f3d718` merged at root level with bark-recon trunk
`0179d06b751a809416988d3bfb52290164ec63a0` plus this change, `.gitignore` as the union of both files,
BLOOM `main` as the base ref. The "before" column was taken with the scope switched off in that
scratch copy only. It is unchanged from the first pin except for the URL gate, whose document count
moved with bark-recon's own docs, and the bark-recon-alone counts in the "after" column, which moved
with the trunk. The rule tallies of the secret scan are the same as at the first pin.

| Gate | Script | Combined tree before | Rules | Combined tree after |
| --- | --- | --- | --- | --- |
| test-reporter-pinned | `scripts/test-reporter-pinned.mjs` | 13 diagnostics in 9 BLOOM files | CG-R1 | passes; 653 BLOOM-owned files out of scope |
| urls | `scripts/urls-check.mjs` | 184 unlisted hosts in 128 BLOOM docs | CG-U1 | passes; 778 BLOOM-owned docs out of scope; same 110 hosts and 73 exceptions as bark-recon alone |
| findings refs | `scripts/findings-refs-check.mjs` | 1 unknown reference in 1 BLOOM file | CG-N1 | passes; 3,142 BLOOM-owned files out of scope; same 13,690 references as bark-recon alone |
| forbidden sources | `scripts/forbidden-source-check.mjs` | 477 findings in 96 BLOOM files | CG-P1 | passes; the same 477 findings in the same 96 files are set aside |
| secret scan | `scripts/secret-scan.mjs` | 2,318 tree findings, all on BLOOM paths, and 3 history findings | CG-S1 to CG-S6 | passes; every file is still scanned |
| selftest | `scripts/selftest.mjs` | failed only through urls | none | passes once urls passes |

## The rules

### CG-0 The BLOOM-owned set

A path is BLOOM-owned when it is in the tree of one pinned BLOOM commit. The list is read from the
local git object store at run time and checked against a count and a digest before any gate uses it.

| Field | Value |
| --- | --- |
| Commit | `539520391e13d49e01e28cf3bb03902fb4f3d718` (BLOOM `main` on 11 December 2026, the merge of BLOOM pull request #100) |
| Paths | 7,216 |
| Names digest (SHA-256) | `adf04cec247c261ba3e5984c85474d5ee12d0312219ae8028ea95a7e1b8741e8` |

Generator: `git ls-tree -r --name-only --full-tree <commit>` prints the list, one path per line. Its
SHA-256 (`... | sha256sum`) is the names digest. The rehearsal list `bloom-paths.txt` should give the
same digest with `sha256sum`; that file was not readable from the implementer's sandbox, so this
comparison is still to be made by someone who has it.

The pin lives in code (`BLOOM_PIN` in `scripts/forbidden-source-check.mjs`, loaded by
`bloomOwnedTree`), not in a data file: a trust anchor is a code constant, never an input. All five
gates import that one loader.

- Commit absent (bark-recon alone, or a shallow checkout without BLOOM history): the set is empty and
  every gate applies to every file. On the combined tree that means red, not silently green. CI must
  fetch full history, as bark-recon's workflows already do.
- Commit present but not an ancestor of `HEAD` (bark-recon alone with only the pin fetched into its
  object store): `git merge-base --is-ancestor <commit> HEAD` fails, so the set is empty and every
  gate applies to every file, exactly as when the commit is absent. A fetch alone never widens the
  scope; only a tree that has merged the pin does.
- Commit present but the listing does not match the count and digest, or holds a symlink or
  submodule: the gate fails. Git replacement refs are ignored when the listing is read.
- `.gitignore` is the only path both repositories have. It is in the list; no rule below changes
  anything for it.
- A new file, including one placed beside a BLOOM file, is not in the list and gets every gate.

Why not a committed copy of the list: the list is 7,216 lines, 22 of its paths carry a
forbidden-source marker in their own name, and a data file read by five gates would be a new input
in the attack-surface inventory. A pinned commit with a count and a digest gives the same exact list
with one constant to review.

### CG-R1 Reporter lint: BLOOM-owned files are not bark-recon entry points

`test-reporter-pinned` keeps the output of bark-recon's own gate and CI entry points readable. Nine
BLOOM review and check scripts start the Node test runner without a reporter. No bark-recon gate runs
them. Rule: a BLOOM-owned path is not checked. Everything else is, including `package.json` and any
new script.

### CG-U1 URL inventory: BLOOM-owned docs are not read

The URL gate ties every host in bark-recon's docs to the bibliography of the research map or to a
named exception. BLOOM's docs cite BLOOM's sources: 184 hosts the map has never reviewed. Rule: a
BLOOM-owned doc is not read by this gate. Putting those hosts on the allowlist instead would let
bark-recon docs cite them too, which is the blanket the gate exists to stop. A bark-recon doc that
names one of those hosts still fails, and stale exceptions still fail.

### CG-N1 Finding references: BLOOM-owned files are not resolved against the map

The gate resolves every F-number in `docs/` against the findings of bark-recon's research map. One
BLOOM file, `docs/bark/engineering/2026-10-26-ae-pilot/received-5fe03b2/AE-PILOT-01.json`, uses the
number 841, which the map does not have; BLOOM numbers its own records. Rule: a BLOOM-owned file is
not resolved against this register. The file is left exactly as it is: the reference is neither
deleted nor rewritten.

### CG-P1 Forbidden sources: 96 reviewed files, whole while unchanged, old lines once edited

BLOOM keeps research copies of upstream files and licence paperwork that name the marked sources.
The owner's rule for these is "retained, not shipped" (decision O7; the register for it is a separate
item). The gate must keep failing for anything new. Rule: a file is set aside only while all of
these hold:

1. its path is BLOOM-owned (CG-0);
2. its bytes are still the blob the pinned commit has for that path;
3. it is one of the 96 files in the register below, with the number of marker findings it had at the
   pin.

Each register entry is the first 96 bits of SHA-256 over path, blob id and finding count
(`retainedKey`). A new file, a copy at another path, or a new marker hit in an old file fails
again, and then needs a line approval in `config/forbidden-source-allowlist.json` like any
bark-recon file. Path markers are otherwise never suppressible. The 22 register paths that carry
one are the retained copies (19), two tree listings and one research record named after the upstream
repository.

Once a register file is edited (its bytes are no longer the pinned blob), only its old marker lines
stay out of scope (gate-forbidden-pin-lines, import-04b F3). The gate reads the pinned blob for that
path from the object store (`git cat-file` at the pin, as for the BLOOM-owned set), checks that it
hashes to the pinned id and is itself a register file under the three conditions above, and takes
its marker lines. A marker finding in the edited file is set aside only when the same marker kind
and line digest (SHA-256 of the line text) was a marker line of the pinned blob, counted per kind and
digest. So:

- a line added without a marker passes, and old marker lines may move to other line numbers;
- a new marker line fails;
- an old marker line copied a second time fails (the count at the pin is used up);
- an old marker line whose text changed fails;
- the path marker of an edited file fails, as before;
- a copy at another path, a file that is not in the register, and a tree without the pinned commit
  get an empty set: every finding applies, as before.

The gate's success line counts the edited files and the old marker lines set aside in them separately
from the unchanged files.

Groups (the reason for every entry in the register):

| Group | Files | Findings | What the files are |
| --- | ---: | ---: | --- |
| R | 31 | 49 | Copy or excerpt of an upstream file kept as research evidence under `phase-a/launchpad/`: stored as `.txt`, not built, not imported by any code. Retained, not shipped. |
| M | 20 | 122 | Bookkeeping of that research capsule: manifests, pins, tree listings, the collection and verification scripts, and copies of public documentation. They name the upstream repository to record where the evidence came from. |
| E | 4 | 27 | Source-evidence records of the launchpad studies: each claim cites the upstream repository and file. |
| L | 4 | 53 | Licence and import paperwork in `docs/bark/recon-import/`, which names the marked sources in order to rule on them. Two of them, `LEGAL-BRIEF.md` (5 findings) and `NOTICE-DRAFT.md` (8), were edited by BLOOM after the first pin and reviewed again at the second (see below). |
| W | 12 | 139 | Preserved workflow records (source inventories, a manifest, index listings, a message archive) that list the research file names. |
| D | 23 | 73 | Planning and decision records that cite the upstream repository or SDK as a reference. |
| A | 2 | 14 | Zip archives of the planning records; the marker text is in documents and file names inside them. |

The living documents in group L are expected to change. When one does, its old marker lines stay
out of scope by line digest, and only a new or changed marker line is reported: it goes through the
ordinary line approvals, or the pin moves and the new blob is reviewed and listed again.

Review at the second pin (`53952039`, import-02c). Five BLOOM files changed between the two pins, all
documents; no path was added or removed, so the path count and names digest stayed the same.

| File | Marker findings at the first pin | At the second pin | Register |
| --- | ---: | ---: | --- |
| `docs/bark/recon-import/LEGAL-BRIEF.md` | 5 | 5 | new key, group L |
| `docs/bark/recon-import/NOTICE-DRAFT.md` | 8 | 8 | new key, group L |
| `docs/bark/recon-import/QUESTION-ANSWER-MAP.md` | 0 | 0 | not listed |
| `docs/bark/legal/QUESTION-PACK-2026-12-09.md` | 0 | 0 | not listed |
| `docs/bark/product/private-alpha/DRAFT-Q11-Q16.md` | 0 | 0 | not listed |

Both edits rewrite the licence wording (an all-rights-reserved root instead of an MIT root, decision
t189-6). The 13 marker lines are the same text as at the first pin, only on other line numbers: in
the brief, table rows that name a retained research folder or the upstream repository with its
licence and pinned commit; in the notice draft, the heading, path and licence lines of the
third-party entries. They are references in text. Neither file holds copied source. The other 94
register entries are unchanged, because their blobs are unchanged.

### CG-S1 Secret scan: a 64-character lowercase hex run is a digest

BLOOM's evidence files carry thousands of SHA-256 digests. The `base58` rule matches a run of 64 to
88 base58 characters; lowercase hex without the digit zero happens to fit, so it reported about one
digest in 62 and missed the rest. It was never a hex-key detector. Rule: on a BLOOM-owned path a run
of exactly 64 lowercase hex characters is not a `base58` finding, in content or in a file name.
Still reported: any other length, upper case, real base58, and a hex value under a key-like name
(the `hex-key` rule is untouched). At the pin: 1,134 findings and one file name.

### CG-S2 Secret scan: a well-formed PNG is image data

761 BLOOM files are PNG previews and screenshots (largest 374,970 bytes). A binary file still fails
closed unless it is, in full: the PNG signature; chunks only of the types IHDR, PLTE, IDAT, IEND,
tRNS, gAMA, cHRM, sRGB, pHYs, bKGD, sBIT and tEXt; the header chunk first and only once; every
checksum correct; nothing after the end chunk; at most 1 MiB. Text chunks are scanned with the
ordinary text rules and a finding there rejects the image. Compressed or international text chunks,
private chunks, JPEG data and every other binary type are still reported. At the pin: 761 files. The
rule accepts the container, not the picture: nobody has looked at these images for a key shown on
screen (see Limits).

### CG-S3 Secret scan: a word run that holds a two-letter word is prose

The `seed-words` rule reports a line or quoted string of 12, 15, 18, 21 or 24 words. BLOOM's test
titles, JSON descriptions and licence texts fit that by chance. The BIP-39 lists written in Latin
letters (English, Spanish, French, Italian, Czech, Portuguese; checked against the published lists on
10 December 2026) hold only words of 3 to 9 letters. Rule: on a BLOOM-owned path, a run of plain
ASCII letters that contains a two-letter word ("of", "to", "is") is not reported. Still reported: a
run without a two-letter word, and any run with letters outside ASCII. A long word alone does not
count as proof: an older wallet word list is believed to hold words of ten letters and more, and it
was not re-checked here. At the pin: 123 findings; the 46 the rule leaves are in CG-S5.

### CG-S4 Secret scan: a PGP signature block is public

BLOOM stores commit metadata from GitHub, which carries armoured signature blocks. A signature is
verification data and holds no key. Rule: on a BLOOM-owned path, an armoured block whose label is
exactly PGP SIGNATURE is not a `pem` finding. Every other label, private keys included, is still
reported. At the pin: 11 findings.

### CG-S5 Secret scan: exact entries on BLOOM-owned paths

What the four rules above leave is matched one by one. An entry is the first 128 bits of SHA-256
over the finding kind and the finding digest (`exactKey`): the digest of the exact line, or of the
whole file for a binary. It applies only on BLOOM-owned paths. The same line in another BLOOM-owned
file matches the same entry, because it is the same content; any other content does not. 128
entries cover 288 findings on 173 paths (the gate prints one finding per path, kind and content).
Every entry was read (text, with long runs masked) or inspected (binaries: listed, extracted,
strings scanned or viewed, as each row says). The register is below.

### CG-S6 Secret scan: three exact entries in old bark-recon history

With BLOOM `main` as base ref, all of bark-recon's history is in range, including commits older than
the range bark-recon's own CI scans (its base ref is bark-recon `main`). Three old file versions
trip rules that are newer than they are. They are bark-recon history, not BLOOM history. Each entry
binds path, blob id, finding kind and line digest (`historyKey`), and applies to history only,
never to the working tree. Like every other rule it is off without the pinned commit: on bark-recon
alone the scan passes no blob id on, so a full-history scan there reports these three as before.

| Key | Commit | Path | Blob | Kind | Why it is not a credential |
| --- | --- | --- | --- | --- | --- |
| `a018dc43bdd0f6d6a7edaa93d259cde4` | `2b8ae5cb` | `packages/pumpswap/test/math.test.ts` | `6d4c2ea6` | seed-words | A twelve-word test title, since renamed. The current title in the same file has an ordinary allowlist entry for the same reason. |
| `fbd541d5dcda661ecac5a053e907868d` | `9a2680ce` | `docs/evidence/mainnet-2026-11-08.json` | `149c71b1` | base58 | A recorded public transaction signature. The same value is still in the current file, on a line already approved as a public signature. |
| `f38c7737451b382aa6db8c2545d7fc9a` | `9a2680ce` | `packages/pumpfun/test/fixtures.ts` | `199e4b8c` | base58 | The same kind of recorded public signature in a fixture comment. The same value is still in the current file, on an approved line. |

## Registers

### Register for CG-P1 (96 files)

`[SDK]` stands for the SDK marker in a path: this document is scanned by the same gate, so the
marker is not written out. The command under "Moving the pin" prints the unmasked list.

| Key | Findings | Group | File |
| --- | ---: | --- | --- |
| `4d4f1f1224b8b254a991e418` | 1 | D | `docs/bark/amendments/2026-10-25-complete-history/raydium/INDEX.json` |
| `7647c949e7d2274dc762367d` | 1 | D | `docs/bark/amendments/2026-10-25-complete-history/raydium/REVIEW.md` |
| `7b961570472f95c32d24ff5f` | 2 | D | `docs/bark/amendments/2026-10-25-launchpad-first/OWNER-DIRECTIVE.md` |
| `1725bc617b1bedca7cce227a` | 8 | A | `docs/bark/artifacts/2026-10-25/complete-plan.zip` |
| `3204e8f9ba04a337e82f50c6` | 6 | A | `docs/bark/artifacts/2026-10-25/decision-history-supplement.zip` |
| `9fae7b86919a97004bf47c43` | 1 | D | `docs/bark/phase-a/2026-10-25/COMPARISON-AND-REUSE.md` |
| `0cb6e3b9a84c5c63900290fc` | 1 | D | `docs/bark/phase-a/2026-10-25/launchpad/HOLDER-AND-SETTLEMENT-OPTIONS.md` |
| `a265a3c502c32b9a9e7f07b9` | 1 | D | `docs/bark/phase-a/2026-10-25/launchpad/MIGRATION-ACCOUNTING-QUALIFICATION.md` |
| `e1b219e53128a8b21f5bfba3` | 3 | D | `docs/bark/phase-a/2026-10-25/launchpad/PROTOCOL-QUALIFICATION.md` |
| `1b3fe92569d2a292da1ca3a6` | 1 | D | `docs/bark/phase-a/2026-10-25/owner-directives/2026-10-26-overnight/OWNER-DIRECTIVE.txt` |
| `96ced953c2acc9459e13fcc4` | 1 | D | `docs/bark/phase-a/2026-10-25/proposals/2026-10-26-bounded-mechanism/design/EVIDENCE.json` |
| `37982c832936e72a0413348b` | 1 | D | `docs/bark/production-plan/2026-10-25/OWNER-REQUEST.txt` |
| `59004988937b7649f07addec` | 3 | D | `docs/bark/production-plan/2026-10-25/REPOSITORY-REVIEW.md` |
| `2de4dd4e8f320da6b6b4b6ba` | 10 | D | `docs/bark/production-plan/2026-10-25/SHA256.json` |
| `55f88212e6b6324fece9f1dd` | 1 | D | `docs/bark/production-plan/2026-10-25/baseline/sources/launchpad-template-specifications-2026-10-23/02_PROVIDER_TEMPLATES.md` |
| `73e77833ee71df2092f11a2f` | 1 | D | `docs/bark/production-plan/2026-10-25/research/CITED-REFERENCE-INDEX.json` |
| `f5ede5d98c937aad76ddd6a9` | 2 | D | `docs/bark/production-plan/2026-10-25/research/CORE-SAMPLES.json` |
| `66e1551ef2cd33cc4bcb977e` | 8 | D | `docs/bark/production-plan/2026-10-25/research/REPOSITORY-INDEX.json` |
| `df7110033dd0545196fb7bd6` | 9 | D | `docs/bark/production-plan/2026-10-25/research/repositories/raydium-io__[SDK]/record.json` |
| `97a82c1e6015ccaddedf3c5c` | 3 | L | `docs/bark/recon-import/GATE-INVENTORY.md` |
| `6048500434744cb47be1be27` | 5 | L | `docs/bark/recon-import/LEGAL-BRIEF.md` |
| `8541483f75593846e0205de9` | 37 | L | `docs/bark/recon-import/LICENCE-EVIDENCE.md` |
| `1f6eb08d138d7e79c121a4aa` | 8 | L | `docs/bark/recon-import/NOTICE-DRAFT.md` |
| `112784eb0c12d9c53b33672b` | 1 | W | `docs/bark/workflow-v2/evidence/master-integration-20261101/source-inventory-after.json` |
| `195f19307184ba7c9ad0ad2c` | 1 | W | `docs/bark/workflow-v2/evidence/master-integration-20261101/source-inventory-before.json` |
| `20c1bc2aef3ad9c094b9882f` | 22 | W | `docs/bark/workflow-v2/evidence/master-kernel-20261101/source-inventory-after-partial-closure-arrival.json` |
| `140c9be8d6179ca7f34055c2` | 22 | W | `docs/bark/workflow-v2/evidence/master-kernel-20261101/source-inventory-after.json` |
| `876d3cfa94e95a986d91902d` | 22 | W | `docs/bark/workflow-v2/evidence/master-kernel-20261101/source-inventory-before-partial-attempt2.json` |
| `bf2b3dde80d792ba9862de49` | 22 | W | `docs/bark/workflow-v2/evidence/master-kernel-20261101/source-inventory-before.json` |
| `0865a06b211f785bdbddb978` | 22 | W | `docs/bark/workflow-v2/evidence/master-kernel-20261101/source-inventory-pre-kernel.json` |
| `4e0b61f843a90880099f644e` | 1 | W | `docs/bark/workflow-v2/evidence/task001-review-c86b277a3287/logs/worker-index-after.bin` |
| `cc284651c4d3a1bac3361da0` | 1 | W | `docs/bark/workflow-v2/evidence/task001-review-c86b277a3287/logs/worker-index-before.bin` |
| `cb46989d87926035a5106ffe` | 1 | W | `docs/bark/workflow-v2/evidence/task001-review-c86b277a3287/logs/worker-index-final.bin` |
| `0725a4e4e6883c1e443ed03c` | 22 | W | `docs/bark/workflow-v2/evidence/task002-fresh-recovery-reconciliation-20261103/ORIGINAL-WORKER-MANIFEST.json` |
| `256291eb9fd33a8337a51d48` | 2 | W | `docs/bark/workflow-v2/sources/PROMPTS-POST-ARCHIVE-MESSAGES.json` |
| `50c512225118c7118378d631` | 1 | D | `docs/product-decisions/2026-10-21/LAUNCHPAD-PROVIDER-TEMPLATE-COMPARISON.md` |
| `4cb63e547fca049c169bb763` | 1 | D | `docs/product-decisions/2026-10-21/LAUNCHPAD-PROVIDER-TEMPLATE-VALIDATION.json` |
| `b1c4824a83a791118cf95e82` | 2 | D | `docs/product-decisions/2026-10-21/LIQUIDITY-LOCK-CONFIGURATION-COMPARISON.md` |
| `375ccfebb4c3a045790d40c0` | 3 | D | `docs/product-decisions/2026-10-21/launchpad-technical-feasibility-2026-10-23/01_PROVIDER_FINDINGS.md` |
| `61cab046599953e9fcc6aabd` | 18 | D | `docs/product-decisions/2026-10-21/launchpad-technical-feasibility-2026-10-23/SOURCE_PINS.json` |
| `d52e25b5905c4a5768935471` | 1 | D | `docs/product-decisions/2026-10-21/launchpad-template-specifications-2026-10-23/02_PROVIDER_TEMPLATES.md` |
| `64f9fca35ea96801a5f7e4ae` | 1 | E | `phase-a/launchpad/entitlement/FEE-ASSET-SOURCE.json` |
| `af4960c1d597a9ed71434ae1` | 2 | E | `phase-a/launchpad/history/EVIDENCE.json` |
| `41d1cfff5770704d87c57f24` | 10 | E | `phase-a/launchpad/holder-comparison/SOURCE-EVIDENCE.json` |
| `68ac0d703a3e03afec2ef4fb` | 1 | R | `phase-a/launchpad/holder-comparison/source-excerpts/damm-v2/CHANGELOG.md/64-78.txt` |
| `9d14f4196e47957146b8ac82` | 2 | R | `phase-a/launchpad/holder-comparison/source-excerpts/damm-v2/license.md/1-54.txt` |
| `f9456f3950c8441772558fa2` | 14 | E | `phase-a/launchpad/qualification/SOURCE-EVIDENCE.json` |
| `fe717ef96c14fff2ba185a66` | 2 | R | `phase-a/launchpad/qualification/source-excerpts/license.md/1-54.txt` |
| `7c2d090ae88b64e8a51b81b5` | 1 | R | `phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/constants.rs/58-68.txt` |
| `a11185bccf0e0839aec530ef` | 1 | R | `phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/migration_handler/compounding_liquidity.rs/13-14.txt` |
| `e090b9dd6cb048c06411b161` | 1 | R | `phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/migration_handler/mod.rs/17-48.txt` |
| `72008846f5c0dad767056d41` | 1 | R | `phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/state/config.rs/706-804.txt` |
| `3874b9d95bb21fb5d0661b59` | 1 | R | `phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/utils/damm_v2_utils.rs/52-84.txt` |
| `b26ccfe69cac1a92b9c1eb70` | 21 | M | `phase-a/launchpad/research/CAPSULE-SHA256.json` |
| `8eea0502dee61f131c24c3f2` | 3 | M | `phase-a/launchpad/research/INHERITED-SOURCES.json` |
| `aa08a027af18379316fd277d` | 7 | M | `phase-a/launchpad/research/REPOSITORY-PINS.json` |
| `40109b2304a7fb5e7d46fd54` | 1 | M | `phase-a/launchpad/research/SDK-NPM-METADATA.json` |
| `0b188aa7f000344b789b095f` | 1 | M | `phase-a/launchpad/research/SDK-NPM-RECEIPT.json` |
| `51c7866717b93371b535e7c5` | 67 | M | `phase-a/launchpad/research/SOURCE-MANIFEST.json` |
| `96c74d5289578f7697f40544` | 3 | M | `phase-a/launchpad/research/collect_sources.py` |
| `ffd78d3cd219a1ab7df784fd` | 1 | M | `phase-a/launchpad/research/policy-excerpts/02_PROVIDER_TEMPLATES.md` |
| `19d14d5b9e2cd5908d4cd4e1` | 2 | M | `phase-a/launchpad/research/policy-excerpts/LIQUIDITY-LOCK-CONFIGURATION-COMPARISON.md` |
| `a4bae7def809ccfb1c1b4704` | 1 | M | `phase-a/launchpad/research/public-docs/raydium-bonding-curve.txt` |
| `e3268b0f63c638c3a6eb0637` | 2 | M | `phase-a/launchpad/research/public-docs/raydium-en-global.txt` |
| `bb136d7d22434470b2b88e9e` | 1 | M | `phase-a/launchpad/research/public-docs/raydium-en-platform.txt` |
| `191e70cfef6042e8bcd8d8dc` | 1 | M | `phase-a/launchpad/research/public-docs/raydium-fees.txt` |
| `0acdd4e0ff6fff4b46853d86` | 2 | M | `phase-a/launchpad/research/public-docs/raydium-instructions.txt` |
| `e6af9aee1964319fe3c76d24` | 3 | M | `phase-a/launchpad/research/public-docs/raydium-launch-token-launchlab.txt` |
| `263b76b9d887e650bc715a56` | 1 | M | `phase-a/launchpad/research/public-docs/raydium-launchlab-overview-source.txt` |
| `dcf8da91fdefb69699a9b08e` | 1 | M | `phase-a/launchpad/research/public-docs/raydium-lp-fee-distribution.txt` |
| `3111c46ff14a722e78df3c49` | 1 | M | `phase-a/launchpad/research/raydium-io__[SDK]-TREE.txt` |
| `5e4f8a728f72eb0979555ba7` | 1 | M | `phase-a/launchpad/research/raydium-io__[SDK]-demo-TREE.txt` |
| `c88e6dfe40063d8eed05b563` | 2 | R | `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/license.md.txt` |
| `440d88981fcccf70bdf33cd2` | 2 | R | `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs.txt` |
| `6e85574467f718a12e2ad2f8` | 1 | R | `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/migration_handler/concentrated_liquidity.rs.txt` |
| `58aeb4aa1069673f7e2d32e1` | 2 | R | `phase-a/launchpad/research/sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/state/config.rs.txt` |
| `c8ba342fff015237e21e84ee` | 4 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/README.md.txt` |
| `76bf9713c2658fcffb7c7f59` | 3 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/package.json.txt` |
| `b9052ca5fc1306bde7650d38` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/cpmm/createCpmmPool.ts.txt` |
| `872e2026bd657cd46984f89c` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/cpmm/harvestLockLiquidity.ts.txt` |
| `4ff7797c1e6a60376bd231ce` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/cpmm/lockLiquidity.ts.txt` |
| `5f4a672a5d7080db0efa6ac3` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/launchpad/createMint.ts.txt` |
| `5d0962b734413190f74e5222` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/launchpad/createPlatform.ts.txt` |
| `e4059458638213306d8cc2e8` | 2 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]-demo/src/launchpad/updatePlatform.ts.txt` |
| `6d2582f5cd61efd508700cc0` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/LICENSE.txt` |
| `f3a599772183487044705d67` | 3 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/package.json.txt` |
| `b5a6793f4b60bae29670213d` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/common/programId.ts.txt` |
| `b32205175c7f8f993cc0fc67` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/cpmm/cpmm.ts.txt` |
| `345afa6b999a32f6515813ce` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/cpmm/instruction.ts.txt` |
| `3e5e6c1b9f12693a89410b8f` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/cpmm/layout.ts.txt` |
| `d94fe01534eca4176894bd29` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/launchpad/curveRule.ts.txt` |
| `1610decf1b96024b626bb5f8` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/launchpad/instrument.ts.txt` |
| `a7c3c0482f905d4c3f4d8d9f` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/launchpad/launchpad.ts.txt` |
| `51b8ddc999437e8574f78d64` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/launchpad/layout.ts.txt` |
| `29cdd222d7c28967c2dc951e` | 1 | R | `phase-a/launchpad/research/sources/raydium-io__[SDK]/src/raydium/launchpad/type.ts.txt` |
| `963b9a22e7fe9db4bff8e2b7` | 2 | M | `phase-a/launchpad/research/verify_evidence.py` |

### Register for CG-S5 (128 entries)

"Paths" is the number of BLOOM-owned files the entry matched at the pin. Long hex file names are cut
after eight characters.

| Key | Kind | Paths | Where (first path) | What it is, and why it is not a credential |
| --- | --- | ---: | --- | --- |
| `3b8748866e0c64b43e9f5fb77352ad15` | binary | 1 | `docs/bark/artifacts/2026-10-25/complete-plan.zip` | Zip archive of the planning record (668 entries). Extracted once and scanned with this scanner: 24 findings left, all read: a dependency version line, a comment with an elided placeholder, a package name, third-party test addresses and file listings. |
| `3a21756ee1580ea9c23fffaace675776` | binary | 1 | `docs/bark/artifacts/2026-10-25/decision-history-supplement.zip` | Zip archive of the decision history (1,095 entries). Extracted once and scanned: 50 findings left, all read: permission notes in workflow records, a test canary, file listings, one sentence and three settings screenshots (viewed, no key shown). |
| `90d3f13423a35a471ce972cbffc37c6c` | binary | 1 | `docs/bark/artifacts/2026-10-25/paused-mac-scaffold.zip` | Zip archive of a paused scaffold (238 entries). Extracted once and scanned: 3 findings left, all read: a permission note, a lock-file integrity hash and a git bundle (unpacked: 10 commits, 211 files, nothing further). |
| `5efb69d0032b9872f538de77ab21af51` | binary | 1 | `docs/bark/workflow-v2/benchmarks/FAIR-RUN-20261101/complete-fixture.tar.gz` | Gzip tar of three small benchmark fixture files (a spec, a fixture and its tests). Extracted and scanned: no findings. |
| `b12a33d2802cd72c6bd6ac36af98f4bb` | binary | 1 | `docs/bark/workflow-v2/benchmarks/__pycache__/deepseek-harness-benchmark.cpython-313.pyc` | Compiled Python bytecode of the benchmark harness beside it. Printable strings scanned: no findings. |
| `116f8a08febd1043acdfa5bea0c43218` | binary | 1 | `docs/bark/workflow-v2/benchmarks/codex-handoff/files.tar.gz` | Gzip tar of three small benchmark fixture files (a spec, a fixture and its tests). Extracted and scanned: no findings. |
| `f5953bd12c7b6ce074b4fd7923ab5ed6` | binary | 1 | `docs/bark/workflow-v2/benchmarks/harness-handoff/files.tar.gz` | Gzip tar of three small benchmark fixture files (a spec, a fixture and its tests). Extracted and scanned: no findings. |
| `9d27924038e4baef0534903f59efd08e` | binary | 1 | `docs/bark/workflow-v2/evidence/TASK-INDEX-INITIAL-READONLY-BACKUP.sqlite-backup` | SQLite backup of a task index: two small tables (2 rows and 0 rows). Printable strings scanned: no findings. |
| `b9a4994c8a930ff8f6365d3b05baf5f4` | binary | 1 | `docs/bark/workflow-v2/evidence/control-app-installed-core-only-20261030.png` | JPEG screenshot stored under a .png name. Viewed: a fragment of an app settings page; no key or token shown. |
| `b0c0e15b90edc4110b6c3830c2ca75a5` | binary | 1 | `docs/bark/workflow-v2/evidence/control-app-new-key-step-20261030.png` | JPEG screenshot stored under a .png name. Viewed: an app credentials page that says no key pairs exist; no key or token shown. |
| `c0d39a0e7de5315dae0f38444d19dbb3` | binary | 1 | `docs/bark/workflow-v2/evidence/control-app-registered-20261030.png` | JPEG screenshot stored under a .png name. Viewed: an app registration page with its public app and client identifiers; no key or token shown. |
| `7e1676e69e4d7247e16a01b15942bfd3` | binary | 1 | `docs/bark/workflow-v2/evidence/master-integration-20261101/source-history.git/objects/pack/pack-eb37c469….idx` | Index of the git pack below (same preserved source history). |
| `6540f449ec9f3d57c407971310163bfe` | binary | 1 | `docs/bark/workflow-v2/evidence/master-integration-20261101/source-history.git/objects/pack/pack-eb37c469….pack` | Git pack of a preserved source history: 11 commits and 83 trees, no file contents. |
| `d403b63d8f39eb84ea26510c405747fc` | binary | 1 | `docs/bark/workflow-v2/evidence/master-integration-20261101/source-history.git/objects/pack/pack-eb37c469….rev` | Reverse index of the git pack above. |
| `24aff9279c386681872a64cfd6b598fb` | binary | 1 | `docs/bark/workflow-v2/evidence/master-integration-20261101/tmp/node-compile-cache/v24.19.0-arm64-cf738c9d-501/7f3c954f` | Node compile cache of the TypeScript compiler, left in a preserved temp directory. Printable strings scanned: only compiler diagnostic names. |
| `b787efc3b29f783d78683fb4ddf7cb8a` | binary | 1 | `docs/bark/workflow-v2/evidence/master-kernel-20261101/tmp/node-compile-cache/v24.19.0-arm64-cf738c9d-501/7f3c954f` | Node compile cache of the TypeScript compiler, left in a preserved temp directory. Printable strings scanned: only compiler diagnostic names. |
| `dca710cdabc371ad007bd5f0f611e017` | binary | 1 | `docs/bark/workflow-v2/evidence/pilot-board-blocked-20261030.png` | JPEG screenshot stored under a .png name. Viewed: a project board; no key or token shown. |
| `018193215dd3b29141210450fc8d9452` | binary | 3 | `docs/bark/workflow-v2/evidence/task001-review-c86b277a3287/logs/worker-index-after.bin` | Git index listing (mode, blob id and path per file, separated by NUL bytes); binary only because of the separators. Printable strings scanned: no findings. |
| `6304df8543e5bb252fc0e5913a180197` | binary | 3 | `docs/bark/workflow-v2/evidence/task002-fresh-recovery-reconciliation-20261103/fixture-final/payload.bin` | Transfer test payload: 256 bytes, the values 0 to 255 in order. |
| `9a000ad403471801416180574adcdae6` | base58 | 1 | `docs/bark/engineering/2026-10-27-cp-c03/SOURCE.json` | Base64 payload in a JSON field (decodes to source text); a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `8a0735c9b33b3770e7fb6cc7630a39c2` | base58 | 1 | `docs/bark/workflow-v2/evidence/deepseek-source-publication-20261108/auth-source-history/AUTH-SOURCE-HISTORY.tar.gz.b64` | One 76-character line of a wrapped base64 file (gzip tar data) that happens to hold only base58 characters. |
| `8e0498c2071965bdd998379de3f104c0` | base58 | 1 | `docs/bark/workflow-v2/evidence/deepseek-source-publication-20261108/auth-source-history/AUTH-SOURCE-HISTORY.tar.gz.b64` | One 76-character line of a wrapped base64 file (gzip tar data) that happens to hold only base58 characters. |
| `e39b61bca1a05d0361a405ebd2795049` | base58 | 1 | `docs/bark/workflow-v2/evidence/deepseek-source-publication-20261108/auth-source-history/AUTH-SOURCE-HISTORY.tar.gz.b64` | One 76-character line of a wrapped base64 file (gzip tar data) that happens to hold only base58 characters. |
| `f51563b167335df36b2540d622002e8e` | base58 | 1 | `docs/bark/workflow-v2/evidence/master-final-qualification-20261102/EVIDENCE-TRANSPORT.json` | Base64 payload in a JSON field (decodes to gzip data); a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `7f3df8ca044536ba7b8f71686f60c993` | base58 | 3 | `docs/bark/workflow-v2/evidence/overnight-preparation-20261108/SYNTHETIC13-HANDOFF-ARCHIVE.json` | Base64 payload in a JSON field (decodes to gzip data); a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `4cb8be0203faefb16fae08f3584c861e` | base58 | 2 | `docs/bark/workflow-v2/evidence/task002-actual-correction-recovery-20261103/GITHUB-ACTUAL-CORRECTION-SOURCE-COMMENT.txt` | SHA-256 digest written with its "SHA256" label attached (70 characters), naming a projection scope in a review note. |
| `b067364465a70b0fda52e0dc9ce1667d` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/source-objects.pack.b64` | Base64 text of a git pack, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `8419b81f36a0cf0d029fdd2e979ae6b1` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/33dca178….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `2f19093dfd373b2cf58f7dcc3b20632d` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/3718e1b9….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `c2e49e0e0f5c5fe82de4d5120919da0b` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/42fc8b8d….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `89e1f80e57b145b462d2c871bf6d234a` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/4e1ae48d….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `42597a352e2729b8addabb3ca1e7451d` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/5c724818….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `f5deb1f458614c93a69b515160ca8177` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/73d8c3fa….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `f773e7052d27be396a8232374b29edb2` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/757d1b63….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `df016e74be80d69da366cbea26860a43` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/830d255b….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `a662f85c4f69c48d879db0c315c6ce1f` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/ae69f937….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `4a70cba6b850766643475f4caae25f04` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/bc995624….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `5551ceaa9e30480952f6bd92b0610958` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/d4dc93cb….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `6dad7d3af2bec3cb40ba50d8a8521dee` | base58 | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/d81732ff….gz.b64` | Base64 text of a gzip snapshot, one line; a 64 to 88 character stretch of it happens to hold only base58 characters. |
| `fb96864cac9d2b2ecfe8c5cb2929f2d5` | credential-assignment | 1 | `docs/DOCUMENTATION_SYNC_2026-10-23.md` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `0978bb567b01bfc89f6d30acbd863b08` | credential-assignment | 1 | `docs/bark/CURRENT-PLAN.json` | Repository path in a workflow field whose name ends in "authorization": it points at the document that records the permission. |
| `431b57d415353284a66171e1b3267ad5` | credential-assignment | 1 | `docs/bark/CURRENT-PLAN.json` | Repository path in a workflow field whose name ends in "authorization": it points at the document that records the permission. |
| `9e0607af5248a5b7adef6e2be3a00ffd` | credential-assignment | 1 | `docs/bark/engineering/2026-10-26-ae-pilot/execution/app-server-client-lib.rs` | Code, not a literal value: a variable set from another variable, or typed input compared with a prompt. |
| `fab91935d6a6c626b431b12a26226207` | credential-assignment | 1 | `docs/bark/engineering/2026-10-26-ae-pilot/execution/mcp_cmd.rs` | Code, not a literal value: a variable set from another variable, or typed input compared with a prompt. |
| `86dfccad7f40e1ce0f8283925353956b` | credential-assignment | 1 | `docs/bark/phase-a/2026-10-25/START-RECEIPT.json` | Repository path in a workflow field whose name ends in "authorization": it points at the document that records the permission. |
| `f4a2868303e472d812566ad23ba6a00b` | credential-assignment | 1 | `docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n14-independent.mjs` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `58245fea9a25a6c9a08c7d2645c94870` | credential-assignment | 1 | `docs/bark/production-plan/2026-10-25/12-QUALITY-SECURITY-AND-RELEASE.md` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `b44a23e2b844815b1536965ad86b1d27` | credential-assignment | 1 | `docs/bark/production-plan/2026-10-25/OWNER-CLARIFICATIONS.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `060cead0ebf98245ff2542c22aa08558` | credential-assignment | 13 | `docs/bark/workflow-v2/CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `48490ccd350da3d74330008fb40859fa` | credential-assignment | 6 | `docs/bark/workflow-v2/CURRENT-STATE.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `519994ed6d77a7791d5e7747d161bfc9` | credential-assignment | 28 | `docs/bark/workflow-v2/CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `5ba323161b6d25a4047112b6c7ad6b30` | credential-assignment | 29 | `docs/bark/workflow-v2/CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `2df0a0395ea000f1afda8732024a0789` | credential-assignment | 4 | `docs/bark/workflow-v2/FINAL-ACCEPTANCE-REGISTER.json` | Identifier of an evidence record in a workflow field named "authorization". |
| `8160e4708f54c28a85313a778e4fa244` | credential-assignment | 2 | `docs/bark/workflow-v2/FINAL-ACCEPTANCE-REGISTER.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `97bd5ca92494a71a94a32b7e9333847a` | credential-assignment | 14 | `docs/bark/workflow-v2/MIGRATION-LEDGER.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `7297f9d30ffba53ec379a93e21df3c91` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/CLAUDE-SCOPED-WRITE-RULE-REPAIR.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `7c2b64ea6d661948a7db625cc58ff6d1` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/NATIVE-CLAUDE-3-CURRENT-CONTEXT.txt` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `d1a8fc0021e3982ddcc65e5ee497ff54` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/OLD-WORKING-FREEZE-DISPATCH.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `706c02cb1baf01a28bd3e4853803c63b` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/POSTPUBLICATION-CURRENT-OBSERVATIONS-20261108.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `b577b83a7e90f19016f9d768a7617933` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/POSTPUBLICATION-CURRENT-OBSERVATIONS-20261108.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `b9e318ab2daab2cb1795028c1fe17311` | credential-assignment | 2 | `docs/bark/workflow-v2/evidence/pr19-postmerge-20261103/TASK001-MERGED-PROPOSED.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `0449a62c9e86ecf628a2adc28d8dc376` | credential-assignment | 19 | `docs/bark/workflow-v2/evidence/pr19-postmerge-20261103/before-task001-terminal-reconciliation/migration__docs__bark__workflow-v2__CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `b29a61c9feba9425f4659c2deada2a88` | credential-assignment | 3 | `docs/bark/workflow-v2/evidence/pr19-postmerge-20261103/before-task001-terminal-reconciliation/migration__docs__bark__workflow-v2__CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `f4ace003db4b5cdcba4255084eb3b76c` | credential-assignment | 2 | `docs/bark/workflow-v2/evidence/pr19-postmerge-20261103/before-task001-terminal-reconciliation/migration__docs__bark__workflow-v2__tasks__CURRENT-TASK-EXPORT.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `b0c448e3e73880f0c4908c1a80885a5f` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/COMPLETE-MERGE-QUALIFICATION-20261102.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `ded31b1f5a1702963fdf2dcb3a12813d` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/COMPLETE-MERGE-QUALIFICATION-20261102.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `cff2cc62e18a83d54425202b9ba747d7` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/HUMAN-APPROVAL.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `d36cf88228594bc52524e0610bc31c9c` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/MERGE-QUALIFICATION.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `f672b662e562807c71804df89cb702bb` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/MERGE-READY-FOR-OWNER-20261102.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `7d44ac1742a896f8808c5434490e7a73` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/OWNER-READONLY-WRITER-REFRESH-AUTHORIZATION-20261102.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `b92833cbb07bce732c43a70a368a2a11` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/PROTECTED-INSTALLATION-RECEIPT.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `7e2a5d93844d75c5f1ac5dca3045091f` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/WRITER-HOLD-ADJUDICATION.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `b82dbe3d80cd48c5db4880e58de2bc0d` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/WRITER-HOLD-ADJUDICATION.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `767709eae9c4f83e14d791991b9fe19f` | credential-assignment | 2 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/before-preflight-stop-reconciliation/CURRENT-STATE.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `c3a4238f71b850752d9199d259263aa2` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/before-preflight-stop-reconciliation/CURRENT-TASK-EXPORT.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `9ce5687c9f248681ac1f4cca32e1fa1a` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/before-preflight-stop-reconciliation/TASK-001.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `af05c064ace5f9e747dbee805cfee613` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/merge-read-repair-20261102/RECONCILED-MERGE-READY-FOR-OWNER.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `2497218d5a30ae7939a2caabcbe749d8` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/pr19-publication-20261102/merge-read-repair-20261102/RECONCILED-PROTECTED-INSTALLATION-RECEIPT.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `68a70046d9a61ce58be246b1d2456e98` | credential-assignment | 19 | `docs/bark/workflow-v2/evidence/source-catalog-repair-20261107/historical-pins/CURRENT-TASK-EXPORT-3ec55cb1.json` | Status word in a workflow record field whose name ends in "authorization" (a permission state, not a request header): upper-case words joined by underscores. |
| `84324040660e425786715a32df0e4027` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/test_dummy_profile_launcher.py` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `60cdb40193b6ce61980e49bcbee3a1ad` | credential-assignment | 1 | `docs/bark/workflow-v2/evidence/v2-completion-20261107/preparation/old-writer-retirement/REVISION-R2.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `ec7b099a632bf2c4a143d83433c7ce08` | credential-assignment | 3 | `docs/bark/workflow-v2/permission-tests/control-ref-fence-r4-20261108/dependencies/scripts/bark_control_app.py` | Code, not a literal value: a variable set from another variable, or typed input compared with a prompt. |
| `20394fbc707992228b222814b7d1b659` | credential-assignment | 1 | `docs/bark/workflow-v2/permission-tests/grok-restricted-access/mcp-config.TEMPLATE.json` | Template placeholder: upper-case words telling the owner to enter the credential in the connector screen; the file is a template. |
| `abe7dae5a9e385f0927e168810533579` | credential-assignment | 1 | `docs/bark/workflow-v2/permission-tests/grok-restricted-access/mcp-config.TEMPLATE.json` | Template placeholder: upper-case words telling the owner to enter the credential in the connector screen; the file is a template. |
| `17de190c9638bb64ddb7f601dfa64316` | credential-assignment | 1 | `docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `9b95d28ff0a28520449423ccf949dd9c` | credential-assignment | 1 | `docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json` | Plain English sentence in a workflow field whose name ends in "authorization": it says what the owner allowed. |
| `4710afc032180bd6edcd9e4329d23525` | credential-assignment | 1 | `phase-a/launchpad/local/boundary.test.mjs` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `7960e74ac78ec9ce61b346255f36e667` | credential-assignment | 1 | `phase-a/launchpad/overnight/beneficiary-study/proposal-form.mjs` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `27a14ba171abe6c747864614175f5319` | credential-assignment | 1 | `phase-a/launchpad/overnight/chart-study/project-server.test.mjs` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `a8072631826fbfdf870e8f295d573f0c` | credential-assignment | 1 | `phase-a/launchpad/ui/http.test.mjs` | Test canary: a made-up marker a test plants and then checks is refused or redacted. |
| `aa43da964bc7d2dc96b7b48bb7f73494` | seed-words | 1 | `docs/bark/engineering/2026-10-27-cp-c02/candidate03/roadmap-pending-state.test.mjs` | English sentence of 15 words (a test title, label or message). 10 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `9b6e8c7d3e91dd5e56ba7d561c6d9ccf` | seed-words | 3 | `docs/bark/phase-a/2026-10-25/overnight/2026-10-26/ROOT-AX-FROZEN-CANDIDATES.json` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `6e12ac491fac08b2a3f5e4d66d5e2840` | seed-words | 4 | `docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/N14-ORIGINAL-BROWSER-RERUN.json` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `5332f885bc2cdb4295713b29cc9af6bb` | seed-words | 1 | `docs/bark/phase-a/2026-10-25/proposals/2026-10-26-bounded-mechanism/design/PS06-VALIDATION.json` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `9bf5eb58a57d8fa21b5f650b885a538e` | seed-words | 12 | `docs/bark/workflow-v2/CURRENT-STATE.json` | English sentence of 15 words (a test title, label or message). 11 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `1ca7ac45a6fbc18fa43ae8bd8302c5bd` | seed-words | 1 | `docs/bark/workflow-v2/evidence/deepseek-source-publication-20261108/OPERATIONAL-INSTALLATION-PLAN.json` | English sentence of 12 words (a test title, label or message). 7 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `f5ddbd436d22747dab26fd0ce3b94fab` | seed-words | 2 | `docs/bark/workflow-v2/evidence/task002-fresh-recovery-reconciliation-20261103/CONTROL-REVIEW-UI-READBACK.txt` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `5796a7a015663208abb04e86513f0c49` | seed-words | 2 | `docs/bark/workflow-v2/evidence/task002-phase1-failure-reconciliation-20261103/before-correction-admission-install/migration__docs__bark__workflow-v2__tasks__CURRENT-TASK-EXPORT.json` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `6ef2af36953bfde9997f035d7298eb59` | seed-words | 1 | `docs/bark/workflow-v2/evidence/v2-completion-20261107/preparation/codex-workers/DEEPSEEK-SECRET-DELIVERY-DESIGN.md` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `4d8418b0d14c39549e6266c60539ada5` | seed-words | 1 | `docs/bark/workflow-v2/permission-tests/grok-restricted-access/dummy-profile-launcher.py` | English sentence of 12 words (a test title, label or message). 5 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `2ea23fdb1724d908db2a550206589105` | seed-words | 1 | `docs/bark/workstreams/2026-10-26-ps10/reviews/p04-independent-browser.mjs` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `09c249cbeab9962656240fa16a18845b` | seed-words | 1 | `engineering/ae-pilot/tasks/route-closure/closure.test.mjs` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `92e600b578d755d83d26c61e63dbc3f7` | seed-words | 1 | `engineering/ae-pilot/test/control.test.mjs` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `bc4efe6e73d157d05762f240cc5fd3be` | seed-words | 1 | `engineering/ae-pilot/test/sdk.test.mjs` | English sentence of 12 words (a test title, label or message). 12 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `3ba651ddaaa45f98599d0e5d3ddda211` | seed-words | 1 | `phase-a/launchpad/overnight/case-study/http.test.mjs` | English sentence of 12 words (a test title, label or message). 10 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `1cdc8b9c8c18750adec16a1f01a90d71` | seed-words | 1 | `phase-a/launchpad/overnight/community-study/previews/index.html` | English sentence of 15 words (a test title, label or message). 10 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `85ec08698333cc2ec0c5b5c7c4b186f9` | seed-words | 1 | `phase-a/launchpad/overnight/context-contract/index.test.mjs` | English sentence of 15 words (a test title, label or message). 10 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `c1039ea77af2ffbc07a71711ddd7eaf0` | seed-words | 2 | `phase-a/launchpad/overnight/interface/ACTIVITY-EVIDENCE.json` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `2a3a81929aaa2b2904b44c439d3d6cca` | seed-words | 1 | `phase-a/launchpad/overnight/interface/check.mjs` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `d347fc54a68fb8ce6c4becb46381e427` | seed-words | 1 | `phase-a/launchpad/overnight/interface/context-links.test.mjs` | English sentence of 12 words (a test title, label or message). 7 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `138da6e1eae0131ada430a9fa7b5b8bb` | seed-words | 1 | `phase-a/launchpad/overnight/interface/cost-breakdown.test.mjs` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `50e82240ef198f610a415e73d63c8405` | seed-words | 1 | `phase-a/launchpad/overnight/interface/cost-breakdown.test.mjs` | English sentence of 12 words (a test title, label or message). 7 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `1a35309bfc72f407ee8ed83f00b0c178` | seed-words | 1 | `phase-a/launchpad/overnight/interface/watchlist.test.mjs` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `f70a51a22101790ffa3198cd3a9efa4d` | seed-words | 1 | `phase-a/launchpad/overnight/interface/watchlist.test.mjs` | English sentence of 12 words (a test title, label or message). 9 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `afc2ba460e0d154dbdfef42e83b6d561` | seed-words | 1 | `phase-a/launchpad/overnight/wallet-boundary-study/server.test.mjs` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `aaaa14bacb94742ccbd0d6009cf2a0bf` | seed-words | 1 | `phase-a/launchpad/overnight/workspace-index/index.test.mjs` | English sentence of 12 words (a test title, label or message). 8 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `c3ebd69b3e8b90ba54a1cc3e04b6923c` | seed-words | 1 | `phase-a/test/policies.test.mjs` | English sentence of 12 words (a test title, label or message). 7 of them are not on the BIP-39 English list, so it is not a recovery phrase. |
| `4b95ce2588a609ad23ef3100e83e552f` | credential-url | 1 | `docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n29-independent.mjs` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `134622c91db7ca31502ecd253e70c73a` | credential-url | 1 | `docs/bark/workstreams/2026-10-26-ps10/reviews/P05-SOURCE-API-AUDIT.json` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `37364c5f5238084f02332ab653f7aacd` | credential-url | 2 | `docs/bark/workstreams/2026-10-26-ps10/reviews/P09-092d713/p09-independent-initial.mjs` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `e373177aaba0dce51af368c2f067c701` | credential-url | 1 | `docs/bark/workstreams/2026-10-26-ps10/reviews/p05-source-api-audit.mjs` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `a0fc00c0882c0cb0c44434f0168237e8` | credential-url | 1 | `engineering/ae-pilot/test/control.test.mjs` | Redaction test: a socket address with a made-up token value that the test checks is never copied. |
| `2926182c89f77e2059ae8a32c5f50f50` | credential-url | 1 | `phase-a/launchpad/overnight/interface/support-draft.test.mjs` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `4dcbcb3d94a927fbf5fba1acbb572802` | credential-url | 1 | `phase-a/launchpad/overnight/workspace-index/index.test.mjs` | Address-handling test vector: a loopback or reserved test host with a made-up user, password or token (a port number or a short word). |
| `a736988e79314d39bbf4be13f4fc1c3c` | api-prefix | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/4e1ae48d….gz.b64` | Chance match inside a one-line base64 payload (gzip data): a four-letter run that looks like a vendor prefix. |
| `2aeee3df78e4e0e9f4c6f02f8cf0ea92` | api-prefix | 1 | `docs/bark/workflow-v2/history-recovery/task002-lossless-snapshots-20261103/757d1b63….gz.b64` | Chance match inside a one-line base64 payload (gzip data): a four-letter run that looks like a vendor prefix. |
| `19e6b47c2e7a4cd897f8b59743e09781` | api-prefix | 2 | `phase-a/evaluation/a02/GRID-CHECKS.json` | JSON field name that starts with "npm" and an underscore; its value is false. |
| `97fc9a187241b754a76b5e9650be97dd` | api-prefix | 1 | `scripts/bark_rules_contract.py` | List of secret-detection patterns in BLOOM's own rules script: a vendor key prefix followed by a character class, not a key. |

## Moving the pin at import

The first pin (`cacf144d`) went stale when BLOOM merged its pull requests #100 and #101 on 10
December 2026: the practice import onto BLOOM `main` at `53952039` failed `forbidden sources` with
13 findings in `LEGAL-BRIEF.md` and `NOTICE-DRAFT.md`. Import-02c moved the pin to `53952039`, the
BLOOM `main` on 11 December 2026. The pin must equal the BLOOM `main` that the import merges. If
BLOOM `main` moves again before the import, the pin moves again, in the import pull request or just
before it.

Until then a file BLOOM added after the pin gets every gate. A file BLOOM changed after the pin
keeps its BLOOM-owned path, so the three path rules (CG-R1, CG-U1, CG-N1) and the four content rules
(CG-S1 to CG-S4) still apply to it. It gets the marker gate again, because CG-P1 needs the pinned
bytes, and the secret scan reports a changed line unless its new content is listed, because CG-S5
matches content.

1. Set `BLOOM_PIN` to the new commit, its path count and its names digest (generator in CG-0).
2. Build the combined tree in a scratch clone and run the five gates with the BLOOM base ref.
3. Read every new finding. A finding that is a real credential or a new copied source is a stop, not
   an entry.
4. Regenerate the CG-P1 keys (blob ids change with the files), add or remove CG-S5 entries, and
   update the registers here. A test in `scripts/security-scan.synthetic.test.mjs` fails when the
   registers and the gates disagree in either direction.

The pin values and what changed, from the scratch clone with BLOOM `main` fetched as `bloom/main` and
the bark-recon branch merged into it (`OLD` is the commit in `BLOOM_PIN` today):

```sh
B=$(git rev-parse 'bloom/main^{commit}')
git merge-base --is-ancestor "$B" HEAD || echo "stop: HEAD does not contain $B"
git --no-replace-objects ls-tree -r --name-only --full-tree "$B" | wc -l
git --no-replace-objects ls-tree -r --name-only --full-tree "$B" | sha256sum
git --no-replace-objects diff --name-status "$OLD" "$B"
```

The three printed values go into `BLOOM_PIN` (commit, paths, names). Every file in the last listing
is read. Then the register command below prints the keys; put them in `RETAINED_FILES`, update the
register table, and run the gates with `BARK_BASE_REF=bloom/main`. A synthetic test in
`scripts/security-scan.synthetic.test.mjs` shows the failure modes: a pin ahead of the merged BLOOM
`main` closes the scope, a moved commit with the old count and digest is refused, and an edited or
new BLOOM file fails until it is listed at the new pin.

Print the CG-P1 register for the current tree:

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
import { bloomOwnedTree, retainedKey, scanSource, validateSourceApprovals } from "./scripts/forbidden-source-check.mjs";
import { readTreePath, trackedPaths, utf8 } from "./scripts/security-scan-io.mjs";
const approvals = validateSourceApprovals(JSON.parse(readFileSync("config/forbidden-source-allowlist.json", "utf8")));
const owned = bloomOwnedTree();
for (const path of trackedPaths()) {
  if (!owned.has(path)) continue;
  const bytes = readTreePath(path);
  const found = scanSource(path, utf8(bytes) ?? bytes.toString("latin1"), approvals).length;
  if (found) console.log(retainedKey(path, owned.get(path), found), found, path);
}'
```

Print every finding the content rules leave, with its CG-S5 key (the committed entries are switched
off for this listing):

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
import { bloomOwnedTree } from "./scripts/forbidden-source-check.mjs";
import { exactKey, scanBytes, validateAllowlist } from "./scripts/secret-scan.mjs";
import { readTreePath, trackedPaths } from "./scripts/security-scan-io.mjs";
const approvals = validateAllowlist(JSON.parse(readFileSync("config/secret-scan-allowlist.json", "utf8")));
const owned = bloomOwnedTree();
for (const path of trackedPaths()) {
  const found = scanBytes(path, readTreePath(path), approvals, { owned: owned.has(path), exact: new Set() });
  for (const finding of found) console.log(owned.has(path) ? exactKey(finding) : "not BLOOM-owned", finding.kind, path + ":" + finding.line);
}'
```

A green secret scan on the combined tree prints what the rules set aside, for example
`secret-scan: combined-tree rules set aside CG-S1 1412, CG-S2 761, CG-S3 131, CG-S4 12, CG-S5 373,
CG-S6 3`. Those are raw matches before de-duplication, so they are higher than the finding counts
above. A jump in any of them after a BLOOM change is worth a look.

## Limits

- These are scope rules for shape gates. They say why a known shape is not a credential or not a new
  copied source. They do not show that BLOOM holds no secret and no forbidden source.
- CG-R1, CG-U1 and CG-N1 do not look inside BLOOM-owned files at all. That is their point: those
  three gates check bark-recon's own conventions.
- CG-S2 does not look at pictures. The four JPEG screenshots in CG-S5 and three inside one archive
  were viewed; the 761 PNG files were not.
- The archives in CG-S5 were extracted and scanned once, one level deep, plus the one git bundle
  found inside. They are pinned by digest, so any change to them fails again.
- CG-S5 entries match content, not paths. A listed line copied to another BLOOM-owned file is set
  aside there too.
- The exact entries live in the gate scripts as hashed keys, not in the two allowlist files under
  `config/`, because those files were outside this item's areas. Moving them there at import time
  is a reasonable follow-up; the owner decides.
- With a base ref other than BLOOM `main` at the pin, old BLOOM file versions come into range and
  some of them fail (38 with bark-recon `main` as base). CG-S6 covers only the three listed.
- Two gates were red in both trees at the rehearsal for other reasons (`review attack surface`,
  `privacy data map`). They are not part of this item. In a built bark-recon worktree both pass on
  the trunk.
- This change itself alters what `privacy data map` fingerprints as storage evidence in the five
  gate scripts: in-memory maps and sets (the BLOOM-owned path map, the exact-entry sets, the rule
  tallies) and, in `urls-check.mjs` and `findings-refs-check.mjs`, file reads moved into functions
  so that fixtures can call them. Nothing is stored and the five rows stay `nonstore`, but their
  footprints in `docs/privacy-data-map.md` have to be registered again. That document is outside
  this item's areas and the owner decides; until then that gate fails on these five rows.
- All 80 gates were run once on the scratch combined tree with this change (BLOOM `main` as base
  ref): 77 pass, among them the five above, `selftest` and `review attack surface`. Of the three
  that fail, `commit scope` fails only on the scratch commits' own subjects and passes once the
  merge's second parent is this branch's head, and `privacy data map` fails on the five rows just
  named and on nothing from BLOOM. The third is new and not part of this item: `unit tests`. The
  suite `offline tool tree hygiene` in `packages/eval/test/tree-hygiene.synthetic.test.ts` reads
  `git archive HEAD` into a 128 MiB buffer, and the combined tree's archive is about 231 MiB
  (bark-recon alone: about 35 MiB). That test joined the trunk after the rehearsal's trunk, so the
  rehearsal could not see it.
