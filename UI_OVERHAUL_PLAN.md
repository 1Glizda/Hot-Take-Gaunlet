# Bracketeering UI Overhaul Plan

Read-only audit comparing the shipped **Bracketeering** game inside `The Jackbox Party Pack 4.app` (`TalkshowExport/project/actions/*.swf`, `start.swf`, `content/BRKPrompt/*`) against our current implementation (`web/screen/*`, `web/play/*`).

---

## 1. Original Bracketeering Visual DNA

### Aesthetic Identity
Original Bracketeering blends **1980s retro-futuristic laser-arena sports broadcasting** with **high-contrast tournament graphics**: deep-space nebula skies, perspective synthwave floor grids, radial warp-speed clash backgrounds, electric-blue bracket trees, chrome-beveled arcade headlines, a red wireframe Vegas-style Prediction Table, spinning 3D gold bracket coins, and crackling white/cyan lightning arcs on every clash and win.

### Verified Color Palette (Sampled Directly from Original SWFs)
| Role | Exact Hex(es) | Source SWF / Symbol |
|---|---|---|
| Arena Void & Warp Backdrop | `#000000`, `#07021A` | `9126.swf #23`, `8039.swf #27` |
| Phase Nebula Tints | Magenta `#7E1F7B`, Deep Blue `#0B1C5C`, Crimson `#9E0B1C` | `8039.swf #17, #20`, `8043.swf #85`, `BG_Tintbehaviors` |
| Battle Beam — Left (Side A) | `#DF4FA7` (fill), `#FF00FF` (glow/headline) | `9126.swf #23/#36`, `8042.swf DefineEditText` |
| Battle Beam — Right (Side B) | `#5DBDE3` (fill), `#00CCFF` (glow/accent) | `9126.swf #23/#36`, `8855.swf DefineEditText` |
| Bracket Tree Connectors | `#0099FF`, `#0461C1`, `#8AAEF2` | `8043.swf #73`, `8042.swf DefineEditText` |
| Holographic Character Wireframe | `#00FAFF`, `#2CE6EB` | `8043.swf #22..37` |
| Gold Bracket Coin & Winner Highlight | `#FFEB00` | `8043.swf #6..19` |
| Prediction Table Wireframe | `#E61919` + `#FFEB00` coin stacks | `8042.swf #228` (`BrkTableBehaviors`) |

### Original Typography System (from `DefineEditText` Tags)
1. **3-Layer Stacked Display Headlines (`8042.swf`, `8043.swf`, `8433.swf`):**
   - **Bottom layer:** `RevGothicExtraBoldPhat` (`39–100px`) in dark `#000000` / deep accent — creates a thick arcade outline backing.
   - **Middle layer:** `Revolution Gothic ExtraBold It` (`39–150px`) in crisp `#FFFFFF` / `#FF00FF` — razor-sharp slanted foreground letterforms.
   - **Top/Accent layer:** `RevGothicOutline` (`96–130px`) — crisp hollow neon rim on major banners (`TIME FOR A BLIND BRACKET`, `OVERTIME`, `WINNER`).
2. **Chrome-Beveled Broadcast Headers (`8433.swf`):** `ScoresTextChromed` and `FinalTextChromed` use metallic silver/cyan vertical gradients with a diagonal `GlissAnimation` specular sweep (matching the official chrome `BRACKETEERING` wordmark in `vip_banner.webp`).
3. **Scoreboard & Countdown Digits:** `TRS Million Numbers` (`38–150px`) in `#FF00FF` / `#FFEB00` / `#FFFFFF` for LED countdowns, vote percentages, and `$` cashouts.
4. **UI & Answer Copy:** `Revolution Gothic Bold` (`36px`) paired with our locally bundled `BracketSansBold.ttf` (`DIN Alternate Bold`) for clean readability on dense prompts, mobile ballots, and long answers.

