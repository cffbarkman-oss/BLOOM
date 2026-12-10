# Onboarding and help-centre content (S122)

Synthetic offline backend and English draft import support only. The content model
holds articles and onboarding checklists in the same versioned workflow.
Nothing here enables a UI, customer-facing publishing service or any
additional product capability. No repository help drafts are supplied; their
addition requires a separately scoped Sol prompt. Imported synthetic drafts
are not reviewed copy and must not be deployed as published material.

## Content and locale

Each item is scoped by a stable slug and explicit canonical locale. A translated
article is a separate revision stream with its own author and review state.
No implicit fallback to another locale or unpublished translation is allowed.
Locale tags use the canonical language, optional script and optional region
subset of BCP 47; case aliases and extensions are rejected. Slugs have a
maximum length of 80, titles 512 and bodies 4096 characters.
An article or checklist has a title and Markdown body. Supported body syntax is
deliberately restricted to text, headings, lists (including checkbox lists),
emphasis and inline code. Raw HTML, links/images and untrusted active markup
are not supported. This is an authoring restriction, not an HTML renderer or
a claim of browser rendering qualification. A future renderer must disable HTML and autolinks, render
titles as text, and undergo separate review.
Onboarding checklists describe steps; checking off a task does not create a
customer profile or progress-tracking record.

The in-process store bounds its capacity to 256 locale/slug identities
(including tombstones) and 64 immutable revisions per identity; exhaustion
refuses writes rather than discarding history. There is no durable store.

Each mutation supplies an expected revision where applicable. Accepted
submission and publication create their own sequential revisions. A new
edit withdraws the existing public copy pending fresh review; the former
copy remains in restricted revision history. Authenticated
author and reviewer identities are bound by a trusted host, never accepted
from Markdown or request fields. Review is per version and locale; drafts
and review candidates are never public. A reviewer must differ from the
author. Publication passes the wave4-102 compatibility/compliance boundary:
the Q05 owner/counsel policy is unanswered, and all non-test store and HTTP
operations remain fail-closed even with synthetic grants. Deletion withdraws
public visibility and reserves the slug/locale identity against reuse; it is not approval to erase
audit history.

## Synthetic HTTP host contract

The host configures the server option `helpContent` with an explicit
`synthetic: true` marker, a `HelpContentStore` backend, and a trusted
`bind(credentialId)` callback. The callback resolves a validated read
credential to an author, reviewer or reader role. A bare credential
does not grant editorial authority. The server checks current binding and
request scope before accessing content; all responses are no-store. The
binding is checked again after body ingestion. Route budgets are shared
across credential rotations for the same bound principal.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/help-content?locale=en` | Published content list |
| GET | `/v1/help-content/search?locale=en&q=discovery` | Published content search |
| GET | `/v1/help-content/:slug?locale=en` | Published item |
| GET | `/v1/help-content/editor?locale=en` | Editorial list according to role |
| GET | `/v1/help-content/editor/:slug?locale=en` | Role-scoped revision history |
| POST | `/v1/help-content/create` | Author creates a draft |
| POST | `/v1/help-content/:slug/update` | Author edits with expected version |
| POST | `/v1/help-content/:slug/review` | Author submits a revision to review |
| POST | `/v1/help-content/:slug/publish` | Separate reviewer publishes the submitted revision |
| POST | `/v1/help-content/:slug/delete` | Author withdraws content with expected version |

Creation takes the closed fields `slug`, `locale`, `kind` (article or
checklist), `title` and `body`. Updates take `locale`, `expectedVersion`,
`title` and `body`; the three other transitions take
`locale` and `expectedVersion`. Responses identify synthetic content and its
version and status; only editorial views can expose the bound author and
reviewer identifiers. Authors see their own editorial records; reviewers
see all editorial records. Direct store and search objects are for trusted
hosts only, not public DTOs. The actual schemas and scope requirements are in
[OpenAPI](openapi.json).

## Search

A dedicated help search composition reuses the prompt-64
[SearchIndex](search.md) normalization, matching and deterministic ordering.
The index is rebuilt for each request from the currently published
locale-scoped revisions. It uses the internal text-only matching path,
not identity or address matching. Its text comes from the published
revision, not from the seed directory or an editorial history. Locale and current publication
visibility are applied before results, counts and suggestions. Withdrawal
removes a result; a stale or missing publication must not grant search access.
No content result can become project identity evidence; the dedicated index
does not add help entries to the cross-entity discovery catalogue.
Recency and project origin remain unknown, so neither affects ranking. Search returns matching help items, not pseudo-posts.

## Importing the draft material

The six planned English drafts (discovery, token pages, alerts, paper
trading, privacy export and the getting started checklist) are **not included**.
The requested repository content paths are outside this prompt's allowed
areas. A separately scoped Sol prompt must add the actual drafts. The offline
loader has no bundled content and the server does not depend on those paths.

For a future host-supplied draft directory, the loader expects the fixed,
sorted manifest of canonical names: `alerts.md`, `discovery.md`,
`getting-started.md`, `paper-trading.md`, `privacy-export.md` and
`token-pages.md`. All six must have `synthetic: true`, `locale: en`,
`version: 1`, `status: draft`, and `reviewerId: null` in their exact-format
metadata, plus a visible draft notice and counsel placeholder. The lexical
exclusions check draft wording only; they are not a legal classification
system.

An authorized offline test host can call `readEnglishHelpSeeds(directory)`
with an explicit local directory file URL. The loader validates the complete
manifest before returning records and rejects missing files, inconsistent or
additional metadata, invalid UTF-8 and unsafe Markdown. It never accepts
request-supplied paths, publishes drafts, or seeds a running server
automatically. Imported records can be passed to `HelpContentStore.create`
by a bound synthetic author; this creates initial draft revisions, not an
idempotent production migration or a publication process. Tests use temporary
synthetic placeholders only, not replacement help articles.

## Evidence and limits

Offline community tests validate temporary synthetic manifest inputs,
reject missing inputs, invalid draft metadata, unsafe markup and forbidden
draft wording, and import initial revisions. They do not validate the
absent English draft articles. Backend and HTTP tests exercise version, locale, role,
publication and search boundaries independently. None of these synthetic
results qualifies a real audience or approved copy.

Author and reviewer identifiers, draft text and revision records fall under
the review-required retention category in the [privacy data map](privacy-data-map.md).
The current model does not provide approved retention or real-data processing.

The production role assignment and independent review process, counsel-
approved publication scope and data handling, durable persistence, backup and
recovery, accessibility and localized copy review are still unresolved.
A production identity, reviewed copy and an approved policy matrix cannot be
inferred from a fixture's author, reviewer or status.
