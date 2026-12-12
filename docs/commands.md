# Commands

Generated from the CLI usage block and docs/commands.json. Regenerate with node scripts/commands-doc.mjs.

Exit codes are part of each contract. A command that exits 0 on a wrong answer is a command a
script cannot trust.

| Command | What it does |
| --- | --- |
| capture | Decode one pump.fun transaction by signature |
| curve | Read a bonding curve by mint or curve address |
| holders | Holder concentration with explicit scan coverage, identity and provenance |
| prices | Four on-chain SOL/USDC venue prices and the spread between them |
| launchlab | Graduation progress for a LaunchLab pool, in bps and ppm, with the state and signal |
| moonshot | Moonshot curve supply and sold share, in bps and ppm |
| origin | Oldest reachable transaction programs for an address, with an explicit not-reached result |
| demo | Write a static demo page linking the discovery feed, token page, wallet tracker and health, plus an optional Believe record card |
| pool | Decode a PumpSwap pool account |
| quote | Jupiter route quote with lamport cost |
| risk | Token risk factors from a supplied provider |
| watch | Watch pump.fun launches for N seconds |
| basis | Venue spot against perp, or venue against a Jupiter route |
| lag | Sample a server's indexer lag over time |
| label | The human benchmark pipeline: add, status, export, audit, cost; add validates the reader schema before append, and cost refuses malformed label files |
| alerts | Dry-run alert rules against a stored stream, or propose rules from a mint; webhook and Discord preview URLs show origin only |
| page | Token facts from a store, plus optional HTML and SVG files; JSON mode writes exactly one result to stdout after validation and file writes, with progress on stderr |
| believe | Render a Believe-style coin page from a recorded coin record |
| liqalert | Observe a mint's liquidity and alert against the stored baseline; preserve unreadable state unless explicit recovery is requested and a fresh reading is accepted |
| leaderboard | Rank wallets by realized PnL from a fills file |
| sentiment | Summarise KOL sentiment from an exported posts file |
| pnlcard | Render a PnL card from a fills file |
| resolve | Symbol to chain and contract, with the policy and its reasons |
| project-index | Replay marked synthetic project observations into a checkpointed read-only model, with explicit coverage and decoder quarantine; RPC projection is unavailable pending F4/Q09 |
| project-status | Read synthetic project discovery rows and Evidence coverage without network or storage writes; use the same data directory and registry as replay |
| backup | Create, verify and restore a bounded offline synthetic journal and file-store checkpoint |
| replay | Rebuild a synthetic journal window into scratch and report consistency against a read-only live snapshot |
| project | List or show supplied synthetic projects, requested supply and distinct unknown actual stage/finality |
| discovery | List synthetic projects grouped by canned stage labels, never confirmed or finalized status |
| evidence | Read token or developer-address evidence bundles with source, state and coverage |
| ledger | Read supplied ledger journal/receipt record presence using claimStatus; never compute entitlement or payment |
| support | Read a supplied support case and audit entries; financial impact may be unknown |
| harness | Run existing synthetic harness scenarios and show assertions and not-covered frontier items |
| seed | Inspect synthetic seed schema, configuration seed and sample counts |
| moderation | Check a supplied synthetic moderation audit journal's chain and replay without writing |
| frontier | Print the prompt-16 generated frontier TODO registry with item, site and blocking questions |
| doctor | Check local Node engine, Git baseline, lockfile, data directory access and optional localnet validator |
| status | Summarize recorded gate states, frontier prompts, unresolved audit findings, skips and latest handoffs |

## capture

    bark-recon capture <signature>

**Flags:** --rpc <url> · --json

**Exit codes:** 0 decoded · 1 transaction not found
**JSON shape:** not checked: needs an RPC endpoint and a known signature

Capture JSON preserves raw bigint decimal strings and adds token and quote denomination metadata to each decoded trade. A missing observed quote mint is unknown; unestablished precision is null. This is decoded evidence, not settlement or valuation approval.

## curve

    bark-recon curve <mint>

**Flags:** --rpc <url> · --account <file> · --json

**Exit codes:** 0 decoded · 1 no curve found
**JSON shape:** checked in the CLI harness

Reserve bigints are exact base-unit decimal strings. Token and quote denomination metadata preserves decoded mint evidence; missing identity or precision is unknown.

## holders

    bark-recon holders <mint>

**Flags:** --rpc <url> · --full · --fixture <file> · --json

**Exit codes:** 0 computed · 1 no supply or failed read · 2 invalid input
**JSON shape:** checked in the CLI harness

