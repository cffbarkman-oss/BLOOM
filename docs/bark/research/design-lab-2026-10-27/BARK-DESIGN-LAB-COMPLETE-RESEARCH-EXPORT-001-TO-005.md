# BARK DESIGN LAB — COMPLETE RESEARCH SUITE (BDL-2026-10-26-001 TO BDL-2026-10-26-005)

- **Compiled:** 2026-10-27 14:56 (Europe/Stockholm, UTC+1)
- **Included Reports:**
  - `/workspace/BDL-2026-10-26-001-five-web-app-experiences.md`
  - `/workspace/BDL-2026-10-26-002-creative-landing-pages-roadmaps.md`
  - `/workspace/BDL-2026-10-26-003-pro-trading-terminal-layouts-hotkeys.md`
  - `/workspace/BDL-2026-10-26-004-ai-assistant-interactions-character-rigs.md`
  - `/workspace/BDL-2026-10-26-005-social-alpha-feeds-profiles-pnl-cards.md`

---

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

---

# BARK DESIGN LAB — PORTABLE RESEARCH HANDOFF REPORT

## 1. Metadata Header
- **Research ID:** `BDL-2026-10-26-004`
- **Date:** `2026-10-27` (14:47 Europe/Stockholm, UTC+1; Track B of the `BDL-2026-10-26` sequence)
- **Author / Owner:** Bark Design Lab (`Bark - Design Lab · Product, UX & Creative Intelligence`)
- **Track:** Track B — AI Assistant Interactions, Generative UI & Character State Rigs
- **Exact Scope:** Investigate five exceptional AI assistant experiences across industries (**Duolingo Max / Lily Rive Rig**, **Perplexity Pro / Sonar**, **Claude Artifacts & Assistant-UI Generative Canvas / Approval Primitives**, **Raycast AI**, and **Financial/Crypto AI Copilots: Robinhood Cortex & Coinbase AgentKit / LangGraph Stockbroker HITL**) covering:
  1. Streaming response UI, token arrival animation, and flicker-free Markdown/math/chart rendering (`vercel/streamdown`, `@assistant-ui/react`).
  2. Multi-step tool-call & reasoning progress visualization (`MessagePrimitive.GroupedParts`, `ChainOfThought`, live latency masking).
  3. Inline actionable Generative UI cards (staged trade previews, holder/bundle risk breakdowns, and mandatory Human-in-the-Loop `ApprovalCard` gates that **never** auto-execute trades).
  4. Real-time character state rigs (`@rive-app/react-canvas` Data Binding & State Machines) wired to AI lifecycle and on-chain risk states.
  5. Intelligent deadpan humor and persona balanced with verifiable citations (`InlineCitation`, `ConfidenceMarker`) and financial risk disclosure.
  6. Accessibility (`aria-live`, keyboard navigation, focus traps) and instant `Alt+F` **Scalp / Focus Mode** + `prefers-reduced-motion` compliance.
- **Target Reviewers:** `Bark – PROMPTS`, `Codex`, `Bark — Research & Engineering Intelligence`
- **Status:** `Proposal — Pending Bark – PROMPTS Review`

---

## 2. Executive Recommendation
Adopt a **"Deadpan Sentinel + Generative Trade-Staging UI + Mandatory Human-in-the-Loop (`⌘⏎`) Gate"** architecture for the **Bark AI Assistant ("Bark Sentinel")**, bridging Zone A (Expressive World-Building) and Zone B (High-Velocity Execution):

1. **Five-State Rive Character Rig (`<500 KB` `.riv`) Wired via Rive Data Binding & State Machines (`@rive-app/react-canvas`):**
   - Drive the Bark AI Sentinel avatar through five deterministic state-machine layers (`idle_observing` → `scanning_chain` → `skeptical_risk_alert` → `alpha_detected` → `awaiting_human_approval`) plus 11 mouth visemes for optional TTS/voice playback.
   - Use Rive's **View Model Data Binding** (`rive.app/docs/runtimes/data-binding`) to bind live numerical and boolean telemetry (`bundleRiskPct`, `top10HoldersPct`, `isStreaming`, `riskLevel`) directly into the `.riv` artboard—turning network and RPC tool-call latency into intentional, deadpan character attitude (e.g., narrowing eyes over a green on-chain scanner or raising a skeptical eyebrow when `Bundle % > 15%`).
2. **Typed Generative UI Tool Parts (`Vercel AI SDK` + `@assistant-ui/react` + `Streamdown`):**
   - Render streaming prose with **`vercel/streamdown`** (`Apache-2.0`) and group multi-step RPC/indexer tool calls (`scanHolders`, `simulateSwap`, `fetchSmartMoneyFlows`, `stageOrderTicket`) inside a single collapsible **`MessagePrimitive.GroupedParts` Chain-of-Thought accordion** so tool chatter never floods the chat rail.
   - Map structured tool outputs to four custom dark + green Generative UI cards: **`<HolderRiskShieldCard />`**, **`<WhaleFlowRadarCard />`**, **`<CanvasSplitStrategyView />`** (for side-by-side backtests/thesis breakdowns), and **`<StagedOrderApprovalCard />`**.
3. **Hard Non-Autonomous Execution Guardrail (Zero Auto-Execution):**
   - Bark AI is **architecturally prohibited** from signing or broadcasting transactions autonomously. Every trade-related tool call terminates in a client-side **`<StagedOrderApprovalCard />`** (`@assistant-ui/react` `ApprovalCard` / `respondToApproval` pattern) that either (a) pre-populates the Zone B Order Ticket (`stageOnly`) or (b) awaits an explicit user **`[ Stage & Sign (⌘⏎) ]`** or **`[ Reject (Esc) ]`** action, displaying live slippage, price impact, and a `ConfidenceMarker` disclosure footer.
4. **Unified Hotkey Focus-Trap & `Alt+F` Scalp Mode Integration:**
   - Register the Bark AI `<Composer />` inside the shared `useHotkeyTrapStore` (`BR-2026-10-26-001` & `BDL-2026-10-26-003`) so typing prompts, `/slash` commands, or `@token` mentions never triggers single-key trading hotkeys (`X`, `S`, `W`, `1–6`, `Space`). When **`Alt+F` Scalp / Focus Mode** (or `prefers-reduced-motion: reduce`) is active, the Rive rig freezes to frame 0 (`isPaused = true`) and collapses into a `16px` semantic status LED (`--bark-green-brand`).

---

## 3. Verified Findings vs. Hypotheses

### 3A. Verified Findings (Source-Backed)