### Reusable Shipped Assets Still Untapped in the Steam Bundle
| Asset | Source SWF & IDs | Purpose in Original Game |
|---|---|---|
| **14-frame Spinning Gold Bracket Coin** | `8043.swf #6..19` (already extracted as `ui/icon_0..13.webp`, currently unused!) | Prediction Zone bets, matchup cashout (`WinnerCashOut`), scoreboard coins |
| **Red Wireframe Prediction Table** | `8042.swf #228` (`1024×512`) | Prediction Zone centerpiece (`BrkTableBehaviors`) |
| **Warp-Speed Radial Streaks** | `8039.swf #1..10` (`1024×512`, 10-frame loop) | Behind colliding matchup battle bars (`WarpSpeedFrames`) |
| **Lightning & Plasma Arcs** | `8042.swf #6..46`, `#49..67`, `#86..109` | Collision seam sparks (`Sparky`), overtime energy (`ArcLoop`), winner bolts (`WinElectricity`) |
| **Phase Space Nebulas** | `8039.swf #17` (`1280×720` magenta), `#20` (`1024×562` blue) | Dynamic phase background tinting (`BG_Tintbehaviors`) |
| **Starburst Flare & CRT Scanlines** | `8042.swf #112`, `#413`, `#400..410` | Round transition wipes (`StarburstTransition`) & Blind Bracket glitch reveals |
| **Audience Betting Hologram** | `8043.swf #38` (`256×512`) | Audience voter & Bonus Judge badge/mascot |
| **Unused Audio & Host VO** | `audio-manifest.json` + `prompts.json` | `sfx_vote_move` (15 clips), `sfx_coin`, `sfx_winning_bets`, `sfx_starburst`, `sfx_score_inc`, `sfx_countdown_321`, `host_blind`, `host_triple_blind`, `host_overtime`, `host_winner`, `host_scoreboard`, plus per-prompt `PromptAudio` & `Twist0..2Audio` |

---

## 2. Current UI Gap Analysis

| Area | Current State (`web/screen` & `web/play`) | Gap vs. Original Bracketeering |
|---|---|---|
| **Matchup Clash (`/screen`)** | Two separated rectangular cards with a yellow `VS` badge and a thin pill bar at the bottom. | Original uses a **full-width colliding Hot-Pink (`#DF4FA7`) vs. Sky-Cyan (`#5DBDE3`) Tug-of-War Beam** (`9126.swf #23/#36`) over warp-speed streaks, where both answers sit *inside* the opposing beams, dynamically scale with lead %, sway/shake as a single beam, and crackle with lightning at the seam. |
| **Prediction Zone (`/screen` & `/play`)** | Plain bordered dark text box on `/screen`; generic list on `/play`. | Missing the iconic **Red Wireframe Prediction Table** (`8042.swf #228`), **spinning gold Bracket Coin** (`icon_0..13.webp`), and **Winning Bets payout reveal** (`sfx_coin` / `sfx_winning_bets`). |
| **Blind / Triple Blind Reveals** | Static yellow text overlay box. | Missing the dramatic 3-layer `RevGothic` slam (`"TIME FOR A BLIND BRACKET!"`), CRT scanline/static glitch wipe (`8042.swf #413`), and `host_blind` / `host_triple_blind` VO + `sfx_starburst`. |
| **Typography & Broadcast Polish** | Flat white text with soft drop shadow; uniform visual weight between headers and answers. | Missing original **3-layer stacked `Phat` + `It` + `Outline` titles**, **chrome-metallic gradient headers with diagonal gliss** (`SCORES`, `FINAL`, `CHAMPION`), and stronger scale hierarchy (`96–130px` splashes vs. `36–44px` ultra-clean answers). |
| **Phase Atmosphere & Transitions** | Same dark purple backdrop across every phase; abrupt `hidden` class swaps. | Original shifts nebula tint per phase (`BG_Tintbehaviors`: Blue Lobby → Cyan/Purple Writing → Crimson Prediction → Warp-Black Clash → Magenta Overtime → Gold Laser Winner) with starburst wipes. |
| **Stage 1 (`> 32`) ↔ Stage 2 (`< 32`) Cohesion** | Stage 1 renders a uniform grid of flat dark boxes that feels separate from Stage 2's bracket tree. | Needs sports-broadcast **"Regional Qualifier Pods"** framing: mini glowing bracket headers, live completion flashes, animated transition feeding advancing pods into the Stage 2 Main Bracket, and Audience Hologram (`8043.swf #38`) representation for eliminated voters. |
| **Mobile Controller (`/play`)** | Clean dark cards, but generic button geometry and muted colors (`#FF2488`/`#00F0FF` translucent fills). | Should adopt the exact high-contrast **Pink `#DF4FA7` vs. Cyan `#5DBDE3` solid color-blocked split buttons** mirroring the TV battle beam, beveled arcade press physics, gold coin chip badges in Prediction Zone, crisp high-contrast answer cards, and framed character/selfie lobby showcase. |
| **Audio Feedback** | Plays basic music loops and 6 SFX cues; silent on vote shifts, score rollups, host calls, and prompts. | Wire in already-extracted `sfx_vote_move` (throttled on lead shifts), `sfx_coin`, `sfx_winning_bets`, `sfx_starburst`, `sfx_score_inc`, `sfx_countdown_321`, `host_*` VO cues, and lazy-loaded per-prompt `PromptAudio` / `TwistAudio` (evicted after each bracket). |

