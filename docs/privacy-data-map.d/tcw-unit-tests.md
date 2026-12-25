# tcw-unit-tests: memoised export parsing and one more recon test tool

`scripts/package-sections.mjs` still only reads package entrypoint sources from the checkout to
list their exported names. The change keeps a process-local, in-memory map from package folder,
file name and exact source text to the parsed export list, so an unchanged file is parsed once per
process. Nothing is written to disk, no subject data is read and the map ends with the process, so
the source stays `nonstore`.

`scripts/check-frontier-boundary.mjs` gains one entry in its list of recon test tools
(`scripts/seed.mjs`, importable only by the `packages/harness` tests). It still only reads source
files to check imports and writes nothing, so it stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/package-sections.mjs` | `7769066c4ce026aa-08d66cd6faaf076b-0fdb0b164c049df1-9ba580a52cbfaac7` |
| `nonstore` | `scripts/check-frontier-boundary.mjs` | `490459e7fafe27cf-2f874a9d0cee11ad-bdf84c8c0abe7a51-265dc2917caa21f3` |
