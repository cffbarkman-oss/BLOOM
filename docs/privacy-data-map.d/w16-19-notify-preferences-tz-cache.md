# w16-19-notify-preferences-tz-cache: keep built time zone formatters

`civilFormatter` in `preferences.ts` now keeps up to 512 built `Intl.DateTimeFormat` objects in a private Map.
The cache holds time zone names only, no user identifiers: each key is a zone name that `Intl` accepted, and
each value is only the formatter built for that name. A refused name is never kept. Nothing records which user or preference
asked for a zone. The least recently used entry is dropped at the cap, and the whole Map is in memory only and
goes with the process. No subject, stored field or file is added, so the group, its fields and its retention key
do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/preferences.ts` | `6dd32293b84adebf-28592ad8c1ad4c46-8cec0e30236bc342-e830c5f5fec7c48e` |