---

## 3. Exact Upgrade Plan (Big Screen `1920×1080` + Mobile `390×844`)

### A. Asset Extraction Additions (`tools/extract_assets.py`)
Extract only the lean, high-impact missing sprites as compressed WebP (estimated **+1.2 MB total**, keeping total `assets/sprites` under `3 MB`):
- `ui/pred_table.webp` (`8042.swf #228`)
- `ui/warp_0..3.webp` (4 representative frames from `8039.swf #1..10`, cycled smoothly at 12fps via CSS/Canvas without VRAM bloat)
- `ui/bolt_0..3.webp` & `ui/spark_0..2.webp` (curated lightning & clash-seam spark frames from `8042.swf #6, #18, #86, #95, #49, #55`)
- `ui/nebula_pink.webp` (`8039.swf #17`) & `ui/nebula_blue.webp` (`8039.swf #20`)
- `ui/starburst.webp` (`8042.swf #112`), `ui/scanlines.webp` (`8042.swf #413`), `ui/audience_vip.webp` (`8043.swf #38`)
- Reuse already-extracted `ui/icon_0..13.webp` as the 14-frame **spinning gold Bracket Coin** sprite!

### B. Typography System (Zero External Requests)
- **Bundled local fonts only** (`assets/fonts/`):
  - **Splash / Broadcast Titles:** `.title-3layer` CSS technique stacking `RevGothicExtraBoldIt` over `data-text` pseudo-element in `RevGothicExtraBoldPhat` (`#07021A` stroke backing) + optional `RevGothicOutline` highlight — razor-sharp at `48–110px` on 1080p TVs without ever using `Phat` alone.
  - **Chrome Metallic Headers (`SCORES`, `FINALISTS`, `CHAMPION`):** Linear chrome gradient (`#FFFFFF → #CFE9FF → #5DBDE3 → #FFFFFF`) with `background-clip: text`, crisp magenta bevel shadow (`0 4px 0 #C81D77`), and GPU `transform` gliss sheen.
  - **Prompts, Answers & Mobile Body Copy:** `BracketSansBold.ttf` (`DIN Alternate Bold`) at generous sizes (`34–42px` on 1280×720 stage = `51–63px` on 1080p TV; `1.15–1.4rem` on `390×844` phones), `#FFFFFF` on dark `#0C0524` high-contrast surfaces (contrast ratio `> 12:1`), `line-height: 1.22`.
  - **Countdown Timers & `$` Cash:** `TRSMillionNumbers.ttf` strictly for large numeric readouts (`32–128px`).

