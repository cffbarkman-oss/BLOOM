# w16-09-i18n-locale-fallback-formatter-cache: parsed message templates

`message.ts` now keeps up to 512 parsed message templates in memory, so a repeated
message is not parsed again. Only templates of at most 512 characters are kept. The
least recently used one is dropped first, and all are gone when the process ends.

The key is the template text, and the value is its parsed form with the parameter names
and kinds. Parameter values and rendered text are never kept. Templates are static
message contracts from the two shipped catalogues, not user data. So the source stays
`nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/i18n/src/message.ts` | `ed56ff5e4389d115-0f0fbe6b84d49881-f81315a8ddf13c33-07a9a6aed64eda76` |
