# @bark/i18n

## Purpose

Zero external runtime dependencies for server-localized text. English is the
default; Swedish is an explicitly unreviewed machine draft. No translation
service, network, persistent preference store or delivery provider is started.

## Public API

- `translate(id, parameters?, locale?)`: render a catalogue message. Use
  literal IDs at call sites. Missing IDs and invalid parameters throw.
- `negotiateLocale(preference?, acceptLanguage?)`: supported language preference
  first (including regional tags), then weighted HTTP languages, then English.
  Invalid and unsupported ranges are ignored; quality zero excludes a range.
  An unsupported-only header falls back to English.
- `currentLocale()` / `withLocale(locale, callback)`: request-scoped context
  across async work. Explicit recipient locale overrides ambient context for
  fan-out; no identity is inferred from language headers.
- `formatNumber(number | bigint, locale?)`: Intl grouping and decimal formatting.
- `formatAmount(baseUnits, decimals, unit, locale?)`: exact fixed-scale display
  with explicit denomination; never converts the amount to a floating point
  number, rounds or infers a unit. Unknown precision or units must remain unknown.
- `renderMessage(template, parameters, locale?)`: the documented ICU-lite
  subset: `{name}`, `{count, number}` and
  `{count, plural, one {# item} other {# items}}` (also exact integer selectors).
  Nested plural branches use their own count for `#`. This is not full ICU:
  no select, offset, date styles or apostrophe escapes. Names, formatter kinds
  and plural branch placeholders must match across catalogues. Parameters remain opaque
  text; escaping for HTML or other sinks remains the caller's responsibility.

## Stability

The two catalogues in `locales/` are shipped with this package; the built
module imports their JSON copies. English wording is a compatibility concern.
Message IDs identify display text only, not machine error codes, statuses,
units, evidence or policy. Swedish strings all inherit the catalogue's
`"machine-draft": true` marker; they need human editorial review.

## Frontier markers

No new authority or money behavior. Existing owner-decision and delivery
gates are unchanged. The formatter is display-only; it is not an accounting,
fee, valuation or settlement implementation.

## Tests

`npm run build && node --test packages/i18n/dist/test/*.test.js` checks negotiation,
async context isolation, rendering, strict inputs, amount precision and catalogue
validation. `node scripts/i18n-check.mjs --check` compares literal runtime call
sites to both catalogues, with deterministic gate selftests in the aggregate check.