### C. Big-Screen Display Overhaul (`1920×1080` scaled from `1280×720` stage)
1. **Broadcast Framing & TV Safe Zones:**
   - Maintain `36px` horizontal / `26px` vertical overscan safe margins on the `1280×720` reference canvas (`54px` / `39px` at 1080p).
   - Keep the simplified Lobby QR card (`SCAN TO PLAY` + large `244×244` high-contrast QR + `CODE XXXX`, zero technical IP/mDNS/HTTPS text) and enhance the chrome wordmark + bracket lockup with subtle animated sheen.
   - Add phase-reactive backdrop tinting (`data-mood="lobby|stage1|writing|predict|battle|overtime|winner"`) crossfading `nebula_blue` / `nebula_pink` / crimson / warp streaks via CSS `opacity` transitions.
2. **Stage 1 (`> 32` Regional Qualifier Pods) Cohesion:**
   - Restyle pods as neon-blue bracket qualifier cards with mini bracket connector accents, animated pulse when a pod hits `100%`, and a dramatic **"QUALIFIERS COMPLETE → MAIN BRACKET"** starburst wipe (`ui/starburst.webp` + `sfx_starburst`) into Stage 2.
   - Spotlight winners display the player's holographic bot or circular selfie with a spinning gold coin badge and vote tally.
3. **Stage 2 — Iconic Colliding Battle Beam (`STAGE2_MATCHUP_INTRO` / `VOTE` / `OVERTIME` / `RESULT`):**
   - Replace separated cards with the **authentic full-width Pink (`#DF4FA7`) vs. Cyan (`#5DBDE3`) Tug-of-War Battle Beam** over animated radial Warp-Speed streaks:
     - Left Pink beam & Right Cyan beam physically share `100%` width (`clamp(22%, leftPct, 78%)`) so the winning side visibly shoves the opponent backward in real time!
     - Each side renders its answer in huge, bold white text with hard black backing (`38–44px`), scaling smoothly (`0.82` → `1.16`) as it gains or loses lead, flanked by the contender's glowing holographic bot or circular selfie frame.
     - At the exact collision seam (`left: leftPct%`), layer an animated crackling plasma spark (`ui/spark_0..2.webp`) + lightning arcs (`ui/bolt_0..3.webp`) that intensify across the 4 tremor shake tiers and erupt during **OVERTIME!!**
     - Top floating broadcast prompt bar with slanted pink/cyan accents, LED countdown block (`TRS Million Numbers` with `<= 5s` red/gold pulse), and live Player vs. Audience vote pills (with the `audience_vip.webp` icon).
     - On **Winner Slam**: losing side dims/collapses, winning beam surges across screen with `WinElectricity` lightning flash, spinning gold coin, `UPSET!` / `UNANIMOUS!` stamp, and animated `+$` cashout.
4. **Prediction Zone & Blind Twist Reveals:**
   - **Prediction Zone:** Render the glowing **Red Wireframe Prediction Table** (`ui/pred_table.webp`) with animated spinning gold Bracket Coin (`icon_0..13.webp`), contender pills, and live bet counter; on Bracket Final resolution, show a dedicated **"WINNING BETS!"** coin cascade banner (`sfx_winning_bets` + `sfx_coin`).
   - **Blind / Triple Blind Twist Reveal:** Brief CRT scanline/static glitch wipe (`ui/scanlines.webp`) + 3-layer stacked `"TIME FOR A BLIND BRACKET!"` / `"TRIPLE BLIND TWIST #2!"` slam + `host_blind` / `host_triple_blind` VO + prompt `TwistAudio` playback.