--full requests a scan; full and coverage describe achieved coverage, not the request (fullRequested). Complete requires validated scan rows and a match to the separately read supply. Fixtures and largest-account reads are partial; scan counts and owner count are null when not measured. Observation context is unknown (not a same-slot guarantee).

## prices

    bark-recon prices SOL/USDC

**Flags:** --rpc <url> · --alert-bps <n> · --fixture <file> · --watch <s> · --iterations <n> · --json

**Exit codes:** 0 measured · 1 read or decode failed · 2 usage error
**JSON shape:** checked in the CLI harness

## launchlab

    bark-recon launchlab <pool>

**Flags:** --rpc <url> · --fixture <file> · --json · --watch <s> · --iterations <n>

**Exit codes:** 0 decoded · 1 no account · 2 usage error
**JSON shape:** checked in the CLI harness

Reserve and target bigints are exact base-unit strings with the decoded base and quote mints and decimals.

## moonshot

    bark-recon moonshot <curve>

**Flags:** --rpc <url> · --fixture <file> · --json

**Exit codes:** 0 decoded · 1 no account · 2 usage error
**JSON shape:** checked in the CLI harness

Supply and inventory are exact base-unit decimal strings with mint and decimals. The raw threshold preserves its currency enum without inventing a mint or precision.

## origin

    bark-recon origin <address>

**Flags:** --rpc <url> · --pages <n> · --json

**Exit codes:** 0 walked · 1 rpc failure · 2 usage error
**JSON shape:** not checked: needs a live multi-page RPC walk; the market-intel tests pin pagination, the cap and program extraction

## demo

    bark-recon demo --mint <mint>

**Flags:** --mint <mint> · --wallet <address> · --server <url> · --out <file> · --believe <record.json>

**Exit codes:** 0 written · 2 bad base or write failure
**JSON shape:** not checked: generates HTML; the tokenpage tests assert the links and the base validation

## pool

    bark-recon pool <pool-address>

**Flags:** --rpc <url> · --json

**Exit codes:** 0 decoded · 1 no pool
**JSON shape:** not checked: needs an RPC endpoint and a pool address

Reserve and LP supply bigints are exact base-unit decimal strings with decoded base, quote and LP mint fields. Unestablished precision is null.

## quote

    bark-recon quote <inMint> <outMint> <amount>

**Flags:** --taker <pubkey> · --json

**Exit codes:** 0 quoted · 1 quote failed
**JSON shape:** not checked: needs the Jupiter quote API

Protected legacy adapter: exact decimal strings and returned mint fields are retained. Shared serializer and precision-context migration remain an F16 boundary.

## risk

    bark-recon risk <mint>

**Flags:** --json

**Exit codes:** 0 answered · 1 provider failed
**JSON shape:** not checked: needs a provider key

## watch

    bark-recon watch --seconds 30

**Flags:** --seconds 30 · --json

**Exit codes:** 0 observed
**JSON shape:** not checked: needs a live websocket subscription

## basis

    bark-recon basis --venues <mint>

**Flags:** --chain · --watch <s> · --out <file> · --summary <file> · --venues <mint> · --venues-file <file> · --assets <file> · --json

**Exit codes:** 0 measured · 1 fetch failed · 2 usage error
**JSON shape:** checked in the CLI harness

Watch records only usable measurements, each paired with its own observed legs. Unmeasured reads are not written as flat spreads and are counted separately from failures. Chain basis JSON serializes inAmount and outAmount as exact raw base-unit strings, alongside quoteDenominations from returned mint evidence (unknown mint or unresolved precision is not guessed).

## lag

    bark-recon lag --server http://127.0.0.1:8080 --watch 30

**Flags:** --server <url> · --watch <s> · --out <file> · --summary <file>

**Exit codes:** 0 measured · 1 gate failed · 2 usage error

Watch pairs each lag sample with the event count from that same reading; an absent count prints unknown and is stored as the legacy -1 JSONL sentinel. A measured zero remains zero.

## label

    bark-recon label add <mint> --verdict rug --notes 'price hit zero in four hours'

**Flags:** --file <labels.jsonl> · --store <events.jsonl> · --dataset <file> · --target 200

**Exit codes:** 0 ok · 1 not ready / duplicate / malformed existing label file · 2 usage error

Invalid label add candidates exit 2; duplicate or malformed existing label files exit 1 without appending. Label cost reports parse problems on stderr and exits 1 without an estimate for malformed rows. Label export includes rejected source label counts and refuses output paths aliasing either input, including hard links and symlinks.

