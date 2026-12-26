# 10wh-web-load: keep a compressed copy of the preview's script and stylesheet

`preview.ts` builds one fixed map when it starts: the bytes of `ui.js` and `style.css`, a gzip copy of
each, and a content tag for each copy. These are the same build files for every visitor. The map never
changes after start and holds nothing from a request, a read or an account. A browser may now keep these
two files, and asks before each reuse. The page and every read stay `no-store`. So the group stays
`nonstore`, with no field and no retention key.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `apps/web/src/preview.ts` | `2abd92ac59dca8c1-a4bbbd1835fd0229-1f076fe996576063-90faf031dc9bb094` |