5. **Bracket Tree, Scoreboard & Champion Podium:**
   - **Bracket Tree (`bracket.js`):** Thicker glowing `#0099FF` → `#FFEB00` SVG tournament connectors with pulsing node dots at joints (matching `logo_main.webp`) and smooth camera pan/zoom onto the active matchup.
   - **Scoreboard & Podium:** Chrome-metallic `SCORES` / `CHAMPION` headers with diagonal gliss sweep, animated numeric score roll-up (`sfx_score_inc`), spinning gold coin rank icons, laser celebration backdrop, and circular selfie / full-body holographic bot portraits.

### D. Mobile Controller Overhaul (`390×844` Portrait Phone)
1. **Authentic Color-Blocked Controls:**
   - **Matchup Voting & Overtime:** Full-width bold solid **Hot Pink (`#DF4FA7`)** top button vs. **Sky Cyan (`#5DBDE3`)** bottom button (exact match to the TV battle beam!), each `>= 140px` tall with crisp beveled 3D arcade bottom edge, instant press sink (`translateY(4px) scale(0.97)`), high-contrast white text (`1.4rem` `BracketSans`), clear **`LOCKED IN ✓`** pulse badge, and `100ms`-batched Overtime tap counter (`+12 TAPS!` live burst feedback).
   - **Stage 1 Cross-Pod Voting & Prediction Zone:** Bold color-coded answer cards (`>= 64px` touch height, generous `12px` gaps for sweaty thumbs), spinning gold coin icon on Prediction Zone bets (`BET $2,000`), and instant haptic tap (`navigator.vibrate?.(10)`).
   - **Writing Screens:** Clean high-contrast prompt header card, large `58px` input, live `0/64` pill, inline duplicate/too-close warning box inside the card (so keyboard never hides errors), and instant slam-confirmation screen when submitted.
2. **Polished Lobby Avatar & Selfie Studio:**
   - Keep the 1-screen character picker (`◀`/`▶` + 16-bot swatch strip) and offline `<input type="file" accept="image/*" capture="user">` Canvas selfie cropper (`128×128` JPEG `<= 16 KB`), upgraded with a **holographic arcade pod frame** for bots vs. a **gold/cyan neon ring** for selfies, plus instant visual pop animation on switch.
   - Keep total mobile gzipped bundle comfortably `< 20 KB` (well under the `45 KB` LAN budget).

### E. 60fps M1 8GB Performance & Zero-Regression Guardrails
- **GPU-only motion:** Animate exclusively `transform`, `opacity`, and `clip-path` — zero `box-shadow` / `filter: blur()` keyframe animations and zero layout thrashing (`width`/`left` on the battle beam implemented via `transform: scaleX()` / `translateX()` on GPU-promoted layers!).
- **Lean sprite & audio memory:** Total extracted sprites `< 3 MB`; sprite-frame swaps (coin spin, warp, lightning) reuse small preloaded WebP images; per-prompt audio buffers evicted after each bracket (`<= 40` decoded buffers max).
- **100% Offline & Tunnel Safe:** Zero external URLs, strict CSP (`default-src 'self'`), and full compatibility with both 150-player offline LAN mode and optional Cloudflare Internet Tunnel mode (`--online`), plus existing macOS `Bracketeering LAN.app` and `tools/load_test_150.mjs`.

---

## 4. Verification Plan (Post-Approval)
1. Re-run `tools/extract_assets.py` and verify new sprite assets & total size `< 3 MB`.
2. Run all automated tests: `tools/test_engine.mjs`, `tools/test_mobile_e2e.mjs`, `tools/test_screen_e2e.mjs`, and `tools/load_test_150.mjs` (verifying `0` external requests, `0` CSP/404 issues, `0` errors, and `< 100 MB` server RSS).
3. Visually verify in a live browser at **`1920×1080` (Big Screen)** and **`390×844` (Mobile Portrait)** across Lobby (character + selfie), Stage 1 Pods, Stage 2 Prediction Table, Stage 2 Colliding Battle Beam + Overtime, Blind Twist Reveal, and Scoreboard/Podium.
