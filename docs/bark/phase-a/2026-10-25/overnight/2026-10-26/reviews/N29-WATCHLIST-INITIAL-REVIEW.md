# N29 watchlist assembly — initial review

Exact candidate `9e14216fb8ba53b08398dfd6ec6bd2c73dbf520f`. No source/navigation/cleanup defect found. One P3 receipt-path defect remains: `assembly-watchlist/BROWSER-RESULTS.json` points `nodeCheckReceipt` at `assembly-watchlist/NODE-RESULTS.txt`, absent from this Git tree. `VERIFICATION.json` reports17 but is not the named transcript. Preserve the missing-path finding while supplying the actual receipt or an accurate reference in a separate correction.

Actual disposable checks:17 launcher/index Node tests, default source checker with12 entrypoint pins and full CURRENT→N27 historical chain, seven browser groups with all12 links across13 origins, all4captures visually inspected. No green pixels are reported by the finite index-capture check. The added default chooses the watchlist manifest; the other two names remain explicit references.

Independent script `n29-watchlist-independent.mjs` adds eight manifest/chain corruption controls and a real13-origin CLI launch followed by SIGTERM. All listeners close and primed creator watchlist/order log+manifest bytes remain unchanged. Script SHA-256 `a9f4f67cda49358440941d1bcf8198bbe00179666b30103489142fd4791f3e65`; result `8368c3471b53c4d3ab9e7a9e449d5f629fde1f683a9c3214482b1bf7443e9b51`.

No launcher, product server or index UI behavior changes in this commit. New interface server bytes equal the separately accepted N38 runtime. This review covers explicit server-entrypoint binding and local navigation/cleanup only, not all transitive runtime bytes, component semantics, health monitoring, production or release. Pending P3 is artifact provenance only.