## alerts

    bark-recon alerts --rules rules.json --store events.jsonl

**Flags:** --rules <file> · --store <file> · --holders <file> · --labels <file> · --rpc <url> · --out <file> · --json · --channel <kind> · --chat <id> · --webhook <url>

**Exit codes:** 0 ok · 2 usage error
**JSON shape:** checked in the CLI harness

Dry-run minQuote is a canonical decimal base-unit string and requires an explicit quoteMint with known quoteDecimals (the canonical native SOL mint establishes nine). Unknown or incompatible quote denominations do not consume rule state. Replay canonicalizes occurrences before event-time sorting, retains the first conflicting observation and reports malformed rows, conflictingTrades, identityIncomplete and orderUnknown. RPC holder proposals expose owner identity, largest-account coverage and unknown observation context. Discord and generic webhook previews show HTTPS scheme and host (including nondefault port) only. Request bodies remain available; destination paths, queries, credentials and fragments are omitted.

## page

    bark-recon page <mint> --store events.jsonl --launch launch.json --out chart.svg

**Flags:** --store <file> · --launch <file> · --risks <file> · --holders <file> · --venues-file <file> · --out <svg> · --html <file> · --json

**Exit codes:** 0 ok · 1 read or artifact write failed · 2 usage or invalid configuration
**JSON shape:** checked in the CLI harness

JSON output is a single document on stdout after requested artifact writes succeed. HTML and SVG are written only to files; progress goes to stderr in JSON mode. SVG is generated when there are candles. Nonempty chart history must establish one compatible quote mint and precision key; unresolved or mixed quote identity is rejected before publishing artifacts. JSON and terminal summaries name the quote mint; null precision is unknown, not zero. Empty history has no quote denomination. Optional venue input reports its rejected-pair count in JSON or on stderr.

## believe

    bark-recon believe record.json --out page.html

**Flags:** --out <file> · --json

**Exit codes:** 0 rendered · 2 missing or malformed record
**JSON shape:** checked in the CLI harness

## liqalert

    bark-recon liqalert <mint> --state watch.json

**Flags:** --state <file> · --fixture <pairs.json> · --min-drop-bps <n> · --recover-baseline · --json

**Exit codes:** 0 alert or no alert · 1 no pair (text and JSON; JSON liquidityUsd and alert are null) · 2 usage, invalid observation or unreadable baseline error
**JSON shape:** checked in the CLI harness

The observation must contain an explicit pair list scoped to the requested mint on Solana, with pair and venue identities and finite nonnegative liquidity. Fixture arrays are also accepted if every row has this evidence. An empty list means no pair; unknown, malformed, mixed-scope or failed observations preserve the baseline.

## leaderboard

    bark-recon leaderboard fills.jsonl --top 10

**Flags:** --top <n> · --json

**Exit codes:** 0 ranked · 2 missing or malformed fills
**JSON shape:** checked in the CLI harness

Both leaderboard and pnlcard accept JSON Lines fills: nonempty string id, wallet and mint; side exactly buy or sell; at as finite, nonnegative Unix seconds within the safe numeric range. baseSize (positive) and quoteSize (nonnegative) are integer base units, supplied as quoted decimal integers to preserve exact bigint values, or nonnegative safe JSON integer numbers in plain decimal notation (no fraction or exponent). The original integer number tokens are checked before accepting them, so rounding during JSON decoding cannot disguise a fraction. Optional slot, transactionIndex and index must be nonnegative safe integers in plain decimal notation; optional signature and source must be nonempty strings. Blank lines are ignored. A malformed fill aborts the entire import with exit 2 and a line/field diagnostic rather than producing a partial report. Each fill must name its quoteMint; optional quoteDecimals is null or an integer 0..255. A canonical native SOL mint establishes precision 9. The legacy single-unit report refuses unknown mints or unlike denomination keys, including incompatible precision. A known mint with unresolved precision is retained as null in raw-unit reporting, never inferred as a human-unit value. JSON includes quoteMint and quoteDecimals alongside exact-string amounts.

## sentiment

    bark-recon sentiment posts.jsonl --min-followers 100

**Flags:** --min-followers <n> · --since <unix> · --json

**Exit codes:** 0 summarised · 2 missing or unreadable posts
**JSON shape:** checked in the CLI harness

## pnlcard

    bark-recon pnlcard fills.jsonl --wallet <address> --out card.svg

**Flags:** --wallet <address> · --out <file>

