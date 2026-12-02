# UI & Experience Specification: Offline 150-Player Tee K.O.

**Design Philosophy:** **AAA Party-Game UI** — *Authentic Martial-Arts Island Energy, Razor-Sharp Legibility at 20 Feet, Zero Friction on 150 Phones, and Tactile Game Feel.*  
**Visual Grounding:** Extracted directly from `The Jackbox Party Pack 3.app` (`AwShirt/`), documented in [RE_REPORT.md](file:///Users/bobo/Downloads/JackboxReverseEngineer/tee-ko/RE_REPORT.md), paired with the system architecture in [ARCHITECTURE.md](file:///Users/bobo/Downloads/JackboxReverseEngineer/tee-ko/ARCHITECTURE.md).

---

## 1. Authentic Tee K.O. Visual System

### 1.1 Color Palette & Atmospheric Tokens
Grounded in the extracted `AwShirt` color tokens (`GameConstants`, `GameState.PLAYER_CHARACTERS`, and `5696.swf`/`6220.swf` art direction):

| Token | Hex | Role |
|---|---|---|
| `--dojo-night` | `#0B1220` | Primary deep ink background, heavy outlines, high-contrast shadow base |
| `--dojo-slate` | `#162033` | Elevated cards, mobile chrome, modal/drawer surfaces |
| `--dojo-paper` | `#F7F0DF` | Scroll parchment panels, slogan pills, crisp light cards |
| `--ko-crimson` | `#F32938` | K.O. impacts, urgency timer (`<= 5 s`), Shirtality slash, destructive actions |
| `--sunburst-gold` | `#FFD23F` | Champion spotlight, VIP badges, primary CTA highlights, streak counters |
| `--round1-cyan` | `#8FF8FF` | Authentic Round 1 accent (`TEXT_COLORS_PER_ROUND[0]`), active focus glow |
| `--round2-lime` | `#B8FF61` | Authentic Round 2 accent (`TEXT_COLORS_PER_ROUND[1]`), "SUBMITTED / READY" state |
| `--shirt-default` | `#626060` | Authentic default T-shirt charcoal (`DEFAULT_SHIRT_BACKGROUND`) |
| `--ink-white` | `#FFFFFF` | Primary text on dark surfaces (`>= 12:1` contrast on `--dojo-night`) |
| `--ink-muted` | `#B8C5DB` | Secondary instructions & labels (`>= 8.5:1` contrast on `--dojo-night`) |

- **Drawing Ink Palette (8 High-Contrast Swatches):** Authentic 6 canned-drawing inks (`#000000` Ink Black, `#FFFFFF` Chalk White, `#F32938` Dragon Red, `#F8E655` Lightning Yellow, `#44D582` Jade Green, `#0046AE` Ocean Blue) + 2 expressive accents (`#FF7A1A` Flame Orange, `#B54CFF` Yokai Purple).
- **10 Curated T-Shirt Background Colors:** Charcoal (`#626060` default), Pitch Black (`#1A1A1E`), Vintage White (`#F4F4F0`), Crimson (`#B81D2A`), Dojo Navy (`#1A335C`), Pine Forest (`#1F5A3D`), Mustard (`#D9A426`), Royal Plum (`#4E2A68`), Burnt Orange (`#C8551E`), Deep Teal (`#1A6B73`).
- **16 Authentic Character Accent Pairs (`GameState.PLAYER_CHARACTERS`):** Used for avatar medallion rings and player cards (`catfish` `#4A3396`/`#8C66FF`, `cat` `#4155B1`/`#5E9EF0`, `kappa` `#2E657A`/`#00D5FF`, `redDemon` `#35613B`/`#6DCA59`, `hair` `#73704A`/`#E0DB99`, `fire` `#785730`/`#E09C4A`, `crow` `#8A4545`/`#F26E6F`, `blueDemon` `#6E416B`/`#E37CE5`, `fox` `#63806C`/`#95B798`, `bun` `#664546`/`#9D6F72`, `raccoon` `#498C9E`/`#74BDDC`, and neutral slate `#636363`/`#8F8F8F` upgraded with distinct pastel ring accents for `dog`, `snake`, `monkey`, `umbrella`, `baku`).

### 1.2 Typography System (Strict Legibility Mandate — Zero Unreadable Fonts)
All fonts are extracted or locally bundled in `tee-ko/assets/fonts/` — **zero Google Fonts or external CDN links**:

| Tier | Font Family | Size Floor | Styling & Contrast Rule |
|---|---|---|---|
| **Hero / Battle / K.O. Display** | Extracted `ChineseRocksRg-Bold` (from `5696.swf` `DefineFont3`) | TV `>= 36px` / Mobile `>= 26px` | Uppercase, `letter-spacing: 0.04em`, thick exterior ink outline (`paint-order: stroke fill`, `-webkit-text-stroke: 4px #0B1220` + hard `0 4px 0 #0B1220` drop shadow). **Never used for body copy or small buttons.** |
| **T-Shirt Slogans** | Extracted `ChineseRocksRg-Bold` with clean grotesque fallback | Auto-fitted `18px–38px` (max 3 lines) | Uppercase, centered, high-contrast auto-ink (`#FFFFFF` + `2px #0B1220` stroke on dark shirts; `#111318` + subtle light halo on white/mustard shirts). Guaranteed readable at 20 ft on a 1080p/720p projector. |
| **UI Body, Prompts, Buttons & Nameplates** | Crisp System Geometric Sans (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`) | TV `>= 20px` / Mobile `>= 15px` (inputs `>= 16px` to block iOS auto-zoom) | Medium/Bold weights (`600–800`), minimum **7:1 AAA contrast** on all interactive controls, generous padding, zero decorative brush scripts in UI chrome. |
| **Timers, Scores & Vote Counters** | Geometric Sans (`font-variant-numeric: tabular-nums`, weight `800`) | TV `>= 32px` / Mobile `>= 18px` | Fixed-width numerals prevent horizontal jitter during fast countdowns and live vote fills. |

### 1.3 Deterministic T-Shirt Rendering Pipeline (Big Screen & Mobile)
Both `/screen` and `/play` import the same shared renderer (`tee-ko/web/shared/shirt-renderer.mjs`) so a shirt looks **100% identical** on the player's phone during assembly and on the projector during battle.

```text
Normalized Composition Box: 440 × 460 logical units
┌──────────────────────────────────────────────┐
│ Layer 5: Outlines_22 SVG (collar, sleeves,   │  <- mix-blend-mode: multiply + crisp ink contour
│          fabric fold shading overlay)        │
├──────────────────────────────────────────────┤
│ Layer 4: Slogan Plate [x: 84..356, y:302..386]│ <- Auto-fitted uppercase text, contrast-aware ink
├──────────────────────────────────────────────┤
│ Layer 3b: Player Vector Strokes (Canvas2D)   │  <- 320×320 mapped into chest [x:112..328, y:78..294]
│           round caps/joins; percentageDrawn  │     supports 0->1 progressive arc-length reveal!
├──────────────────────────────────────────────┤
│ Layer 3a: Optional Base Template Layer       │  <- Pre-made vector/WebP template (Stage 1 / opt. Stage 2)
├──────────────────────────────────────────────┤
│ Layer 2: shirtCutFill_21 SVG Silhouette      │  <- Dynamically tinted to shirt.bg hex color
├──────────────────────────────────────────────┤
│ Layer 1: Grounding Shadow / Winner Sunglow   │  <- Soft drop shadow; expands into gold burst on Win
└──────────────────────────────────────────────┘
```

- **Progressive Reveal (`percentageDrawn`):** Mirrors `AwShirt.swf`'s `DrawingCanvas._drawLines` — during Big-Screen battle entrances, Layer 3b animates stroke-by-stroke from `0 -> 1` over `750 ms` by cumulative Euclidean path length (single-point strokes draw filled circles; multi-point strokes interpolate smoothly). Base templates (Layer 3a) fade/pop in over `200 ms` immediately before player strokes animate on top.

### 1.4 Island & Dojo Atmosphere
- **Lobby & Menu:** Warm sunset island horizon (`5690.swf` / `5692.swf` extracted layers) with gentle looping ink clouds (`cloud1_3`, `shortieCloud1/2`) and the Tee K.O. island crest.
- **Creation Phases (Stage 1 & Stage 2):** Cycles the three authentic Tee K.O. training biomes from `6220.swf` — **Snow Dojo -> Jungle Shrine -> Swamp Sanctuary** — with slow ambient cloud drift and soft ambient `.ogg` loops (`153790–153795.ogg`).
- **Gauntlet Arena:** Dramatic split-screen martial-arts battleground (`5696.swf` `mcShortieBackgrounds_3`) with left/right fighter pedestals, animated central lightning crackle (`lightning_6`), and billowing smoke wipes (`smoketransition`) between phases.

---

## 2. Pre-Game Lobby Avatar & Selfie Picker

Players customize their identity in Lobby right after entering their display name (max `12` chars, matching Jackbox truncation) via a clean **two-tab Avatar & Selfie Picker** on `/play`:

### 2.1 Mode A: Tee K.O. Yokai Character Picker
- Displays a 4×4 thumb-friendly grid of all **16 extracted Tee K.O. yokai avatars** (`catfish`, `cat`, `kappa`, `redDemon`, `hair`, `fire`, `crow`, `blueDemon`, `fox`, `bun`, `raccoon`, `dog`, `snake`, `monkey`, `umbrella`, `baku`).
- Players are auto-assigned a random yokai on join so they can be "ready in 1 second", or tap any character tile (48×48px+ hit area) to swap live.
- Unlike original PP3's 8-player lock, multiple players in a 150-player room can pick the same yokai; each player's nameplate and medallion ring clearly differentiate them.

### 2.2 Mode B: Instant Mobile Selfie Camera (`< 15 KB` Client-Side Pipeline)
- **Trigger Control:** High-contrast **"Take Selfie"** button wired to a visually hidden native input:
  ```html
  <input type="file" accept="image/*" capture="user" id="selfie-input" />
  ```
  *(Plus a subtle "Choose Photo" link without `capture` so desktop/tablet players can pick an existing photo.)*
- **Zero-Server-CPU Client Compression Pipeline:**
  1. Decode selected file via `createImageBitmap(file)` (native EXIF auto-rotation; falls back to `FileReader` + `HTMLImageElement` on older iOS Safari).
  2. Center-crop to a `1:1` square (`side = Math.min(w, h)`) and scale cleanly onto an offscreen **`128×128`** `<canvas>` (`imageSmoothingQuality = 'high'`).
  3. Encode via `canvas.toBlob(cb, 'image/webp', 0.72)` — if unsupported (older iOS Safari) or if size `>= 15,360` bytes, fall back to `'image/jpeg'` and step quality down (`0.72 -> 0.58 -> 0.45`) until strictly **`< 15 KB`** (typically **5–10 KB**!).
  4. Upload once via `POST ./api/avatar` (raw binary body + `playerId`/`reconnectToken` headers); server validates magic bytes (WebP/JPEG only) + `<= 15 KB` cap, stores under content-addressed `avatarHash`, and broadcasts only `{ playerId, avatarUrl: "./api/avatar/<hash>" }`.
- **Unified Medallion Presentation (Mobile + Big Screen):**
  - Rendered inside a circular **Dojo Medallion** (`border-radius: 50%`, `3px solid #0B1220` inner ink border + `3px solid <playerAccent>` outer ring, `object-fit: cover`).
  - Appears on the phone header bar, Lobby crowd wall, Stage 1 wave winner cards, Stage 2 battle fighter corners, voter pop-in icons, and Championship Artist/Author/Designer spotlights.
  - **Host Safety Net:** Host Control Panel (`/host`) shows a live thumbnail grid of all selfies with **1-click "Reset to Yokai"** moderation that immediately swaps the avatar on both `/screen` and `/play`.

---

## 3. Clarity in Chaos & Game Feel

### 3.1 Big-Screen TV / Projector Layout & Overscan Safe Zones (`/screen`)
Designed natively at **`1280×720` (16:9)** and CSS-scaled cleanly to any 1080p/4K TV or projector with letterboxing if needed:
- **Overscan Safe Zones:**
  - **Action Safe (5% inset: `64px` L/R, `36px` T/B):** All interactive/framed UI panels stay inside this box.
  - **Title Safe (7.5% inset: `96px` L/R, `54px` T/B):** All critical text — QR code, room code, join URL, countdown timers, slogans, percentages, and player names — stays strictly inside Title Safe.
- **150-Player "Clarity in Chaos" Strategy (Never Crowd the Screen):**
  - **Lobby Screen:** Split 45% / 55% layout — Left side: bold Tee K.O. crest + **Huge High-Contrast QR Code (260×260px quiet-zone white card)** + IP URL + 4-letter Room Code + live tabular counter (`142 PLAYERS IN`). Right side: **Live Dojo Crowd Wall** showing a compact grid of recent/random player medallions (max 36 visible tiles at once, cycling smoothly every 6 s, with an animated **"NEW CHALLENGER!"** toast popping each arriving player/selfie!).
  - **Stage 1 Big Screen (Parallel Heats):** Never attempts to show 30 tiny ballots at once. Shows: (1) Big Wave Header (`STAGE 1: DOJO QUALIFIER — 30 GROUPS OF 5`), (2) Live Progress Bar (`118 / 150 SHIRTS SUBMITTED`), (3) Prominent Countdown Timer, and (4) during Voting, a **Live Anonymized Shirt Carousel** spotlighting random Stage 1 remixes on giant T-shirt mockups so the room laughs together while voting on their phones!
  - **Stage 2 Big Screen (Main Game):** Classic unobstructed 2-column **1v1 Arena** (Left Shirt vs. Right Shirt at large `400px+` height, Fighter Medallions in bottom corners, center VS lightning emblem, bottom Audience Flower Split bar, top-center Timer). Room code collapses to a minimal corner bug (`mcRoomCodeBug_8` style) during battles.

### 3.2 Thumb-Friendly Portrait Mobile Controller (`/play`)
Built specifically for one-handed portrait phones (`360×640` through `430×932`, using `height: 100dvh`, `env(safe-area-inset-*)`, `touch-action: none` on the canvas, and `overscroll-behavior: none` globally):

```text
┌────────────────────────────────────┐  <- safe-area-inset-top
│ [Avatar] PHASE LABEL   [00:42] 1/2 │  48px Read-Only Status Bar
├────────────────────────────────────┤
│   [Undo]  [Redo]  [Clear]  [Idea]  │  40px Secondary Tool Strip (44px hit targets)
├────────────────────────────────────┤
│   ┌────────────────────────────┐   │
│   │   Shirt-Colored Backdrop   │   │  Hero Drawing Zone:
│   │   ┌────────────────────┐   │   │  Square min(92vw, 44dvh)
│   │   │  320×320 Canvas    │   │   │  PointerEvents + coalesced curves
│   │   │  (Base + Strokes)  │   │   │  Zero scroll/zoom interference
│   │   └────────────────────┘   │   │
│   └────────────────────────────┘   │
├────────────────────────────────────┤  <- Ergonomic Bottom Thumb Zone
│ ● ● ● ● ● ● ● ●  | [S][M][L] [Tee] │  Ink Swatches (8) + Brush Size + Shirt Color
│ [Blank / Base Image]  or [Slogans] │  Context Strip (Stage 1: 5 slogan chips)
│ ╔════════════════════════════════╗ │
│ ║       SUBMIT MASTERPIECE       ║ │  52px High-Contrast Primary CTA
│ ╚════════════════════════════════╝ │
└────────────────────────────────────┘  <- safe-area-inset-bottom
```

- **Phase-Specific Mobile Flows:**
  - **Stage 1 Combined Remix Screen:** Seamless 2-step segmented pill at top (`1. Draw on Template` -> `2. Pick Slogan & Submit`) so the drawing canvas stays huge and uncluttered, then flips cleanly to a live full-shirt preview with 5 tappable pre-filled slogan cards!
  - **Stage 2 Drawing Screen:** Toggle pill **"Blank Canvas"** vs. **"Base Template"** (opens horizontal thumbnail strip of curated templates); "Idea" lightbulb pulls from `AwShirtDrawingSuggestions.jet`.
  - **Stage 2 Slogan Screen:** `16px+` uppercase text field (`maxlength="70"`, live character counter, `visualViewport`-aware layout so the virtual keyboard never hides the Submit button) + secondary **"Pick Pre-Filled Slogan"** chip bar (4 instant-tap options from `AwShirtSlogans.jet` + "Shuffle" button).
  - **Stage 2 Shirt Assembly Screen:** Live interactive full-shirt mockup at top + horizontal carousel of dealt Drawings + tappable list of dealt Slogans + big **"LOCK IN SHIRT"** CTA.
  - **Voting Screens (Stage 1 & Stage 2):** Large stacked or side-by-side shirt cards with high-contrast tap buttons (`LEFT SHIRT` / `RIGHT SHIRT` tinted to each shirt's color + slogan) giving instant tactile visual lock-in ("VOTE LOCKED!").

### 3.3 Purposeful Animations Synchronized with Extracted Tee K.O. SFX
All Big-Screen animations run at 60 fps using GPU-composited `transform`/`opacity` + Canvas2D, strictly synchronized to extracted `.ogg` cues from `TalkshowExport/project/media/` (with `prefers-reduced-motion` gracefully swapping screen shakes/slams for crisp fades):

| Moment | Visual Animation Choreography | Synchronized Extracted `.ogg` Cue(s) |
|---|---|---|
| **Lobby Ambient & Join** | Sunset clouds drift continuously; arriving player medallion springs onto Crowd Wall (`scale 0.4 -> 1.08 -> 1`, 260ms). | `141566.ogg` (Lobby Boat loop) / `127992.ogg` (Theme); `154457.ogg` (join pop) |
| **Scene Transition** | Ink-smoke wipe or martial explosion overlay masks instant DOM/Canvas swap (`450 ms`). | `143378.ogg` (Lobby wipeoff), `149957.ogg` (Intro explosion), `149601.ogg` (`frame_wipeon`) |
| **Creation Progress & Timer** | Biome background fades in; submitted player medallions flip to `--round2-lime` glow; countdown ticks cleanly, shifting to pulsing `--ko-crimson` at `<= 5 s`. | `120207–120209.ogg` (Write/Create loops), `153790–153795.ogg` (Snow/Jungle/Swamp ambience), `149595.ogg` (`im_done`), `143376.ogg` (tick), `140795.ogg` (5 s warning), `130333.ogg` (Gong) |
| **Shirt Slam & Progressive Draw** | Left & Right shirts fly in with spring overshoot (`cubic-bezier(0.22, 1.4, 0.36, 1)`, 380 ms) + 4px thud; chest strokes draw progressively (`0 -> 1`, 750 ms); slogan stamps beneath (`scale 1.3 -> 1`, 180 ms). | `130334–130337.ogg` (`Shirt_flyin`), `149592.ogg` (`tshirt_art_on`), `149600.ogg` (`tshirt_slogan_on`) |
| **Battle VS Clash** | Center lightning bolt forks top-to-bottom + 120 ms white flash + damped 6px screen shake (280 ms) as **"VS"** crest locks in. | `130343.ogg` (`Lightning_strike`), `130329.ogg` (`Electricity_loop`), `130881.ogg` ("FIGHT!") |
| **Vote-Meter Fill & Crowd Split** | Finalist voter medallions pop onto chosen shirts; bottom Audience flower wave sweeps in, splits Left/Right proportionally (`L0R100..L100R0`), and drains into smooth animated tug-of-war percentage bars (`tabular-nums`, summing to 100%). | `134482.ogg` (vote pop), `154870.ogg` (`Flowers wipe on`), `154873.ogg` (`Flowers move`), `154871.ogg` (`Flowers sucked up`) |
| **Knockout K.O. Impact** | Diagonal katana slash cuts losing shirt in half and flings it off-screen (`rotate + translateX`, 420 ms); winning shirt punches forward (`scale 1.12`) with rotating sunburst rays and streak flame badge. | `154408.ogg` (`shirt_slice`), `127088–127094.ogg` (`Winner_knock_loser_away`), `143379.ogg` (`1v1 winner`), `149593.ogg` (`sunglow`), `130330.ogg` (`Matchup_end_wipe`) |
| **SHIRTALITY! (Unanimous Sweep)** | 200 ms freeze-frame + crimson/gold flash + giant diagonally stamped **`SHIRTALITY!`** crest + heavy 10px camera shake. | `153886.ogg` (`Shirtality`) |
| **Round & Champion Spotlight** | Winning shirt centers under golden starburst + particle sparks; Designer, Artist, and Slogan Author medallions animate in below with credit titles; PostGame transitions to browsable Top Shirts gallery. | `154451.ogg` (Round Winner bumper), `135793.ogg` / `135792.ogg` (Final Round intro/loop), `154461.ogg` (Final Winner bumper), `133200.ogg` (PostGame music) |

- **Audio Autoplay & Host Controls:** `/screen` displays a sleek **"ENTER THE DOJO (ENABLE AUDIO)"** overlay on first load to satisfy browser Web Audio autoplay policy, plus keyboard shortcuts (`Space` Pause/Resume, `M` Mute, `F` Fullscreen) mirrored in `/host`.

---

**Stopped after completing `tee-ko/ARCHITECTURE.md` and `tee-ko/UI_SPEC.md` as requested. Ready for your approval before starting implementation.**
