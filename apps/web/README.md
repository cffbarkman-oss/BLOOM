# Bark web preview

Build with `npm run build` at the repository root, then run
`BARK_FRONTIER_PROFILE=test npm run preview -w @bark/web`. The loopback
preview serves Night Orchard and a private instance of the contract dev
server. All release-one and release-two reads are synthetic. Money actions
remain blocked. The preview has no signer or transaction transport.

Until the script has run, the page shows a static header and "Loading the
workspace.", and after 15 seconds a hint to reload. The server writes a content
digest into the script and stylesheet addresses. A browser may keep a file
under that name only, so a new build always has new names, also on Back. Both
files are compressed when the browser accepts gzip. The page itself and every
read stay `no-store`. Another host of `index.html` must name the files the same
way before it lets a browser keep them.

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