**Exit codes:** 0 rendered · 2 missing wallet, missing or malformed fills
**JSON shape:** not checked: undefined

Uses the same exact base-unit JSON Lines and quote denomination validation as leaderboard. Any malformed fill is reported with its physical line number and exit 2; no PnL card is produced. A wallet with no observed fills cannot produce a denomination-qualified card.

## resolve

    bark-recon resolve ETH --cache assets.json

**Flags:** --chain <name> · --assets <file> · --cache <file> · --max-age 3600 · --json

**Exit codes:** 0 found · 1 missing · 2 ambiguous
**JSON shape:** checked in the CLI harness

## project-index

    bark-recon project-index --source fixtures --from 1 --to 100 --data-dir .bark-data/project-index

**Flags:** --source fixtures|rpc · --from <inclusive slot> · --to <inclusive slot> · --data-dir <dir> (one writer per directory) · --fixture <file.synthetic.json> (defaults to events.synthetic.json in data-dir; explicit synthetic: true and events array, each event marked synthetic; decimal string base units) · --programs <file> (defaults to config/programs.json) · --json (default)

**Exit codes:** 0 replay processed (coverage may be partial and failures quarantined) · 1 pipeline failed or RPC projection unavailable · 2 malformed arguments or unreadable fixture/config
**JSON shape:** checked in the CLI harness

## project-status

    bark-recon project-status <projectId> --data-dir .bark-data/project-index

**Flags:** --data-dir <dir> (defaults to .bark-data/project-index) · --programs <file> (defaults to config/programs.json) · --json (default)

**Exit codes:** 0 project observations found · 1 status unknown or store unavailable · 2 malformed arguments or unreadable registry
**JSON shape:** checked in the CLI harness

## backup

    BARK_FRONTIER_PROFILE=test bark-recon backup create --quiescent --source <dir> --backup <dir> --checkpoint <id>
    BARK_FRONTIER_PROFILE=test bark-recon backup verify --backup <dir> --checkpoint <id>
    BARK_FRONTIER_PROFILE=test bark-recon backup restore --backup <dir> --target <empty-dir> --checkpoint <id>

**Flags:** --quiescent · --source <dir> · --backup <dir> · --target <empty-dir> · --checkpoint <id>

**Exit codes:** 0 checkpoint operation completed · 1 integrity refusal, owner decision pending, or I/O error · 2 usage error

Use a stopped synthetic source with a complete checkpoint descriptor, retain the checkpoint ID separately, and supply it for every operation. The create command requires explicit quiescence; no live writer or external store is coordinated. Verify does not write. Restore verifies first and accepts only an empty destination. Reports are fixed JSON success records; errors emit fixed diagnostics without paths or record contents. No network or money path; all other profiles are refused. See the [backup and restore runbook](runbooks/backup-restore.md).

## replay

    bark-recon replay --from 1 --to 100 --target projection --dry-run --journal events.synthetic.jsonl --live-dir .bark-data/project-index --source-id synthetic-source

**Flags:** --from <inclusive slot> · --to <inclusive slot> · --target projection|search|views|notifications · --dry-run (required) · --journal <file.synthetic.jsonl> · --live-dir <dir> · --source-id <id> · --scratch-parent <dir> · --programs <file> (defaults to config/programs.json) · --context <file.synthetic.json> · --source fixtures|rpc (default fixtures; RPC unavailable pending F4/Q09) · --json (default)

**Exit codes:** 0 model matches comparable live state · 1 difference, incomplete evidence, or replay failed · 2 malformed arguments
**JSON shape:** checked in the CLI harness

Dry runs never publish into live state. Search and notifications require synthetic context with explicit current audience bindings. See the [replay runbook](runbooks/replay.md).

## project

    bark-recon project list --data-dir <dir>
    bark-recon project show <projectId> --data-dir <dir> --json

