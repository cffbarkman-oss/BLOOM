# Original identity, motion and device quality

Bark combines a professional, dense terminal with original artistic world-building. Governing palette direction: dark charcoal/near-black, optional deep-navy surfaces, green signature accents; exact colors are provisional until rendered approval. Danger/uncertainty/status colors must remain semantically distinct from the brand. Labels use text/icon/shape as well as color. “Unknown” must never visually resemble “safe.”

## Design system deliverables

Create tokens for semantic colors, surfaces, borders, focus, spacing, density, type, radii, elevation and motion; expose desktop compact/balanced and mobile comfortable modes without divergent semantics. Use a highly legible licensed/open-source UI typeface, tabular numerals and a restrained expressive display face. Compare actual small text, ambiguous glyphs, price changes, foreign scripts and charts before choosing a font. No claim that a color or font makes traders profit or that compulsive engagement is a success metric.

Component inventory derives from all 42 screens: navigation, command palette, virtualized table, evidence card, chart workspace, trade ticket, mode badge, fee breakdown, permissions summary, room/feed/post, profile/achievement, competition standings, order state/recovery, subscription/eligibility and support. Every component includes accessible focus, keyboard, screen-reader semantics, small/large numbers, localization, empty/stale/conflict/offline/error states and device rules.

Original art package: a recognizable Bark world/mascot family, three initial narrative environments, modular visual motifs, evidence/status icons, achievement progression variants, editorial roadmap scenes and trade-share frames. Develop three materially different art directions, select one through owner review, then produce reusable vector/raster source assets, attribution/license ledger and adaptation rules. This is a production plan, not a claim final artwork was made. Do not copy NFT characters or branded protected scenes.

Research references: [DeGods](https://degods.com/) for editorial/community/art structure, [Doodles](https://www.doodles.app/) for a coherent art universe, [Berachain](https://www.berachain.com/) for product-world storytelling, [Okay Bears' current site](https://weareokay.com/) for brand consistency. Public text/navigation was reviewed; animation/frame timing was not measured. The y00ts public page yielded only a connection surface. “Mangrove” is ambiguous; obtain the exact reference before attributing a style to it. These are inspiration inputs, not prescribed appearances.

## Motion selection

| Technology | Strength / cost | Risk / compatibility | Selection |
|---|---|---|---|
| CSS / native platform motion | No extra runtime; simple transitions, focus and feedback | Complex orchestration limited; test reduced motion | Default for simple transitions |
| Motion | MIT core; React layout/gesture presence and reduced-motion support | Runtime/bundle cost; browser React library is not automatically a native mobile implementation | Primary web interaction library, loaded only where needed |
| GSAP | Official repo advertises free commercial toolset; strong timelines/scroll/SVG | Custom license, not assumed MIT; exact license page was unavailable in this review; browser-focused | Optional marketing/roadmap only after license and performance review |
| Rive | Interactive state-machine art; MIT runtime repository; web/native rendering options | Editor/export product pricing separate from runtime; GPU/asset complexity; quote required for selected authoring workflow | Qualify for mascot/achievement artwork if it materially beats simple SVG |
| Lottie | MIT lottie-web renderer; efficient delivery for selected pre-authored vector animation | Designer/export complexity; unsupported effects and oversized JSON; native renderer separately qualified | Alternative to Rive for linear animations, not both by default |
| Three.js / WebGL / WebGPU | MIT Three.js; expressive 3D scenes | Battery, GPU compatibility, large assets and fallback complexity | Later optional art surfaces only; no always-on terminal 3D |

Sources: [Motion accessibility](https://motion.dev/docs/react-accessibility), [GSAP repository](https://github.com/greensock/gsap), [Rive pricing](https://rive.app/pricing), [Rive runtime license](https://github.com/rive-app/rive-runtime/blob/main/LICENSE), [Lottie license](https://github.com/airbnb/lottie-web/blob/master/LICENSE.md), [Three.js license](https://github.com/mrdoob/three.js/blob/dev/LICENSE). Prices/licenses must be pinned at adoption; no authoring tool was purchased.

## Provisional engineering budgets

Interaction acknowledgement p95 ≤100 ms on the agreed device set; core manipulation targets 60 fps, with frame-time measurements rather than averages; no decorative long task >50 ms in a trading interaction trace. Initial route JavaScript budget ≤250 KB gzip excluding separately lazy-loaded chart/media modules, with exceptions justified by measured usability. These are proposed engineering budgets, not current results or reductions to inherited stronger acceptance criteria.

Chart streaming and execution feedback take priority over art. Pause offscreen animation, coalesce visual ticks while preserving financial events, lazy-load expensive scenes and respect reduced-motion/data-saving preferences. Reduced motion replaces large movement with direct state changes; it must not remove confirmations or warnings. No confetti for higher turnover, near misses or losses. Sound/haptics are optional and never convey a unique critical signal.

## Approval and review sequence

1. Reference board with exact authorized sources and observed versus inferred behavior.
2. Three original directions across token terminal, B profile/feed and expressive roadmap; desktop and mobile frames.
3. Owner chooses identity; independent visual reviewer checks hierarchy, originality, density and accessibility.
4. Build component states in Storybook after implementation authorization; screenshot checks on actual fonts/locales/viewport sizes.
5. Motion review with reduced-motion alternatives and measured frame/input latency under live-like updates.
6. Usability tasks on representative phones/laptops, screen readers and keyboard; fix material friction before release.

Compare on task completion, error prevention, evidence comprehension, readability, responsiveness and coherence. Avoid a solely aesthetic pass/fail. A code review is not a visual review, and a screenshot alone cannot validate motion or trading efficiency.
