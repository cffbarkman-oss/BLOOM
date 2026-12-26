# 10wh-web-load: keep a compressed copy of the preview's script and stylesheet

`preview.ts` builds one fixed map when it starts: the bytes of `ui.js` and `style.css`, a gzip copy of
each, and a content tag for each copy. These are the same build files for every visitor. The map never
changes after start and holds nothing from a request, a read or an account. A browser may keep these two
files, only under an address that holds their content digest, so a kept file cannot pass for another
build. A browser asks again on a normal visit but not on Back. The page and every read stay `no-store`.
So the group stays `nonstore`, with no field and no retention key.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `apps/web/src/preview.ts` | `828f6888e924216f-82b737959d49eafc-da25aafad3a35988-eebab06698536ea4` |
