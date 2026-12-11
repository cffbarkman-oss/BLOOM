# Licence gate rules for EVM venue artefacts (spec)

- **Status:** spec only. No gate code changes here. The gate change is a
  later, separate gate PR (G10: one gate family per PR), reviewed as a gate
  item. Until it merges, the [licence gate runbook](licence-gate.md) describes
  what the gate does today.
- **Not a legal opinion.** A register row is a record, not a licence
  clearance. Legal answers (B9) decide what may stay; this spec only makes the
  gate fail closed until they do.
- **Review:** same-model AI spec. It is not an audit, and nothing here is
  cleared for real funds or mainnet sends.
- **Fees:** this spec changes no fee amount, rate or split (7 Dec 17:22;
  F-all, 8 Dec).

## 1. Why

The BNB and Base licence research found that deployed EVM venue source is
mixed per file, and that the repository-level `LICENSE` of a venue says little
about what is deployed:

- Clanker v5 is not all MIT: its factory, hook and five more contracts embed
  BUSL-1.1 Uniswap v4-core libraries and one UNLICENSED test file (finding N1).
- The deployed Permit2 contracts carry AGPL-3.0-only solmate files although
  both Permit2 repositories are MIT (finding N3).
- The Infinity Universal Router mixes GPL-2.0-or-later, GPL-3.0-or-later and
  AGPL-3.0-only files, and its repository has no `LICENSE` file (finding N4).
- The PancakeSwap v2 factory and router are verified as one flattened file
  each with no SPDX line at all, and no official core repository exists
  (finding D1). An npm package that looks like the core is a different code
  version and is not evidence for it (finding N6).
- A proxy shell can be all MIT while its implementation carries a delayed
  source licence (the Zora factory in the Base register).

So the gate must read the licence of each file, follow proxies to their
implementation, and treat a missing licence as blocked. Section 9 of the queue
report `res-bnb-licence-artefacts` (2026-12-09) proposed these rules; this
spec makes them exact.

## 2. Binding decisions

The newest dated owner decision wins.

| Decision | What it means for this gate |
| --- | --- |
| 6 Dec #6 | Licence clearance per programme. The licence and an artefact hash are recorded before any use. |
| 6 Dec #11 | Factual reference with attribution and exact licence verification. |
| 8 Dec B5 | Base and BNB: trade and read through existing venues first. Bark's own EVM launch contracts come later, after an outside audit. |
| 8 Dec B8 | viem is the one pinned EVM library, in a separate package. |
| 8 Dec B9 | Legal answers gate anything that makes the repository or product public. |
| 8 Dec G10 | Gate changes are made in bark-recon before the import, one gate family per PR. |
| 9 Dec O7 | After the import the licence gate covers the whole combined tree and fails closed. Anything unknown fails. |
| 9 Dec P6, M6 | BNB rehearsal on local forks and BSC testnet; public EVM testnets count as devnet. |
| 9 Dec P7 | GPL venues (PancakeSwap v2 periphery, Infinity) are invoke only. No GPL code is copied into Bark. |
| 9 Dec P8, M8 | Four.meme read-only first. Venues with no testnet are read-only on mainnet. No Bark-deployed venue copies. |
| 9 Dec B3 | One free Etherscan v2 key (BNB Chain and Base) may be used read-only by research items within the free limits; it never goes into the repository. |
| 10 Dec Q26 | Bark's own manifests declare `UNLICENSED`; the gate accepts that only for the repository's own manifests and fails closed for every outside package. |
| 10 Dec OpenFour M3 | Until the legal answer, OpenFour is read only through code hashes, published interfaces and simulation. |
| 9 Dec 21:29 (t189-6) | The root `LICENSE` is "all rights reserved" (first-party only). |

## 3. What the gate does today, and the gaps

Today (`scripts/licence-check.mjs` at trunk `41f1fabd`) the combined-tree
check flags any file that contains an SPDX licence line or a known licence
text, unless it is the root licence, sits in a vendored `NOTICE` directory, or
is listed in `docs/licences-retained.json`. npm packages are checked by their
manifest, lock and installed `license` fields against the allowlist (MIT, ISC,
BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD). The tree has no Solidity, ABI
or bytecode file today.

Gaps for EVM artefacts:

| Gap | Today | Example |
| --- | --- | --- |
| G-1 | A copied Solidity file with no SPDX line carries no licence marker, so nothing flags it. | The PancakeSwap v2 flattened factory (D1). |
| G-2 | A retained-register entry clears a file under any named licence, including BUSL-1.1 or GPL-3.0-only. | A copied Uniswap v4 `PoolManager.sol` listed as BUSL-1.1. |
| G-3 | A vendored `NOTICE` row's licence is not compared with the file's own SPDX line. | A BUSL-1.1 library listed in a `NOTICE` as MIT. |
| G-4 | ABI JSON has no licence marker, so an ABI with no provenance, NatSpec text or bytecode inside passes. | A build artefact with `abi`, `bytecode` and `devdoc`. |
| G-5 | Compiled bytecode committed as hex is not recognised. | A test fixture holding a venue's runtime code. |
| G-6 | Installed npm packages are judged by their `license` field only; Solidity files shipped inside a package are not read. | An MIT-declared SDK that ships BUSL-1.1 sources. |
| G-7 | No record ties an invoked venue contract to its licence evidence (6 Dec #6). | Read adapters pin addresses with a free-text `licence` field. |

## 4. Artefact kinds the gate sees

The rules apply to every file in the combined tree (every tracked file and
every untracked file Git does not ignore, as today) and to installed npm
packages. Markdown is out of scope (section 4.5).

### 4.1 EVM source

A file is EVM source when either holds:

- its name ends in `.sol`, `.vy`, `.vyi` or `.yul`; or
- it is not Markdown and has a line that starts (after spaces) with
  `pragma solidity`, `# pragma version` or `# @version`.

The content rule catches a renamed copy (`Router.sol.txt`, a flattened file
saved as `.txt`). Renaming never clears a file.

### 4.2 Compiled bytecode

A file holds compiled bytecode when it is not Markdown and either:

- it is JSON with a `bytecode`, `deployedBytecode` or `evm.bytecode` member
  (Foundry, Hardhat and solc output shapes); or
- it contains a run of at least 200 hex digits (with or without `0x`, any
  case) that starts with a solc free-memory prologue, matched by
  `^(0x)?60[0-9a-f]{2}(80)?604052` on the run. This covers the plain form
  `6080604052`, the immutables form `60a0604052` (and `60c0…`, `60e0…`),
  the via-IR form `60a080604052` and the older form `6060604052` of solc
  before 0.4.22. The rule is not narrowed to exclude that older form: older
  deployed contracts still use it. The run may sit anywhere in the file,
  for example inside a JSON string or on a line of its own.

Bytecode is a compiled copy of the whole verified bundle, so its class is
the strictest class of any file in the bundle (one BUSL-1.1 library blocks
it), and it follows the copy rules of section 5. The file extension alone
is never the test: BLOOM main carries `.bin` files (Git index dumps and test
payloads) that are not EVM bytecode and must not be flagged. Bytecode
fetched at run time for a local fork (P6) is not in the tree and is out of
scope.

Shapes the content rule does **not** detect, so the gate PR states them as
known limits rather than claims:

- library runtime code, which starts `73` plus the library address and
  `3014`;
- Vyper, Huff and hand-written code, whose prologues differ;
- bytecode split across strings or lines into runs shorter than 200
  digits, or stored in any encoding other than hex (base64, raw bytes).

A copy in one of these shapes is still a blocked copy under section 5; the
gate just does not find it by content. Review of the file kinds and the
paths in the combined-gate scope stays the backstop for them.

#### 4.2.1 Bytecode already in BLOOM at the import pin

BLOOM `main` at the import pin `53952039` carries seven runtime-bytecode
dumps of deployed contracts, all under
`docs/product-decisions/2026-10-21/launchpad-technical-feasibility-2026-10-23/observed-runtime/`:

| File | Prologue | Contract |
| --- | --- | --- |
| `hyperevm_hyperswap_v2_factory.hex` | `6080604052` | HyperSwap v2 factory (HyperEVM) |
| `hyperevm_hyperswap_v2_router.hex` | `6080604052` | HyperSwap v2 router (HyperEVM) |
| `hyperevm_v4_pool_manager.hex` | `60a080604052` | Uniswap v4 PoolManager (HyperEVM), BUSL-1.1 (N1) |
| `hyperevm_v4_position_manager.hex` | `6080604052` | Uniswap v4 PositionManager (HyperEVM) |
| `robinhood_pool_manager.hex` | `60a080604052` | Uniswap v4 PoolManager (Robinhood), BUSL-1.1 (N1) |
| `robinhood_position_manager.hex` | `6080604052` | Uniswap v4 PositionManager (Robinhood) |
| `robinhood_router.hex` | `6080604052` | router (Robinhood) |

Every one is a run of more than 20,000 hex digits, so the widened rule
above flags all seven. The two PoolManager dumps are the reason for the
widening: the plain `6080604052` rule alone would miss exactly the
BUSL-1.1 case. No row can clear them: their chains are outside the
`chain` set of section 7.1, and a bytecode copy needs class `allowed` and
an owner clearance (sections 5.2 and 7.2), which a BUSL-1.1 bundle can
never have. Once the gate covers the combined tree (O7) these files turn
it red with no data fix. Proposed handling: remove the seven files from
BLOOM before the import, and keep the evidence as hashes in the Markdown note that cites them:
the code hash of each dump (keccak256 of the bytes, computed with a
self-tested Keccak implementation; bark-recon has none, and Node's
`sha3-256` is not Keccak) or the sha256 of its hex text. This spec
does not add a bytecode exception; the choice is under "Needs Charlie's
decision" below, and the gate PR needs the answer before it can pass on
the combined tree (T-37).

### 4.3 ABI and interface data

A file is an ABI artefact when either holds:

- it is JSON whose top level, or whose `abi` member, is an array of objects
  each with a `type` of `function`, `event`, `error`, `constructor`,
  `fallback` or `receive`; or
- it is a code file (`.ts`, `.js`, `.mjs`, `.cjs` and the other code
  extensions the gate already knows) that contains an object literal with a
  `stateMutability` key, or an object literal that has both a `type` of
  `function`, `event` or `error` and an `inputs` key in the same object
  literal (the viem `as const` ABI form). A `type` and an `inputs` key in
  different objects do not count, and neither does an object such as
  `{ type: "error", message }` with no `inputs` key.

An ABI artefact may hold only these keys: `type`, `name`, `inputs`,
`outputs`, `stateMutability`, `anonymous`, `indexed`, `components`,
`internalType`, and the legacy `constant` and `payable`. Any other key
(`devdoc`, `userdoc`, `metadata`, `sources`, `bytecode`, `deployedBytecode`,
`ast`) fails: NatSpec comments are text copied from the source, and bytecode
is a compiled copy.

Human-readable signatures written by Bark (for example the viem
`parseAbi` form, `function getReserves() view returns (...)`) and 4-byte
selectors with their signature text are first-party facts, not ABI artefacts.
They need no artefact row, but the contract they call still needs an
invoke-only row (section 6).

### 4.4 SDK packages

**The EVM package path is fixed.** The EVM package of B8 is the workspace
at `packages/frontier-evm`, and the gate PR holds that path as a constant
(`EVM_PACKAGE`). It must be an implementation workspace, because only those
may declare an external runtime dependency (`isImplementationWorkspace` in
`scripts/supply-chain-inventory.mjs`: `packages/frontier-*` or `apps/*`).
Moving the package is a change to this spec and to the gate constant, not
a choice the implementing PR makes. The package exists when
`packages/frontier-evm/package.json` exists.

An EVM SDK package is any installed npm package that is a **direct**
external dependency of the EVM package (listed in its manifest's
`dependencies`, `peerDependencies`, `optionalDependencies` or
`devDependencies`), or that ships an EVM source file (section 4.1). B8
allows one: viem. Each EVM SDK needs an `sdks` row (section 7.3); an EVM
SDK with no row fails. A development-only EVM library inside the package
therefore needs a row too.

**Known EVM client libraries.** The gate PR holds a fixed list of known EVM
client libraries as a constant (`EVM_CLIENT_LIBRARIES`). It contains at
least:

- `viem`;
- `ethers` and every `@ethersproject/*` package;
- `web3` and every `web3-*` package;
- `wagmi` and every `@wagmi/*` package.

The gate PR may extend the list; shrinking it is a change to this spec.
Entries are exact package names, except the three forms written with `*`
above, which match any package name with that exact prefix (`@ethersproject/`,
`web3-`, `@wagmi/`). The list is matched against the declared package name,
not against what the package ships, so a library that ships no `.sol` file
is still caught.

The existing dependency gate does **not** stop a second EVM SDK:
`scripts/dependency-check.mjs` accepts any external runtime dependency of
an implementation workspace (`packages/frontier-*`, `apps/*`) and leaves it
to the lock and licence checks (the generated register and the licence
allowlist). It is the `sdks`-row
requirement of this gate that blocks an unreviewed EVM SDK until an owner
decision adds a row.

**No EVM SDK outside the EVM package.** The gate reads every workspace
manifest and the root manifest, and fails when:

- any manifest other than `packages/frontier-evm/package.json` declares a
  known EVM client library (the list above, viem included), or any package
  named in an `sdks` row, in `dependencies`, `peerDependencies`,
  `optionalDependencies` or `devDependencies`. Each such declaration is its
  own line, naming the manifest and the package; or
- such a declaration exists anywhere while `packages/frontier-evm/package.json`
  does not exist (the message names the fixed path, so a package at the
  wrong path fails instead of passing with nothing checked).

So an EVM package at another path (for example `apps/web` or a
`packages/frontier-*` with another name) never makes the SDK, pin and
address rules check nothing: its viem, ethers, web3 or wagmi declaration
fails here. A second EVM library inside `packages/frontier-evm` is a direct
dependency there, so it needs its own `sdks` row and an owner decision.

Transitive dependencies (for example viem's own dependencies) are not EVM
SDKs because of that link alone, and need no `sdks` row. They are covered by:

- the existing npm licence rules, unchanged: manifest, lock and installed
  `license` fields against the allowlist, for every installed package; and
- the EVM-source scan of section 7.3, which runs on every installed package,
  direct or transitive. A transitive package that ships an EVM source file
  becomes an EVM SDK under the second clause above, and so fails until an
  owner decision adds it with an `sdks` row.

### 4.5 Out of scope

- Markdown. Research notes quote short source lines as factual reference
  (6 Dec #11). A rule on long quoted excerpts is an open point (section 10).
- Chain reads at run time (`eth_call`, `eth_getCode`, logs). They are
  invocation, covered by the invoke-only row, not by a file rule.
- Bark's own EVM sources. None exist (B5 puts them after the Solana
  launchpad and an outside audit). Until an owner decision names a
  first-party EVM source root, every EVM source file is treated as third
  party.
- Bark's own manifests declaring `UNLICENSED` (Q26). That rule is unchanged.
  The `UNLICENSED` block below is about SPDX lines in third-party EVM files.

## 5. Licence classes

### 5.1 Reading the licence of one file

- The gate reads every line of the file that matches
  `SPDX-License-Identifier` or the shorter `SPDX-Identifier` (the Zora
  spelling), followed by a colon and the expression.
- No such line: the file's class is **missing**.
- More than one line with different expressions (a flattened file joining
  sources): **ambiguous**. The same expression repeated counts once.
- An expression with `OR`, `AND`, `WITH` or brackets is **compound**.
- The repository `LICENSE`, a package `license` field and a `NOTICE` row
  never stand in for the file's own line. They may only add a stricter
  result.
- For a proxy, the class of the implementation decides. The proxy shell's
  licence says nothing about the implementation.

### 5.2 The classes

| Class | Identifiers | Copy (source or bytecode) | ABI artefact | Invoke-only row |
| --- | --- | --- | --- | --- |
| allowed | exactly one of the gate's allowlist (MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD) | only with an artefact row that has an owner clearance and an attribution (section 7.2); blocked until then | yes, with a row | yes |
| BUSL | `BUSL-1.1` and any `BUSL-*` | **blocked** | yes, with a row | yes; legal L1 and L2 open |
| GPL family | `GPL-*`, `LGPL-*`, `AGPL-*` (any `-only` or `-or-later`) | **blocked** (P7) | yes, with a row | yes; legal L3 (and L8 for Permit2) open |
| UNLICENSED | `UNLICENSED` | **blocked** | yes, with a row | yes |
| missing | no SPDX line | **blocked** | **blocked** when it is the ABI's target file (5.3) | yes, recorded as `missing`; legal L4 for PancakeSwap v2 |
| other | ambiguous, compound, `NONE`, `NOASSERTION`, `SEE LICENSE IN ...`, `ZORA-DELAYED-OSL-v1` and every identifier outside the classes above | **blocked** | **blocked** when it is the target file | yes |

A blocked copy can never be cleared by a register row, a retained-register
entry or a vendored `NOTICE` row. Lifting a block needs an owner decision and
a gate change, not a data change. This closes gaps G-1, G-2 and G-3 for EVM
source.

LGPL sits in the GPL family here although P7 names only GPL: it is outside
the allowlist anyway, so it fails today too.

### 5.3 The licence of an ABI

An ABI artefact describes one contract. Its licence is the class of the
contract's **target file** (the file that declares the contract, as named by
the verified compilation target), read under 5.1. The ABI is factual
interface data, so a BUSL, GPL-family or UNLICENSED target does not block it
(P7 and the read-adapter spec use ABIs as factual reference). A **missing**
or **other** target blocks it, because 6 Dec #11 needs an exactly verified
licence. For a proxy, the ABI is the implementation's ABI and its target is
the implementation's target file. An ABI taken from an interface file the
venue publishes (`from: published-interface`, section 7.2) takes that file's
own class instead, and must be `allowed`.

## 6. Invoke-only rows: when they are allowed

Every pinned venue contract (each read-adapter `ContractPin`: factories,
managers, routers, hooks, quoters, Permit2) needs an invoke-only row in the
EVM register (section 7) before any use (6 Dec #6). Tokens and pools that
a pinned factory or manager creates are reached through that contract, so
they are not rowed one by one. Invoke-only is the only posture for venue
contracts today: no row allows copying a whole verified bundle.

An invoke-only row is allowed only when all of these hold:

1. **Verified source.** The address has verified source on Sourcify
   (`exact_match` or `match`; a partial `match` is recorded as partial, never
   as exact) or on a block explorer. For a proxy, the implementation is
   verified too and has its own evidence in the same row, with one
   exception: a proxy whose implementation is closed (not verified anywhere)
   may have a row when an owner decision allows read-only use of that venue
   (P8 and M8 for the Four.meme TokenManager2). That row records the
   implementation address with `"verification": { "kind": "unverified" }`,
   and its ABI artefacts may only come from the venue's published interface
   files under an `allowed` class (the MIT lite ABIs of the Four.meme docs
   repository), never from the implementation.
2. **Licence evidence recorded.** The row records the source-bundle sha256
   (the formula of the BNB and Base registers: SHA-256 over the source paths
   in sorted order, each fed as `path NUL content NUL`), the file count, the
   count of each SPDX class including `missing`, and the target file with its
   class.
3. **No unrowed copy in the tree.** Every EVM source, bytecode or ABI file
   of the contract in the tree has an artefact row (section 7.2). A blocked
   class never has one, so no BUSL, GPL-family, UNLICENSED, missing or other
   source or bytecode of the contract is in the tree.
4. **An owner decision allows the use.** The row names the decisions that
   allow it (for example P7 for Infinity, M8 for read-only mainnet, P6 and M6
   for BSC testnet) and the open legal questions. Open legal questions do not
   block the row; they mark it "clear to invoke\*" in the registers.
5. **No reverse engineering.** For OpenFour (M3) and any venue whose terms
   forbid it, the row and its artefacts hold only code hashes, published
   interfaces and simulation results, never decompiled output.

An invoke-only row is **not** allowed, and the gate fails, when:

- the contract has no verified source on record: it is neither on
  Sourcify nor checked on a block explorer. Finding D14 is this case for
  Four.meme TokenManager1, the PancakeSwap v2 testnet router and the
  Infinity testnet Vault and Universal Router: they are not on Sourcify,
  and the explorer check could not be made (BscScan returned 403 to the
  research host). The Uniswap V4FeeAdapter (report section 3) is the same.
  Such a contract may be recorded only with posture `unknown`, which
  allows no ABI, no pin and no call. So the P6 BSC-testnet rehearsals
  that call the PancakeSwap v2 testnet router or the Infinity testnet
  Vault and Universal Router wait on an explorer check: a read-only
  research item reads their verified source from a block explorer (the
  free Etherscan v2 key of B3, within its limits), and only a row with
  `"kind": "explorer"` evidence from that check lets them be pinned and
  called. P6 local forks of verified mainnet contracts do not wait on it;
- it is a proxy and the implementation is not recorded, or is unverified
  without the read-only exception of item 1. The licence of a verified
  proxy shell says nothing about the implementation behind it;
- the evidence fields of section 7.1 are incomplete or inconsistent.

When an implementation changes (an upgrade), the row no longer matches the
chain. The authority watcher pauses as owner pick D1 (9 Dec evening) says, and
a new row needs Charlie's merge. The gate itself never calls the chain.

### 6.1 How the gate finds pins (gap G-7)

A pin made with human-readable signatures only (section 4.3) leaves no
source, bytecode or ABI file in the tree, so the file rules of section 4
cannot see it. The gate therefore reads the pins themselves:

- **One pin file.** The EVM package (`packages/frontier-evm`, fixed in
  section 4.4) keeps every `ContractPin` in one machine-readable JSON file
  at a fixed path in that package (proposed `pins.json` at the package
  root; the gate PR fixes the exact path as a constant). Adapters load their
  pins from that file. When the package exists and the pin file is missing
  or is not valid JSON, the gate fails. The rule passes with nothing to read
  only when the package does not exist **and** no manifest declares a known
  EVM client library or an `sdks`-row package (section 4.4); a declaration with no package at the
  fixed path already fails there.
- **Every pin has a row.** For each pin, the `contracts` row with the same
  `chain` plus `address` (address compared in lower case) must exist and have
  posture `invoke-only`. A pin with no row fails. A pin whose row has posture
  `unknown` fails (section 6: no pin, no call).
- **Pin and row agree.** All of these must hold, each mismatch its own line:
  - for a proxy pin, `proxy.implementation` equals the row's
    `implementation.address`;
  - the pin's `verification.kind` equals the row's `verification.kind`.
    Both describe the contract at the pinned address (the shell, for a
    proxy; `evm-read-adapters.md` section 3.3);
  - the pin's `licence` equals the class that decides for that contract:
    the row's `target.licence`, or for a proxy the row's
    `implementation.target.licence`. Under the read-only exception of
    section 6 item 1, where the implementation has no target, it is
    `unknown` (the implementation's licence is not known; the MIT class of
    the published interface files never stands in for it).
  - A pin whose `verification.kind` is `unverified` always fails. The
    read-only exception of section 6 item 1 covers an unverified
    *implementation* behind a verified shell, and is recorded only on the
    row's `implementation`; the shell itself, and so the pin, is always
    verified.
- **No pins outside the file.** Any other non-Markdown file anywhere under
  `packages/frontier-evm` (source, `config/`, `data/` or any other
  directory, JSON included) that contains an EVM address literal (`0x` plus
  exactly 40 hex digits) fails, so a pin cannot sit in a file where the gate
  does not look. Only two exemptions exist: the pin file itself, and the
  package's test directory (test fixtures and local-fork addresses). Token
  and pool addresses reached through a pinned contract (section 6) are
  read at run time, not written in source.

The gate checks presence and agreement only. The runtime code hash and the
drift checks of the pin are the adapter's own pin test and its
`checkPins` read (read-adapter spec section 3.3), not the licence gate.

## 7. The EVM register

A new file, proposed as `docs/licences-evm.json`, created by the later gate
PR (not by this spec). Like `docs/licences-retained.json`, only Charlie's
merge changes it. It is separate from the retained register because its rows
describe deployed contracts and npm packages, not only tree paths, and
because a blocked class must never be clearable by a retained entry.

Top-level keys: `description`, `contracts`, `artefacts`, `sdks`. Any other
key fails. All three lists are required, even when empty.

### 7.1 `contracts` rows

| Field | Rule |
| --- | --- |
| `id` | lower-case kebab id, unique, at most 64 characters (for example `bnb-infinity-vault`) |
| `chain` | one of `eip155:56`, `eip155:97`, `eip155:8453`, `eip155:84532` (the read-adapter set) |
| `address` | lower-case `0x` plus 40 hex digits; `chain` plus `address` is unique |
| `venue`, `role` | short text, for example `pancakeswap-infinity` and `vault` |
| `posture` | `invoke-only` or `unknown` |
| `verification` | `{ "kind": "sourcify", "match": "exact_match" or "match", "matchId", "verifiedAt" }` or `{ "kind": "explorer", "explorer", "checkedAt" }`; absent only when `posture` is `unknown` |
| `bundleSha256` | 64 lower-case hex digits |
| `fileCount` | positive integer |
| `spdx` | object from SPDX expression (or `missing`) to file count; the counts add up to `fileCount` |
| `target` | `{ "path", "licence" }`; `licence` is a key of `spdx` |
| `implementation` | required for a proxy: `address`, `verification`, `bundleSha256`, `fileCount`, `spdx`, `target`, same rules. Under the read-only exception of section 6 item 1, only `address` and `"verification": { "kind": "unverified" }` |
| `decisions` | non-empty list of owner pick ids, for example `P7`, `M8`, or a dated form `2026-12-06#6` |
| `legal` | list of open legal question ids (`L1` to `L9` of the BNB report, `BL1` and up of the Base register); may be empty |
| `evidence` | the report or register and its section, as text, for example `res-bnb-licence-artefacts §5` |
| `source` | https link to the verifier record (no credentials) |
| `recordedAt` | ISO-8601 date |

**Fields of an `unknown` row.** A row with posture `unknown` records a
contract whose source is not verified (section 6), so it has no evidence
fields. It must have exactly these fields: `id`, `chain`, `address`,
`venue`, `role`, `posture`, `decisions`, `legal`, `evidence` and
`recordedAt`, each under the rules above (`decisions` non-empty). Any of
`verification`, `bundleSha256`, `fileCount`, `spdx`, `target`,
`implementation` or `source` on an `unknown` row fails, so partial
evidence never makes an `unknown` row look verified. Every other field in
the table is required on an `invoke-only` row.

The `id`, `venue`, `role`, `decisions`, `legal` and `evidence` values use
letters, digits, spaces and `.-_#§()/` only, so they render safely in
generated tables (the retained register already rejects `:`, `|` and `;` in
its licence field).

### 7.2 `artefacts` rows (files in the tree)

| Field | Rule |
| --- | --- |
| `path` | the file's path; it must exist (a stale row fails) |
| `kind` | `abi`, `source` or `bytecode` |
| `contract` | the `id` of a `contracts` row with posture `invoke-only` |
| `sha256` | sha256 of the file's bytes; a mismatch fails |
| `from` | `abi` only: `verified-metadata` (the ABI of the verified compilation) or `published-interface` (an interface file the venue publishes, with its https `interfaceSource`) |
| `licence` | for `abi`: the target class of 5.3, or the interface file's own class when `from` is `published-interface`; for `source` and `bytecode`: the file's own class of 5.1, and for bytecode the strictest class of the whole bundle (4.2) |
| `clearance` | `source` and `bytecode` only: the owner decision that clears this copy. Required. Never accepted for a blocked class |
| `attribution` | `source` and `bytecode` only: path of the attribution notice kept with the copy |

Every ABI, source and bytecode artefact found under section 4 needs exactly
one row. An `abi` row whose contract's target class is `missing` or `other`
fails. A `source` or `bytecode` row whose class is not `allowed` fails.

### 7.3 `sdks` rows (installed npm packages)

| Field | Rule |
| --- | --- |
| `name`, `version` | exact; match the lock |
| `integrity` | the lock's `sha512-` integrity, byte for byte |
| `licence` | the allowlisted `license` of manifest, lock and installed copy (as today) |
| `licenceFile` | path of the licence text inside the installed package; required. A package with no licence file fails (finding D13, legal L5) |
| `repository`, `commit` | https source repository and the 40-hex commit the release was built from. A package with no traceable source fails (finding N8) |
| `evmSources` | object from SPDX class to count for EVM source files shipped in the package (empty when none); every one must be `allowed` |
| `decisions` | the owner decision that admits the package (`B8` for viem) |

The gate reads every EVM source file in every installed package, direct or
transitive, under 5.1 (gap G-6). A package-level MIT never covers a BUSL or
GPL file inside it. A package that ships an EVM source file and has no `sdks`
row fails (section 4.4).

## 8. Gate behaviour

- **Fail closed.** Anything in section 4 that has no valid row fails, and so
  does any pin in the pin file without a valid `invoke-only` row
  (section 6.1). An unreadable or invalid register or pin file fails. Unknown
  is never treated as allowed.
- **Inputs.** The gate finds artefacts by the file rules of section 4, SDKs
  by section 4.4 (every workspace manifest and the root manifest, against
  the fixed EVM package path), and pins by the pin file of section 6.1.
- **Order.** The EVM rules run before the retained-register and vendored
  `NOTICE` rules. A file that fails an EVM rule is not cleared by either.
  For a vendored `NOTICE` row on an EVM file, its `licence` must equal the
  file's own class (gap G-3).
- **One report.** Every issue is printed at once, one per line, after
  `licence gate (EVM):`, like the combined-tree report. Messages name the path
  and the class, and never echo file content beyond a bounded identifier.
- **No network.** The gate reads only the tree, the installed packages, the
  lock and the register. Verifier records are re-read by research items, not
  by the gate.
- **Generated inventory.** `docs/licences.md` gains an EVM section rendered
  from the register (contracts by venue with posture and classes, artefacts,
  SDKs), checked by `--check` like the existing sections.

Example diagnostics (wording may change; the class and path must appear):

```text
licence gate (EVM):
research/pancake/Router.sol.txt: EVM source with no SPDX line (missing): copy blocked, invoke only
packages/frontier-evm/vendor/Vault.sol: EVM source GPL-2.0-or-later: copy blocked (P7); a NOTICE row cannot clear it
packages/frontier-evm/abi/pool-manager.json: ABI without a row in docs/licences-evm.json
packages/frontier-evm/abi/clanker-factory.json: ABI carries non-interface key devdoc
docs/licences-evm.json: contract bnb-tm1: invoke-only row for an unverified contract
viem@<version>: SDK row has no licenceFile
```

## 9. Test cases the gate change must pass

Synthetic fixtures only, built in a temporary directory like the existing
combined-tree tests in `scripts/licence-s128.synthetic.test.mjs` (run in the
"supply chain selftests" gate through `scripts/supply-chain.test.mjs`).
Licence markers in fixtures are assembled from parts at run time, as that
file already does, so the test file itself carries no licence line. The EVM
detection markers of section 4 are assembled from parts at run time in the
same way: `pragma solidity` and the Vyper version lines, the solc prologue
hex in every form of 4.2 and any long hex string, the ABI keys
(`stateMutability`, a `type` next to `inputs`) and the bytecode keys
(`bytecode`, `deployedBytecode`). So no
test file the gate PR adds is itself an EVM artefact, and T-30 holds with
those test files in the tree. The gate PR follows the repository's
test-inventory rules for where the cases go.

| # | Fixture | Expected |
| --- | --- | --- |
| T-1 | A `.sol` file whose SPDX line is BUSL-1.1 | fails; message names BUSL-1.1 |
| T-2 | T-1 plus a retained-register entry naming BUSL-1.1 for that path | still fails (G-2) |
| T-3 | One `.sol` each with GPL-2.0-or-later, GPL-3.0-only, LGPL-2.1-only and AGPL-3.0-only | four failures, one line each |
| T-4 | T-3's GPL file in a `packages/x/vendor/` directory with a `NOTICE` row saying MIT | fails twice: blocked class, and the row disagrees with the file (G-3) |
| T-5 | A `.sol` file with UNLICENSED | fails |
| T-6 | A flattened file with `pragma solidity` and no SPDX line, named `.sol`, then the same bytes named `.txt` | both fail as `missing` (G-1; renaming does not clear) |
| T-7 | A flattened file with an MIT line and a GPL-3.0-only line | fails as ambiguous; the same file with two MIT lines is read as MIT |
| T-8 | Compound `MIT OR GPL-2.0-or-later`; the Zora `SPDX-Identifier` spelling with `ZORA-DELAYED-OSL-v1` | both fail as `other` |
| T-9 | An MIT `.sol` file: with no row; with a row but no clearance; with row, clearance and attribution; then one byte changed | fail, fail, pass, fail (sha256 mismatch) |
| T-10 | A `source` row with a clearance for a BUSL-1.1 file | fails: a blocked class cannot be cleared by data |
| T-11 | An ABI JSON array with no row; the same with a row whose contract target is GPL-3.0-or-later | fail, then pass |
| T-12 | An ABI row whose contract target is `missing` (PancakeSwap v2 shape) | fails |
| T-13 | An ABI with a `devdoc` key; a Foundry-style artefact with `abi` and `bytecode` | fail (non-interface key), fail (bytecode) |
| T-14 | A `.ts` file exporting an `as const` ABI literal with `stateMutability`, no row; a `.ts` object literal with `type: "function"` and `inputs` but no `stateMutability`, no row; a `.ts` file holding `{ type: "error", message }` and, in a different object, an `inputs` key | fail, fail, pass (no `type` and `inputs` in the same object literal) |
| T-15 | A `.ts` file using only human-readable signatures | passes with no artefact row |
| T-16 | 200-hex-digit runs starting `0x6080604052`, `60a0604052` (no `0x`, upper case) and `0x60a080604052`, each in its own file; a JSON file with `deployedBytecode`; a 199-digit run starting `6080604052`; a 200-digit run starting `6060604052` | the first four fail as bytecode; the 199-digit run passes (below the length); the `6060604052` run fails as bytecode (the pre-0.4.22 form of 4.2) |
| T-17 | `.bin` files holding a Git index dump and random bytes | pass (extension alone is not bytecode) |
| T-18 | A Markdown note with a fenced block holding `pragma solidity` | passes (Markdown is out of scope; pins the scope) |
| T-19 | Register: an invoke-only row with no verification; a proxy row with no implementation; `spdx` counts not adding up to `fileCount`; a target licence not in `spdx`; an upper-case address; a duplicate `chain` plus `address`; chain `eip155:1`; empty `decisions`; an `http:` source; an artefact `path` that does not exist; an unknown top-level key; an `unknown` row missing `evidence`; three `unknown` rows carrying `bundleSha256`, `spdx` and `source` respectively; then an `unknown` row with exactly the fields of the 7.1 `unknown` list | every case but the last fails with its own line; the last passes |
| T-20 | A `posture: unknown` row with an ABI artefact pointing at it | fails |
| T-21 | A proxy row whose shell is MIT and whose implementation target is `ZORA-DELAYED-OSL-v1`, with an ABI artefact | fails: the implementation's class decides |
| T-22 | A proxy row with an unverified implementation and read-only decisions (Four.meme TokenManager2 shape): an ABI with `from: published-interface` and class MIT; then the same ABI with `from: verified-metadata` | pass, then fail |
| T-23 | An installed package with `license: MIT` and no licence file | fails (D13) |
| T-24 | An installed MIT package shipping a BUSL-1.1 `.sol` file | fails (G-6) |
| T-25 | An `sdks` row whose integrity differs from the lock; one with no `repository` or `commit` | both fail |
| T-26 | A directory with an MIT `LICENSE` file and a BUSL-1.1 `.sol` file | the `.sol` fails; the directory licence does not cover it (N1, N3) |
| T-27 | A `.tgz` holding Solidity sources | fails under the existing archive rule, unchanged |
| T-28 | Many EVM issues at once | all reported in one run, one line each, under `licence gate (EVM):` |
| T-29 | An own workspace manifest with `UNLICENSED` (after lic-02) | unchanged by this gate (Q26) |
| T-30 | The trunk tree as it is (no EVM artefacts), including the gate PR's own new test files, and an empty register | passes |
| T-31 | An EVM package whose pin file has a pin (PancakeSwap v2 router shape, human-readable signatures only, no ABI file) and no `contracts` row for its `chain` plus `address` | fails (G-7) |
| T-32 | T-31 with a row of posture `unknown`; then with an `invoke-only` row | fail, then pass |
| T-33 | A proxy pin whose `proxy.implementation` differs from the row's `implementation.address`; a pin marked `unverified` whose row does not use the read-only exception; a pin marked `unverified` whose row does use it (Four.meme TokenManager2 shape); a pin with `verification.kind` `explorer` whose row says `sourcify`; a pin with `licence` MIT whose row's deciding class (the implementation's target) is GPL-3.0-or-later; then a pin under the read-only exception with `licence` `unknown`, a `sourcify` shell row and a matching implementation address | fail, fail, fail, fail, fail, then pass |
| T-34 | An EVM package with no pin file, and one whose pin file is not valid JSON; then no EVM package at all and no manifest declaring a known EVM client library | fail, fail, then pass |
| T-35 | A `.ts` file in the EVM package's source directory holding a 40-hex-digit address literal; a `config/venues.json` and a `data/addresses.txt` in the package holding one each; the same `.ts` file in its test directory; the literal in the pin file; the literal in a Markdown file of the package | fail, fail, fail, then pass, pass, pass |
| T-36 | A direct dependency of the EVM package other than viem with no `sdks` row, once in `dependencies` and once only in `devDependencies` (`ethers`); a transitive dependency of viem with an allowlisted `license`, no EVM source and no `sdks` row; the same transitive package shipping an MIT `.sol` file | fail in both fields (no `sdks` row), pass, fail (no `sdks` row) |
| T-37 | The combined tree at the BLOOM import pin: a fixture tree holding the seven `observed-runtime/*.hex` paths of 4.2.1 with synthetic content of the same prologue shapes (five `6080604052`, two `60a080604052`) and lengths, and an empty register; then the same tree with the seven files removed | seven failures, one line each naming the path and `bytecode`; then passes |
| T-38 | `packages/frontier-evm` declaring viem with an `sdks` row; then viem also declared in `apps/web` (once in `dependencies`, once in `devDependencies`); then a `packages/frontier-other` declaring a package named in an `sdks` row in `peerDependencies`; then, with viem only in the EVM package, `ethers` declared in `apps/web` `dependencies`, and separately `@ethersproject/providers`, `web3-eth` and `@wagmi/core` each declared in `apps/web` `devDependencies` | pass; fail (two lines, naming `apps/web` and viem); fail; fail (one line naming `apps/web` and `ethers`), then three failures, one line each |
| T-39 | No `packages/frontier-evm`, and viem declared in `packages/frontier-chain` (an EVM package at the wrong path, with a `pins.json` that has pins); then no workspace declaring viem at all | fails, naming the missing fixed path and the stray declaration; then passes |

## 10. Open points

- **Long quotes in Markdown.** Research notes may quote venue source. A later
  rule could cap quoted Solidity lines per file; not proposed here.
- **Explorer source sets differ from Sourcify.** The Base register found a
  Quoter whose explorer source set is smaller than Sourcify's. A row names
  the verifier it used, and its hash is over that verifier's set.
- **BUSL change dates.** The Uniswap v4-core change date (the earlier of
  2027-06-15 or the date in its ENS record) and the Aerodrome dates are
  unknown (legal L2). A BUSL file stays blocked until an owner decision says
  otherwise; the date is not read by the gate.
- **First-party EVM sources.** When Bark's own EVM contracts start (B5), an
  owner decision names their root and their licence line; this spec treats
  every EVM source as third party until then.

## Needs Charlie's decision

- **ABIs for contracts with no licence line (PancakeSwap v2).** This spec
  blocks an ABI artefact whose target file has no SPDX line, following the
  BNB register (reference "pending L4"; 6 Dec #11 needs an exactly verified
  licence). The merged read-adapter spec (`docs/venues/evm-read-adapters.md`
  §6.5) says "ABIs only" for PancakeSwap v2. Under this spec the v2 adapter
  uses human-readable signatures (section 4.3) until legal answers L4.
  Alternative: allow the v2 ABIs now as factual reference with an explicit
  row. Default here: block.
- **ABIs whose target file is BUSL-1.1 (Uniswap v4 PoolManager).** This spec
  allows them as factual interface data (5.3), as the read-adapter spec pins
  Uniswap selectors from verified ABIs. The BNB register lists only the MIT
  periphery files and the MIT v4-sdk as Uniswap references. Alternative:
  block BUSL-target ABIs until legal answers L1. Default here: allow, with a
  row that lists L1 and L2.
- **The seven BLOOM `observed-runtime/*.hex` bytecode dumps (4.2.1).** They
  are committed runtime bytecode of deployed contracts, two of them the
  BUSL-1.1 Uniswap v4 PoolManager, on chains outside the register's chain
  set. Under this spec no row can clear them, so the combined-tree gate
  fails on them after the import (O7). Choice: remove them from BLOOM before
  the import and keep the evidence as code hashes in the Markdown note, or
  keep them under a new bytecode rule. Recommended: remove them. This spec
  adds no bytecode exception, and the later gate PR needs the answer before
  it can pass T-37 on the combined tree.