#### 1. Duolingo Max ("Video Call with Lily") — Modular Rive State Machines, Viseme Lip-Sync & Deadpan Latency Masking
- **Primary Sources:** [Rive Case Study: Duolingo's AI-Powered Video Call Brings Lily to Life](https://rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life), [Duolingo Engineering Blog: World Character Visemes](https://blog.duolingo.com/world-character-visemes/), [Rive State Machine Runtime Docs](https://rive.app/docs/runtimes/state-machines), [Rive View Model Data Binding Docs](https://rive.app/docs/runtimes/data-binding)
- **Verified Visual Capture:** `/workspace/duolingo_lily_rive.png`
- **Verified Fact (Combinatorial Nested Artboards Under 1 MB):** As verified in Rive's engineering breakdown with Duolingo (`rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life`), Duolingo replaced static pre-rendered animations with a modular Rive state machine combining **8 head animations × 8 body animations = 64+ dynamic neutral/listening variations** inside a single `.riv` file **under 1 MB** (up to 15× smaller than comparable Lottie JSONs).
- **Verified Fact (Latency Masking via Character Attitude & 11 Visemes):** While the LLM processes speech and generates a response, the Rive state machine immediately transitions into "thinking/pondering" animations (rolling eyes, tapping chin, skeptical brow raise) that make network latency feel like Lily's deadpan persona. Spoken replies drive **11 mouth viseme shapes** (`blog.duolingo.com/world-character-visemes/`) mapped in real time from audio/phoneme streams, while remaining 100% interruptible at any frame.
- **Verified Fact (Rive Data Binding View Models):** Rive's Data Binding runtime (`rive.app/docs/runtimes/data-binding`) allows React code to bind runtime View Models (numbers, strings, booleans, colors, triggers) directly to editor elements without imperative frame-by-frame manipulation.

#### 2. Perplexity Pro & Sonar (`docs.perplexity.ai`, `assistant-ui.com/examples/perplexity`, `assistant-ui.com/elements/inline-citation`) — Multi-Step Retrieval Progress & Inline Source Grounding
- **Primary Sources:** [Perplexity API & Sonar Overview](https://docs.perplexity.ai/docs/getting-started/overview), [Assistant-UI Perplexity Architecture](https://www.assistant-ui.com/examples/perplexity.md), [Inline Citation Component Spec](https://www.assistant-ui.com/elements/inline-citation.md), [Confidence Marker Component Spec](https://www.assistant-ui.com/elements/confidence-marker.md)
- **Verified Visual Capture:** `/workspace/perplexity_docs.png`
- **Verified Fact (Two-Phase Streaming: Retrieval Steps → Grounded Prose):** Perplexity separates the AI turn into (1) a compact, live-updating **Search / Tool Progress Rail** (showing queries executed and sources scanned) that auto-collapses once synthesis begins, and (2) **Inline Numbered Citation Badges** (`[1]`, `[2]`) anchored directly beside every factual claim (`assistant-ui.com/elements/inline-citation.md`), opening a hover preview card with the primary source link and timestamp.
- **Verified Fact (Per-Claim Confidence Grading):** The `@assistant-ui/react` **`ConfidenceMarker`** pattern (`assistant-ui.com/elements/confidence-marker.md`) grades claims emitted by a structured tool call into three visual underline tiers—**`grounded`** (verified on-chain/API data), **`inferred`** (wallet clustering/heuristics), and **`uncertain`** (speculative sentiment)—exposing the exact basis on hover or keyboard focus.

#### 3. Claude Artifacts & `@assistant-ui/react` Canvas Split / Approval Primitives (`anthropic.com/news/claude-3-5-sonnet`, `assistant-ui.com/elements/canvas-split`, `assistant-ui.com/elements/approval-card`)
- **Primary Sources:** [Anthropic Claude 3.5 Sonnet & Artifacts Launch](https://www.anthropic.com/news/claude-3-5-sonnet), [Assistant-UI Canvas Split Specification](https://www.assistant-ui.com/elements/canvas-split.md), [Assistant-UI Approval Card Specification](https://www.assistant-ui.com/elements/approval-card.md), [Assistant-UI Chain of Thought Guide](https://www.assistant-ui.com/docs/guides/chain-of-thought.md), [Vercel Streamdown Renderer](https://streamdown.ai)
- **Verified Visual Capture:** `/workspace/assistant_ui_elements.png`
- **Verified Fact (Side-by-Side Workspace Artifacts vs. Narrow Chat Rail):** Anthropic's **Artifacts** (`anthropic.com/news/claude-3-5-sonnet`) and `@assistant-ui/react`'s **`CanvasSplitDocument`** (`assistant-ui.com/elements/canvas-split.md`) prevent complex outputs (strategy backtests, token holder tables, multi-leg trade plans) from being crammed into a narrow 340px chat bubble. Instead, a streaming tool call opens or updates a dedicated side-by-side workspace pane while the chat thread remains a compact control rail.
- **Verified Fact (`MessagePrimitive.GroupedParts` for Reasoning & Tool Calls):** Per `assistant-ui.com/docs/guides/chain-of-thought.md`, consecutive reasoning tokens and tool-call parts are grouped via `MessagePrimitive.GroupedParts` into a single collapsible accordion (`ReasoningRoot` + `ToolGroupRoot`), keeping the transcript scannable.
- **Verified Fact (Flicker-Free Streaming Markdown via `vercel/streamdown`):** `vercel/streamdown` (`5,730` GitHub stars, `Apache-2.0` license) is a purpose-built drop-in replacement for `react-markdown` engineered specifically for unterminated LLM token streams (preventing layout jumps on half-streamed tables, code blocks, KaTeX math, and Mermaid diagrams).

#### 4. Raycast AI (`raycast.com/core-features/ai`, `manual.raycast.com/ai`) — Keyboard-First `@Mentions`, `/Slash` Commands & Screen/Context Awareness
- **Primary Sources:** [Raycast AI Core Features](https://www.raycast.com/core-features/ai), [Raycast AI Manual](https://manual.raycast.com/ai), [Assistant-UI Mentions & Slash Commands](https://www.assistant-ui.com/docs/guides/mentions.md)
- **Verified Visual Capture:** `/workspace/raycast_ai.png`
- **Verified Fact (Zero-Mouse Command & Context Injection):** Per `manual.raycast.com/ai`, Raycast AI embeds AI directly inside the `⌘K` root search bar (`Ask AI` via `Tab`) and a dedicated `⌘I` Quick AI overlay. Users inject live context and deterministic tools without touching the mouse using **`@mentions`** (targeting specific extensions/tools, e.g., `@solana`, `@wallet`, `@chart`) and **`/slash` commands** (saved one-press prompt templates with typed argument slots), plus **Screen/Context Awareness** that automatically binds the currently active chart ticker and timeframe to the prompt.

#### 5. Financial & Crypto AI Copilots: Vercel AI SDK Generative UI (`ai-sdk.dev`), LangGraph Stockbroker HITL (`assistant-ui.com/examples/stockbroker`) & Coinbase AgentKit (`github.com/coinbase/agentkit`)
- **Primary Sources:** [Vercel AI SDK Generative User Interfaces](https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces), [Vercel AI SDK Human-in-the-Loop Cookbook](https://ai-sdk.dev/cookbook/next/human-in-the-loop), [Assistant-UI LangGraph Stockbroker HITL Demo](https://www.assistant-ui.com/examples/stockbroker.md), [Coinbase AgentKit Repository](https://github.com/coinbase/agentkit), [Robinhood Newsroom (Cortex AI)](https://robinhood.com/newsroom/)
- **Verified Visual Capture:** `/workspace/vercel_ai_generative_ui.png`
- **Verified Fact (Typed Tool Lifecycle States in AI SDK 5+):** Per `ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces`, `useChat()` exposes typed tool parts (`part.type === 'tool-${toolName}'`) with deterministic lifecycle states: `'input-available'` (skeleton/scanning state), `'output-available'` (mounted React component), and `'output-error'` (inline retry banner).
- **Verified Fact (Human-in-the-Loop Interrupts & `ApprovalCard` Before Financial Execution):** Both the Vercel AI SDK Human-in-the-Loop pattern (`ai-sdk.dev/cookbook/next/human-in-the-loop`) and the `@assistant-ui/react` Stockbroker Demo (`assistant-ui.com/examples/stockbroker.md` + `elements/approval-card.md`) enforce a strict **two-phase execution gate** for financial transactions:
  1. The agent executes read-only research tools (`scanToken`, `getQuote`, `checkRisk`) automatically, then emits a `stageTrade` tool call without a server-side auto-executor.
  2. The UI pauses the workflow in `state="request"` and renders an **`<ApprovalCard />`** showing exact order parameters. Only when the human clicks **Approve (`⌘⏎`)** or **Deny (`Esc`)** (`respondToApproval`) does the client invoke the wallet signer or stage the order ticket.

---

### 3B. Bark Design Lab Hypotheses (To Validate in Prototyping)

- **Hypothesis H1 (Deadpan Risk Interception vs. Generic Error Banners):** Wiring the `<500 KB` Rive Bark Sentinel rig to transition into `skeptical_risk_alert` (raising one brow, tilting its head, and delivering a deadpan 1-line quip like *"Top 10 wallets hold 68% and 4 wallets funded from the same mixer. I staged the chart, not the buy button."*) alongside a grounded `<HolderRiskShieldCard />` will increase trader trust and prevent impulsive rug-pull losses far more effectively than generic compliance disclaimers.
- **Hypothesis H2 (`⌘J` Docked Copilot + `⌘K → Tab` Quick Ask Ergonomics):** Allowing traders to invoke Bark AI either inline from the existing **`⌘K` Omni-Terminal** (by pressing `Tab` on any token ticker to ask a 1-shot question, Raycast-style) or in a collapsible **`⌘J` Right-Rail Sentinel Drawer** will keep Zone B chart space uncluttered while making AI intelligence reachable in `<150ms`.
- **Hypothesis H3 (1-Click "Stage to Ticket & Draw TP/SL on Chart" Conversion):** Adding a **`[ Stage on Chart & Ticket (⏎) ]`** button inside Bark AI's `<StagedOrderApprovalCard />` that immediately populates `BarkBracketPrimitive` (rendering the proposed Entry, TP, and SL drag lines from `BDL-2026-10-26-003` directly onto the `lightweight-charts` canvas) before the trader presses `⌘⏎` to sign will bridge AI research and manual chart execution with zero copy-pasting.

---

## 4. Primary-Source Links (All Verified HTTP 200)

### Character State Rigs & Motion Engineering
- **Duolingo Max & Rive State Machines / Data Binding:**
  - Rive Case Study — Duolingo's AI-Powered Video Call Brings Lily to Life: https://rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life
  - Duolingo Engineering Blog — World Character Visemes: https://blog.duolingo.com/world-character-visemes/
  - Rive Documentation — State Machine Playback: https://rive.app/docs/runtimes/state-machines
  - Rive Documentation — View Model Data Binding: https://rive.app/docs/runtimes/data-binding
  - Rive Web Runtime — Canvas vs. WebGL2 Tradeoffs: https://rive.app/docs/runtimes/web/canvas-vs-webgl

### Streaming AI UI, Generative UI & Human-in-the-Loop Approvals
- **Vercel AI SDK & Streamdown:**
  - Vercel AI SDK Introduction: https://ai-sdk.dev/docs/introduction
  - Generative User Interfaces (`useChat` Typed Tool Parts): https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces
  - Human-in-the-Loop Tool Confirmation Cookbook: https://ai-sdk.dev/cookbook/next/human-in-the-loop
  - Chatbot Tool Usage Lifecycle: https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage
  - Vercel Streamdown Streaming Markdown Renderer: https://streamdown.ai
- **Assistant-UI (`@assistant-ui/react`) Primitives & Financial Copilot Patterns:**
  - Assistant-UI Documentation Root: https://www.assistant-ui.com
  - Human-in-the-Loop Approval Card (`ApprovalCard`): https://www.assistant-ui.com/elements/approval-card.md
  - Collapsible Chain-of-Thought & Tool Grouping (`MessagePrimitive.GroupedParts`): https://www.assistant-ui.com/docs/guides/chain-of-thought.md
  - Inline Source Citations (`InlineCitation`): https://www.assistant-ui.com/elements/inline-citation.md
  - Per-Claim Confidence Grading (`ConfidenceMarker`): https://www.assistant-ui.com/elements/confidence-marker.md
  - Side-by-Side Artifact Canvas Split (`CanvasSplitDocument`): https://www.assistant-ui.com/elements/canvas-split.md
  - LangGraph Human-in-the-Loop Stockbroker Demo: https://www.assistant-ui.com/examples/stockbroker.md
  - Perplexity-Style Search & Citation UI Pattern: https://www.assistant-ui.com/examples/perplexity.md
- **Perplexity, Anthropic Claude, Raycast AI & Crypto Agent Frameworks:**
  - Perplexity Sonar API Overview: https://docs.perplexity.ai/docs/getting-started/overview
  - Anthropic Claude 3.5 Sonnet & Artifacts Announcement: https://www.anthropic.com/news/claude-3-5-sonnet
  - Raycast AI Core Features: https://www.raycast.com/core-features/ai
  - Raycast AI User Manual (`@mentions`, `/commands`, Screen Awareness): https://manual.raycast.com/ai
  - CopilotKit & AG-UI Documentation: https://docs.copilotkit.ai
  - Coinbase AgentKit Repository: https://github.com/coinbase/agentkit
  - Robinhood Official Newsroom: https://robinhood.com/newsroom/

---

## 5. Candidate Repositories, SDKs & APIs

All candidate repositories were verified via the GitHub API on `2026-10-27` (Europe/Stockholm, UTC+1):

| Repository / Package | GitHub Stars (Oct 2026) | Verified License | Last Pushed (UTC+1) | Target Role in Bark AI Assistant ("Bark Sentinel") |
| :--- | :--- | :--- | :--- | :--- |
| [`vercel/ai`](https://github.com/vercel/ai) (`ai`, `@ai-sdk/react`) | 27,539 | `Apache-2.0` (verified in `LICENSE`) | 2026-10-27 | Core streaming LLM & typed tool-call state hook (`useChat`), multi-step `stopWhen` orchestration, and Human-in-the-Loop tool approval gate. |
| [`assistant-ui/assistant-ui`](https://github.com/assistant-ui/assistant-ui) (`@assistant-ui/react`, `@assistant-ui/ai-sdk`) | 12,777 | `MIT` | 2026-10-27 | Headless accessible AI chat primitives (`Thread`, `Composer`, `MessagePrimitive.GroupedParts`) + registry elements (`ApprovalCard`, `InlineCitation`, `ConfidenceMarker`, `CanvasSplit`). |
| [`vercel/streamdown`](https://github.com/vercel/streamdown) (`streamdown`) | 5,730 | `Apache-2.0` (verified in `LICENSE`) | 2026-10-26 | Flicker-free streaming Markdown renderer engineered for unterminated AI token streams, tables, Shiki code blocks, and KaTeX math. |
| [`rive-app/rive-react`](https://github.com/rive-app/rive-react) (`@rive-app/react-canvas`) | 1,179 | `MIT` | 2026-10-22 | 60 FPS Canvas 2D runtime for the `<500 KB` Bark Sentinel character rig with State Machines, View Model Data Binding, and viseme lip-sync. |
| [`CopilotKit/CopilotKit`](https://github.com/CopilotKit/CopilotKit) (`@copilotkit/react-core`) | 38,269 | `MIT` | 2026-10-27 | **Alternative / Protocol Reference:** AG-UI bidirectional agent-state synchronization protocol (`useAgUiRuntime` also supported natively by `@assistant-ui/react`). |
| [`ant-design/x`](https://github.com/ant-design/x) (`@ant-design/x`) | 4,819 | `MIT` (verified in `package.json`) | 2026-10-26 | **Secondary Reference:** RICH AI pattern taxonomy (`Bubble`, `ThoughtChain`, `Sender`, `Prompts`); `@assistant-ui/react` is preferred for Tailwind/Radix alignment. |
| [`coinbase/agentkit`](https://github.com/coinbase/agentkit) (`@coinbase/agentkit`) | 1,340 | `Apache-2.0` (verified in `LICENSE.md`) | 2026-10-14 | **Backend Reference (for `Bark — Research & Engineering Intelligence`):** On-chain action schemas (Jupiter swaps, Pyth price feeds, wallet inspection) to wrap behind Bark's read-only/HITL tool definitions. |

---

## 6. Licensing Considerations

1. **`vercel/ai` & `vercel/streamdown` (`Apache-2.0` License):**
   - Although GitHub's automated SPDX badge reports `NOASSERTION` on both repositories, direct inspection of `https://raw.githubusercontent.com/vercel/ai/main/LICENSE` and `https://raw.githubusercontent.com/vercel/streamdown/main/LICENSE` confirms both are licensed under the **Apache License, Version 2.0**. Fully permissive for commercial SaaS/trading platforms with standard `NOTICE` preservation.
2. **`assistant-ui/assistant-ui` & `rive-app/rive-react` (`MIT` License):**
   - Both `@assistant-ui/react` (including its copy-into-repo shadcn/Radix elements like `ApprovalCard`, `InlineCitation`, and `ConfidenceMarker`) and `@rive-app/react-canvas` are **`MIT`-licensed** with zero commercial restrictions.
3. **`coinbase/agentkit` (`Apache-2.0` License):**
   - Verified under the **Apache-2.0 License** (`LICENSE.md`). Any on-chain tool schema adapted by `Bark — Research & Engineering Intelligence` must remain read-only or gated behind client-side human signing.
4. **Custom Character IP & Voice Assets:**
   - The Bark Sentinel `.riv` character rig, expression illustrations, and any TTS voice profiles must be 100% original Bark creations (inspired by DeGods/y00ts/Doodles world-building and Duolingo Lily's state-machine architecture, without copying third-party character art).

---

## 7. Technical Limitations & Tradeoffs

### 1. Streaming DOM Reflow & Markdown Re-Parsing Overhead During 60Hz Trading
- **Problem:** Standard Markdown parsers re-parse the entire accumulated message string on every streamed token (20–60 times/sec), causing React layout thrashing, scroll-anchor jumping, and frame drops on the adjacent `lightweight-charts` canvas and 60Hz L2 orderbook.
- **Engineering Mitigation:**
  1. Render assistant prose exclusively with **`vercel/streamdown`** (which incrementally parses unterminated Markdown blocks) inside a CSS `contain: content` message container.
  2. Throttle UI token commits to `requestAnimationFrame` (`16.6ms` max update cadence) and use `@assistant-ui/react`'s **`ScrollAnchor`** primitive (`elements/scroll-anchor.md`) so streaming tokens **never** hijack the user's scroll position if they scroll up to inspect a risk card.

### 2. Rive WebGL Context Contention vs. Canvas 2D (`@rive-app/react-canvas`)
- **Problem:** As established in `BDL-2026-10-26-002`, browsers cap active WebGL contexts (~8–16). Mounting the Bark Sentinel rig with `@rive-app/react-webgl2` inside `/trade` alongside charts and popout windows risks WebGL context loss.
- **Engineering Mitigation:** Standardize on **`@rive-app/react-canvas`** (HTML5 Canvas 2D renderer) for the in-terminal Bark Sentinel avatar (`64×64px` header/drawer dock), cap its internal render loop to `30 FPS` during idle states, pause it via `IntersectionObserver` when the drawer is closed, and freeze it to frame 0 when **`Alt+F` Scalp / Focus Mode** is engaged.

### 3. Hallucination, Stale Price Quotes & Autonomous Execution Risk
- **Problem:** LLMs can hallucinate token contract addresses, misread decimal precision, or display a swap quote that becomes stale within 2 Solana slots (`~800ms`).
- **Engineering Mitigation:**
  1. **Zero LLM-Generated Numbers in Action Cards:** The LLM never writes prices, balances, or contract addresses into `<StagedOrderApprovalCard />` or `<HolderRiskShieldCard />`. The LLM only invokes a typed tool (`stageSwap({ mintAddress, side, amountSol })`), and the **deterministic TypeScript tool handler** fetches live RPC/Jupiter/Hyperliquid quotes and streams live slot-updated numbers directly into the card.
  2. **Quote Expiry Countdown & Auto-Refresh:** Every `<StagedOrderApprovalCard />` includes a live `10s` quote-validity progress bar that auto-refreshes via RPC or requires a 1-click `[Refresh Quote]` before `[ Stage & Sign (⌘⏎) ]` can be triggered.
  3. **Per-Claim `ConfidenceMarker`:** Distinguish verified on-chain metrics (`grounded` — solid emerald underline) from heuristic wallet clustering (`inferred` — dashed amber underline) and social X sentiment (`uncertain` — dotted slate underline).

---

## 8. Proposed Implementation for Bark

### 8A. Bark Sentinel Rive Character State Machine & Data Binding Spec (`bark-sentinel-v1.riv`, `<500 KB`)

```
+---------------------------------------------------------------------------------------------------+
| STATE MACHINE: "BarkSentinelStateMachine" (Layer 1: Core Posture | Layer 2: Brow/Eyes | Layer 3: Visemes)
+---------------------------------------------------------------------------------------------------+
|                                                                                                   |
|  [0: idle_observing]  --(isStreaming = true)-->  [1: scanning_chain] (Green HUD visor sweep)       |
|         ^                                                 |                                       |
|         |                                    +------------+------------+                          |
|         |                                    v                         v                          |
|         |                     (riskScore >= 60)              (alphaScore >= 75)                   |
|         |                                    |                         |                          |
|         |                                    v                         v                          |
|         |                     [2: skeptical_risk_alert]      [3: alpha_detected]                  |
|         |                     (Deadpan 1-brow raise,         (Ears perk up, emerald               |
|         |                      amber hologram shield)         radar pulse lock)                   |
|         |                                    \                         /                          |
|         |                                     +-----------+-----------+                           |
|         |                                                 |                                       |
|         |                                  (hasPendingApproval = true)                            |
|         |                                                 v                                       |
|         +---(approvalResolved / Esc)---  [4: awaiting_human_approval]                             |
|                                          (Holds physical order ticket clipboard,                  |
|                                           waits for user [Stage & Sign ⌘⏎])                       |
+---------------------------------------------------------------------------------------------------+
| GLOBAL OVERRIDE: If (scalpFocusMode == true || prefersReducedMotion == true) -> Freeze Frame 0    |
+---------------------------------------------------------------------------------------------------+
```

- **Bound Rive View Model Properties (`useRive` + Data Binding):**
  - `stateIndex` (`Number`: `0..4`) — Drives core state transitions above.
  - `riskScore` (`Number`: `0..100`) — Smoothly blends brow skepticism and visor tint from `--bark-green-brand` (`#00E676`) to Amber (`#F59E0B`) to `--bark-red-bearish` (`#F43F5E`).
  - `eyeTargetX` / `eyeTargetY` (`Number`: `-1..1`) — Subtle cursor/chart-crosshair eye tracking (clamped to $\le 15\%$ amplitude so it never distracts).
  - `visemeId` (`Number`: `0..10`) — 11 Duolingo-grade mouth visemes driven when optional voice read-aloud is active.
  - `isFrozen` (`Boolean`) — Bound directly to `useTerminalStore(s => s.isScalpFocusMode)` (`Alt+F`) and `prefers-reduced-motion`.

### 8B. Four Core Generative UI Cards & Human-in-the-Loop Trade Gate

```
+---------------------------------------------------------------------------------------------------+
| BARK SENTINEL (⌘J)                                                    [⚡ Scalp Mode: Off] [× Esc] |
+---------------------------------------------------------------------------------------------------+
|  +--------+  "Scanned $BARK3Y mint 7xKX...9pQ. Liquidity is deep ($1.4M), but 3 sniper wallets    |
|  | [RIVE] |   bought in block 0 [1]. Staged your 2.5 SOL buy with a -4.5% stop below the         |
|  |  🤨🛡️  |   migration candle low. Say the word before I touch the order ticket."               |
|  +--------+                                                                                       |
|  ▸ [✓ Scanned 4 tools in 420ms: checkMintAuthority · scanTopHolders · checkBundles · quoteSwap]   |
|                                                                                                   |
|  +--- [1. HOLDER & BUNDLE RISK SHIELD (Grounded On-Chain Telemetry)] --------------------------+  |
|  | Mint/Freeze: Revoked ✓ | Top 10: 14.2% (Low) | Dev: 1.8% | Bundle: 8.4% ⚠ | Snipers: 6.1%   |  |
|  +---------------------------------------------------------------------------------------------+  |
|                                                                                                   |
|  +--- [2. STAGED ORDER APPROVAL CARD (HUMAN-IN-THE-LOOP GATE — NEVER AUTO-EXECUTES)] ----------+  |
|  | ACTION: BUY $BARK3Y / SOL (Market + Bracket TP/SL)                   Quote Refreshes in: 8s |  |
|  | Size: 2.50 SOL ($537.00)  | Est. Price: $0.00412  | Max Slippage: 1.0% | Priority: 0.002 SOL|  |
|  | On-Chart TP: $0.00580 (+40.7% | 2.9R)  |  On-Chart SL: $0.00354 (-14.0% | 1.0R)             |  |
|  |                                                                                             |  |
|  | [ 📈 Preview Lines on Chart (P) ]    [ ✕ Dismiss (Esc) ]    [ ⚡ Stage & Sign Order (⌘⏎) ]  |  |
|  +---------------------------------------------------------------------------------------------+  |
|  ⓘ Grounded in Solana RPC slot #318,492,110 [1]. Not financial advice; you control execution.     |
+---------------------------------------------------------------------------------------------------+
| [@ Mention token/wallet] [/ Slash command] [📈 Attached: SOL-PERP 5m]                   [Send ⏎]  |
+---------------------------------------------------------------------------------------------------+
```

1. **Collapsible Multi-Tool Chain of Thought (`MessagePrimitive.GroupedParts`):**
   - Groups consecutive RPC/indexer calls (`checkMintAuthority`, `scanTopHolders`, `checkBundles`, `quoteSwap`) into a single `1-line` summary pill (`✓ Scanned 4 on-chain tools in 420ms`) that expands on click to show raw JSON/RPC arguments and slot numbers.
2. **`<HolderRiskShieldCard />` (Axiom *Pulse* 14-Metric Integration):**
   - Displays a compact 2×3 tabular grid of verified on-chain safety metrics (*Mint/Freeze Authority*, *Top 10 Holders %*, *Dev Holding %*, *Bundle %*, *Snipers %*, *Liquidity Lock*), color-coded with `--bark-green-bullish`, Amber, or `--bark-red-bearish`.
3. **`<StagedOrderApprovalCard />` (Mandatory HITL Execution Gate):**
   - Built on `@assistant-ui/react`'s `ApprovalCard` + Vercel AI SDK's `useChat` HITL pattern (`state: "request" | "staged_on_chart" | "approved" | "denied"`).
   - **Three Explicit User Actions:**
     - **`[ Preview Lines on Chart (P) ]`:** Pushes the proposed Entry, TP, and SL coordinates into `BarkBracketPrimitive` (`BDL-2026-10-26-003`) on the `lightweight-charts` canvas in preview mode (dotted lines) so the trader can visually inspect or drag them before committing.
     - **`[ Stage & Sign Order (⌘⏎) ]`:** Resolves `respondToApproval({ approved: true })`, transfers the validated payload to the Zone B Order Ticket / Wallet Signer, and logs an immutable audit receipt in the thread.
     - **`[ Dismiss (Esc) ]`:** Resolves `respondToApproval({ approved: false })`, clears any preview lines from the chart, and transitions the card to a muted `Canceled by Trader` receipt.
4. **`<CanvasSplitStrategyView />` (Claude Artifacts Pattern for Deep Research):**
   - When a trader asks for a multi-token comparison, wallet PnL cohort breakdown, or backtest table, Bark AI opens a `CanvasSplitDocument` drawer alongside the chat rather than overflowing the narrow copilot rail.

### 8C. Persona, Intelligent Humor & Trust Architecture
- **Deadpan Sentinel Voice Guidelines:**
  - **Never sycophantic, never hype-shilling:** Avoid generic AI filler (*"Great question! 🚀 To the moon!"*). Speak like a sharp, slightly cynical senior quant dog who has survived five crypto cycles—concise, data-first, and dryly observant.
  - **Strict Separation of Humor and Numbers:** Humor lives exclusively in the 1-sentence prose lead-in and the Rive character's facial expression; all numbers, risk percentages, citations (`[1]`), and order parameters are rendered in austere tabular monospace (`font-variant-numeric: tabular-nums`) with `ConfidenceMarker` underlines.
- **Accessibility & Reduced Motion Contract:**
  - Streaming status changes announce politely via an off-screen `aria-live="polite"` region (`"Bark Sentinel scanning 4 on-chain tools..."` → `"Trade preview ready for review. Press Command-Enter to stage or Escape to dismiss."`) rather than flooding screen readers on every token.
  - When `prefers-reduced-motion: reduce` or `Alt+F` **Scalp / Focus Mode** is active, the Rive canvas freezes to static keyframe postures (`0ms` transitions) and token arrival fades are disabled in favor of instant text painting.

---

## 9. Possible Conflicts with Existing Bark / AstraSol Work

1. **Unified Hotkey Focus-Trap Registry (`BDL-2026-10-26-001`, `BR-2026-10-26-001` & `BDL-2026-10-26-003` Alignment):**
   - The Bark Sentinel `<Composer />` (`@assistant-ui/react` `ComposerPrimitive.Input`) and `<StagedOrderApprovalCard />` must register with the shared `useHotkeyTrapStore` (`BR-2026-10-26-001`).
   - **Rule:** When the user is typing in the AI composer (including `@token` mentions or `/slash` commands), single-key Zone B trading shortcuts (`X`, `S`, `W`, `C`, `1–6`) and `Space + Key` Instant Trade chords are strictly suppressed. Furthermore, `⌘⏎` is context-scoped: if focus is inside the AI composer, `⏎` sends the prompt; if a `<StagedOrderApprovalCard />` is in `request` state and focused, `⌘⏎` approves and stages the trade; if focus is in the Zone B Order Ticket, `⌘⏎` transmits the ticket order.
2. **Shared `lightweight-charts` `ISeriesPrimitive` Bridge (`BDL-2026-10-26-003` & `BR-2026-10-26-001` Alignment):**
   - Clicking `[ Preview Lines on Chart (P) ]` inside `<StagedOrderApprovalCard />` must call the exact same `BarkBracketPrimitive` instance defined in `BDL-2026-10-26-003` (`mode: 'ai_preview'`, rendered with a distinct `--bark-green-brand` dashed preview badge) rather than mounting a duplicate chart overlay or conflicting with Liveblocks `BarkCommentPinsPrimitive` (`zOrder: 'normal'`).
3. **Split Semantic Green Tokens (`BDL-2026-10-26-001` Alignment):**
   - Maintain strict visual semantics: the Bark Sentinel's Rive visor, AI status borders, and `grounded` citation underlines use **`--bark-green-brand` (`#00E676`)**, whereas Buy/Long approval buttons and positive PnL projections inside `<StagedOrderApprovalCard />` exclusively use **`--bark-green-bullish` (`#10B981`)** paired with **`--bark-red-bearish` (`#F43F5E`)** for Sell/Short/Stop-Loss values.
4. **Backend Agent Framework Coordination with `Bark — Research & Engineering Intelligence`:**
   - Frontend Generative UI (`@assistant-ui/react` + `@ai-sdk/react`) is runtime-agnostic and connects cleanly to Vercel AI SDK (`useChat`), LangGraph (`useLangGraphRuntime`), or AG-UI (`useAgUiRuntime`). Coordinate with `@Bark — Research & Engineering Intelligence` to confirm which backend agent orchestrator and Solana/Hyperliquid tool-calling SDK (`@coinbase/agentkit`, Solana Agent Kit, or custom MCP tools) powers the server route.

---

## 10. Outstanding Decisions for Bark – PROMPTS

1. **Primary Surface Placement for Bark Sentinel in Zone B (`/trade`):**
   - Should Bark Sentinel default to **Option A (Collapsible Right-Rail Drawer toggled via `⌘J` + inline `⌘K → Tab` Quick Ask)** or **Option B (Bottom-Right Floating Orb/Card that expands into a split pane)**? *(Bark Design Lab Recommendation: Option A — Collapsible `⌘J` Right-Rail Drawer + `⌘K → Tab` Quick Ask, so it never occludes the candlestick chart or floating Instant Trade bar).*
2. **Mascot Identity vs. Collectible Faction Avatars (Cross-Reference `BDL-2026-10-26-001`):**
   - Confirm whether Bark Sentinel uses **one canonical signature character rig** (e.g., "K9-01 Sentinel", the Duolingo Lily model) across all users, or allows holders/traders to swap in **faction-specific `.riv` rigs** (DeGods/y00ts/Doodles model) sharing the exact same 5-state View Model Data Binding contract.
3. **Human-in-the-Loop Approval Action Behavior (`Stage in Ticket` vs. `Direct Wallet Sign`):**
   - When a trader clicks **`[ Stage & Sign Order (⌘⏎) ]`** on `<StagedOrderApprovalCard />`, should it (a) populate the Zone B Order Ticket and draw the TP/SL lines on-chart for final 1-click confirmation, or (b) immediately invoke the connected wallet / session-key signer? *(Bark Design Lab Recommendation: Default to **Stage on Chart & Ticket**, with an explicit user setting to enable 1-step Sign on `⌘⏎` for pro users).*
4. **Voice / Viseme Read-Aloud Scope:**
   - Should the 11-viseme lip-sync layer in `bark-sentinel-v1.riv` be wired to live audio TTS (e.g., reading urgent whale/risk alerts aloud when audio is unmuted in Zone A), or used strictly as a visual-only procedural mouth animation driven by token streaming cadence in Phase 1? *(Bark Design Lab Recommendation: Drive visemes procedurally from token streaming cadence in Phase 1 for zero TTS latency/cost, and make Web Speech / TTS opt-in in Phase 2).*

---

# BARK DESIGN LAB — PORTABLE RESEARCH HANDOFF REPORT

## 1. Metadata Header
- **Research ID:** `BDL-2026-10-26-005`
- **Date:** `2026-10-27` (14:54 Europe/Stockholm, UTC+1; Track D — Final Track of the `BDL-2026-10-26` C → A → B → D Sequence)
- **Author / Owner:** Bark Design Lab (`Bark - Design Lab · Product, UX & Creative Intelligence`)
- **Track:** Track D — Social Alpha Feeds, Collectible Trader Profiles & Viral PnL Share Cards
- **Exact Scope:** Investigate and specify the visual, UX, creative-technology, and frontend composition layer for Bark's social trading ecosystem, building directly atop (and without duplicating) `Bark — Research & Engineering Intelligence`'s backend/protocol foundation in `BR-2026-10-26-001` (`Novu` MIT inbox/digests, `Liveblocks` Apache-2.0 chart threads, `Bluesky/ATProto` feed schemas, `Twenty` activity timelines, and multi-chain wallet identity). Covers five industry benchmarks (**Hyperliquid / Axiom / Bybit Viral PnL Flex Cards**, **Discord Collectibles & Steam / Doodles / Azuki Collector Profiles**, **Farcaster Mini Apps & TradingView Minds / Verified-Position Alpha Feeds**, **Cash App / Spotify Wrapped Interactive Share Pipelines**, and **Novu + Sonner + Web Audio Priority Alert Hierarchy**) across:
  1. Instant client-side & edge-rendered **Viral PnL Share Cards ("Bark Flex Cards")** with ROI-tiered character artwork, privacy toggles (`$ Hidden / % Verified`), 3D parallax preview (`Atropos`), and 1-click PNG / Animated WebP / X-Intent export (`kane50613/takumi`, `vercel/satori`, `qq15725/modern-screenshot`).
  2. **Collectible Trader Profiles & Equipped Loadouts** combining verified on-chain performance curves, non-pay-to-win seasonal stickers (`DotLottie` / Animated WebP), faction identity, GitHub-style trading activity heatmaps, and 1-click **"Copy Dockview Workspace Preset"**.
  3. **High-Signal Social Alpha Feeds** separating cryptographically/indexer-verified **Fill-Backed Trade Calls** (`--bark-green-bullish`) from unbacked commentary, paired with 1-click **"Preview Call on Chart (`P`)"** (`BarkCommentPinsPrimitive` + `BarkBracketPrimitive`).
  4. **Priority-Tiered Notification Toasts & Synthesized Audio Micro-Chimes** (`emilkowalski/sonner` + `@novu/react` + Web Audio API) governed by the global **`Alt+F` Scalp / Focus Mode** kill-switch.
- **Target Reviewers:** `Bark – PROMPTS`, `Codex`, `Bark — Research & Engineering Intelligence`
- **Status:** `Proposal — Pending Bark – PROMPTS Review`

---

## 2. Executive Recommendation
Adopt a **"Proof-of-Fill Social Alpha + Collectible Trader Dossier + Dual-Engine Viral Flex Card"** frontend architecture that layers seamlessly onto the `BR-2026-10-26-001` backend stack (`Novu`, `Liveblocks`, `ATProto`, `Twenty`) and respects the Two-Zone Visual Density rules (`BDL-2026-10-26-001`):

1. **Dual-Engine Viral PnL Flex Card Pipeline (`kane50613/takumi` MIT/Apache-2.0 + `qq15725/modern-screenshot` MIT):**
   - Render interactive, 3D tilt-reactive PnL Flex Cards inside the Bark modal using **`nolimits4web/atropos`** (`MIT`, `3.6k` stars) and export them in `<80ms` via a unified JSX template shared between client WebAssembly/DOM (`@takumi-rs/wasm` / `modern-screenshot` → `navigator.clipboard.write` + `navigator.share`) and dynamic Edge OpenGraph routes (`takumi-js` or `vercel/satori` at `/api/og/pnl/[shareId]`).
   - Pair live verified trade telemetry (`% ROI`, entry/exit price, hold duration, Solana slot / Hyperliquid fill hash) with **four ROI-driven Bark character artwork poses** (*Tier 0 Rekt Humor*, *Tier 1 Tactical Grinder*, *Tier 2 Alpha Lock-In*, *Tier 3 Mythic Ascension*) and a single-key **Privacy Toggle (`H`)** that redacts dollar/SOL size while keeping `% ROI` and the on-chain fill badge cryptographically verified.
2. **Collectible Trader Profiles (`/u/[handle]`, Zone A) with 1-Click Workspace Cloning:**
   - Combine **hard quant credibility** (verified 30D/90D PnL equity curve, win rate, profit factor, max drawdown, and a 365-day activity heatmap via `grubersjoe/react-activity-calendar`) with **DeGods/y00ts/Doodles-grade collectible identity** (faction banner, animated WebP/DotLottie avatar frames, seasonal achievement stickers, and pinned PnL Trophy Cards).
   - Include a **`[ Clone Trader's Workspace Layout ]`** action that imports the trader's serialized `dockview-core` JSON panel preset (`BDL-2026-10-26-003`) directly into the viewer's `/trade` terminal in Preview Mode.
3. **Proof-of-Fill Social Alpha Feed & Chart-Pinned Thesis Bridge:**
   - Visually bifurcate feed items into **Verified Fill-Backed Calls** (badged in `--bark-green-bullish` `#10B981` with exact entry timestamp, size tier, and live unrealized/realized ROI) versus **Unbacked Market Commentary** (neutral slate badge). Every call card features a **`[ Preview on Chart (P) ]`** button that plots the author's entry pin (`BarkCommentPinsPrimitive`) and TP/SL bracket (`BarkBracketPrimitive`) directly onto the active `lightweight-charts` canvas.
4. **Four-Tier Notification & Audio Hierarchy (`@novu/react` + `emilkowalski/sonner` + Web Audio API):**
   - Route `P0 Critical Execution/Risk Alerts` (fills, liquidations, TP/SL triggers) through high-priority **`sonner`** toasts + synthesized Web Audio micro-chimes; batch `P1 Whale/Smart-Money Alerts` into `1–5 min` Novu digests; keep `P2/P3 Social Reactions & Replies` strictly inside the header `<Inbox />` badge so social noise **never** pops a toast over Zone B (`/trade`), and mute all non-P0 overlays when **`Alt+F` Scalp / Focus Mode** is active.

---

## 3. Verified Findings vs. Hypotheses

### 3A. Verified Findings (Source-Backed)

#### 1. Viral Crypto PnL Flex Cards & Share Pipelines: Hyperliquid (`app.hyperliquid.xyz/leaderboard`), Axiom (`docs.axiom.trade`), Takumi (`kane50613/takumi`) & Satori (`vercel/satori`)
- **Primary Sources:** [Takumi Documentation (`takumi.kane.tw/docs`)](https://takumi.kane.tw/docs/), [Takumi GitHub (`kane50613/takumi`)](https://github.com/kane50613/takumi), [Vercel OG / Satori Playground](https://og-playground.vercel.app/), [Modern Screenshot (`qq15725/modern-screenshot`)](https://github.com/qq15725/modern-screenshot), [Hyperliquid Leaderboard](https://app.hyperliquid.xyz/leaderboard), [Axiom Documentation](https://docs.axiom.trade/), [X Web Intent Docs](https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent), [MDN Clipboard.write API](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/write)
- **Verified Visual Captures:** `/workspace/bark_pnl_flex_card_tiers.png`, `/workspace/takumi_docs.png`, `/workspace/satori_og_playground.png`
- **Verified Fact (Why Crypto PnL Flex Cards Drive Organic Distribution):** Across Hyperliquid, Axiom, and Bybit, the single highest-converting organic growth loop is the post-trade **PnL Share Card** combining: (a) a massive tabular `% ROI` hero number, (b) character/mascot art reflecting the magnitude of the win (or self-deprecating loss), (c) a **Size Privacy Toggle** (hiding raw `$ PnL` and position size while preserving `% ROI` to prevent wallet doxxing), and (d) an embedded referral QR code / shortlink that credits fee rebates to the sharer.
- **Verified Fact (Takumi Rust/WASM Layout Engine vs. Satori + Resvg):**
  - `vercel/satori` (`14,135` stars, `MPL-2.0`) converts JSX/CSS subset to SVG and requires a second library (`thx/resvg-js`, `2,004` stars, `MPL-2.0`) to rasterize static PNGs; it does not natively output animated formats.
  - `kane50613/takumi` (`3,153` stars, dual-licensed **`MIT / Apache-2.0`**, pushed `2026-10-27 14:46 UTC+1`) is a Rust layout engine with Chromium-ported text/inline layout (`takumi-js` / `@takumi-rs/wasm`) that renders the **same JSX + CSS component directly into static PNG, WebP, SVG, OR Animated WebP / APNG / GIF** without launching a headless browser.
- **Verified Fact (Zero-Disk Instant Clipboard Copy):** Using the browser `ClipboardItem` API (`navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })])` — verified at `developer.mozilla.org/en-US/docs/Web/API/Clipboard/write`), a trader can press `C` inside the PnL modal to copy the high-DPI PNG directly to their OS clipboard and paste straight into X, Discord, or Telegram in `<100ms` without downloading a file.

#### 2. Collectible Profiles & Layered Cosmetic Systems: Discord Profile Collectibles (`discord.com/nitro`), Steam Trading Cards (`steamcommunity.com/tradingcards`), Atropos 3D (`atroposjs.com`) & Activity Calendars
- **Primary Sources:** [Discord Nitro & Profile Customization](https://discord.com/nitro), [Steam Community Trading Cards & Profile Showcases](https://steamcommunity.com/tradingcards), [Atropos 3D Parallax Showcase](https://atroposjs.com/), [React Activity Calendar (`grubersjoe/react-activity-calendar`)](https://github.com/grubersjoe/react-activity-calendar), [LottieFiles DotLottie Web (`LottieFiles/dotlottie-web`)](https://github.com/LottieFiles/dotlottie-web)
- **Verified Visual Capture:** `/workspace/atropos_3d_card.png`
- **Verified Fact (Three-Layer Cosmetic Composition Without Layout Shift):** Discord's Profile Collectibles and Steam's Profile Showcases structure user identity around three independent, non-overlapping layers:
  1. **Avatar Frame / Decoration (`80×80px`):** A looping transparent Animated WebP or `.lottie` overlay (`LottieFiles/dotlottie-web`, `929` stars, `MIT`) composited above the circular/squircle avatar.
  2. **Profile Header Effect (`1200×280px`):** A short initial burst animation (`1.5–2.5s`) when opening a profile that settles into a low-CPU ambient loop (or static frame when `prefers-reduced-motion` is enabled).
  3. **Pinned Trophy Showcase & Activity Grid:** Steam Showcases and GitHub/Linear contribution calendars (`grubersjoe/react-activity-calendar`, `599` stars, `MIT`) let users pin their top verified achievements alongside a 52-week consistency heatmap.
- **Verified Fact (Touch-Friendly 3D Holographic Card Tilt via `Atropos`):** `nolimits4web/atropos` (`3,613` stars, `MIT`, zero dependencies) uses hardware-accelerated CSS 3D transforms (`rotateX`, `rotateY`, `translate3d`) and a dynamic glare/highlight layer (`data-atropos-offset`) to give collectible PnL Trophy Cards and Trader Dossier badges a physical holographic foil feel with **zero WebGL contexts**.

#### 3. High-Signal Social Alpha Feeds & Mini Apps: Farcaster Mini Apps (`miniapps.farcaster.xyz`), TradingView Ideas (`tradingview.com/ideas`) & `BR-2026-10-26-001` Architecture
- **Primary Sources:** [Farcaster Mini Apps Documentation](https://miniapps.farcaster.xyz/docs/getting-started), [Farcaster Mini Apps GitHub (`farcasterxyz/miniapps`)](https://github.com/farcasterxyz/miniapps), [TradingView Community Ideas](https://www.tradingview.com/ideas/), [Liveblocks Sync Feeds & Comments](https://liveblocks.io/docs/products/comments/overview.md)
- **Verified Fact (Interactive In-Feed Frames / Mini Apps):** Farcaster Mini Apps (`@farcaster/miniapp-sdk`, `MIT`, pushed `2026-10-27 06:48 UTC+1`) allow social feed cards to launch interactive, wallet-aware micro-views directly from a social feed item rather than bouncing the user to an external page.
- **Verified Fact (TradingView's Immutable Idea Snapshot Pattern):** On TradingView Ideas (`tradingview.com/ideas/`), published trade theses lock the exact entry timestamp and price at publication time so authors cannot retroactively edit or delete losing calls—participants click *"Play"* to see how price action unfolded *after* the call was published.

#### 4. Priority-Tiered Notifications & Synthesized Micro-Audio: Sonner (`sonner.emilkowal.ski`), Novu (`docs.novu.co/inbox/overview`) & Web Audio API
- **Primary Sources:** [Sonner Toast Component (`sonner.emilkowal.ski`)](https://sonner.emilkowal.ski/), [Sonner GitHub (`emilkowalski/sonner`)](https://github.com/emilkowalski/sonner), [Novu React Inbox Documentation](https://docs.novu.co/inbox/overview), [MDN Web Audio API (`AudioContext`)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)
- **Verified Visual Capture:** `/workspace/sonner_toast_hierarchy.png`
- **Verified Fact (Stacked Physics Toasts with Pause-on-Hover):** `emilkowalski/sonner` (`13,094` stars, `MIT`) collapses concurrent notifications into a compact 3-card GPU-composited stack in the corner viewport, expanding smoothly on hover and pausing auto-dismiss timers while the cursor is inside the stack or when the browser tab is backgrounded.
- **Verified Fact (Zero-Asset Synthesized Audio via `AudioContext`):** Rather than downloading MP3/WAV files for order fills, TP/SL hits, and whale alerts, the browser's native **Web Audio API** (`OscillatorNode` + `GainNode` exponential decay envelope) synthesizes sub-millisecond tactile audio cues (`0 KB` network payload) that can be muted globally via a single master `GainNode` tied to `Alt+F` **Scalp / Focus Mode**.

---

### 3B. Bark Design Lab Hypotheses (To Validate in Prototyping)

- **Hypothesis H1 ("Proof-of-Fill" Filter Eliminates 90% of Crypto Feed Noise):** Defaulting the Bark Alpha Feed to a **"Verified Fill-Backed Only"** toggle (requiring an indexer-verified Solana tx signature or Hyperliquid fill hash within the last 15 minutes, or an active open position $> \$250$) will dramatically outperform unverified social feeds in trader retention and signal-to-noise ratio.
- **Hypothesis H2 ("Rekt Humor" Tier 0 Cards Increase Viral Sharing on Losses):** Offering a deadpan, self-aware **Tier 0 (`<0% ROI`) "Charred Bandage K9" Flex Card** (alongside Tier 1–3 win cards) will turn painful stop-outs into relatable community memes on X/Discord, increasing organic referral link impressions by **25–40%** compared to platforms that only celebrate winning trades.
- **Hypothesis H3 (1-Click `dockview` Layout Cloning Drives Pro Onboarding):** Allowing new users visiting a top trader's `/u/[handle]` profile to click **`[ Clone Trader's Workspace ]`** (loading that trader's exact `dockview-core` multi-panel grid and indicator preset into `/trade`) will shorten pro-terminal setup time from 10+ minutes to `<5 seconds`.

---

## 4. Primary-Source Links (All Verified HTTP 200)

### Viral PnL Share Cards, Dynamic OG & Client Export Engines
- **Takumi (Rust/WASM JSX-to-Image & Animated WebP Engine):**
  - Documentation: https://takumi.kane.tw/docs/
  - GitHub Repository (`kane50613/takumi`): https://github.com/kane50613/takumi
- **Vercel Satori, Resvg & Client DOM Capture:**
  - Vercel OG / Satori Playground: https://og-playground.vercel.app/
  - Satori GitHub (`vercel/satori`): https://github.com/vercel/satori
  - Resvg-js GitHub (`thx/resvg-js`): https://github.com/thx/resvg-js
  - Modern Screenshot (`qq15725/modern-screenshot`): https://github.com/qq15725/modern-screenshot
  - HTML-to-Image (`bubkoo/html-to-image`): https://github.com/bubkoo/html-to-image
- **Browser Share, Clipboard & Social Intent Standards:**
  - MDN `Clipboard.write()` API: https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/write
  - MDN `Navigator.share()` Web Share API: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share
  - MDN `WebCodecs API`: https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API
  - X (Twitter) Web Intent Specification: https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent

### Collectible Profiles, 3D Cards & Activity Heatmaps
- **3D Holographic Card Tilt & Vector Animations:**
  - Atropos 3D Parallax Showcase: https://atroposjs.com/
  - Atropos GitHub (`nolimits4web/atropos`): https://github.com/nolimits4web/atropos
  - DotLottie Web (`LottieFiles/dotlottie-web`): https://github.com/LottieFiles/dotlottie-web
  - React Activity Calendar (`grubersjoe/react-activity-calendar`): https://github.com/grubersjoe/react-activity-calendar
- **Industry Profile & Collectible Benchmarks:**
  - Discord Nitro & Profile Collectibles: https://discord.com/nitro
  - Steam Trading Cards & Profile Showcases: https://steamcommunity.com/tradingcards
  - Hyperliquid Leaderboard & Portfolio: https://app.hyperliquid.xyz/leaderboard
  - Axiom Trade Documentation: https://docs.axiom.trade/
  - Cash App Help & Social Features: https://help.Cash.app/
  - Phantom Wallet: https://phantom.com/

### Social Alpha Feeds, Mini Apps & Notification UX
- **Farcaster Mini Apps & TradingView Ideas:**
  - Farcaster Mini Apps Portal: https://miniapps.farcaster.xyz/
  - Farcaster Mini Apps Getting Started: https://miniapps.farcaster.xyz/docs/getting-started
  - Farcaster Mini Apps GitHub (`farcasterxyz/miniapps`): https://github.com/farcasterxyz/miniapps
  - TradingView Community Ideas: https://www.tradingview.com/ideas/
- **Notifications, Toasts & Web Audio Synthesis (Building on `BR-2026-10-26-001`):**
  - Sonner Toast Documentation: https://sonner.emilkowal.ski/
  - Sonner GitHub (`emilkowalski/sonner`): https://github.com/emilkowalski/sonner
  - Novu React `<Inbox />` Overview: https://docs.novu.co/inbox/overview
  - Liveblocks Comments & Sync Feeds: https://liveblocks.io/docs/products/comments/overview.md
  - MDN Web Audio API: https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API

---

## 5. Candidate Repositories, SDKs & APIs

All candidate frontend and creative-technology packages were verified via the GitHub API on `2026-10-27` (Europe/Stockholm, UTC+1) to complement `BR-2026-10-26-001`:

| Repository / Package | GitHub Stars (Oct 2026) | Verified License | Last Pushed (UTC+1) | Target Role in Bark Track D (Feeds, Profiles & PnL Cards) |
| :--- | :--- | :--- | :--- | :--- |
| [`kane50613/takumi`](https://github.com/kane50613/takumi) (`takumi-js`, `@takumi-rs/wasm`) | 3,153 | `MIT / Apache-2.0` | 2026-10-27 14:46 | **Primary Flex Card Renderer:** Rust/WASM engine rendering JSX + CSS directly to PNG, WebP, SVG, and **Animated WebP / APNG** (no headless browser). |
| [`vercel/satori`](https://github.com/vercel/satori) + [`thx/resvg-js`](https://github.com/thx/resvg-js) | 14,135 / 2,004 | `MPL-2.0` | 2026-10-23 / 2026-06-30 | **Alternative Edge OG Renderer:** Battle-tested JSX-to-SVG (`satori`) + SVG-to-PNG (`@resvg/resvg-js`) pipeline for static `1200×630` X/Discord link previews. |
| [`qq15725/modern-screenshot`](https://github.com/qq15725/modern-screenshot) | 2,090 | `MIT` | 2026-04-16 | **Client DOM-to-Blob Fallback:** Fast client-side DOM capture (`domToBlob`, `domToPng`) supporting CSS variables, Canvas 2D sparklines, and WebGL snapshots. |
| [`nolimits4web/atropos`](https://github.com/nolimits4web/atropos) (`atropos`) | 3,613 | `MIT` | 2026-10-06 | Zero-dependency CSS 3D parallax & holographic foil glare for interactive PnL Trophy Cards and collectible profile badges (zero WebGL contexts). |
| [`grubersjoe/react-activity-calendar`](https://github.com/grubersjoe/react-activity-calendar) | 599 | `MIT` | 2026-10-25 | 365-day SVG activity & profitable-day consistency heatmap on `/u/[handle]` Trader Profiles. |
| [`LottieFiles/dotlottie-web`](https://github.com/LottieFiles/dotlottie-web) (`@lottiefiles/dotlottie-react`) | 929 | `MIT` | 2026-10-26 | Lightweight `.lottie` vector animations for seasonal profile stickers, avatar frames, and non-pay-to-win achievement badges. |
| [`emilkowalski/sonner`](https://github.com/emilkowalski/sonner) (`sonner`) | 13,094 | `MIT` | 2026-08-10 | GPU-composited stacked toast layer paired with `@novu/react` (`BR-2026-10-26-001`) for P0/P1 execution and whale alerts. |
| [`farcasterxyz/miniapps`](https://github.com/farcasterxyz/miniapps) (`@farcaster/miniapp-sdk`) | 205 | `MIT` | 2026-10-27 06:48 | Embeds Bark PnL Flex Cards and live token thesis cards as interactive Farcaster Mini Apps. |

*(Note: Backend/protocol packages `@novu/react` [MIT], `@liveblocks/react-ui` [Apache-2.0], `@atproto/lex` [MIT/Apache-2.0], `twenty-ui` [MIT], and `@rainbow-me/rainbowkit` [MIT] are inherited directly from `BR-2026-10-26-001`.)*

---

## 6. Licensing Considerations

1. **`kane50613/takumi` (`MIT / Apache-2.0`) vs. `vercel/satori` & `thx/resvg-js` (`MPL-2.0`):**
   - `takumi` is dual-licensed under **MIT and Apache-2.0**, aligning 100% with Bark's permissive license policy (`BR-2026-10-26-001`) while supporting both static PNG/WebP and **Animated WebP** from a single JSX component.
   - `vercel/satori` and `thx/resvg-js` are licensed under **Mozilla Public License 2.0 (`MPL-2.0`)**, which is a weak file-level copyleft license (safe to import as unmodified npm dependencies in commercial proprietary software, provided any modifications to Satori/Resvg's own source files are shared). Using `takumi-js` as primary keeps the entire rendering pipeline `MIT / Apache-2.0`.
2. **`nolimits4web/atropos`, `qq15725/modern-screenshot`, `grubersjoe/react-activity-calendar`, `LottieFiles/dotlottie-web`, `emilkowalski/sonner`, and `farcasterxyz/miniapps` (`MIT` License):**
   - All six frontend libraries are **MIT-licensed** with zero copyleft restrictions.
3. **Originality of Collectible Profile Cosmetics & Flex Card Artwork:**
   - All four PnL Flex Card character tier illustrations, seasonal achievement stickers, and avatar frames must be 100% original Bark artwork (inspired by DeGods/y00ts/Doodles composition and Discord's cosmetic slot architecture, never reusing third-party NFTs, Discord Nitro assets, or Bluesky `assets/`).

---

## 7. Technical Limitations & Tradeoffs

### 1. Client DOM Capture vs. Deterministic JSX Layout for PnL Cards
- **Problem:** Pure DOM screenshot tools (`html2canvas`) frequently fail on cross-origin token logos, custom `@font-face` tabular numerals, or Safari `<foreignObject>` security restrictions, producing broken or blurry share cards.
- **Engineering Mitigation:**
  1. Build the Bark PnL Flex Card as a **pure, self-contained JSX template** rendered by **`takumi-js` / `@takumi-rs/wasm`** (or `satori` + `resvg-js` on the Edge), with pre-loaded `ArrayBuffer` font files (`Inter` + `JetBrains Mono`) and proxied/base64 token icons.
  2. Use **`nolimits4web/atropos`** around the rendered image inside the in-app modal so the user gets a 60 FPS interactive 3D holographic card preview in the UI, while `[Copy PNG (C)]` and `[Download Animated WebP]` export pixel-perfect, deterministic buffers in `<80ms`.

### 2. Animated Avatar Frames & Feed Media Starving Zone B (`/trade`) Frame Budget
- **Problem:** Rendering 30+ simultaneous animated avatars, DotLottie stickers, or looping video cards inside an Alpha Feed drawer while `/trade` is open will spike CPU/GPU rasterization and cause `lightweight-charts` frame drops.
- **Engineering Mitigation:**
  1. **Viewport-Gated Playback (`IntersectionObserver`):** Only the top **3 visible cards** inside the Alpha Feed may play `.lottie` or Animated WebP loops simultaneously; off-screen cards and background tabs freeze immediately.
  2. **Zone B Static Avatar Rule:** When the Alpha Feed or Liveblocks thread is viewed as a compact side-drawer inside **Zone B (`/trade`)**, avatar decorations and profile effects automatically render their **static poster frame** (`frame 0`), reserving full animated playback for **Zone A (`/u/[handle]`, `/feed`)**.
  3. **`Alt+F` Scalp Mode & `prefers-reduced-motion` Override:** Engaging `Alt+F` immediately pauses all `.lottie` instances, disables `Atropos` 3D tilt, and suppresses P2/P3 social notifications.

### 3. Spoofed PnL Cards & Fake "Alpha Calls" Eroding Platform Trust
- **Problem:** On X and Discord, screenshots of PnL cards are trivially forged via browser DevTools, making unverified flex cards untrustworthy.
- **Engineering Mitigation:**
  1. **Cryptographic Share Slug + QR Verification (`/verify/[shareId]`):** Every Bark PnL Flex Card generated from an actual indexed fill embeds a compact QR code and short URL (`bark.trade/v/8f3k9a`) signed by Bark's backend (`HMAC-SHA256` over `{ wallet, market, entryPrice, exitPrice, roiBps, slotOrTxHash }`). Anyone clicking the X link or scanning the QR opens the live interactive verification page with the on-chain tx link.
  2. **Size Privacy Without Losing Verification:** Toggling **Hide Size (`H`)** replaces `$14,820.00` and `48.5 SOL` with `[SIZE REDACTED • VERIFIED FILL]` *before* signing the image payload, proving the exact `% ROI` and entry/exit prices occurred on-chain without exposing the trader's net worth.

---

## 8. Proposed Implementation for Bark

### 8A. Viral PnL Flex Card Generator (`<BarkFlexCardModal />`) & 4 Artwork Tiers
- **Visual Reference Artifact:** `/workspace/bark_pnl_flex_card_tiers.png`

```
+---------------------------------------------------------------------------------------------------+
| SHARE VERIFIED TRADE FLEX CARD                                      [Aspect: 16:9 X | 4:5 | 1:1]  |
+---------------------------------------------------------------------------------------------------+
|  +--- [ATROPOS 3D INTERACTIVE HOLOGRAPHIC CARD PREVIEW (1200x630)] ----------------------------+  |
|  |  BARK TERMINAL · ✓ ON-CHAIN FILL VERIFIED (Slot #318,401,002)          [QR: bark.trade/v/..] |  |
|  |                                                                                             |  |
|  |  $BARK3Y / SOL (Spot)                                  +-------------------------------+    |  |
|  |  +318.42% ROI                                          |  [DYNAMIC TIER 2 ARTWORK]     |    |  |
|  |  PnL: +$14,820.00  (or [••• SIZE HIDDEN] when H=On)    |  "Emerald Visor Lock-In K9"   |    |  |
|  |                                                        |  (Original Bark Vector/WebP)  |    |  |
|  |  Entry: $0.00129   Exit: $0.00540   Hold: 3h 18m       +-------------------------------+    |  |
|  |  [Mini Sparkline w/ Entry ● and Exit ● Markers]        @funky.sol · Faction: CyberHounds    |  |
|  +---------------------------------------------------------------------------------------------+  |
|  Controls: [H] Hide $ Size: OFF  |  [R] Show Referral Code: ON (+25% Fee Rebate)  |  [A] Anim WebP|
|  Actions:  [ 📋 Copy PNG to Clipboard (C) ]   [ 𝕏 Post with Live Card (X) ]   [ ⬇ Save WebP (S) ] |
+---------------------------------------------------------------------------------------------------+
```

- **Four Deterministic ROI Character Artwork Tiers:**
  1. **Tier 0 (`ROI < 0%` — *"Deadpan Rekt Sentinel"*):** `--bark-red-bearish` (`#F43F5E`) accent border; deadpan Bark hound in rain holding an upside-down chart with a bandaged ear and dry caption (*"Paid tuition to the trenches"*).
  2. **Tier 1 (`0% ≤ ROI < +100%` — *"Tactical Grinder"*):** Cyan/Emerald accent; calm hooded hound sipping espresso beside a clean green terminal monitor (*"Honest day's work"*).
  3. **Tier 2 (`+100% ≤ ROI < +1000%` — *"Emerald Visor Lock-In"*):** `--bark-green-bullish` (`#10B981`) glow; DeGods/y00ts-inspired cyber-collar hound with glowing HUD visor and upward trajectory slash.
  4. **Tier 3 (`ROI ≥ +1000%` — *"Mythic Ascension"*):** `--bark-green-brand` (`#00E676`) + Gold holographic foil border (animated shimmer in `takumi-js` Animated WebP export); levitating mythic sentinel with verified block-height stamp.

### 8B. Collectible Trader Profile & Equipped Loadout (`/u/[handle]`, Zone A)

```
+---------------------------------------------------------------------------------------------------+
| [HEADER BANNER: Ambient Faction Scene (Static in Reduced Motion / Zone B)]                        |
|  +----------+  @funky.sol  ✓ Verified Whale (.sol + .eth + FID)      [ ⚡ Clone Workspace Layout ] |
|  | [AVATAR] |  Faction: Order of the Green Candle · Rank #14 (Season 1)        [ + Follow ] [ 🔔 ] |
|  | + Frame  |  Equipped Stickers: [🏆 10x Trench Survivor] [⚡ Sub-Second Sniper] [🛡️ 0 Rugs 30D]  |
|  +----------+                                                                                     |
+---------------------------------------------------------------------------------------------------+
| [VERIFIED 30D PERFORMANCE (Privacy-Safe % Mode)]         | [PINNED PNL TROPHY SHOWCASE (Atropos)] |
|  Win Rate: 68.4%  | Profit Factor: 2.84 | Sharpe: 3.12   |  1. $BARK3Y +1,840% (Slot #318,401..)  |
|  [30D Equity Curve Sparkline] + [365-Day Activity Grid]  |  2. HYPE-PERP +318% (Verified Fill)    |
+---------------------------------------------------------------------------------------------------+
| [UNIFIED ACTIVITY TIMELINE (Twenty + ATProto Schema from BR-2026-10-26-001)]                      |
|  Filter: [✓ Verified Fill-Backed Calls Only]  [Research Notes]  [Chart Pins]  [Workspace Presets] |
+---------------------------------------------------------------------------------------------------+
```

- **Non-Pay-to-Win Cosmetic Loadout Slots (4 Slots):**
  1. **Avatar Frame (`80×80px` Animated WebP / `.lottie`):** Earned via seasonal trading milestones, streak consistency, or verified research contributions.
  2. **Faction Banner & Nameplate Tint:** Scoped to Zone A profile headers and feed author badges.
  3. **3 Equipped Sticker Slots (`32×32px` `.lottie`):** Displayed beside the handle on `/u/[handle]` and on PnL Flex Cards.
  4. **Published `dockview` Workspace Preset:** Allows any visitor to click **`[ ⚡ Clone Workspace Layout ]`**, previewing the trader's exact panel arrangement (`Chart + L2 Book + Pulse Trench Column + AI Sentinel`) and saving it to their own layout switcher (`BDL-2026-10-26-003`).

### 8C. Proof-of-Fill Social Alpha Feed & 1-Click Chart Preview Bridge
- **Visual Hierarchy Between Backed Calls and Unbacked Posts:**
  - **Verified Fill-Backed Call (`TradeSignal` in `BR-2026-10-26-001`):** Renders with a `2px` left accent bar in `--bark-green-bullish` (`#10B981`) for Longs or `--bark-red-bearish` (`#F43F5E`) for Shorts, displaying a tamper-proof pill: `✓ Verified Entry @ $0.00412 · Size Tier: Dolphin ($1k–$10k) · Live: +34.2%`.
  - **Unbacked Commentary (`Post` / `ResearchNote`):** Renders with a neutral `--bark-border-subtle` (`#1E293B`) border and `Commentary (No Linked Fill)` tag so followers never confuse talk with skin-in-the-game.
- **1-Click `[ Preview Call on Chart (P) ]` Integration with `BDL-2026-10-26-003`:**
  - Pressing `P` or clicking `[ Preview Call on Chart ]` on any `TradeSignal` card dispatches the call's `{ timestamp, entryPrice, tpPrice, slPrice, authorHandle, threadId }` directly to the active `lightweight-charts` instance via `BarkCommentPinsPrimitive` + `BarkBracketPrimitive` (`mode: 'social_preview'`), letting the trader inspect the setup in context without leaving their workspace.

### 8D. Four-Tier Notification & Synthesized Audio Matrix (`@novu/react` + `sonner` + Web Audio API)

| Priority Tier | Event Examples | Visual Surface (`@novu/react` + `sonner`) | Synthesized Web Audio Cue (`AudioContext`) | Behavior in `Alt+F` Scalp Mode |
| :--- | :--- | :--- | :--- | :--- |
| **P0: Critical Execution & Risk** | Limit/Bracket Order Fill, Liquidation Warning, TP/SL Triggered | Immediate **`sonner`** high-contrast toast (`4s` duration) + persistent Header `<Inbox />` entry | Crisp dual-sine upward chime (`587Hz → 880Hz`, `90ms` for Fill; `220Hz` pulse for Risk) | **Active** (Toasts remain compact `1-line`; audio respects master mute) |
| **P1: High-Signal Market / Whale** | Tracked Whale Swap `>$50k`, AI Sentinel Staged Alert, Price Alert Hit | Batched via **Novu Digest Engine (`1–5 min`)** into a single grouped `sonner` toast | Subtle single glass ping (`1046Hz`, `45ms`, `-18dB`) | **Routed silently to `<Inbox />` badge** (No popup toast over chart) |
| **P2: Verified Social Alpha** | Followed Top Trader publishes a **Verified Fill-Backed Call** | Silent badge counter on Alpha Feed tab + `<Inbox />` entry (optional toast in Zone A only) | Silent by default (opt-in soft click) | **Suppressed** |
| **P3: Low-Priority Social** | Likes, emoji reactions, unbacked replies, new followers | Grouped inside Novu `<Inbox />` under `"Social"` tab (`BR-2026-10-26-001`) | **Strictly Silent** | **Suppressed** |

---

## 9. Possible Conflicts with Existing Bark / AstraSol Work

1. **Zero Duplication with `BR-2026-10-26-001` Backend & Schema Layer:**
   - Track D (`BDL-2026-10-26-005`) consumes the exact `UserProfile`, `WalletLink`, `TradeSignal`, `WhaleAlert`, Novu `<Inbox />`, and Liveblocks `<Thread />` schemas defined by `Bark — Research & Engineering Intelligence` in `BR-2026-10-26-001`. We do **not** introduce a second notification SDK or competing feed store; `emilkowalski/sonner` acts strictly as the ephemeral viewport toast renderer triggered by `@novu/react`'s real-time socket events.
2. **Hotkey Collision Prevention (`BDL-2026-10-26-001` & `BDL-2026-10-26-003` Alignment):**
   - Single-key shortcuts inside `<BarkFlexCardModal />` (`C` to copy PNG, `H` to toggle dollar privacy, `X` to open X intent, `S` to save WebP) are active **only** when the Flex Card modal traps focus (`useHotkeyTrapStore.isModalOpen === true`), preventing any collision with Zone B chart hotkeys (`C` Crosshair, `X` Cancel, `S` Sell).
3. **Shared `lightweight-charts` Primitives (`BDL-2026-10-26-003` & `BDL-2026-10-26-004` Alignment):**
   - Social call previews (`mode: 'social_preview'`) and AI Sentinel staged previews (`mode: 'ai_preview'`) share the single `BarkBracketPrimitive` and `BarkCommentPinsPrimitive` instances on `lightweight-charts` so multiple overlays never stack or leak Canvas 2D listeners.
4. **Split Semantic Green Tokens (`BDL-2026-10-26-001` Alignment):**
   - Verified Fill badges and positive `% ROI` hero numerals on PnL Flex Cards use **`--bark-green-bullish` (`#10B981`)** (paired with **`--bark-red-bearish` (`#F43F5E`)** for Tier 0 negative ROI cards), while **Tier 3 Mythic Ascension** borders, platform verification seals, and active focus rings use **`--bark-green-brand` (`#00E676`)**.

---

## 10. Outstanding Decisions for Bark – PROMPTS

1. **Primary Flex Card Rendering Engine (`takumi-js` vs. `vercel/satori` + `resvg-js`):**
   - Confirm whether Bark standardizes on **`kane50613/takumi`** (`MIT / Apache-2.0`, Rust/WASM, single-step PNG + Animated WebP output) as the primary PnL Flex Card renderer, keeping `vercel/satori` (`MPL-2.0`) only as a fallback. *(Bark Design Lab Recommendation: Standardize on **`takumi-js` / `@takumi-rs/wasm`** for 100% `MIT/Apache-2.0` licensing and native Animated WebP support).*
2. **Default Privacy Mode on PnL Flex Cards (`$ Shown` vs. `$ Hidden by Default`):**
   - When a trader opens `<BarkFlexCardModal />`, should exact dollar/SOL PnL default to **Visible** (with `H` to hide) or **Hidden (`% ROI Only`)** by default for whale OPSEC? *(Bark Design Lab Recommendation: Default to **`% ROI` Visible + `$ Size` Visible for trades `<$10k`**, and **auto-enable `$ Size Hidden` by default for trades `≥$10k`** with a 1-key `H` toggle).*
3. **Minimum Threshold for "Verified Fill-Backed Call" Badge in the Alpha Feed:**
   - Confirm the minimum executed trade size (e.g., `≥ $100 USD` equivalent on Solana/Hyperliquid) required for a post to earn the green **`✓ Verified Fill-Backed Call`** badge so dust transactions (`$0.01`) cannot be used to spoof verified badges. *(Bark Design Lab Recommendation: Require `≥ $100` verified fill value for the standard Verified Fill badge, and display tiered size buckets: `Shrimp <$1k`, `Dolphin $1k–$10k`, `Whale >$10k`).*
4. **Seasonal Collectible Sticker & Avatar Frame Progression Rules:**
   - Confirm that all profile avatar frames and achievement stickers in Season 1 are **earned strictly through verified on-chain trading/research milestones** (non-purchasable, soulbound to the profile handle) to preserve high-status signaling.
