# Wave 4 — 134: Pump.fun Block-0 layout drift rework

Date: 2026-12-07 (Stockholm; started 2026-12-06). Entry `e01ca2d`,
branch `frontier/round4-sol-2026-12`; introducing changes: `self`
(pending runner commit). Clean worktree at admission; the runner owns the
single commit and push.

Disposition: pass — old and newly reported complete structural layouts decode, future tails are fingerprinted, partial known layouts still refuse, and Block-0 extensions remain raw-only; no scanner exception or economic qualification is claimed.

## Steps and regression evidence

1. **Synthetic fixture admission.** Three new `.synthetic.test.ts` suites
   (listed below) build data from the existing documented field widths,
   reuse the labelled `packages/pumpfun/test/fixtures/decoder-drift.synthetic.ts`
   fixture and use code-built frame traces. No new captured transaction,
   base58-encoded 64-byte signature or key, copied SDK code, or downloaded
   corpus. New bytes are structural synthetic inputs only. All 15 new
   executed cases failed first against the previous decoder behaviors;
   the fixture provenance requirement itself is a static inspection
   rather than a failing-first decoder assertion.
2. **Strict-length inventory and forward-compatible metadata.** See
   inventory below and `docs/pumpfun-layouts.md` for exact byte widths.
   Preserve historical exact layouts and all checked required reads.
   Known current layouts with extra bytes now carry
   `layout: "extended-unknown"` and `unknownTail: {length, sha256}`;
   the digest binds exactly the unrecognized suffix, not the discriminator
   or entire input. Existing raw tails remain available. Variable lengths
   remain checked; a partial known extension cannot become a decoded
   historical record unless it is exactly a historically supported
   width, which cannot be distinguished by length alone.
3. **Opaque Block-0 fields.** The reported extension bytes on curve,
   global, and trade event use copied `*Raw` byte arrays (explicit null
   when absent). Compatibility numeric/identity fields are now always
   null for this extension; presence of all-zero bytes does not assert
   a zero fee, known exemption or safety. Historical quote-transfer-fee
   behavior is unchanged. F3 TODO markers and two TODO cases leave
   semantic qualification open; no new money math. Projection adapters
   refuse interpreted observations and retain the evidence reference;
   known prefix denomination/direction is not lost when a tail appears.
   See projection regression changes below.
4. **Allowlist.** No new genuine recorded signature was needed, so no
   allowlist request file is required. The allowlist and scanner were
   not changed. A precheck detected a benign 12-word test title as a
   seed-word candidate; the title was shortened to describe copy isolation,
   with all assertions retained. No candidate contained key data.
   No failing-first runtime assertion applies to an
   unnecessary request. The new layout document states the SHA-256
   signature-reference policy for future recorded evidence; no new chain
   capture or mainnet access was performed.
5. **Layout reference.** New `docs/pumpfun-layouts.md` records all known
   widths, variable-length formulas, raw extension offsets, historical
   attribution and unresolved interpretation. Old/new/truncated/future
   widths are exercised by the suites below. Documentation alone has
   no failing-first runtime test.

### Inventory of every length-related admission check

