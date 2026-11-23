# Believe's stack, from one archived coin page

**Confidence:** OBSERVED (the record and its fields) / INFERRED (the stack).

## Evidence

The Wayback Machine kept a coin page for `12139vni...BLV`, snapshotted **2025-10-01**. The page is a Next.js
React Server Component payload, and it embeds the coin record itself - the first time the product's data model
has been readable rather than guessed at.

## The record

| Field | Observed value | What it means |
| --- | --- | --- |
| ticker / name | THEDEV / "The Dev's comeback" | launch metadata, tweet-derived |
| status | **IN_PRESALE** | the product had a presale state, not just a bonding curve |
| verificationStatus | UNVERIFIED | a badge, product-side |
| tokenCategory | BELIEF | category tag, not a chain fact |
| vanityId | VycY0cF4 | identifier behind the mint suffix convention (BLV) |
| blockCreatorFees | false | **the creator can block their own fee share** |
| flags.coinHealth | TBD | a product health label, not an on-chain signal |
| flags.source | IOS | the launch came from the mobile app |
| version | 4 | the record schema has changed at least four times |
| totalSupply | 1,000,000,000 | fixed supply |
| dateCreated -> dateMinted | 4 seconds | presale creation and mint are distinct steps |

## A second record, and a schema that moved

A later capture of the YAPPER coin page (snapshot 2025-10-12) carries a **version 1** record, and the
differences matter:

| Field | v4 record (2025-10-01) | v1 record (2025-05-14) |
| --- | --- | --- |
| status | IN_PRESALE | **LAUNCHED** |
| tokenCategory | BELIEF | **PROJECT** |
| version | 4 | **1** |
| flags | {coinHealth: TBD, source: IOS} | **null** |
| vanityId | VycY0cF4 | **yapper** (a word, not an id) |
| totalSupply | 1,000,000,000 | **989,458,242.61** (fractional) |
| marketSummary | null | **{marketCap 705,398, volume 33,592, holders 4,415, liquidity 98,157, price 0.000713, change -6.2%}** |

So the record is not one shape: the category varies, flags are optional, the vanity id can be a chosen slug,
supply can be fractional, and market numbers appear on records that carry them. Two consequences for Bark:

- `parseBelieveCoinRecord` now models `marketSummary` and stores supply as a **number**, because a bigint field
  silently turned the fractional supply into null. The v1 record is a test case.
- The market numbers are **backend-computed**: the client has no RPC, and this record carries market cap,
  volume, holders, liquidity, price and 24h change as plain fields.

Evidence: docs/evidence/believe-record-v1.json (the record, with media and profile URLs removed).

### Version tracks creation time, not capture time

One coin page per snapshot month was fetched (paced, five payloads, one capture that served a shell):

| Minted | Version | Category | Status | Flags |
| --- | --- | --- | --- | --- |
| 2025-05-13 | none | none | IN_PRESALE | null |
| 2025-05-14 | **1** | PROJECT | LAUNCHED | null |
| 2025-05-27 | **1** | none | LAUNCHED | null |
| 2025-06-25 | **4** | OTHER | IN_PRESALE | present |
| 2025-07-21 | **4** | OTHER | IN_PRESALE | present |
| 2025-10-01 | **4** | BELIEF | IN_PRESALE | present |

The May-created tokens carry v1 (or no version at all); June and July carry v4. A page captured in August
still shows v1 for a token **minted in May**, so the version is a property of **when the token was created**,
not of when it was viewed. The category vocabulary also widened over the same period - absent, then PROJECT
and OTHER, then BELIEF - and the flags block appears on the later records only.

That is an inference from six records, not a release history: it says the schema changed during mid-2025 and
that a parser must treat version, category and flags as optional. Evidence:
docs/evidence/believe-record-versions.json.

### The evidence is tested, not just committed

Four tests under packages/integration/test/evidence.test.ts guard the files these docs cite: every evidence
file parses; the 954-mint catalogue holds **unique, 32-byte base58 addresses** with 14-digit snapshots; the v1
record keeps the version, status and fractional supply the doc quotes; and the platform-token evidence still
holds thirty six-field candles. A doc that cites a file the test does not read is a claim with no check.

## The stack

- **Next.js with React Server Components.** The payload is a series of `self.__next_f` pushes; the page is
  rendered on the server and streamed.
- **Supabase.** The image URL in the payload points at a Supabase storage bucket, which is how profile images
  and media are served.
- **Turnkey.** Earlier bundle work found the Turnkey auth host, including `sign_transaction` and OAuth
  endpoints, so signing is delegated to Turnkey's enclave rather than a browser key.
- **No Solana RPC in the client.** Across 23 retrieved chunks there is no RPC host, which fits a Supabase
  backend that indexes chain state itself.

That is a data-pipeline answer: **the frontend never talks to Solana**; it talks to Believe's own backend,
which talks to Supabase, while Turnkey holds the signing keys.

## Bark's version

`packages/tokenpage/src/believe-record.ts` reconstructs the record as a clean-room type with a parser that
**refuses a record without a mint** and turns missing optional fields into null rather than invented values
(`parseBelieveCoinRecord`). Three tests cover the observed record, the refusal, and the missing-field case.

`believeBadges(record)` is the display counterpart: it turns the record into badges, and **every badge names
the field it came from**, so a reader can tell a product label from a chain fact. Three tests cover the observed
record, creator-fee blocking plus verification, and a sparse record that must produce no badges at all.

The demo can show it too: `bark-recon demo --believe record.json` adds a card with the coin's product
badges and the same caveat, and a missing record exits 2. Two CLI cases cover it, and a tokenpage test asserts
the card appears only when a record is supplied.

The renderer is wired into the CLI: `bark-recon believe record.json [--out page.html] [--json]` renders
the page, writes it, or prints the parsed record. Three CLI cases cover the page content, the JSON keys and a
missing record exiting 2, and the command reference is generated from the usage block like every other command.

`renderBelievePage(record)` is the page itself: plain HTML, no external assets or scripts, the record's
fields and badges, and a caveat in the body that status, verification, health and fee flags are **product
labels, not chain facts**. Record text is escaped, an empty name falls back to the ticker and then the mint, and
three tests cover the page, the escaping and the fallback.

No API subdomain was archived either: `api.believe.app`, `app.believe.app` and `launch.believe.app` returned no
captures (one query got a 503), so the backend that owns the presale step was never publicly reachable.

The features the record implies, and what Bark does with them:

| Believe feature | Bark equivalent |
| --- | --- |
| presale state before mint | a `status` field on the token model; Bark does not run a presale |
| verification badge | a declared, inspectable flag, not a trust score |
| block creator fees | a per-token boolean any UI can display |
| coin health (TBD) | Bark's detector output instead of a product label |
| vanity suffix / vanityId | recorded as metadata; never used as proof of a launchpad |

## Limits

One record, one snapshot, schema version 4. The field names are what the product emitted that day, and the
record's semantics (for example what makes a coin GOOD) are not in the page. The parser therefore stores
values and refuses to interpret them - which is the honest split between what was observed and what would be
a guess.