**Flags:** --limit <n> (list only) · --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [project list](cli-schemas/project-list.schema.json) · [project show](cli-schemas/project-show.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Limit is an integer 1–1000; totals refer only to stored samples. Amounts use decimal-string base units, mint (null if unknown), decimals and asset identity. Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## discovery

    bark-recon discovery list --group new --data-dir <dir>
    bark-recon discovery list --group near-graduation --data-dir <dir> --json

**Flags:** --group new|near-graduation|graduated · --limit <n> · --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [discovery list](cli-schemas/discovery-list.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Required group; new = published/curve-trading, near-graduation = graduation-pending/migrating, graduated = graduated. No inferred age, threshold, migration or finality. Limit is an integer 1–1000. Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## evidence

    bark-recon evidence token <mint> --data-dir <dir>
    bark-recon evidence creator <address> --data-dir <dir> --json

**Flags:** --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [evidence token](cli-schemas/evidence-token.schema.json) · [evidence creator](cli-schemas/evidence-creator.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Creator is an explicit developer wallet subject, never inferred from a project creator ID. Missing subject evidence yields unknown (exit 3). Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## ledger

    bark-recon ledger status <projectId> <beneficiary> --data-dir <dir> --json

**Flags:** --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [ledger status](cli-schemas/ledger-status.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

The seed v2 includes a supplied receipt; an optional ledger.synthetic.jsonl in the same directory, read through the ledger codec/store, takes precedence (never merged). Unmarked or corrupt records are refused. No record match is unknown; missing ledger data is unavailable (exit 3). Record presence does not imply settlement or claimability. Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## support

    bark-recon support case <id> --data-dir <dir> --json

**Flags:** --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [support case](cli-schemas/support-case.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## harness

    bark-recon harness run --scenario missing-evidence --data-dir <dir> --json
    bark-recon harness run

**Flags:** --scenario <id> · --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [harness run](cli-schemas/harness-run.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Without a data directory uses the bundled synthetic config; with a directory uses its validated seed config. Omit --scenario for all existing scenarios (some use isolated loopback synthetic server checks with in-memory fixture ports and no temporary event journal); no external provider, write RPC or signing. Not-covered is not a passed financial effect. Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## seed

    bark-recon seed inspect --data-dir <dir> --json

**Flags:** --data-dir <dir> · --allow-real-data · --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [seed inspect](cli-schemas/seed-inspect.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Reads the export only; does not run the seed writer. Versions 1 and 2 are recognized, absent version-1 creator/ledger collections are unknown (null). Data directory defaults to BARK_DATA_DIR. Only recognized, marked synthetic snapshots are admitted; --allow-real-data explicitly opts out of the required marker but no real-data read model is qualified (F14), so such data remains unavailable. No files or provider state are changed.

## moderation

    bark-recon moderation verify <journal-file> --json

**Flags:** --expected-count <n> · --expected-head <sha256> · --json

**Exit codes:** 0 audit chain and replay consistent; supplied checkpoint matches · 2 usage error · 3 journal unavailable or empty · 4 integrity failure (including checkpoint mismatch)
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [moderation verify](cli-schemas/moderation-verify.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

Reads a stopped host-owned marked synthetic journal using the community append-only storage codec. Optional --expected-count and --expected-head must be supplied together from a separately retained trusted checkpoint. Without a checkpoint, a self-consistent prefix or complete replacement cannot be detected; success pertains only to the supplied history, not authenticity, original reporter identity, policy approval or real-world authorization. Output contains event count, chain head and checkpoint disposition only. Missing or empty files are unavailable, not known zero-event histories. Never prints source entries, evidence refs, reporter identity, or raw errors; no network calls or writes.

## frontier

    bark-recon frontier todos --json

**Flags:** --json

**Exit codes:** 0 read completed · 2 usage error · 3 data unavailable · 4 integrity failure or synthetic marker refusal
**JSON shape:** checked in the CLI harness
**JSON schemas (v1):** [frontier todos](cli-schemas/frontier-todos.schema.json)
See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.

No data directory needed or accepted. Reads the generated registry, not a new scan, approval or release decision.

## doctor

    bark doctor --json

**Flags:** --json · --synthetic

**Exit codes:** 0 no required check failed (warnings possible) · 1 at least one required check failed · 2 usage error
**JSON shape:** checked in the CLI harness

Run from the repository root. Checks use only local metadata, manifests and the local origin/main Git ref; no fetch, install, validator launch, RPC, secret-file access or data writes. Lockfile consistency is a local structural check, not downloaded package verification. Warnings include absent optional tooling; each check includes a fix hint. --synthetic explicitly labels a fixture tree; neither success nor warnings qualify a gate or enable an execution profile.

## status

    bark status --json

**Flags:** --json · --synthetic

**Exit codes:** 0 all requested registers summarized · 1 one or more records unavailable or invalid · 2 usage error
**JSON shape:** checked in the CLI harness

Run from the repository root. Reads only local gate and status registers, not provider state or runner logs. Missing or malformed sections remain unknown (null), not zero. Counts describe recorded entries, not live verification, freshness, independent review or release readiness. Skip records remain separate from completed handoffs; --synthetic explicitly labels fixture data. No network or writes.
