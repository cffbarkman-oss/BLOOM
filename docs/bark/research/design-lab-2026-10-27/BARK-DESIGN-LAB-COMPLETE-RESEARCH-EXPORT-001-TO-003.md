# BARK RESEARCH HANDOFF REPORT

- **Research ID:** `BDL-2026-10-26-001`
- **Date:** 2026-10-26 (Europe/Stockholm, UTC+1)
- **Author / Owner:** Bark - Design Lab (Product, UX & Creative Intelligence)
- **Target Reviewers:** Bark – PROMPTS (Product Plan Review), Codex (Downstream Reference), Bark — Research & Engineering Intelligence (Technical/Repo Cross-Check)
- **Status:** Research Proposal Only (Not an approved product requirement; no repository modifications authorized)

---

## 1. Exact Scope

Identify and evaluate five exceptional web application experiences across industries that combine:
1. **Premium custom illustrations** and imaginative character/world-building art direction.
2. **Sophisticated animation** and microinteractions.
3. **Highly usable, high-frequency functional interfaces** (trading, financial execution, keyboard navigation, and real-time feeds).

For each discovery, document what makes it exceptional, how Bark can improve upon it within Bark's approved design direction (dark trading interfaces, green accents, DeGods/y00ts/Doodles-inspired original artwork, intelligent humor), reusable open-source/commercial implementations, licensing, technical resource requirements, and tradeoffs.

---

## 2. Executive Recommendation

Bark should adopt a **Two-Zone Visual Density Architecture** paired with a **Four-Format Creative Tech Pipeline** so expressive world-building never degrades sub-millisecond trading execution:

1. **Zone A — Expressive World-Building & Intelligence Surfaces:** Apply DeGods/y00ts/Doodles-caliber custom artwork, deadpan humor, and interactive character rigs to the **Bark AI Assistant**, onboarding/tier unlocks, empty/loading states, PnL share cards, trader profiles, and the interactive roadmap.
2. **Zone B — High-Velocity Execution Surfaces:** Keep the candlestick chart, orderbook, depth chart, and order ticket ultra-disciplined with deep matte-dark surfaces, semantic green differentiation (`--bark-green-brand` vs. `--bark-green-bullish`), sub-200ms physics springs, Canvas 2D chart primitives, and a `⌘K` + single-keystroke hotkey spine (`X`, `S`, `W`, `1–9`), backed by a one-key **Focus/Scalp Mode** kill-switch that pauses all ambient motion during volatile market windows.

---

## 3. Verified Findings vs. Hypotheses

### A. Verified Findings (Primary-Source Backed)

#### 1. Duolingo — Modular Character State Machines & AI Latency Masking
- **What Makes It Exceptional:** Duolingo replaces heavy pre-rendered video/JSON loops with modular **Rive State Machines** using nested artboards (head, eyes, brows, mouth/visemes, body). In their Lily AI Video Call feature, 8 head animations × 8 body animations dynamically blend in real time to create 64+ idle/neutral variations inside a single `.riv` asset **under 1 MB** (up to 15× smaller than comparable Lottie JSONs). Deadpan character reactions ("pondering", skeptical eyebrow raises) mask AI LLM/voice network latency as intentional character personality, while state machine transitions remain 100% interruptible on keystroke (`Enter`) so power users are never animation-locked.
- **Screenshot Reference:** `/workspace/duolingo.png`

#### 2. Cash App — Dark + Green Visual System & Three-Behavior Motion Taxonomy
- **What Makes It Exceptional:** Cash App's Evergreen Design System (built with BUCK) pairs high-contrast dark surfaces and electric green accents with surreal, tactile spatial illustrations. Block's official motion guidelines govern every UI transition through three functional behaviors:
  - **Explore** (*entering, scaling, opening*): ramped, punchy spatial orientation.
  - **Experience** (*shuffle, swipe, scroll*): spring-physics gestures that respond to user velocity.
  - **Exchange** (*rotation, flip, passing*): unmistakable state-change confirmation when value moves or orders execute.
- **Screenshot Reference:** `/workspace/cashapp.png`

#### 3. Wealthsimple (Trade Plus) — Editorial Storytelling Outside, Single-Screen Canvas Execution Inside
- **What Makes It Exceptional:** Wealthsimple uses bespoke 2D/3D editorial metaphors (vaults, coins, dials) to demystify complex financial mechanics during onboarding and tier progression, rendered via an HTML5 `<canvas>` sprite-sheet engine with a **Two-State Loop ("Main Pass + Breathing Rest State")** so illustrations stay alive without continuous video decoding. Inside **Trade Plus** (their active desktop trading terminal), decorative illustration steps back in favor of a single-screen dark workspace featuring **direct on-chart trade execution**, co-located watchlists/positions, and keyboard hotkeys.
- **Screenshot Reference:** `/workspace/wealthsimple.png`

#### 4. Rainbow (`rainbow.me` & RainbowKit) — Collectible Web3 Aesthetic Meets `⌘K` Pro Ergonomics
- **What Makes It Exceptional:** Rainbow blends playful Web3 character/avatar aesthetics, dynamic token color extraction, and spring microinteractions with a pro-trader keyboard engine supporting crypto swaps, Hyperliquid perps (up to 50×), and prediction markets. Its `⌘K` / `Ctrl+K` command palette and single-key chords (`X` Swap, `S` Send, `W` Wallet switcher + `/` search, `1–9` wallet index, `F` Flip pair, `M` Max, `G` Gas) allow complete wallet and trade staging without touching the mouse, plus an **Impersonation Mode** to watch any external wallet.
- **Screenshot Reference:** `/workspace/rainbow.png`

#### 5. Discord (with Superlist WebGL Pipeline Insights) — 60 FPS Expressive Media in a Dark Real-Time Workspace
- **What Makes It Exceptional:** Discord embeds beloved character lore (Wumpus), witty copy, 30+ hover-triggered micro-animated core icons, and ~40 randomized Lottie trajectory variations for reactions inside a dark UI handling heavy real-time streams. In March 2025, Discord's Media Infrastructure team documented migrating from GIF to **Animated WebP and AVIF** via their open-source `lilliput` pipeline—cutting median file sizes by **29.39%** (and **42.54% at p95**, e.g., 302 KB GIF → 43 KB WebP), unlocking true 8-bit alpha transparency on dark surfaces, and achieving simultaneous **60 FPS playback** with instant frame-0 freezing under `Reduced Motion`. Complementing this for 3D marketing/roadmaps, Superlist's WebGL case study (with Unseen Studio) proves that **Matcap shaders + skeletal rigging + Cesium Draco compression** reduce 3D glTF weights by >50% while maintaining 60 FPS scroll-bound interactivity.
- **Screenshot Reference:** `/workspace/discord.png`

---

### B. Hypotheses for Bark (Requiring Prototyping / Validation)

1. **Hypothesis H1 (AI Latency Perception):** Replacing standard skeleton spinners in the Bark AI Intelligence panel with a Rive-driven Bark character rig (displaying context-aware poses like "scanning on-chain whale flows" or "skeptical eyebrow raise on high-rug-risk token metrics") will reduce perceived AI response latency and increase user trust/engagement without slowing down experienced traders.
2. **Hypothesis H2 (Whale Spectator Visor):** Adapting Rainbow's wallet impersonation workflow into a `W`-hotkey **"Whale Stalker / Spectator Mode"** framed by a distinct custom-illustrated HUD border will prevent users from confusing a watched whale wallet's positions with their own live margin account.
3. **Hypothesis H3 (On-Chart Canvas Primitives):** Drawing Bark AI signals, whale entry markers, and interactive TP/SL drag handles directly inside the `lightweight-charts` Canvas 2D render pass (`ISeriesPrimitive`) rather than as React DOM overlays will maintain 60 FPS pan/zoom performance even with 50+ active price alerts and live WebSocket orderbook ticks.

---

## 4. Primary-Source Links

