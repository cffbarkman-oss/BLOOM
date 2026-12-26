# 10wh-accept-language: bounded language lookups for one header

`negotiateLocale` now keeps the English and Swedish tags of the header in a list while
one call runs. The list is dropped when the call returns. A fixed table of four
language codes is the only thing kept, and it holds no user data. The header is still
never stored, logged or treated as an identity, so the source stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/i18n/src/locale.ts` | `36768fd06f7e086f-1f2de923fd5265ea-7ebd949d01b088a1-3af144889dce975e` |
