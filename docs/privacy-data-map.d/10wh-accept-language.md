# 10wh-accept-language: bounded language lookups for one header

`negotiateLocale` now keeps the language tags of the header in a list while one call
runs, sorts them, and splits a tag into a few short-lived sets to check it. All of it
is dropped when the call returns. The header is still never stored, logged or treated
as an identity, so the source stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/i18n/src/locale.ts` | `2ab3f70820afd56f-4f7f46b5dd6b3b03-c21ee9fb1af3860a-fa742a5038025b57` |