| Source | Existing strict / minimum / variable check | Result |
| --- | --- | --- |
| Pump.fun `accounts.ts`, `decodeBondingCurve` | exact 49 or 166, otherwise at least 206 | retain refusals at 0–48, 50–165, 167–205; 206-byte known layout raw extension; beyond 206 fingerprint tail |
| Pump.fun `accounts.ts`, `decodeGlobalConfig` | exact 1088 or at least 1104, initialized required | retain refusals below 1088 and 1089–1103 and uninitialized refusal; 1104 known raw extension; beyond 1104 fingerprint tail |
| Pump.fun `events.ts`, `decodeTradeEvent` | exact v1 body 217 or v2 body at least 371; checked strings, shareholder vector and optional 8-byte widths | preserve v1/v2 and deliberate intermediate-size/partial-field refusals; classify unknown bytes after complete v2 prefix and both extension fields; preserve quote mint and side through parsing/indexing |
| Pump.fun `events.ts`, `decodeCreateEvent`, `decodeCompleteEvent` | checked strings/required reads, no maximum-length guard | add tail metadata (create minimum 272, complete 144) |
| Pump.fun `v3.ts`, `identifyV3Instruction`, `decodeV3Instruction` | discriminator at least 8; checked u64 at offset; multi-hop 20 + declared vector count at most 64, enough remaining bytes; buy optional raw byte | retain all checks; fingerprint extras after the recognized argument prefix, preserve raw option/vector semantics |
| Pump.fun `v3.ts`, `decodeFeeConfig` | initial header at least 65, subsequent checked fields, tier counts at most 32 and sufficient 40-byte entries | full known prefix 97 + 40 × total tier count; retain existing guards, mark remaining allocation/padding unqualified |
| PumpSwap `pool.ts`, `decodePool` | minimum 287 (301 captured, 14 undecoded) | retain minimum; mark any bytes after 287 unknown |
| PumpSwap `events.ts`, `decodeSellEvent`, `decodeBuyEvent`, `decodeCreatePoolEvent` | required reads, buy string byte count, no maximum guard | 449, 494 + string bytes, 344 respectively; unknown tails now classified, direction from discriminator not from layout |
| Both `programs.ts`, `parse.ts`, `decode-transaction.ts`; PumpSwap `markers.ts` | discriminator minima, nonempty framed log data, CPI payload >8, checked read bounds | preserve framing/attribution checks; pass marker/trade tail evidence through; no extra layout admitted by these guards |

No strict-maximum checks in the prior PumpSwap payload decoders; the
defect was silent unknown suffix rather than exact-length rejection.
For v1 trade and historical curve/global records, arbitrary bytes between
two known widths may be a truncated newer layout; do not relax the
existing fail-closed distinction. Pump.fun v3/FeeConfig only expose
the hash and length of formerly ignored suffixes; no computation added.

### New tests and failing-first results

- `packages/pumpfun/test/account-layouts.synthetic.test.ts`
  (`synthetic Pump account and V3 prefix layouts`, steps 1–3, 5):
  - `synthetic account tax extensions preserve opaque bytes without asserting semantics`
  - `synthetic account tail hashes bind only the unknown bytes in the supplied view`
  - `synthetic curve/global: raw-extension copy isolation`
  - `synthetic V3 instruction variants retain their known prefix and fingerprint trailing data`
  - `synthetic FeeConfig fingerprints a future tail without accepting truncated known fields`
  - F3 semantic qualification TODO.
  - Failing-first 6 registered, 0 pass, 1 TODO, 5 fail (missing raw
    bytes/layout/hash). Post-change focused account/v3/fee suites:
    23 registered, 22 pass, 1 TODO, 0 fail.
- `packages/pumpfun/test/block0-events.synthetic.test.ts`
  (`synthetic Block-0 event drift contracts`, steps 1–3, 5):
  - `synthetic TradeEvent extension exposes raw Block-0 bytes only and absence is explicit`
  - `synthetic TradeEvent distinguishes a complete prefix from an unknown appended tail`
  - `synthetic CreateEvent and CompleteEvent preserve an unknown tail only after the entire known prefix`
  - `synthetic transaction observations retain unknown-layout evidence and non-native quote identity`
  - `synthetic launch/completion parsing retains extension evidence`
  - F3 fee interpretation TODO.
  - Failing-first 6 registered, 0 pass, 1 TODO, 5 fail. Full Pump.fun
    focused suite (includes account work): 128 registered, 124 pass,
    4 TODO, 0 fail.
- `packages/pumpswap/test/layout-drift.synthetic.test.ts` (steps 1–2, 5):
  - `synthetic PumpSwap Pool: exact prefix and observed/longer unknown tails`
  - `synthetic PumpSwap SellEvent: exact prefix and unknown extension`
  - `synthetic PumpSwap BuyEvent: byte-counted variable string prefix and unknown extension`
  - `synthetic PumpSwap CreatePoolEvent: exact prefix and unknown extension`
  - `synthetic PumpSwap event projections retain unknown layout and direction`
  - Failing-first 5 registered, 0 pass, 0 TODO, 5 fail; post-change
    full PumpSwap suite 57 registered, 57 pass, 0 TODO, 0 fail.
    Pool witnesses include 287/292/301/306 and refusal at 286;
    sell 449/454 and refusal at 448; buy 501/506 and refusal at 500
    (7 encoded string bytes); create-pool 344/349 and refusal at 343.
    No documented PumpSwap-specific Block-0 fields, so its tails remain
    opaque and no field semantics are added.