- **Duolingo Product & Engineering:**
  - [Duolingo Web Application](https://www.duolingo.com)
  - [Rive Case Study: Duolingo's AI-Powered Video Call Brings Lily to Life](https://rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life)
  - [Duolingo Engineering Blog: World Character Visemes](https://blog.duolingo.com/world-character-visemes/)
  - [Rive Case Study: Creative Technologists at Duolingo](https://rive.app/blog/creative-technologists-duolingo-s-solution-to-the-designer-to-developer-handoff)
- **Cash App Design & Motion System:**
  - [Cash App Web Application](https://cash.app)
  - [Block Design: Cash App Motion Guidelines](https://design.block.xyz/cash-app/guidelines/motion)
  - [BUCK Case Study: Cash App Visual Identity & Spatial Illustration](https://buck.co/work/cash-app-visual-identity)
- **Wealthsimple Product & Engineering:**
  - [Wealthsimple Main Application](https://www.wealthsimple.com)
  - [Wealthsimple Trade Plus Active Trading Terminal](https://www.wealthsimple.com/en-ca/trade/active-trading)
  - [Varvet Engineering Case Study: Wealthsimple Two-State Canvas Animation Engine](https://varvet.com/work/wealthsimple)
  - [Joonas Virtanen Case Study: Rebranding Wealthsimple for a New Era](https://joonasvirtanen.com/project/rebranding-wealthsimple-for-a-new-era)
- **Rainbow Product & Keyboard Ergonomics:**
  - [Rainbow Web Application](https://rainbow.me)
  - [RainbowKit Open-Source Wallet UI Library](https://www.rainbowkit.com)
  - [Rainbow Shortcuts Cheatsheet Documentation](https://rainbow.me/support/extension/shortcuts-cheatsheet)
  - [Rainbow Command Palette (`⌘K` / `Ctrl+K`) Documentation](https://rainbow.me/support/extension/cmd-k-and-ctrl-k)
- **Discord & Superlist Engineering / Motion Systems:**
  - [Discord Web Application](https://discord.com)
  - [Discord Engineering Blog: Modern Image Formats at Discord — Supporting WebP and AVIF](https://discord.com/blog/modern-image-formats-at-discord-supporting-webp-and-avif)
  - [Discord Blog: Super Reactions Make Emoji Burst to Life](https://discord.com/blog/super-reactions-make-emoji-burst-to-life-discord-nitro)
  - [Joshua Jouppi Case Study: Discord In-Product Motion & Voice Reactions](https://www.jouppi.tv/works/in-product)
  - [Superlist Web Application](https://www.superlist.com)
  - [Unseen Studio Case Study: Superlist WebGL & Draco Pipeline](https://unseen.co/projects/superlist/)

---

## 5. Candidate Repositories, SDKs & APIs

*(Flagged for technical cross-verification with **Bark — Research & Engineering Intelligence** where needed)*

| Category | Candidate Package / Repo | Purpose in Bark |
| :--- | :--- | :--- |
| **Interactive Character & Vector State Machines** | `@rive-app/react-canvas` / `@rive-app/react-webgl2` ([rive-app/rive-react](https://github.com/rive-app/rive-react)) | Bark AI Assistant character rig, stateful toggles, reactive market-regime indicators |
| **Micro-Animations & Icon Bursts** | `@lottiefiles/dotlottie-react` ([LottieFiles/dotlottie-web](https://github.com/LottieFiles/dotlottie-web)) | One-shot reaction bursts, 24×24px hover-animated UI icons (`.lottie` zip format) |
| **Layout & Physics Springs** | `motion` ([motiondivision/motion](https://github.com/motiondivision/motion)) | *Explore / Experience / Exchange* panel transitions, drawer layout projections |
| **Kinetic Financial Numbers** | `@number-flow/react` ([barvian/number-flow](https://github.com/barvian/number-flow)) | Portfolio header equity counters and order ticket total transitions |
| **Financial Charting Canvas** | `lightweight-charts` ([tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts)) | 60 FPS HTML5 Canvas candlestick/area charts with custom `ISeriesPrimitive` overlays |
| **Modular Terminal Split Panes** | `react-resizable-panels` ([bvaughn/react-resizable-panels](https://github.com/bvaughn/react-resizable-panels)) | Keyboard-accessible, zero-lag resizable terminal workspace panels |
| **Command Palette (`⌘K`) & Hotkeys** | `cmdk` ([pacocoursey/cmdk](https://github.com/pacocoursey/cmdk)) + `tinykeys` ([jamiebuilds/tinykeys](https://github.com/jamiebuilds/tinykeys)) | Global `⌘K` Omni-Terminal palette and single-key (`X`, `S`, `W`, `1–9`) trading hotkeys |
| **3D Roadmap & Landing Page Pipeline** | `@react-three/fiber` + `@react-three/drei` + `@gltf-transform/cli` + `draco3d` | Matcap-shaded, Draco-compressed 3D world-building scenes on landing/roadmap pages |
| **Media Transcoding / WebP Pipeline** | `sharp` ([lovell/sharp](https://github.com/lovell/sharp)) or Discord's `lilliput` ([discord/lilliput](https://github.com/discord/lilliput)) | Converting user/community avatars, badges, and stickers to 60 FPS Animated WebP/AVIF |

---

## 6. Licensing Considerations

- **MIT License (Permissive, Commercial-Friendly):**
  - `@rive-app/react-canvas` / `rive-react` (MIT runtime; note that authoring `.riv` files requires a Rive Editor subscription for commercial teams, though the runtime itself is MIT and free to self-host).
  - `@lottiefiles/dotlottie-react` (MIT).
  - `motion` (MIT).
  - `@number-flow/react` (MIT).
  - `react-resizable-panels` (MIT).
  - `cmdk` (MIT) and `tinykeys` (MIT).
  - `@react-three/fiber` / `@react-three/drei` / `@gltf-transform/cli` (MIT).
  - `@rainbow-me/rainbowkit` / `wagmi` / `viem` (MIT).
- **Apache-2.0 License (Permissive with Attribution Requirement):**
  - `tradingview/lightweight-charts` (Apache-2.0 — **Important:** Requires retaining TradingView attribution link/logo in the UI per Apache-2.0 NOTICE terms unless a commercial TradingView Advanced Charts license is negotiated).
  - `lovell/sharp` (Apache-2.0) and `google/draco` (Apache-2.0).
- **BSD-3-Clause License:**
  - `discord/lilliput` (BSD-3-Clause).
- **Custom Artwork & IP Guardrail:**
  - DeGods, y00ts, and Doodles are aesthetic and world-building inspirations only. All character rigs, faction badges, and stickers shipped in Bark must be **100% original Bark artwork** or licensed under explicit holder IP terms to avoid trademark or copyright infringement.

---

## 7. Technical Limitations & Tradeoffs

1. **Main-Thread & GPU Contention with Live Orderbooks:**
   - High-frequency WebSocket feeds (10–60 ticks/sec across orderbook, recent trades, and chart candles) can starve animations if rendered naively in React DOM.
   - *Mitigation:* Never use `@number-flow/react` or Framer Motion layout projections inside individual orderbook rows. Restrict kinetic DOM transitions to summary headers and order tickets, and automatically pause off-screen Rive/WebGL canvases via `IntersectionObserver` and `document.visibilityState`.
2. **DOM Overlays on Pan/Zoom Charts:**
   - Floating React components (e.g., character avatars or whale callout pills) positioned over a zooming candlestick chart suffer 1–2 frames of synchronization drift.
   - *Mitigation:* Render all chart-anchored markers inside the `lightweight-charts` Canvas 2D drawing loop (`ISeriesPrimitive`).
3. **Single-Key Hotkey Collision & Fat-Finger Risk:**
   - Single-key shortcuts (`X`, `S`, `1–9`) increase speed but risk accidental execution if a trader thinks a search input is focused.
   - *Mitigation:* Single-key shortcuts may only **focus or stage** an order ticket; live order transmission must require an explicit chord (`⌘⏎` / `Ctrl+Enter`) or confirmation step.
4. **WebGL Context Limits in Browser:**
   - Browsers enforce a hard cap (~8–16) on simultaneous WebGL contexts per page. Mounting multiple `@rive-app/react-webgl2` instances alongside a Three.js canvas will drop contexts.
   - *Mitigation:* Use `@rive-app/react-canvas` (2D context) for compact UI avatars/icons inside the trading terminal, and reserve WebGL contexts for the marketing/roadmap experience or a single shared canvas.

---

## 8. Proposed Implementation for Bark (Phased Concept for Bark – PROMPTS Review)

1. **Semantic Dark + Green Token Split:**
   - Define `--bark-bg-canvas` (`#090B0E`), `--bark-bg-elevated` (`#11151C`), `--bark-green-brand` (electric mint/emerald for interactive focus, AI intelligence cues, and primary actions), and `--bark-green-bullish` (strictly for positive PnL, bid depth, and buy fills).
2. **Bark AI Character State Machine (`.riv`):**
   - Author a single `<500 KB` modular Rive character rig for the Bark AI companion with state inputs: `state` (`idle`, `scanning_chain`, `skeptical_risk`, `alpha_alert`, `order_filled`), `volatilityLevel` (`0–100`), and `reducedMotion` (`boolean`).
3. **Global `⌘K` Omni-Terminal & Hotkey HUD:**
   - Implement `cmdk` + `tinykeys` supporting instant token/wallet jump, natural-language AI trade staging, `W` Whale Spectator Mode (with an illustrated visor frame), and a `?` Hotkey Cheat Sheet overlay.
4. **60 FPS Social & Profile Media Standards:**
   - Standardize all profile frames, PnL card stamps, and feed reactions on **Animated WebP** and **DotLottie (`.lottie`)**, paired with a header **"Scalp / Focus Mode"** toggle (`Alt+F`) that freezes all non-execution animations to frame 0.

---

## 9. Possible Conflicts with Existing Bark / AstraSol Work

- **Charting Engine Conflict:** If Bark/AstraSol already uses or plans a licensed **TradingView Advanced Charts (Charting Library)** bundle rather than open-source `lightweight-charts`, custom on-chart canvas primitives will use TradingView's `createMultipointShape` / Custom Study API rather than `ISeriesPrimitive`.
- **State Management & Hotkey Listeners:** If Bark's existing frontend already binds global `window.addEventListener('keydown')` handlers for chart timeframes or drawing tools, a new `tinykeys` layer must be unified into a single hotkey registry to prevent event-bubbling conflicts.
- **Wallet Adapter Stack:** Since Bark operates in a Solana-first / multi-chain context (AstraSol), EVM-centric `@rainbow-me/rainbowkit` patterns should be treated as a **UX and interaction reference** (copied via `cmdk` and custom Radix modals around `@solana/wallet-adapter-react`) unless EVM cross-chain trading is explicitly in scope for the target release.

---

## 10. Outstanding Decisions (For Bark – PROMPTS)

1. **Character Mascot & Faction Direction:** Should the Bark AI Assistant use a single signature illustrated mascot rig (Duolingo "Lily" model) or allow traders to equip selectable faction/collectible avatars (DeGods/y00ts/Doodles model)?
2. **Charting Library Baseline:** Confirm whether Bark's active terminal targets open-source `lightweight-charts` (Apache-2.0) or commercial TradingView Advanced Charts so on-chart execution primitives can be scoped accurately by `@Bark — Research & Engineering Intelligence`.
3. **Whale Spectator Mode Scope:** Should `W`-hotkey Wallet Impersonation / Spectator Mode be prioritized for the initial terminal UX spec or deferred to Phase 2 social/copy-trading?
4. **Skill Formalization Approval:** Approve saving this 12-field portable report workflow as the reusable **`Bark Research Handoff`** Grok Bot skill.


---


# BARK RESEARCH HANDOFF REPORT

- **Research ID:** `BDL-2026-10-26-002`
- **Date:** 2026-10-26 (Europe/Stockholm, UTC+1)
- **Author / Owner:** Bark - Design Lab (Product, UX & Creative Intelligence)
- **Target Reviewers:** Bark – PROMPTS (Product Plan Review), Codex (Downstream Engineering Reference), Bark — Research & Engineering Intelligence (Technical/Repo Cross-Check)
- **Status:** Research Proposal Only (Not an approved product requirement; zero private repository modifications or tool installations performed)

---

## 1. Exact Scope

Investigate and evaluate five exceptional creative landing pages and interactive roadmap / world-building experiences across Web3/collectibles and high-craft technology/interactive studios that combine:
1. **Imaginative World-Building, Lore Progression & Intelligent Humor:** Visual storytelling and community identity inspired by Azuki ("The Garden" / Mindmap & Hilumia), DeGods / y00ts ("Roadmap 3.33" & Deadpan Nostalgia OS), Doodles ("The Stoodio"), Pudgy Penguins / Igloo Inc., Lusion, and Linear.
2. **60 FPS Interactive Roadmaps, Mindmaps, Quest Maps & Scrollytelling:** Real-time WebGL/Three.js, Rive state machines, GSAP ScrollTrigger + Lenis smooth scrolling, GPU particle volumes, and spatial audio/haptic microinteractions.
3. **Direct Conversion into an Active Product / Trading Terminal:** Seamless architectural and UX handoff from narrative discovery into Bark's live dark/green trading terminal without feeling like disconnected marketing fluff or degrading terminal Time-to-Interactive (TTI).

All primary-source links and GitHub repositories have been verified via live HTTP checks (zero 404s) as of October 26, 2026 (UTC+1).

---

## 2. Executive Recommendation

Bark should reject both standard SaaS "feature-grid" landing pages and bloated 50 MB WebGL "metaverse" brochureware. Instead, Bark should implement a **Three-Layer "Living World → Live Terminal" Architecture** that fuses Linear's immediate product utility with Igloo Inc./Lusion's 60 FPS shader craft and Azuki/DeGods' lore-driven world-building:

1. **Above the Fold — Interactive Live-DOM Terminal Stage (Linear Pattern):** Open immediately on Bark's signature matte-dark surface (`#090B0E`) with electric green accents (`--bark-green-brand`), featuring a **live, interactive miniature of the Bark Trading Terminal & AI Companion** suspended in skewed 3D glass perspective. Visitors can press `⌘K`, hover real on-chain whale markers, or click **"Enter Terminal"** (`<300 ms` route transition via background chunk preloading) on screen 1 without waiting through an unskippable intro film.
2. **Mid-Page — Single-Canvas Scrollytelling & Tactile Lore Inspection (Lusion v3 + Igloo Inc. + KPR Pattern):** As users scroll via `Lenis` + `GSAP ScrollTrigger`, a single fixed background WebGL2 canvas mirrors DOM card bounds to showcase Bark's ecosystem pillars (AI Whale Intelligence, High-Velocity Execution, Social Alpha Feeds, and Faction Progression) encased in tactile dark-obsidian/emerald artifacts with IBM Plex Mono instrument telemetry and a KPR-style **"Hold-to-Scan" X-Ray mode** that reveals live engineering specs and hidden lore Easter eggs.
3. **Interactive Roadmap — "The Bark Mindmap & Sector Map" (Azuki Mindmap + DeGods 3.33 Pattern):** Replace static Q1–Q4 text timelines with a pan-and-zoom **Spatial Sector Map** divided into four living districts (*Execution Engine*, *AI Cortex*, *Social & Factions*, and *The Underground*). Shipped milestones glow emerald and link directly to the live feature inside the terminal; in-progress nodes show real-time build telemetry; upcoming unannounced drops remain illustrated "redacted" structures with deadpan DeGods-style humor and on-chain clues so hype and surprise are preserved.

---

## 3. Verified Findings vs. Hypotheses

### A. Verified Findings (Primary-Source Backed as of Oct 26, 2026, UTC+1)

#### 1. Azuki ("The Garden" / Mindmap & Hilumia) + KPR (Resn, 2022 Awwwards SOTY) — Spatial Mindmaps & "Hold-to-Scan" Lore Inspection
- **What Makes It Exceptional:**
  - **Azuki's Mindmap (`azuki.com/mindmap`, `azuki.com`)** discarded rigid quarterly date promises in favor of a living spatial document organized around four functional realms (*Community*, *Metaverse*, *Physical World*, *Bridge Between* + *Seedlings* for experimental R&D), paired with explicit status badges (`COMPLETE`, `IN PROGRESS`, `EXPLORING`) and an interactive city map (*Hilumia* / *The Alley* / *The Ruins*) where clicking illustrated locations launches actual product hubs (collector profiles, emblem galleries, TCG/anime chapters).
  - **KPR (`kprverse.com`, built by Resn — 2022 Awwwards Site of the Year, 7.98/10, FWA 85 pts)** solves the "wall of lore text" problem with a **Two-Layer "Hold-to-Scan" Interaction**: scrolling maintains the brisk pace of an editorial art book (with stepped folder-tab cards rendered via WebGL stencil-buffer masking at 60 FPS), while holding the mouse button (`TAP & HOLD` on mobile) switches the viewport into a dark monospaced **Scanner HUD** (`IBM Plex Mono`, triangular reticles, coordinate readouts, and audio low-pass ducking to 70% volume) that inspects hidden faction artifacts.
  - **Verified Technical Tradeoff in KPR:** KPR's unoptimized initial desktop payload downloads **~49 MB on first load** (up to **~60 MB** at page bottom: 20.7 MB glTF scenes, 15 MB KTX2 textures, 7.5 MB audio) causing an **8.5-second initial load wait** and a frame drop from **60 FPS to 43 FPS** during the hold-to-scan video overlay pass.
- **Screenshot References:** `/workspace/azuki_mindmap.png`, `/workspace/azuki.png`

#### 2. DeGods / y00ts ("Roadmap 3.33" & Nostalgia OS) + Doodles ("The Stoodio") — Anti-Roadmap Humor, Easter Egg Quests & Avatar-to-Product Bridge
- **What Makes It Exceptional:**
  - **DeGods (`degods.com`, `frank.degods.com/a-new-type-of-roadmap`)** diagnosed why traditional crypto roadmaps fail: detailing every feature months in advance kills surprise and turns product shipping into a checklist obligation. Their **"Roadmap 3.33"** and Season III teaser experiences replaced bulleted promises with an expansive **wordless illustrated world map** and a self-aware, deadpan retro-OS / early-social interface ("Roadmaps are stupid") packed with clickable Easter eggs, cryptic puzzles, and sudden product drops (*DeGodsWeek*, *$DUST*, *DeadGods*).
  - **Doodles (`doodles.app`, "The Stoodio")** bridges whimsical pastel/dark world-building directly into a functional web application: users move from narrative brand exploration straight into **The Stoodio**, an interactive character customizer and inventory manager where equipping wearables dynamically updates their cross-app identity, profile badges, and community rewards.
- **Screenshot References:** `/workspace/degods.png`, `/workspace/doodles.png`

#### 3. Igloo Inc. / Pudgy Penguins (Abeto & Bureaux, 2024 Awwwards SOTY & Developer SOTY) — 60 FPS Procedural 3D Scrollytelling, GPU Volume Particles & Instrument HUD
- **What Makes It Exceptional:**
  - Built by technical-art studio **Abeto** and **Bureaux** as the parent launch portal for **Pudgy Penguins** and **OverpassIP**, Igloo Inc. (`igloo.inc`) won **2024 Awwwards Site of the Year and Developer Site of the Year** (7.92/10, 9.60/10 Animation score, FWA 86 pts).
  - **Zero-Video Real-Time Intro & Procedural Assets:** Instead of shipping heavy MP4s, the opening igloo assembly is rendered in real time using a single `THREE.BatchedMesh` drawn in **one `WEBGL_multi_draw` call**, with cursor-proximity block displacement and blue edge glow driven by a data texture. Portfolio monuments use a custom Houdini/Blender procedural ice-growth algorithm with Three.js physical material transmission and RGB refractive index dispersion.
  - **150,000 GPU Particles & Custom VDB Volume Exporter:** The interactive footer renders a Pudgy Penguin statue out of **150,000 GPU-simulated particles** (ping-pong float textures for position/velocity + a 128×128 2D cursor fluid simulation). By exporting 64×64×64 signed-distance VDB volumes into compressed slices, the entire 3D penguin particle volume weighs only **818 KB** (and the X logo volume **312 KB**).
  - **Instrument-Grade Monospace HUD & Dynamic DPR Scaling:** Every object is annotated with thin leader lines and `IBM Plex Mono` technical labels (`PORTFOLIO_CO_01`, `TEMP`, timestamps, bracketed `[X]` controls) rendered via WebGL **MSDF (Multi-channel Signed Distance Field) glyphs** so text scrambles and chromatic aberration glitches require zero DOM layout recalculations. Four **Web Workers** decode KTX2 textures, Draco models (**0.55 MB total geometry**), EXR maps, and audio off the main thread, while an **automatic FPS governor** samples frame rate every 4 seconds and scales device pixel ratio (DPR capped at `1.15` on desktop, `1.5` on mobile) by ±0.1 increments to hold a locked **60 FPS**.
  - **Verified Accessibility Flaw:** Because Igloo Inc. places its canvas inside a closed Shadow DOM with **zero HTML text nodes** (all text is WebGL MSDF), it scored **6.40/10 on Markup** and is completely unreadable to screen readers, `Tab` navigation, and search engine crawlers.
- **Screenshot Reference:** `/workspace/igloo_inc.png`

#### 4. Lusion v3 (Lusion, 2023 Awwwards SOTY & Developer SOTY) — Single-Canvas DOM-to-WebGL Mirroring, Second-Order Physics & Baked Shard Textures
- **What Makes It Exceptional:**
  - Designed and engineered by Bristol studio **Lusion** (`lusion.co`), winning **2023 Awwwards Site of the Year, Developer Site of the Year (8.41/10, 10/10 Animation)**, and **FWA of the Year (89 pts)** on an Astro + Three.js r158 stack (**11.8 MB total desktop payload**, **8.8 MB mobile**, **196–320 ms FCP**).
  - **Single Fixed WebGL2 Canvas Synced to Real DOM Layout:** Unlike Igloo Inc., Lusion keeps all typography, links, and layout in standard HTML/CSS (`Aeonik` font, 12-column responsive grid) and runs **one full-screen WebGL2 canvas fixed behind the DOM**. Every frame, JavaScript reads the bounding boxes of matching DOM containers and positions 3D planes/windows in the canvas using a unified frame-rate-independent scroll factor (`1 - exp(-12 * dt)`), preventing any visual drift between HTML text and 3D shaders.
  - **2.6 KB Custom Physics + Shader Analytic Occlusion:** The hero interactive toy crosses use **zero heavy physics engine**—just **2.6 KB of custom sphere-collision math** with raycast cursor sweeping, `SecondOrderDynamics` (`f = 1 Hz, ζ = 0.6`) for springy card follow, and fragment-shader analytic cylinder occlusion (using HDR EXR matcaps and **zero shadow maps**).
  - **Vertex Animation Textures (VAT) for Complex Destruction:** In the closing astronaut tunnel, shattering **946 glass shards** at 60 FPS is achieved without runtime rigid-body physics by baking 15 keyframes of positions and orientations into two **946×15 pixel float textures** interpolated by scroll progress (`0.0 → 1.0`), paired with hold-to-slow-down interactivity that smoothly sweeps a Web Audio low-pass filter.
- **Screenshot Reference:** `/workspace/lusion_v3.png`

#### 5. Linear (`linear.app` & Linear "Magic Team") — "Packaging Design" Philosophy & Live-DOM Interactive Product Stage
- **What Makes It Exceptional:**
  - Linear's homepage (created by Linear's brand/web **"Magic Team"**—Julian Lehr, Gavin Nelson, Karri Saarinen) is widely regarded as the gold standard for dark-mode software conversion. Julian Lehr defines their approach as **"packaging design"**: the landing page must exhibit the exact same dark precision, typography, and keyboard craftsmanship as the application inside.
  - **Hero Product Stage instead of Marketing Abstracts:** Above the fold on `#000000` matte black, Linear renders an ultra-detailed, skewed-perspective 3D glass-and-DOM representation of the actual workspace (`Pulse`, `Inbox`, `Triage Intelligence`, live issue `DRV-8852`). Rather than forcing users through abstract metaphors before showing the tool, the landing page demonstrates real keyboard shortcuts, cycle progress, and AI triage latency right on the canvas, converting visitors directly into the live app via instant auth/workspace routing.
- **Screenshot References:** `/workspace/linear_landing.png`, `/workspace/linear.png`

---

### B. Hypotheses for Bark (Requiring Prototyping / Validation)

1. **Hypothesis H1 (Hybrid Hero Conversion & Preloading):** Opening Bark's landing page with a **Linear-style interactive Live-DOM Mini-Terminal** framed by a subtle Lusion/Igloo WebGL emerald shader field—while preloading the main `/terminal` route bundles and WebSocket connection via `requestIdleCallback`—will increase visitor-to-terminal conversion and deliver a **`<300 ms` "Enter Terminal" transition**, outperforming pure 3D scrollytelling sites that hide the product behind 6–8 seconds of loading screens.
2. **Hypothesis H2 (KPR "Hold-to-Scan" Alpha X-Ray Mode):** Adding a **"Hold Spacebar / Hold Click to Scan"** interaction over Bark's landing page and roadmap illustrations (switching the artwork into an `IBM Plex Mono` green wireframe/scanner HUD that exposes live Solana on-chain metrics, smart-money wallet heatmaps, and hidden DeGods-style lore clues) will reward curious Web3 natives with deep world-building without slowing down fast scrollers.
3. **Hypothesis H3 (Living Sector Map vs. Static Roadmap):** Structuring Bark's public roadmap as an interactive **4-Sector World Map** (where `COMPLETE` nodes are one-click portals that deep-link straight into that live feature in the Bark Terminal, `IN PROGRESS` nodes display live GitHub/changelog telemetry, and `REDACTED` nodes tease upcoming drops via illustrated riddles) will generate recurring community visits rather than one-time roadmap reads.

---

## 4. Primary-Source Links

*(All URLs verified HTTP 200 as of Oct 26, 2026, UTC+1)*

- **Azuki & KPR (Spatial Mindmaps, World-Building & Hold-to-Scan HUD):**
  - [Azuki Official Site](https://www.azuki.com) · [Azuki Mindmap & Story Hub](https://www.azuki.com/mindmap) · [Azuki Garden](https://www.azuki.com/garden)
  - [Award Site Teardowns: KPR (2022 Awwwards SOTY Engineering & Motion Analysis)](https://rickcreates.com/r/2022-12-27-kpr)
  - Local Screenshots: `/workspace/azuki_mindmap.png`, `/workspace/azuki.png`
- **DeGods / y00ts & Doodles (Anti-Roadmap Lore, Humor & Character Hub):**
  - [DeGods Official Portal](https://degods.com)
  - [Frank (DeGods): "A New Type of Roadmap" (Roadmap 3.33 First-Principles Essay)](https://frank.degods.com/a-new-type-of-roadmap)
  - [Decrypt Coverage: DeGods Nostalgia Website & "Roadmaps Are Stupid" Easter Egg Architecture](https://decrypt.co/146939/degods-tease-next-moves-early-facebook-vibes-because-roadmaps-stupid)
  - [Flow Case Study: The Doodles 2 Stoodio Beta Experience](https://flow.com/post/the-doodles-2-stoodio-beta-experience-is-live-on-flow)
  - Local Screenshots: `/workspace/degods.png`, `/workspace/doodles.png`
- **Igloo Inc. / Pudgy Penguins (2024 Awwwards SOTY WebGL & Volume Particle Pipeline):**
  - [Igloo Inc. Live Experience](https://www.igloo.inc)
  - [Awwwards Official Case Study: Igloo Inc. by Abeto & Bureaux](https://www.awwwards.com/igloo-inc-case-study.html)
  - [Awwwards SOTY Evaluation: Igloo Inc.](https://www.awwwards.com/sites/igloo-inc)
  - [Award Site Teardowns: Igloo Inc. Deep Engineering Breakdown](https://rickcreates.com/r/2024-07-23-igloo-inc)
  - [Three.js Discourse Showcase: Igloo Inc. by @vlucendo (Abeto)](https://discourse.threejs.org/t/landing-site-igloo-inc/67249)
  - Local Screenshot: `/workspace/igloo_inc.png`
- **Lusion v3 (2023 Awwwards SOTY Single-Canvas DOM Sync & Custom Physics):**
  - [Lusion Official Studio Site](https://lusion.co)
  - [Awwwards SOTY Evaluation: Lusion v3](https://www.awwwards.com/sites/lusion-v3)
  - [Award Site Teardowns: Lusion v3 Deep Engineering Breakdown](https://rickcreates.com/r/2023-10-02-lusion-v3)
  - [Award Site Teardowns: SOTY Index (2020–2025)](https://rickcreates.com/year)
  - Local Screenshot: `/workspace/lusion_v3.png`
- **Linear (Dark-Mode "Packaging Design" & Live-DOM Product Stage):**
  - [Linear Official Homepage](https://linear.app)
  - [Linear Blog: A Design Reset (Part I) — Karri Saarinen](https://linear.app/now/a-design-reset)
  - [Linear Blog: How We Redesigned the Linear UI (Part II)](https://linear.app/now/how-we-redesigned-the-linear-ui)
  - [Gavin Nelson Case Study: Creating 3D Glass & PBR Renders for the Linear Homepage](https://nelson.co/work/linear-renders)
  - Local Screenshots: `/workspace/linear_landing.png`, `/workspace/linear.png`
- **Animation & Runtime Licensing Documentation:**
  - [Webflow Official Update: Webflow Makes GSAP 100% Free (Including Club Plugins)](https://webflow.com/updates/gsap-becomes-free)
  - [GSAP Standard "No Charge" License & FAQ (Effective April 30, 2025)](https://gsap.com/community/standard-license/)
  - [Rive Documentation: Canvas vs. WebGL2 Runtime Tradeoffs](https://rive.app/docs/runtimes/web/canvas-vs-webgl)

---

## 5. Candidate Repositories, SDKs & APIs

*(Verified via GitHub API on Oct 26, 2026, UTC+1; flagged for cross-check with **Bark — Research & Engineering Intelligence**)*

| Capability Layer | Candidate Package / Repo | GitHub Metrics (Oct 26, 2026) | License | Role in Bark Landing Page & Living Roadmap |
| :--- | :--- | :--- | :--- | :--- |
| **Core 3D / WebGL2 Engine** | `three` ([mrdoob/three.js](https://github.com/mrdoob/three.js)) | 116,991 ★ · Pushed Oct 26, 2026 | **MIT** | Single background WebGL2 canvas, `BatchedMesh`, custom GLSL shaders, VAT & GPU particles |
| **React Declarative 3D Scene Graph** | `@react-three/fiber` ([pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber)) + `@react-three/drei` ([pmndrs/drei](https://github.com/pmndrs/drei)) | 33,257 ★ & 10,061 ★ · Pushed Oct 21, 2026 | **MIT** | Declarative React wrapper for Three.js, `<View />` DOM-portal scissoring, `<PerformanceMonitor />` DPR scaling, KTX2/Draco loaders |
| **Smooth Inertial Scroll Sync** | `lenis` ([darkroomengineering/lenis](https://github.com/darkroomengineering/lenis)) | 16,898 ★ · Pushed Oct 23, 2026 | **MIT** | Lightweight inertial scroll (`lenis/react`) keeping native accessibility/anchor links intact while syncing DOM and WebGL scroll progress |
| **Scroll-Bound Timelines & Text Reveal** | `gsap` + `ScrollTrigger` + `SplitText` ([greensock/GSAP](https://github.com/greensock/GSAP)) | 29,772 ★ · Pushed Apr 13, 2026 | **GSAP Standard No-Charge (2025)** | Pinning scrollytelling stages, scrubbing shader uniforms (`0.0 → 1.0`), accessible `SplitText` headline reveals |
| **Accelerated 3D Raycasting** | `three-mesh-bvh` ([gkjohnson/three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh)) | 3,530 ★ · Pushed Oct 22, 2026 | **MIT** | Sub-millisecond cursor raycasting against 3D roadmap nodes and interactive artifacts (used in Igloo Inc.) |
| **3D Asset & Texture Compression CLI** | `@gltf-transform/cli` ([donmccurdy/glTF-Transform](https://github.com/donmccurdy/glTF-Transform)) | 2,014 ★ · Pushed Oct 20, 2026 | **MIT** | Build-time mesh Draco/Meshopt compression, KTX2 BasisU texture transcoding, texture resizing & dead-node pruning |
| **2D/Vector Interactive Roadmap Rigs** | `@rive-app/react-webgl2` / `@rive-app/react-canvas` ([rive-app/rive-react](https://github.com/rive-app/rive-react)) | 1,178 ★ · Pushed Oct 22, 2026 | **MIT** | Interactive 2D character/faction nodes, hover state machines, and "Hold-to-Scan" vector HUD overlays |
| **Visual Timeline Keyframing (Evaluated / Caveated)** | `@theatre/core` / `@theatre/studio` ([theatre-js/theatre](https://github.com/theatre-js/theatre)) | 12,805 ★ · **Last pushed Aug 14, 2024** | **Apache-2.0 / MIT** | *Caveat:* Repo has had no commits since Aug 2024; prefer **GSAP ScrollTrigger + Blender glTF camera splines** for long-term stability |

---

## 6. Licensing Considerations

1. **100% Open-Source MIT Core Stack:**
   - `three`, `@react-three/fiber`, `@react-three/drei`, `lenis`, `three-mesh-bvh`, `@gltf-transform/cli`, and `@rive-app/react-webgl2` / `@rive-app/react-canvas` are all licensed under the **MIT License**, permitting unrestricted commercial and proprietary use in Bark.
2. **GSAP Licensing Update (Post-Webflow Acquisition — Verified April 30, 2025 Standard License):**
   - Following Webflow's acquisition of GreenSock (Fall 2024), Webflow made **all of GSAP—including formerly paid Club GreenSock plugins (`SplitText`, `MorphSVG`, `ScrollSmoother`, `DrawSVG`, `Flip`)—100% free for commercial use** effective **April 30, 2025** under the **Standard "No Charge" GSAP License** (`LicenseRef-scancode-gsap-standard-no-charge-2025`).
   - **Permitted Use:** Commercial websites, web applications, and financial/trading interfaces like Bark are 100% covered at no cost.
   - **Sole Restriction to Respect:** GSAP may not be embedded inside a *no-code visual animation builder* that materially competes with Webflow's visual animation editor. Since Bark is a cryptocurrency intelligence and trading platform (not a competing visual web builder), GSAP and its plugins are completely clear for commercial use.
3. **Rive Runtime vs. Editor Licensing:**
   - The Rive web runtimes (`@rive-app/webgl2`, `@rive-app/canvas`, `@rive-app/react-*`) are **MIT-licensed** with zero runtime royalties. Commercial teams authoring `.riv` files require a paid Rive Editor seat during design production.
4. **Theatre.js Maintenance & License Note:**
   - `theatre-js/theatre` is dual-structured (`@theatre/core` is MIT; `@theatre/studio` is Apache-2.0), but because the upstream repository has been dormant since **August 14, 2024 (15:20 CEST / UTC+2)**, Bark should avoid taking a hard dependency on `@theatre/studio` and instead export camera curves from Blender via glTF or drive timelines with `gsap` + `ScrollTrigger`.
5. **Original World-Building IP Guardrail:**
   - References to Azuki, DeGods, y00ts, Doodles, Pudgy Penguins/Igloo Inc., and KPR apply strictly to **UX architecture, interaction mechanics, and shader techniques**. All Bark characters, faction emblems, sector maps, and sound effects must be 100% original Bark creative IP.

---

## 7. Technical Limitations & Tradeoffs

1. **The "Awwwards Payload Trap" (15 MB – 60 MB Downloads Blocking Conversion):**
   - *Verified Problem:* KPR downloads **49–60 MB** (8.5 s wait) and Igloo Inc. downloads **15 MB** (6.5 s wait) behind full-screen preloader bars before the user can interact. For a high-velocity trading platform like Bark, forcing returning traders or prospective users to wait 7 seconds for a 3D movie will destroy conversion.
   - *Mitigation:* Enforce a hard **`<2.5 MB` initial budget** for Bark's landing page (`<500 KB` Draco/Meshopt glTF geometry + `<1.2 MB` KTX2 BasisU textures + `<500 KB` `.riv` rigs) and render the **Hero Live-DOM Mini-Terminal immediately on First Contentful Paint (`<400 ms`)** with zero blocking preloader screen. Stream below-the-fold roadmap 3D assets lazily as the user scrolls.
2. **SEO, Screen Reader & Keyboard Blindness in Pure-WebGL UIs:**
   - *Verified Problem:* Igloo Inc. rendered all text as WebGL MSDF glyphs inside a closed Shadow DOM with zero HTML text nodes, breaking screen readers, `Cmd+F` search, SEO indexing, and `Tab` focus (6.40/10 Markup score). Lusion v3 also omitted visible `:focus-visible` rings on `Tab`.
   - *Mitigation:* Adopt **Lusion v3's hybrid DOM + WebGL architecture** (via `@react-three/drei` `<View />` scissoring) rather than Igloo's all-WebGL text approach. All headings, manifesto copy, roadmap milestones, and CTAs must remain semantic HTML DOM elements (`<h1>`–`<h3>`, `<button>`, `<a href="/terminal">`) with high-contrast `--bark-green-brand` `:focus-visible` outlines, using WebGL strictly for background depth planes, 3D artifacts, and shader transitions.
3. **Thermal Throttling, Mobile Battery Drain & `prefers-reduced-motion` Neglect:**
   - *Verified Problem:* Neither Igloo Inc., Lusion v3, nor KPR respects the OS `prefers-reduced-motion: reduce` media query—all three continue running heavy post-processing and camera tunnels when reduced motion is enabled.
   - *Mitigation:*
     - Use `@react-three/drei`'s `<PerformanceMonitor onIncline={...} onDecline={...} />` (inspired by Igloo Inc.'s 4-second FPS governor) to dynamically scale canvas DPR between `0.75` and `1.5` and disable post-processing bloom/chromatic aberration on low-power GPUs.
     - When `prefers-reduced-motion: reduce` is active (or when the user toggles Bark's `Alt+F` **Focus Mode**), disable camera tunnel auto-scrolling, freeze particle simulations to a static matcap render, and switch the roadmap into a clean, instant-scroll 2D bento grid.
4. **WebGL Context & Memory Teardown When Entering the Terminal:**
   - *Problem:* If a user scrolls the 3D landing page and clicks **"Enter Terminal"**, leaving Three.js geometries, KTX2 textures, and post-processing framebuffers allocated in GPU memory will starve the trading terminal's `lightweight-charts` canvas and Rive AI companion.
   - *Mitigation:* Strictly unmount the landing-page `<Canvas />` and invoke `gl.dispose()` + geometry/texture disposal on route transition to `/terminal`.

---

## 8. Proposed Implementation for Bark (Phased Spec for Bark – PROMPTS Review)

### Phase 1: Above-the-Fold "Live-DOM Terminal Stage" & Instant Preloader Bridge (Linear + Lusion Pattern)
- **Visual Execution:** Open on Bark's matte-dark background (`#090B0E`) with a razor-sharp hero headline (`Aeonik` / `Inter Display` + `IBM Plex Mono` telemetry tags in `--bark-green-brand`). Directly below, display an interactive **Live-DOM Mini-Terminal** tilted in subtle 3D perspective with a glass border and real-time simulated/cached Solana market feeds.
- **Interactive Hooks on Screen 1:**
  - Visitors can press `⌘K` right on the landing page to test Bark's **Omni-Terminal Command Palette**, toggle the **Bark AI Rive Companion** between *Alpha Scan* and *Skeptical Rug-Check* states, or drag a live TP/SL handle on a miniature `lightweight-charts` canvas.
  - While the visitor explores the hero stage, a `requestIdleCallback` worker prefetches the `/terminal` route bundle and warms the WebSocket connection so clicking **"Launch Terminal (`⌘⏎`)"** opens the full trading workspace in **`<300 ms`**.

### Phase 2: Scrollytelling Showcase & "Hold-to-Scan" X-Ray Mode (Igloo Inc. + KPR Pattern)
- **Single Shared WebGL2 Canvas (`@react-three/fiber` + `<View />` + `Lenis`):**
  - As the user scrolls down, 3–4 narrative cards showcase Bark's core unfair advantages (*01 // AI WHALE CORTEX*, *02 // SUB-SECOND EXECUTION*, *03 // COLLECTIBLE FACTIONS & ALPHA FEEDS*).
  - Each card tracks a 3D dark-obsidian & emerald artifact rendered via HDR Matcap + dispersion shaders in a single background WebGL2 canvas, annotated with `IBM Plex Mono` leader lines (`LATENCY: 14ms`, `HOLDER_CONCENTRATION: LOW`).
- **"Hold-to-Scan" Interaction (KPR Adaptation):**
  - Holding the mouse button or pressing `Spacebar` over any showcase section activates **Bark X-Ray Scanner Mode**: the background dims, audio ducks through a Web Audio low-pass filter, and the 3D artwork switches to an emerald wireframe/SDF shader revealing the actual architecture, live on-chain data sources, and deadpan humor notes from the Bark engineering/design lab.

### Phase 3: The "Bark Living World & Sector Map" Roadmap (Azuki Mindmap + DeGods 3.33 Pattern)
- **Interactive 4-Sector Spatial Map:**
  - Replace static text roadmaps with a draggable/zoomable 2.5D/3D **Bark Sector Map** built with Rive WebGL2 state machines (`<500 KB`) or instanced Three.js nodes across four districts:
    1. **The Execution Foundry** (Terminal, Perps, Hotkey Engine, Custom Chart Primitives)
    2. **The AI Cortex** (Bark AI Companion, Rug/Risk Scanner, Smart-Money Wallet Stalker)
    3. **The Pack Commons** (Profiles, Alpha Feeds, Novu Alert Digests, PnL Flex Cards)
    4. **Area 3.33 / The Underground** (Redacted experimental drops, faction quests, community Easter eggs)
- **Direct Roadmap-to-Terminal Conversion:**
  - Every **Shipped (`COMPLETE`)** node on the map features a live **"Try in Terminal →"** button that deep-links directly into `/terminal?feature=<node_id>` with a guided spotlight.
  - **In-Progress (`BUILDING`)** nodes show live progress telemetry without rigid date promises that kill hype.
  - **Redacted (`CLASSIFIED`)** nodes use DeGods-inspired visual clues and deadpan flavor text upon click, turning the roadmap into an ongoing community puzzle.

---

## 9. Possible Conflicts with Existing Bark / AstraSol Work

1. **Smooth Scroll (`Lenis`) vs. Trading Terminal Virtualized Tables:**
   - `Lenis` smooth inertial scrolling is ideal for the marketing landing page (`/`) and `/roadmap`, but **must never wrap the `/terminal` route**. Applying smooth scroll hijacking inside the active trading terminal will break native 1:1 wheel scrolling inside virtualized orderbooks, recent trades lists, and `lightweight-charts` canvas zoom handlers. Scope `<ReactLenis>` strictly to marketing/world-building routes.
2. **WebGL Context Contention Across Route Transitions (Cross-Check with `BDL-2026-10-26-001`):**
   - Browsers limit active WebGL contexts (~8–16). If Bark uses `@rive-app/react-webgl2` or `@react-three/fiber` on the landing/roadmap pages and the user navigates via client-side router to `/terminal`, all landing-page WebGL contexts must be deterministically disposed on unmount (`dispose()`), while the terminal itself continues using `@rive-app/react-canvas` (Canvas 2D) for compact UI avatars as specified in `BDL-2026-10-26-001`.
3. **Global Hotkey Registry (`cmdk` + `tinykeys`) Scope (Cross-Check with `BDL-2026-10-26-001` & `BR-2026-10-26-001`):**
   - If the landing page includes an interactive `⌘K` preview and a `Spacebar` "Hold-to-Scan" X-Ray shortcut, those listeners must register cleanly with the route-aware `tinykeys` registry so `Spacebar` does not conflict with button activation when a user is navigating via `Tab` keyboard focus.

---

## 10. Outstanding Decisions (For Bark – PROMPTS)

1. **Hero Stage Fidelity vs. 3D World Opening:** Confirm whether Bark's `/` homepage should lead above the fold with the **Linear-style Live-DOM Mini-Terminal** (recommended for immediate trader trust and `<400 ms` FCP) or a **full-bleed 3D world-building scene** (Igloo Inc. / Azuki style) with the terminal preview on scroll screen 2.
2. **Roadmap Structure & Lore Tone:** Confirm the four proposed **Bark Sector Map** districts (*Execution Foundry*, *AI Cortex*, *Pack Commons*, *Area 3.33 / The Underground*) and how many unannounced features should be surfaced as DeGods-style redacted Easter egg nodes in v1.
3. **Audio & Sonic Branding Scope:** Both Igloo Inc., Lusion v3, and KPR rely heavily on opt-in spatial Web Audio (subtle UI ticks, low-pass filter sweeps on hold, ambient beds). Confirm whether Bark – PROMPTS wants a lightweight opt-in sonic branding spec (`<300 KB` WebM/Opus UI stems, muted by default) included in the landing page and terminal fill finishers.


---


# BARK DESIGN LAB — PORTABLE RESEARCH HANDOFF REPORT

## 1. Metadata Header
- **Research ID:** `BDL-2026-10-26-003`
- **Date:** `2026-10-26` (21:16 Europe/Stockholm, UTC+1)
- **Author / Owner:** Bark Design Lab (`Bark - Design Lab · Product, UX & Creative Intelligence`)
- **Track:** Track A — Pro Trading Terminal Layouts, Direct On-Chart Execution & Hotkey Workflows
- **Exact Scope:** Investigate five exceptional professional trading terminal and high-velocity execution interfaces across crypto perpetuals/spot, NFT/collectible pro-trading, high-speed Solana token terminals, and keyboard-first desktop workspaces (**Hyperliquid**, **Tensor Pro Mode**, **Axiom Trade**, **TradingView `lightweight-charts` + dYdX v4**, and **Linear / Raycast + Dockview**) that set the benchmark for:
  1. Modular multi-pane docking, tiling, floating panels, and single-screen workspace ergonomics (`mathuo/dockview`, `bvaughn/react-resizable-panels`).
  2. Direct on-chart execution (dragging TP/SL/limit lines directly on the HTML5 Canvas via `ISeriesPrimitive`, instant bracket orders, visual whale/fill markers on-chart).
  3. High-frequency orderbook, depth chart, and trade tape density (60Hz WebSocket updates, Canvas 2D vs. virtualized DOM tables, tabular numeric hierarchy, split semantic green/red contrast on dark surfaces).
  4. Keyboard-first hotkey workflows (`⌘K` Omni-Terminal, `Space + Key` / single-key staging chords, instant preset position-sizing buttons e.g. `0.5 SOL | 1 SOL | 5 SOL | 25% | 50% | 100%`, and a 1-key **Scalp / Focus Mode** `Alt+F` kill-switch that suppresses all Zone A world-building/social animations during high-volatility trading).
- **Target Reviewers:** `Bark – PROMPTS`, `Codex`, `Bark — Research & Engineering Intelligence`
- **Status:** `Proposal — Pending Bark – PROMPTS Review`

---

## 2. Executive Recommendation
Adopt a **"Hybrid Docking + Canvas-First Execution + Chorded Hotkey Spine"** architecture for Bark's **Zone B (High-Velocity Execution Workspace)** so active traders achieve sub-millisecond visual comprehension and 1-click/1-chord order execution without sacrificing Bark's signature dark + green aesthetic:

1. **Two-Tier Workspace Layout Engine (`Dockview` + `react-resizable-panels`) with 3 Instant Layout Presets:**
   - Use **`dockview` (`mathuo/dockview`, MIT)** as the outer multi-pane workspace manager (supporting drag-and-drop tabs, split views, floating mini-tickets like Axiom's *Instant Trade* popup, and multi-monitor popout windows) paired with **`react-resizable-panels` (`bvaughn/react-resizable-panels`, MIT)** for deterministic inner split-ratios.
   - Ship three instant-switchable workspace presets in the top terminal header:
     - **`[1] Pro Execution` (Hyperliquid / dYdX Benchmark):** 60% Candlestick Chart + On-Chart TP/SL Primitives, 20% 60Hz L2 Orderbook & Depth/Trades Tape, 20% Order Ticket & Quick-Buy Preset Bar, Bottom Docked Positions/Open Orders/TWAP/Chase Drawer.
     - **`[2] Alpha & Trench Radar` (Axiom *Pulse* / Tensor *Pro* Benchmark):** 3-Column Real-Time Token/Collectible Trench Scanner (*New Creations*, *Bonding Curve Final Stretch*, *Migrated / Verified*) with inline 1-click lightning-buy buttons, live X/Tweet Monitor drawer, Wallet Tracker feed, and Bark AI risk telemetry badges.
     - **`[3] Scalp / Focus Mode` (`Alt+F` Kill-Switch):** Instantly collapses all Zone A lore/faction chrome, pauses Rive/Lottie/WebP animations to frame 0, hides social feeds, and expands the Chart + Floating Instant-Trade Ticket + L2 Orderbook to 100% of the viewport.
2. **Direct On-Chart Execution via `lightweight-charts` `ISeriesPrimitive` (`Apache-2.0`):**
   - Implement draggable **Entry, Take-Profit (TP), Stop-Loss (SL), and Chase Limit lines** directly on the HTML5 Canvas using `lightweight-charts`'s `ISeriesPrimitive` (`IPrimitivePaneView` + `ISeriesPrimitiveAxisView`) API. Dragging a line recalculates projected USD/SOL PnL and Risk:Reward ($R:R$) ratio in real time at 60 FPS inside the Canvas 2D layer without triggering React DOM re-renders.
3. **60Hz Orderbook & Trade Tape via Off-React Ring Buffer + `requestAnimationFrame` Flush:**
   - Never pipe raw 60Hz WebSocket L2 diffs (`l2Book` / Solana slot ticks) directly into React `useState`. Aggregate incoming diffs in a mutable TypeScript ring buffer / `Map` inside a Web Worker or non-reactive store, flushing at most once per animation frame (`16.6ms` / 60Hz) into either a **Canvas 2D orderbook renderer** (`glide-data-grid` or custom `<canvas>` depth bars) or a fixed-row **`@tanstack/react-virtual`** container with strict `font-variant-numeric: tabular-nums`.
4. **Two-Stage Safety Hotkey Spine (`cmdk` + `tinykeys` + Axiom `Space` Chord):**
   - Combine a global **`⌘K` Omni-Terminal** (`pacocoursey/cmdk`) with **`tinykeys`** single-key focus/staging shortcuts (`X` Buy/Long, `S` Sell/Short, `W` Whale Spectator Visor, `1–6` Quick-Size Presets `0.5 | 1 | 5 SOL | 25% | 50% | 100%`, `Alt+F` Focus Mode) and an opt-in **Axiom-style `Space + Key` Instant Trade mode**, governed by the shared `<Inbox />` / `<Composer />` focus-trap guard established with `Bark — Research & Engineering Intelligence` in `BR-2026-10-26-001`.

---

## 3. Verified Findings vs. Hypotheses

### 3A. Verified Findings (Source-Backed)

#### 1. Hyperliquid (`app.hyperliquid.xyz/trade`, `hyperliquid.gitbook.io/hyperliquid-docs`) — Institutional L1 Orderbook Density & Advanced Algorithmic Order Types
- **Primary Sources:** [Hyperliquid Trade Terminal](https://app.hyperliquid.xyz/trade), [Hyperliquid Technical Overview](https://hyperliquid.gitbook.io/hyperliquid-docs), [Hyperliquid Order Types Specification](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types.md), [Hyperliquid Order Book Docs](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/order-book.md)
- **Verified Visual Capture:** `/workspace/hyperliquid_trade.png`
- **Verified Fact (Execution Throughput & Single-Screen Ergonomics):** Hyperliquid's HyperCore engine processes up to **200,000 orders/second** with one-block finality via HyperBFT. Its web terminal (`app.hyperliquid.xyz/trade`) consolidates asset telemetry, candlestick chart, L2 orderbook/trade tape, order ticket, and a bottom multi-tab drawer (*Balances*, *Positions*, *Open Orders*, *TWAP*, *Trade History*, *Funding History*, *Order History*) into a single zero-scroll `100vh` dark viewport (`#0B0E11` / `#0F1A1F`).
- **Verified Fact (10 Native Pro Order Types Including In-Tab `Chase`, `Scale`, and Randomized `TWAP`):** Per Hyperliquid's official Order Types specification (`trading/order-types.md`), the terminal exposes 10 distinct execution modes in a compact tabular header:
  - **`Market` & `Limit`** (with `Reduce Only`, `Good Til Cancel (GTC)`, `Post Only (ALO)`, and `Immediate or Cancel (IOC)` flags).
  - **`Chase` Orders:** A Post-Only (`ALO`) limit order that automatically re-prices in real time to rest one tick above the best bid (for buys) or one tick below the best ask (for sells), or at best bid/ask when the spread is a single tick. Chase orders execute directly inside the active browser tab where created, supporting **up to 5 concurrent active Chase orders**.
  - **`Scale` Orders:** Automatically generates a ladder of multiple limit orders across a user-defined price range and size distribution curve.
  - **`TWAP` (Time-Weighted Average Price):** Splits large orders into suborders executed at minimum **30-second intervals** (duration 5 minutes to 7 days, max 3% suborder slippage, catch-up capped at $3\times$ normal suborder size) with an optional **`Randomize` toggle** that varies each suborder size by up to **$\pm 20\%$** to prevent front-running/detection on-chain.
  - **`Stop Market`, `Stop Limit`, `Take Market`, `Take Limit`, and `Trailing Stop`:** Integrated directly into both the order ticket and position row actions so traders can attach partial or full position TP/SL brackets.

#### 2. Tensor Pro Mode (`tensor.trade`, `docs.tensor.trade`) — Lite/Pro Mode Switcher, 1-Click AMM Market-Making & Gamified VRF Execution
- **Primary Sources:** [Tensor Trade Terminal](https://www.tensor.trade), [Tensor Documentation Index](https://docs.tensor.trade), [Tensor Market-Make Specification](https://docs.tensor.trade/trade/get-started-with-tensors-amm/market-make.md), [Tensor Shared Escrow Docs](https://docs.tensor.trade/trade/shared-escrow.md), [Tensor YOLO Buy VRF Spec](https://docs.tensor.trade/trade/yolo-buy.md)
- **Verified Visual Capture:** `/workspace/tensor_trade.png`
- **Verified Fact (Dual-Mode Density Architecture — Lite vs. Pro):** Tensor conquered Solana NFT liquidity across 30,000+ collections by shipping a persistent header toggle between **Lite Mode** (clean consumer card grid) and **Pro Mode** (ultra-dense dark terminal with real-time floor-price candlesticks, bonding-curve depth charts, live trait-filtered listings/bids tables, and a bottom batch-sweep/bid bar).
- **Verified Fact (1-Click AMM Bonding Curves & Shared Escrow):** Tensor's `Market-Make` tab (`market-make.md`) lets pro traders deploy automated "buy low, sell high" linear or exponential bonding-curve pools with 1-click presets and **`Shared Escrow`** (`shared-escrow.md`), allowing a single SOL deposit to back collection-wide bids across multiple collections simultaneously.
- **Verified Fact (High-Craft Gamification Inside a Pro Terminal — `YOLO Buy`):** Tensor proves that a hardcore trading interface can embed playful, high-adrenaline experiences without hurting execution speed: its **`YOLO Buy`** mode (`yolo-buy.md`) lets users place fractional bids (1% to 75% odds on listings under 500 SOL) resolved on-chain via a **Verifiable Random Function (VRF)** commit-reveal contract (`outcome_u64`), awarding Tensor points and spin progress even on misses.

#### 3. Axiom Trade (`docs.axiom.trade`) — Floating "Instant Trade" Hotkey Popup, 3-Column "Pulse" Trench Scanner & Built-In X/Wallet Telemetry
- **Primary Sources:** [Axiom Documentation Hub](https://docs.axiom.trade), [Axiom Instant Trade & Hotkeys Spec](https://docs.axiom.trade/axiom/swap/instant-trade.md), [Axiom Pulse Token Scanner Spec](https://docs.axiom.trade/axiom/finding-tokens/pulse.md), [Axiom Migration Sniper Spec](https://docs.axiom.trade/axiom/swap/migration-actions.md), [Axiom Built-in Tweet Monitor](https://docs.axiom.trade/tweet-monitor.md)
- **Verified Visual Captures:** `/workspace/axiom_instant_trade.png`, `/workspace/axiom_pulse.png`
- **Verified Fact (Floating `Instant Trade` Panel + `Space + Key` Chord Execution):** Per Axiom's official documentation (`axiom/swap/instant-trade.md`), **Instant Trade** is a floating, draggable mini-popup anchored directly beside the candlestick chart containing two rows of customizable 1-click preset buttons: **Buy Presets** (e.g., `0.1`, `0.5`, `1`, `5 SOL`) in emerald green on top, and **Sell Presets** (`25%`, `50%`, `75%`, `100%`) in crimson below. When **Hotkeys** are toggled on, pressing **`Space + [Assigned Key]`** executes the corresponding preset buy or percentage sell immediately without touching the mouse.
- **Verified Fact (`Pulse` 3-Column Lifecycle Scanner & 14 On-Chain Risk Filters):** Axiom's **`Pulse`** view (`axiom/finding-tokens/pulse.md`) replaces laggy third-party launchpad pages with a real-time 3-column Kanban/table layout tracking token lifecycle stages:
  1. **New Pairs (New Creations):** Freshly minted tokens with instant lightning-bolt **Quick Buy** buttons on every row.
  2. **Final Stretch:** Tokens approaching 100% bonding-curve completion about to migrate to Raydium.
  3. **Migrated to Raydium:** Newly graduated tokens sorted newest-first, paired with **`Migration Actions`** (`axiom/swap/migration-actions.md`) that automate instant Sniper Buy or protective Sniper Sell at the moment of Raydium pool creation.
  - Every column is filterable by **14 quantitative risk & flow metrics**: *Age (mins)*, *Top 10 Holders %*, *Dev Holding %*, *Snipers %*, *Insiders %*, *Bundle %*, *Holders count*, *Pro Traders %*, *Liquidity ($)*, *Volume ($)*, *Market Cap ($)*, *Txns*, *Num Buys*, and *Num Sells*.
- **Verified Fact (Integrated Tweet Monitor & Wallet Tracking Inside the Terminal):** Axiom embeds a customizable real-time **Tweet Monitor** (`tweet-monitor.md`) and **Wallet Tracker** (`wallet-tracking/monitor-wallets.md`) directly into the bottom/side terminal docks so traders see market-moving X posts and smart-money wallet fills in the same viewport as their chart.

#### 4. TradingView `lightweight-charts` v5 (`tradingview.github.io/lightweight-charts`) & dYdX v4 (`github.com/dydxprotocol/v4-web`) — Canvas 2D `ISeriesPrimitive` On-Chart Execution
- **Primary Sources:** [Lightweight Charts Docs](https://tradingview.github.io/lightweight-charts/docs), [Series Primitives Architecture (`ISeriesPrimitive`)](https://tradingview.github.io/lightweight-charts/docs/plugins/series-primitives), [Lightweight Charts Plugin Examples](https://tradingview.github.io/lightweight-charts/plugin-examples/), [dYdX v4 Open-Source Web Trader (`dydxprotocol/v4-web`)](https://github.com/dydxprotocol/v4-web)
- **Verified Fact (`ISeriesPrimitive` Three-Layer Canvas Architecture):** Per the official `lightweight-charts` Series Primitives documentation (`docs/plugins/series-primitives`), custom on-chart interactive UI (draggable TP/SL lines, bracket order handles, whale fill flags, and volume profiles) is built by implementing `ISeriesPrimitive` and attaching it via `series.attachPrimitive(primitive)`:
  1. **Primitive State Owner (`ISeriesPrimitive`):** Holds price levels, order quantities, drag hover state, and lifecycle hooks (`attached({ chart, series, requestUpdate })`, `detached()`, `updateAllViews()`, `autoscaleInfo()`).
  2. **Coordinate Views (`IPrimitivePaneView` & `ISeriesPrimitiveAxisView`):** Exposed via `paneViews()`, `priceAxisViews()`, and `timeAxisViews()`, converting price/timestamp values into pixel coordinates (`series.priceToCoordinate(price)`) and controlling `zOrder` (`bottom`, `normal`, `top`).
  3. **Canvas 2D Renderer (`IPrimitivePaneRenderer`):** Draws directly onto the chart's `CanvasRenderingTarget2D` at 60 FPS without creating DOM nodes overhead.
- **Verified Fact (dYdX v4 Open-Source Reference Implementation):** dYdX's open-source `dydxprotocol/v4-web` repository demonstrates production dark-mode institutional layout patterns: isolated vs. cross-margin indicators, real-time liquidation price lines rendered directly on the chart, tabular-numeral L2 orderbooks with depth-bar backgrounds, and keyboard-accessible order modification modals.

#### 5. Linear (`linear.app/docs`), Raycast (`manual.raycast.com`) & Dockview (`dockview.dev`) — IDE-Grade Docking & Keyboard-First Command Ergonomics
- **Primary Sources:** [Dockview Documentation](https://dockview.dev), [Dockview GitHub (`mathuo/dockview`)](https://github.com/mathuo/dockview), [React Resizable Panels (`bvaughn/react-resizable-panels`)](https://react-resizable-panels.vercel.app), [Linear Documentation](https://linear.app/docs), [Raycast Manual](https://manual.raycast.com)
- **Verified Visual Capture:** `/workspace/dockview_workspace.png`
- **Verified Fact (Zero-Dependency Multi-Pane Tiling, Floating & Popout Windows):** `mathuo/dockview` (`3,491` GitHub stars, `540k+` monthly npm downloads, MIT license, zero external dependencies) provides an IDE/Bloomberg-grade layout manager for React (`dockview-react`) supporting split grids, tabbed pane groups, floating overlay panels (ideal for Axiom-style Instant Trade widgets), and **multi-monitor browser popout windows** with JSON layout serialization (`api.toJSON()` / `api.fromJSON()`).
- **Verified Fact (Linear & Raycast Chorded Keyboard Taxonomy):** Linear and Raycast prove that high-velocity power-user interfaces rely on three non-overlapping keyboard tiers:
  1. **Universal Command Bar (`⌘K`):** Fuzzy-searchable action and asset switcher where `⏎` executes the primary navigation and **`⌘⏎` / `⇧⏎`** triggers secondary action chaining.
  2. **Single-Key / Two-Key Mnemonic Navigation (`G` then `T` / `X` / `S`):** Active only when no `<input>`, `<textarea>`, or `[contenteditable]` element is focused, with visible `[Key]` badges rendered inside buttons and tooltips.
  3. **Explicit Commit Chord (`⌘⏎` or `Space + Key`):** Destructive or financial state mutations require either a modifier chord (`⌘⏎`) or an explicitly armed "Instant Trade" mode with a persistent header indicator.

---

### 3B. Bark Design Lab Hypotheses (To Validate in Engineering Prototypes)

- **Hypothesis H1 (On-Chart Drag-to-Bracket Execution Speed):** Allowing traders to click an open position line on the `lightweight-charts` canvas and drag upwards to spawn a live **Take-Profit (`TP`)** line (showing projected `+$USD / +R:R` in `--bark-green-bullish`) or drag downwards to spawn a **Stop-Loss (`SL`)** line (showing `-USD / % risk` in `--bark-red-bearish`) will cut bracket-order setup time by **>60%** compared to typing prices into sidebar form inputs.
- **Hypothesis H2 (Bark AI "Rug & Bundle Shield" Inline on the Trench Scanner & Order Ticket):** Combining Axiom's 14 *Pulse* token metrics (*Top 10 Holders %*, *Dev Holding %*, *Snipers %*, *Insiders %*, *Bundle %*) with an inline **Bark AI Sentinel badge** (using the `<500 KB` Rive character rig from `BDL-2026-10-26-001` that raises a skeptical eyebrow or flashes an amber/red warning shield when `Bundle % > 15%` or `Dev Holding % > 10%`) will prevent costly honeypot/bundle-dump fills during 1-click quick buys.
- **Hypothesis H3 (`Alt+F` Scalp / Focus Mode Cognitive Relief):** Providing a single-key **`Alt+F` Scalp / Focus Mode** that collapses all Zone A lore/faction panels, freezes ambient animations to frame 0, and expands the Chart + Floating Instant Trade bar + Orderbook to 100% viewport width will win over serious Hyperliquid/Axiom pro traders who otherwise distrust "gamified" Web3 interfaces.

---

## 4. Primary-Source Links (All Verified HTTP 200)

### Pro Trading Terminals & Documentation
- **Hyperliquid:**
  - Live Trading Terminal: https://app.hyperliquid.xyz/trade
  - Technical & HyperCore Overview: https://hyperliquid.gitbook.io/hyperliquid-docs
  - Order Types (Market, Limit, Chase, Scale, TWAP, Trailing Stop, TP/SL): https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types.md
  - On-Chain L2 Order Book Specification: https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/order-book.md
- **Tensor Pro Mode:**
  - Live Pro Terminal: https://www.tensor.trade
  - Tensor Documentation Hub: https://docs.tensor.trade
  - Automated 1-Click Market-Making & Bonding Curves: https://docs.tensor.trade/trade/get-started-with-tensors-amm/market-make.md
  - Shared Escrow Capital Efficiency: https://docs.tensor.trade/trade/shared-escrow.md
  - YOLO Buy On-Chain VRF Specification: https://docs.tensor.trade/trade/yolo-buy.md
- **Axiom Trade:**
  - Axiom Documentation Hub: https://docs.axiom.trade
  - Instant Trade Floating Popup & `Space` Hotkeys: https://docs.axiom.trade/axiom/swap/instant-trade.md
  - Pulse 3-Column Token Lifecycle Scanner & 14 Risk Filters: https://docs.axiom.trade/axiom/finding-tokens/pulse.md
  - Migration Sniper Buy & Sniper Sell Actions: https://docs.axiom.trade/axiom/swap/migration-actions.md
  - Built-In Real-Time Tweet Monitor: https://docs.axiom.trade/tweet-monitor.md
  - Wallet Tracking & Multi-Wallet Management: https://docs.axiom.trade/wallet-tracking/monitor-wallets.md
- **TradingView `lightweight-charts` & dYdX v4:**
  - Lightweight Charts Product Overview: https://www.tradingview.com/lightweight-charts/
  - Lightweight Charts Documentation: https://tradingview.github.io/lightweight-charts/docs
  - Series Primitives (`ISeriesPrimitive`) Architecture: https://tradingview.github.io/lightweight-charts/docs/plugins/series-primitives
  - Official Interactive Plugin Examples ( TP/SL, Order Lines, Volume Profile): https://tradingview.github.io/lightweight-charts/plugin-examples/
  - dYdX Exchange: https://dydx.exchange
  - dYdX v4 Open-Source Web Trader Repository: https://github.com/dydxprotocol/v4-web
- **Workspace Docking & Keyboard Ergonomics:**
  - Dockview Layout Manager Docs: https://dockview.dev
  - React Resizable Panels Interactive Docs: https://react-resizable-panels.vercel.app
  - TanStack Virtual Documentation: https://tanstack.com/virtual/latest
  - Linear Product Documentation: https://linear.app/docs
  - Raycast User Manual: https://manual.raycast.com

---

## 5. Candidate Repositories, SDKs & APIs

All candidate repositories were verified via the GitHub API on `2026-10-26` (Europe/Stockholm, UTC+1):

| Repository / Package | GitHub Stars (Oct 2026) | License | Last Pushed (UTC+1) | Target Role in Bark Zone B Terminal |
| :--- | :--- | :--- | :--- | :--- |
| [`tradingview/lightweight-charts`](https://github.com/tradingview/lightweight-charts) (`lightweight-charts`) | 17,688 | `Apache-2.0` | 2026-10-23 | High-performance HTML5 Canvas financial charting engine with `ISeriesPrimitive` for on-chart TP/SL drag lines, whale markers, and Liveblocks comment pins. |
| [`mathuo/dockview`](https://github.com/mathuo/dockview) (`dockview-react` / `dockview`) | 3,491 | `MIT` (verified in `package.json`) | 2026-10-25 | Zero-dependency IDE/terminal docking manager supporting multi-tab groups, split grids, floating *Instant Trade* panels, popout windows, and JSON layout persistence. |
| [`bvaughn/react-resizable-panels`](https://github.com/bvaughn/react-resizable-panels) (`react-resizable-panels`) | 5,426 | `MIT` | 2026-10-25 | Lightweight WAI-ARIA accessible split-pane primitives with keyboard resize handles (`1px` hairline dividers) for fixed preset layouts. |
| [`TanStack/virtual`](https://github.com/TanStack/virtual) (`@tanstack/react-virtual`) | 7,170 | `MIT` | 2026-10-26 | Headless row/column virtualizer for the 60Hz Trade Tape, *Pulse* Trench Scanner columns, and Open Orders/History tables. |
| [`glideapps/glide-data-grid`](https://github.com/glideapps/glide-data-grid) (`@glideapps/glide-data-grid`) | 5,415 | `MIT` | 2026-01-21 | Canvas-backed React data grid capable of rendering millions of cells at 60 FPS for multi-thousand-token Trench Scanner and Portfolio matrices. |
| [`pacocoursey/cmdk`](https://github.com/pacocoursey/cmdk) (`cmdk`) | 13,045 | `MIT` | 2025-10-29 | Fast, composable `⌘K` Omni-Terminal command menu for instant token switching, staged trade commands, and workspace layout toggling. |
| [`jamiebuilds/tinykeys`](https://github.com/jamiebuilds/tinykeys) (`tinykeys`) | 4,102 | `MIT` | 2026-09-25 | Ultra-light (`~650 B`) keybinding listener for single-key staging (`X`, `S`, `W`, `1–6`), modifier chords (`⌘⏎`, `Alt+F`), and `Space` chord sequences. |
| [`pmndrs/zustand`](https://github.com/pmndrs/zustand) (`zustand`) | 58,872 | `MIT` | 2026-10-22 | Transient state store (`subscribeWithSelector`) allowing 60Hz WebSocket orderbook and ticker updates to bypass React render cycles via direct ref/canvas subscriptions. |
| [`caplin/FlexLayout`](https://github.com/caplin/FlexLayout) (`flexlayout-react`) | 1,380 | `MIT` | 2026-10-21 | **Alternative Evaluated:** Mature React docking layout manager; secondary fallback behind `mathuo/dockview` due to `dockview`'s native floating-panel and vanilla/React architecture. |

---

## 6. Licensing Considerations

1. **`tradingview/lightweight-charts` (`Apache-2.0` with Attribution Requirement):**
   - Verified under the **Apache-2.0 License**. Free for commercial proprietary trading platforms, provided Bark preserves the `NOTICE` file and displays the small TradingView attribution link/logo on the chart corner as required by section 4 of the license (unless a commercial white-label license is negotiated with TradingView).
2. **`mathuo/dockview` (`MIT` License Verification):**
   - Although GitHub's automated license detector reports `NOASSERTION` on the root repo metadata, direct inspection of `https://raw.githubusercontent.com/mathuo/dockview/master/package.json` confirms `"license": "MIT"`. Zero royalties or commercial restrictions apply.
3. **Core UI & Virtualization Stack (`MIT`):**
   - `bvaughn/react-resizable-panels`, `@tanstack/react-virtual`, `@glideapps/glide-data-grid`, `pacocoursey/cmdk`, `jamiebuilds/tinykeys`, and `pmndrs/zustand` are all **`MIT`-licensed** and cleared for commercial production use.
4. **Proprietary Competitors (Reference Only):**
   - Hyperliquid (`app.hyperliquid.xyz`), Tensor (`tensor.trade`), and Axiom (`axiom.trade`) frontends are proprietary applications studied strictly for UX layout patterns, order-type ergonomics, and hotkey taxonomy. Open-source `dydxprotocol/v4-web` (`Apache-2.0`) serves as an auditable reference implementation for institutional perpetuals UI logic.

---

## 7. Technical Limitations & Tradeoffs

### 1. React Reconciliation Overhead at 60Hz WebSocket Orderbook & Trade Ticks
- **Problem:** High-liquidity Solana/Hyperliquid markets emit 20–100+ WebSocket depth and trade messages per second. Calling React `setState` on every WebSocket message triggers full component-tree reconciliation, causing main-thread frame drops (`>16.6ms` frame times), input lag in the order ticket, and sluggish chart crosshair tracking.
- **Engineering Mitigation:**
  1. **Web Worker / Off-React Ring Buffer Aggregation:** Parse and merge incoming WebSocket L2 diffs (`bids`, `asks`, `trades`) inside a dedicated Web Worker or a non-reactive TypeScript ring buffer, coalescing updates via `requestAnimationFrame` (max 1 UI flush per `16.6ms` at 60Hz, or throttled to `33.3ms` / 30Hz for non-focused tabs).
  2. **Transient Zustand Subscriptions (`store.subscribe`):** Update price header cells and Canvas 2D orderbook depth bars directly via DOM refs / Canvas 2D contexts rather than React re-renders.

### 2. DOM Virtualization (`@tanstack/react-virtual`) vs. Canvas 2D Orderbook Rendering
- **Tradeoff Analysis:**
  - **Fixed-Pool DOM / `@tanstack/react-virtual` (Best for 30–50 visible L2 rows):** An L2 orderbook showing the top 20 bids and 20 asks only renders 40 fixed DOM rows. If row height is locked (`height: 20px`), `contain: strict` CSS containment is applied, depth bars use GPU-composited `transform: scaleX(var(--depth-ratio))` instead of `width: X%`, and numbers use `font-variant-numeric: tabular-nums`, a 40-row DOM orderbook runs at a locked **60 FPS** while preserving native accessibility, hover tooltips, and click-price-to-fill-order-ticket ergonomics.
  - **Canvas 2D Data Grid (`@glideapps/glide-data-grid` or Custom `<canvas>`) (Best for 1,000+ row Trench Scanners):** When rendering Axiom *Pulse*-style multi-column tables with hundreds of rapidly updating tokens and 14 risk columns, DOM nodes become a bottleneck. Use Canvas 2D or `@tanstack/react-virtual` with aggressive overscan limits (`overscan: 5`) and memoized row cells.

### 3. Multi-Monitor Layout Persistence & Schema Versioning (`localStorage` / `IndexedDB`)
- **Problem:** When users customize a `Dockview` workspace (resizing panes, tearing off a floating *Instant Trade* panel, or popping the chart onto a second monitor), saving raw layout JSON in `localStorage` can break when Bark ships a new pane type or updates its layout schema.
- **Engineering Mitigation:** Version all persisted layout payloads (`schemaVersion: "bark-layout-v1"`), validate loaded JSON with `zod` on boot, and provide a 1-click **`Reset Layout (Alt+R)`** fallback in the header switcher and `⌘K` menu that restores the clean default preset.

### 4. Accidental Hotkey Execution & Input Focus Collisions
- **Problem:** Single-key shortcuts (`X`, `S`, `W`, `1–6`) or `Space + Key` chords can misfire if a trader is typing a token ticker in `⌘K`, entering a limit price, or writing a message in the Liveblocks `<Composer />` or Novu `<Inbox />`.
- **Engineering Mitigation (Aligned with `BR-2026-10-26-001`):**
  1. **Unified Focus-Trap Guard:** The central `tinykeys` dispatcher checks `isEditableElementFocused()` AND consults the shared `useHotkeyTrapStore` (which automatically disables single-key and `Space` chords whenever `<cmdk>`, `<Inbox />`, `<Composer />`, or any `<input>` / `<textarea>` / `[contenteditable]` is active).
  2. **Two-Tier Execution Safety:** By default, single keys (`X`, `S`, `1–6`) **only stage** parameters in the order ticket, requiring **`⌘⏎` (`Ctrl+Enter`)** to transmit the transaction. One-key **`Space + Key` Instant Trade** is strictly **opt-in** via an explicit **"Armed / Instant Trade"** toggle switch in the floating panel header (highlighted with a pulsing `--bark-green-brand` border and instant `Esc` disarm).

---

## 8. Proposed Implementation for Bark

### 8A. Three Instant-Switchable Zone B Workspace Presets (`Alt+1`, `Alt+2`, `Alt+3` / `Alt+F`)

```
+--------------------------------------------------------------------------------------------------+
| [BARK LOGO] [SOL-PERP $214.80 +6.4%] [Bark AI: Normal] | Presets: [1:Pro] [2:Trench] [3:Scalp⚡] |
+--------------------------------------------------------+-------------------+---------------------+
|                                                        |  L2 ORDERBOOK &   |   ORDER TICKET      |
|   MAIN CANDLESTICK CHART (lightweight-charts Canvas)   |  RECENT TRADES    |  [Market][Limit]    |
|                                                        |  (40 Fixed Rows,  |  [Chase][Scale][TWAP|
|   +--- [Floating Instant Trade Popup (Draggable)] ---+ |  scaleX Depth)    |                     |
|   | [⚡ Armed: Space+Key]                             | |  214.85  142.5    |  Size Presets (1-6):|
|   | BUY:  [0.5 SOL] [ 1 SOL ] [ 2.5 SOL] [ 5 SOL ]   | |  214.82   88.0    |  [0.5][ 1 ][ 5 SOL] |
|   | SELL: [  25%  ] [  50%  ] [  75%   ] [ 100%  ]   | |  --- 214.80 ---   |  [25%][50%][ 100% ] |
|   +--------------------------------------------------+ |  214.78  210.4    |                     |
|                                                        |  214.75  540.0    |  [🛡️ Bark AI Check] |
|   ==== [TP Line: $228.00 (+$1,320 | 2.8R) ↕ Drag] ==== |                   |  Bundle: 2.1% (Low) |
|   ---- [Entry:   $214.80 (Long 100 SOL)   ↕ Drag] ---- |                   |                     |
|   ==== [SL Line: $210.00 (-$480   | 1.0R) ↕ Drag] ==== |                   |  [TRANSMIT (⌘⏎)]    |
+--------------------------------------------------------+-------------------+---------------------+
| [Positions (2)] [Open Orders (4)] [TWAP / Chase (1)] [Whale & Wallet Feed] [X / Tweet Monitor]   |
|  SOL-PERP Long 100 SOL | Entry $214.80 | Mark $215.10 | uPnL +$30.00 | [Close Market] [Reverse]  |
+--------------------------------------------------------------------------------------------------+
```

1. **Preset 1 — `Pro Execution` (`Alt+1`):**
   - Designed for perpetuals and high-liquidity spot trading (Hyperliquid / dYdX benchmark).
   - Features the main `lightweight-charts` canvas (left/center), 60Hz L2 Orderbook & Trade Tape (middle-right), full multi-order-type Ticket (*Market*, *Limit*, *Chase*, *Scale*, *TWAP*, *Trailing Stop*) on the far right, and the multi-tab Positions/Orders/Telemetry dock at the bottom.
2. **Preset 2 — `Alpha & Trench Radar` (`Alt+2`):**
   - Designed for high-velocity Solana token launches and collectible sweeps (Axiom *Pulse* + Tensor *Pro* benchmark).
   - Splits the workspace into the **3-Column Trench Scanner** (*New Pairs*, *Bonding Curve Final Stretch*, *Migrated / Verified*) with 14 filter pills, inline **Bark AI Sentinel Risk Shield** badges (*Bundle %*, *Sniper %*, *Dev Holding %*, *Top 10 %*), 1-click lightning Quick-Buy buttons, and a docked **X/Tweet Monitor + Smart-Money Wallet Feed**.
3. **Preset 3 — `Scalp / Focus Mode` (`Alt+F` or `Alt+3`):**
   - One-key volatility kill-switch (`BDL-2026-10-26-001` alignment): hides all Zone A character illustrations, freezes Rive/WebP avatars to frame 0, collapses the bottom social/feed dock to a 1-line status bar, and maximizes the Chart + Floating Instant Trade Bar + L2 Orderbook.

### 8B. Direct On-Chart Execution Specification (`BarkBracketPrimitive` via `ISeriesPrimitive`)
Implement a single modular `BarkBracketPrimitive` class attached to the primary candlestick series (`candlestickSeries.attachPrimitive(bracketPrimitive)`):
1. **Visual Elements Drawn on `CanvasRenderingTarget2D` (`zOrder: 'top'`):**
   - **Entry / Open Position Line:** Crisp `1.5px` dashed line in `--bark-green-brand` (`#00E676`) with an inline pill displaying `[LONG 100 SOL @ $214.80 | +$30.00] [× Close]` and two vertical drag handles (`[+ TP]` above, `[+ SL]` below).
   - **Take-Profit (`TP`) Line:** Solid `1.5px` line in `--bark-green-bullish` (`#10B981`) with a translucent green profit-zone fill (`rgba(16, 185, 129, 0.08)`) between Entry and TP, plus an interactive axis pill showing `[TP $228.00 | +$1,320 (+6.14%) | 2.75R]`.
   - **Stop-Loss (`SL`) Line:** Solid `1.5px` line in `--bark-red-bearish` (`#F43F5E`) with a translucent crimson risk-zone fill (`rgba(244, 63, 94, 0.08)`) between Entry and SL, plus an axis pill showing `[SL $210.00 | -$480 (-2.23%) | 1.00R]`.
   - **Whale & Smart-Money Fill Markers:** Optional toggle (`W` visor integration) rendering compact diamond/triangle canvas glyphs directly on candles where tracked whale wallets bought or sold, without spawning DOM nodes.
2. **Pointer Interaction Lifecycle:**
   - `pointerdown` within $\pm 6\text{px}$ of a line handle locks chart panning (`chart.applyOptions({ handleScroll: false, handleScale: false })`), switches cursor to `ns-resize`, and updates the primitive's target price via `series.coordinateToPrice(y)` inside `requestAnimationFrame`.
   - `pointerup` re-enables chart panning and dispatches the staged or immediate bracket modification.

### 8C. Unified Keyboard-First Hotkey Registry (`cmdk` + `tinykeys`)

| Chord / Key | Scope | Action | Safety / Focus-Trap Guard |
| :--- | :--- | :--- | :--- |
| **`⌘K` / `Ctrl+K`** | Global | Open **Bark Omni-Terminal** (search tokens, run commands, switch layouts, query Bark AI). | Works everywhere; traps inner focus while open. |
| **`Alt+F`** | Zone B Terminal | Toggle **Scalp / Focus Mode** (freeze Zone A motion to frame 0, hide social chrome, maximize chart). | Works even when inputs are focused. |
| **`Alt+1` / `2` / `3`** | Zone B Terminal | Switch Workspace Preset (`1` Pro Execution, `2` Trench Radar, `3` Scalp Mode). | Works globally in `/trade`. |
| **`X` / `B`** | Zone B (Unfocused) | Focus Order Ticket in **Buy / Long** mode (`--bark-green-bullish`). | Blocked when any input, `<cmdk>`, `<Inbox />`, or `<Composer />` is focused. |
| **`S`** | Zone B (Unfocused) | Focus Order Ticket in **Sell / Short** mode (`--bark-red-bearish`). | Blocked when any input/trap is focused. |
| **`1` – `6`** | Zone B (Unfocused) | Stage Quick-Size Preset in Order Ticket (`1`: `0.5 SOL`, `2`: `1 SOL`, `3`: `5 SOL`, `4`: `25%`, `5`: `50%`, `6`: `100%`). | Stages size only; never transmits order alone. |
| **`C`** | Zone B (Unfocused) | Arm a Hyperliquid-style **Chase Limit Order** (1 tick inside best bid/ask, up to 5 active in-tab). | Stages in ticket; requires `⌘⏎` confirm. |
| **`W`** | Zone B (Unfocused) | Toggle **Whale Spectator Visor** & on-chart whale fill markers. | Blocked when any input/trap is focused. |
| **`⌘⏎` (`Ctrl+Enter`)** | Order Ticket / Omni | **Transmit Staged Order** (explicit two-key modifier commit chord). | Requires staged order state; shows 150ms spring fill feedback. |
| **`Space + [1–6]`** | Floating Instant Trade | **Opt-In Instant Trade Chord:** Immediately buys/sells preset `1–6` while Instant Trade panel is explicitly **Armed**. | Disabled by default; requires explicit user Arm toggle + disarms on `Esc`. |
| **`?` (`Shift+/`)** | Global (Unfocused) | Open interactive **Hotkey Cheat Sheet** modal overlay. | Blocked when typing in inputs. |

---

## 9. Possible Conflicts with Existing Bark / AstraSol Work

1. **Coexistence of Multiple `ISeriesPrimitive` Plugins on `lightweight-charts` (`BDL-2026-10-26-001` & `BR-2026-10-26-001` Alignment):**
   - In `BR-2026-10-26-001`, `Bark — Research & Engineering Intelligence` specified routing Liveblocks social chart-comment pins through `lightweight-charts` `ISeriesPrimitive`.
   - **Resolution:** `lightweight-charts` natively supports attaching multiple independent `ISeriesPrimitive` instances to the same series (`series.attachPrimitive(bracketPrimitive)` and `series.attachPrimitive(commentPinsPrimitive)`). Assign `zOrder: 'top'` to `BarkBracketPrimitive` (so TP/SL drag handles always win pointer hit-testing) and `zOrder: 'normal'` to `BarkCommentPinsPrimitive` (which also hides automatically when `Alt+F` Scalp/Focus Mode is engaged).
2. **Unified Hotkey Focus-Trap Registry (`cmdk` + `tinykeys` + Novu `<Inbox />` + Liveblocks `<Composer />`):**
   - Directly enforces the shared guard from `BR-2026-10-26-001`: typing `@mentions` or pressing `⌘⏎` inside a social comment composer or notification inbox is isolated by the focus-trap store so it can **never** trigger an order-ticket `⌘⏎` transmit or `Space + Key` instant trade.
3. **Split Semantic Green Tokens (`--bark-green-brand` vs. `--bark-green-bullish`):**
   - Maintains strict separation from `BDL-2026-10-26-001`: active workspace tabs, focused input rings, and Bark AI Sentinel badges use `--bark-green-brand` (`#00E676`), whereas Bid depth bars, Buy buttons, and positive PnL / TP lines exclusively use `--bark-green-bullish` (`#10B981`) paired with `--bark-red-bearish` (`#F43F5E`) for Asks/Shorts/SL.
4. **Scoped Smooth Scrolling (`Lenis` Guard from `BDL-2026-10-26-002`):**
   - `Lenis` smooth scrolling from Track C (`/world` and `/mindmap`) must **never** be mounted inside `/trade`, as virtualized orderbooks (`@tanstack/react-virtual`), `Dockview` split panes, and `lightweight-charts` zoom-wheel handlers require native, un-intercepted wheel events.

---

## 10. Outstanding Decisions for Bark – PROMPTS

1. **Workspace Layout Engine Selection (`mathuo/dockview` vs. `bvaughn/react-resizable-panels`):**
   - Should Bark Phase 1 launch with **Option A (`react-resizable-panels` + 3 fixed switchable layout presets + 1 draggable floating Instant Trade panel)** for maximum simplicity and smallest bundle footprint, or **Option B (`mathuo/dockview` full IDE docking)** from Day 1 so users can tear off tabs and pop panels out to multiple monitors? *(Bark Design Lab Recommendation: Start with `react-resizable-panels` + the 3 curated presets (`Pro Execution`, `Trench Radar`, `Scalp Mode`) for Phase 1, and layer `dockview` multi-monitor popouts in Phase 2).*
2. **Opt-In `Space + Key` Instant Trade Policy & Session Signing:**
   - Axiom-style 1-key (`Space + 1–6`) Instant Trade requires an ephemeral delegated session key / turn-key sub-account (like Hyperliquid's browser API wallet or a Solana session key) so the user isn't prompted by a browser wallet popup on every scalp trade. Confirm with `@Bark — Research & Engineering Intelligence` which session-key / delegated-signing architecture Bark/AstraSol plans to use.
3. **In-Tab `Chase` & `TWAP` Execution Engine:**
   - Should Hyperliquid-style `Chase` (auto-repricing 1 tick inside best bid/ask) and randomized `TWAP` orders run client-side in the browser tab (Hyperliquid's model for `Chase`, capped at 5 active orders) or via a backend Bark execution relayer?
4. **Bark AI "Rug & Bundle Shield" Pre-Trade Interception Threshold:**
   - When a trader clicks a 1-click Quick Buy on a token where `Bundle % > 25%` or `Snipers % > 40%`, should Bark AI (a) display a non-blocking visual warning badge (`Hypothesis H2`), or (b) intercept the 1-click buy with a 1-keystroke confirmation modal (`Press ⏎ to override high bundle risk`)?
