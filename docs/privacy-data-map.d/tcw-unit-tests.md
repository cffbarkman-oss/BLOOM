# tcw-unit-tests: memoised export parsing in the package-sections renderer

`scripts/package-sections.mjs` still only reads package entrypoint sources from the checkout to
list their exported names. The change keeps a process-local, in-memory map from package folder,
file name and exact source text to the parsed export list, so an unchanged file is parsed once per
process. Nothing is written to disk, no subject data is read and the map ends with the process, so
the source stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/package-sections.mjs` | `7769066c4ce026aa-08d66cd6faaf076b-0fdb0b164c049df1-9ba580a52cbfaac7` |