- `packages/projection/test/accounts.synthetic.test.ts` and
  `packages/projection/test/projection.test.ts` (step 3): changed assertions
  below. Failing-first focused prior-decoder run 4 registered, 1 pass,
  3 fail (old numeric observation instead of unavailable). Full projection
  suite after 132 registered, 131 pass, 1 TODO, 0 fail.

### Existing test expectations changed solely for this prompt

- `pumpfun/test/decoder-drift.test.ts`: exact curve extension slot
  9007199254740993 and exempt key, Global 101/202 fee-rate words and
  zero, event Block-0 41 and zero (and u64 boundary values) formerly
  asserted typed semantic values. Now assert null semantics and exact
  raw bytes, including full-width zero arrays, same underlying byte
  witnesses, and exact length/hash/layout on future tails. Old prefix
  equality, legacy absence, malformed/truncated refusal, independent
  byte copying and historical quote-transfer-fee assertions remain.
  Global known-layout labels replace previously unlabelled shapes.
  Helper accepts the extended-unknown v2 variant so it can assert
  the new tail explicitly. No weakened truncation assertion.
- `pumpfun/test/events.test.ts`: historical Block-0 absence remains null;
  raw field is also asserted absent. `index-trades.test.ts`: synthetic
  v2 fixture uses the actual historical `fee` field instead of legacy
  `feeAmount` (stricter new discriminant union exposed the mismatch);
  no runtime expectation changed.
- `projection/test/accounts.synthetic.test.ts`: previous observed zero
  Block-0 fee assertion becomes unavailable, no value, original
  evidence ID; exact token amount, distinct non-SOL quote amount and
  side preserved. Added extended variant witness checks quote mint,
  amount, metadata and unavailable interpretation.
- `projection/test/projection.test.ts`: previous observed 123 slot,
  exempt key, 101/202 fee words and 41 fee, plus explicit zero-fee
  observation, now require unavailable status, unknown coverage, no
  value, raw-only reason and every original source/slot/program/
  commitment/time/evidence binding; unchanged unknown risk. Decoder
  regressions preserve the exact underlying bytes. These changes
  prevent semantic use of the new tax bytes as required by step 3.

### Files and remaining limits

Implementation: `packages/pumpfun/src/{accounts,events,index-trades,parse,v3,layout}.ts`,
`packages/pumpswap/src/{pool,events,parse,decode-transaction,markers,layout}.ts`,
`packages/projection/src/{accounts,projection}.ts`. Tests as listed above;
new `docs/pumpfun-layouts.md` supersedes previous historical interpretation
notes without editing out-of-lane docs. No protected watcher, fee
calculation, signing, chain-write, runtime dependency, scanner or
allowlist changes. Generated registers are refreshed via their scripts.
No new script or aggregate gates to register after rebase: the three
grouped suites run under the existing `npm test` globs.

BR-015 structural drift work is regression-backed locally. F3 semantics,
fee qualification, genuine updated live evidence and independent
review remain unqualified; no audit finding ID closed and no gate
passed by this work. Owner approval holds and pending external reviewer
status unchanged. The task does not require the deferred economic or
qualification work; evidence for F3 would require independently
qualified layouts, fee policy and accounting review. No blocked
numbered steps or decision-needed items. No additional allowlist request
or devnet funds required.

## Verification

Baseline from S133 (entry `e01ca2d`); before/after counts are runtime
leaf cases, not the static standalone-declaration count. Grouped tests
use the existing suite convention.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4247 / 4108 / 139 / 0 | 4264 / 4123 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final exact command: exit 0 (Node v22.23.5). Locked install, build,
typecheck, 4264 workspace test cases, 82 system tests, offline E2E and
all 73 aggregate gates passed. The aggregate reran the system and
workspace suites successfully; secret scan, protected-region,
commit-scope, generated-register, privacy and source-policy gates all
passed. Focused red/green logs were kept outside the checkout.
The runner owns post-commit verification.
