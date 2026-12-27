# cw-fence-sites-reach: reachability filter for recon-fence-sites

`scripts/recon-fence-sites.mjs` adds transient in-memory `importers` maps, a `reached` set, and a
TypeScript module-resolution cache during a single static inventory scan. Nothing is written to disk,
persisted, or logged, so the script retains its `nonstore` classification.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/recon-fence-sites.mjs` | `e0feba0e8a41a7eb-ec31d11c1890684d-8e2fbdf7c3a78f23-6f3203c4cfc091c6` |
