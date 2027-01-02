# b69-l3-13-social-handle-index: the owner of each handle in use

The replay that `SocialService` keeps in memory has a new map named `handles`.
It leads from a handle to the principal id of the one profile that uses it now.

- A profile write and the journal replay read it to refuse a handle that another profile uses.
- A rename removes the old handle from the map, so the map keeps no history of names.

Handle and principal id are already in the kept profile of the same journal.
So there is no new subject, field or source of data. The journal replay builds the map and copies it along. It ends with the service object.
Nothing is written to disk, logged or returned to a caller. No route looks up a person by handle through it. The store group and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `social-domain` | `packages/community/src/social.ts` | `fceb44fb29e0e7bb-790b261371582d07-fd384e3d1fb31cc7-ac259d8dcb0a97d6` |
