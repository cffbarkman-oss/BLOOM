# Bark web preview

Build with `npm run build` at the repository root, then run
`BARK_FRONTIER_PROFILE=test npm run preview -w @bark/web`. The loopback
preview serves Night Orchard and a private instance of the contract dev
server. All release-one and release-two reads are synthetic. Money actions
remain blocked. The preview has no signer or transaction transport.

Until the script has run, the page shows a static header and "Loading the
workspace.", and after five seconds a hint for a load that failed. The script
and the stylesheet are sent with `no-cache` and a content tag, so a browser
asks before each reuse, and compressed when it accepts gzip. The page itself
and every read stay `no-store`.

Select a project in discovery or the marketplace to inspect scoped views.
Preview details offers synthetic read conditions. The archive, empty,
partial, stale and source-unavailable selections read the corresponding dev
server scenarios. Open `/?scenario=compliance-pending` to exercise the
contract host's restricted publication reads. Other illustrative conditions
withhold the record. Request identity, exact payload digest, scenario and
test profile are verified before display.

Run `BARK_FRONTIER_PROFILE=test npm run test:browser -w @bark/web` with the
pinned Playwright Chromium installation. The existing archived fixture
journeys retain their fixed inputs for visual and interaction regression.
The contract suite uses the preview entry point and the local IBM Equal
Access engine. Independent G9 assistive-technology and risk-comprehension
review remains open.
