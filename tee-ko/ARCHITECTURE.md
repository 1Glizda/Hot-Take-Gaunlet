# Technical Architecture: Offline 150-Player Tee K.O. (LAN Edition)

**Target Hardware:** MacBook Air M1 (8 GB Unified Memory, macOS, Node.js 20+ ARM64)  
**Target Scale:** ~150 concurrent mobile phone players + 1 Big-Screen host display  
**Network Mode:** 100% offline local Wi-Fi LAN by default (zero internet, zero CDNs, zero Steam/BlobCast), with optional `--online` Cloudflare Tunnel mode  
**Asset Source:** Read-only offline extraction from locally installed `The Jackbox Party Pack 3.app` (verified in [RE_REPORT.md](file:///Users/bobo/Downloads/JackboxReverseEngineer/tee-ko/RE_REPORT.md))  
**Workspace Isolation:** 100% self-contained inside `tee-ko/` — zero imports, shared state, or file modifications outside `tee-ko/`, designed to mount cleanly into a future multi-game Party Pack launcher.

---

## 1. High-Level System Topology & Party Pack Mount Contract

```mermaid
flowchart LR
    subgraph Extract["One-Time Offline Asset Pipeline (Build-Time)"]
        App["The Jackbox Party Pack 3.app\n(Read-Only AwShirt/)"]
        Py["tee-ko/tools/extract_assets.py\n(Python 3 + Pillow + numpy + ffmpeg)"]
        Assets["tee-ko/assets/\n(canned-drawings.json, slogans.json,\nsuggestions.json, templates/, audio/,\nbackgrounds/, avatars/, shirts/, fonts/)"]
        App --> Py --> Assets
    end

    subgraph Host["MacBook Air M1 (8 GB RAM) - tee-ko/"]
        AppMod["server/app.mjs\ncreateTeeKoServer()"]
        Srv["Authoritative State Machine +\nStatic Asset Server + WS Hub\n0.0.0.0:3001"]
        Screen["Big-Screen Display (/screen)\n1280x720 Scaled 16:9\nCanvas2D + SVG + Web Audio"]
        Admin["Host Control Panel (/host)\nStart / Skip / Censor / Reset Avatar"]
        Disk["tee-ko/state-checkpoint.json\n(Crash Recovery)"]
        Tunnel["Optional --online\ncloudflared Quick Tunnel"]

        Assets --> AppMod --> Srv
        Srv <-->|"10 Hz Coalesced WS"| Screen
        Srv <-->|"Admin WS"| Admin
        Srv -.->|"Phase Checkpoints"| Disk
        Tunnel -.->|"HTTPS/WSS Proxy"| Srv
    end

    subgraph LAN["Local Wi-Fi Router (100% Offline Default)"]
        Phones["~150 Mobile Browsers (/play)\nZero-Framework Portrait SPA\nlocalStorage Reconnect Token"]
    end

    Srv <-->|"RFC 6455 WebSocket\n(Compact Stroke Payloads < 20 KB +\nTargeted Player Blobs)"| Phones
```

### Standalone & Future Party Pack Launcher Readiness
To guarantee zero coupling with Bracketeering while remaining drop-in mountable in a future multi-game Party Pack launcher:
- **Self-Contained Package:** `tee-ko/package.json` owns its own `node_modules` (`ws` only — zero external frontend build toolchain required), scripts (`extract`, `start`, `start:online`, `test`, `loadtest`), and runtime files (`tee-ko/state-checkpoint.json`).
- **Declarative Launcher Manifest (`tee-ko/game.manifest.json`):**
  ```json
  {
    "id": "tee-ko",
    "name": "Tee K.O.",
    "tagline": "Draw, pair slogans, and fight to the textile death!",
    "minPlayers": 3,
    "maxPlayers": 200,
    "defaultPort": 3001,
    "entry": "./server/app.mjs",
    "routes": { "screen": "/screen", "play": "/play", "host": "/host", "health": "/api/health" }
  }
  ```
- **Mountable Factory API (`tee-ko/server/app.mjs`):** Exports `createTeeKoServer({ host = '0.0.0.0', port = 3001, basePath = '', assetsDir, checkpointPath, online = false })` returning `{ start(), stop(), attachToHttpServer(httpServer, basePath), getStatus() }`.
- **Relative Client URLs:** All static asset fetches, API calls (`./api/avatar`), and WebSocket upgrades resolve relative to `basePath` so the game runs identically standalone at `http://<lan-ip>:3001/play` or mounted under a launcher at `http://<lan-ip>:3000/games/tee-ko/play`.

---

## 2. Two-Stage Tournament State Machine

The Node.js server is the **single authoritative state machine** for round progression, epoch-based timers (`endsAtMs`), group partitioning, cross-group ballot routing, content dealing, vote tallying, and scoring. Every phase transition increments a monotonic `phaseId` so late WebSocket frames from lagging phones are ignored deterministically.

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Stage1_Intro: Host Starts (N >= 32)
    Lobby --> Stage2_Intro: Host Starts (3 <= N < 32)

    state "Stage 1: Parallel Remix Heats (N >= 32 -> < 32)" as S1 {
        Stage1_Intro --> Stage1_Partition
        Stage1_Partition --> Stage1_CreateShirt: Groups of 2-6 Assigned
        Stage1_CreateShirt --> Stage1_CrossRoute: Timer Ends or All Submitted
        Stage1_CrossRoute --> Stage1_Voting: Cyclic Derangement (No Self-Vote)
        Stage1_Voting --> Stage1_Runoff: Tied for 1st in Any Group
        Stage1_Voting --> Stage1_WaveResults: All Ballots Resolved
        Stage1_Runoff --> Stage1_WaveResults: 8s Sudden-Death Runoff Done
        Stage1_WaveResults --> Stage1_Partition: Survivors >= 32 (Next Wave)
    }

    Stage1_WaveResults --> Stage2_Transition: Survivors < 32
    Stage2_Transition --> Stage2_Intro: Eliminated Become Audience

    state "Stage 2: Big-Screen Tee K.O. Main Game (< 32 Active)" as S2 {
        Stage2_Intro --> S2_Draw: Round 0 (2-3 Drawings) / Round 1 (1 Top-Up)
        S2_Draw --> S2_Slogans: Blank OR Base Template Drawings Stored
        S2_Slogans --> S2_Assemble: Custom OR Pre-Filled Slogans Stored
        S2_Assemble --> S2_CrowdCut: N > 16 & Quick-Seed Mode On
        S2_Assemble --> S2_GauntletBattle: N <= 16 (Direct Big-Screen Gauntlet)
        S2_CrowdCut --> S2_GauntletBattle: Top 8/16 Seeded via 20s Phone Pairs
        S2_GauntletBattle --> S2_BattleReveal: 10s/15s Vote Ends
        S2_BattleReveal --> S2_GauntletBattle: Next Challenger Enters
        S2_BattleReveal --> S2_RoundEnding: 1 Shirt Standing in Gauntlet
        S2_RoundEnding --> S2_Draw: Round 0 -> Round 1 (Gauntlet 2)
        S2_RoundEnding --> S2_FinalIntro: Round 1 -> Round 2 (2-4 Finalists)
        S2_FinalIntro --> S2_GauntletBattle: Championship Gauntlet
        S2_RoundEnding --> S2_GameEnding: Round 2 Champion Crowned
    }

    S2_GameEnding --> PostGame: Champion Gallery & Leaderboard
    PostGame --> Lobby: Play Again (Same or New Players)
```

### 2.1 Stage 1: Large-Crowd Parallel Remix Heats (`N >= 32` -> strictly `< 32`)
Stage 1 shrinks an arbitrary LAN crowd (e.g., 150 players) down to **strictly `< 32` active finalists** (default target `<= 30`, or host-selectable `<= 16` / `<= 30`) in **1–2 fast waves (~2.5 minutes per wave)** while keeping every single phone actively creating and voting.

#### Group Partitioning Algorithm (Strict Size `2–6`)
Given $N \ge 32$ active players and target group size $k_{\text{target}} \in \{4, 5, 6\}$ (default **$k_{\text{target}} = 5$** for 1-wave reduction from 150 to 30):
1. Shuffle active players via seeded Fisher-Yates.
2. Compute group count $G = \lceil N / k_{\text{target}} \rceil$. For $N \ge 32$ and $k_{\text{target}} \le 6$, $G \ge 6$ and every group receives size $\lfloor N/G \rfloor$ or $\lceil N/G \rceil \in [2, 6]$.
   - *Example ($N = 150, k = 5$):* $G = 30$ groups of 5 players -> top 1 per group advances -> **30 players (`< 32`)** enter Stage 2 in **1 wave**.
   - *Example ($N = 150, k = 4$):* Wave 1 has $G = 38$ groups (36 of 4, 2 of 3) -> 38 survivors (`>= 32`) -> Wave 2 has $G = 10$ groups (8 of 4, 2 of 3) -> **10 group winners + 6 highest vote-share wildcards = 16 players** for a tight Stage 2.
   - *Example ($N = 32..36, k = 4$):* $G = 8..9$ groups of 4 -> 8–9 survivors (`< 32`) in 1 wave.

#### Stage 1 Creation: Remix Over Pre-Made Base Templates + Pre-Filled Slogans (`60 s`, `75 s` extended)
To make Stage 1 effortless, hilarious, and ultra-lightweight on LAN bandwidth:
- Each player is dealt:
  - **3 curated pre-made base templates** (`baseTemplateId` referencing extracted/curated `AwShirtDrawings` & yokai silhouettes pre-cached on the phone) — player picks 1 (or taps "Shuffle" once) and **draws directly on top of it** with ink strokes + chooses a **shirt background color**.
  - **5 pre-filled slogans** (`sloganId` dealt without duplicates within the same group from the 249 `AwShirtSlogans.jet` deck) — player picks 1 to pair with their remixed graphic.
- **One Combined Screen (`Stage1_CreateShirt`):** Players draw over the template, tap a shirt color, tap a pre-filled slogan, preview the finished shirt live, and hit **SUBMIT SHIRT**.
- **AFK / Dropout Handling:** Players who do not submit before `endsAtMs` are marked AFK-eliminated for that wave so dropped phones never consume Stage 2 seats:
  - `0` submissions in group -> `DROPPED` (no ballot).
  - `1` submission in group -> `BYE` (sole submitter auto-advances; their group still votes on another group's ballot).
  - `>= 2` submissions in group -> `VOTABLE` ballot with 2–6 shirts.

#### Stage 1 Cross-Group Voting (Guaranteed Zero Self-Voting, `25 s`)
- Let $\mathcal{B} = [b_0, \dots, b_{M-1}]$ be all `VOTABLE` group IDs.
- **Cyclic Shift Derangement:** Pick cyclic offset $s \in [1, M-1]$ (random per wave). Ballot-producing group $b_j$ votes on ballot $\text{target}(b_j) = b_{(j + s) \bmod M}$. Because $s \not\equiv 0 \pmod M$, **`target(g) != g` unconditionally** for both even and odd $M \ge 2$.
- Any `BYE` groups and already-eliminated Stage 1 spectators (from Wave 1 during Wave 2) are assigned round-robin across $\mathcal{B}$ (never their own group).
- **Ballot UX & Payload:** Voters see the 2–6 anonymized shirts of their assigned target group rendered locally on their phone (shirt color + cached `baseTemplateId` + compact strokes + slogan) and pick **1 favorite** (or Rank #1 in groups of 5–6).
- **Tie-Breaking (`Stage1_Runoff`, `8 s`):** If a ballot ties for 1st place, only the voting group(s) assigned to that ballot enter an instant **8-second sudden-death head-to-head runoff** between the tied shirts (resolved groups wait with a live Big-Screen progress bar). If still tied after 8 s, earliest submission timestamp breaks the tie (then seeded coin flip).
- **Wave Advancement:** Top 1 shirt per ballot advances. Eliminated players immediately switch to `role = "audience"` so they stay engaged in subsequent waves and throughout Stage 2.

---

### 2.2 Stage 2: Seamless Transition to Big-Screen Tee K.O. Main Game (`< 32` Active Players)
Once `activePlayers.length < 32` (either right from Lobby if `3 <= N < 32`, or after Stage 1 Wave Results with a dramatic **"TOP N FINALISTS ENTER THE DOJO!"** banner and chime), the game transitions seamlessly into authentic Big-Screen Tee K.O. while all eliminated players remain connected as the live **Audience**.

#### Dual-Freedom Creation Controls (Blank OR Base Image; Custom OR Pre-Filled Slogans)
- **Drawing Phase (`S2_Draw`):**
  - **Round 0:** **2 sequential drawings** (default for `N > 8` / Quick Training) or **3 sequential drawings** (Standard mode when `N <= 8`). **Round 1:** **1 additional top-up drawing**.
  - **Timer:** `90 s` per drawing (`120 s` extended; `60 s` quick-party option); ends immediately when all active finalists submit.
  - **Mode Toggle on Phone:** Every finalist can freely switch between **"Blank Canvas" (draw from scratch)** OR **"Use Base Image" (pick from pre-made base templates and draw on top)**, plus request a drawing idea from the 385 `AwShirtDrawingSuggestions.jet` prompts!
- **Slogan Writing Phase (`S2_Slogans`):**
  - **Target:** `3` slogans in Round 0 (`4` in Standard `N <= 8`), `2` in Round 1. Max `70` characters, auto-uppercased, HTML-escaped. Unlimited bonus slogans allowed until everyone hits target or timer expires (`60 s` / `45 s`, `90 s` / `60 s` extended).
  - **Mode Toggle on Phone:** Finalists can **type any custom slogan** OR tap **"Pick Pre-Filled Slogan"** to choose from 4 randomly dealt cards from `AwShirtSlogans.jet` (re-rollable), or tap **"Inspire Me"** for a prompt from `AwShirtSloganSuggestions.jet`.
- **Audience Suggestions (Live during `S2_Draw` & `S2_Slogans`):**
  - Eliminated Stage 1 players (`role = "audience"`) can submit short prompts (`<= 45` chars, matching `TEXT_LIMIT_AUDIENCE_SUGGESTION = 45`) that float across the Big-Screen suggestion clouds (`mcAudienceContainer_53`), with 1-click host/VIP censoring.
- **Dealing & Shirt Assembly (`S2_Assemble`, `60 s`, `90 s` extended):**
  - Mirrors `GameState.dealCreatedContent`: deals **3 drawings + 4 slogans** (or **2 + 3** in Quick mode) around shuffled finalist rings so **no finalist receives their own drawing or slogan** (with canned fallback padding from `AwShirtDrawings` / `AwShirtSlogans` if any finalist timed out).
  - Each finalist picks 1 drawing + 1 slogan (and may optionally tweak shirt background color) to assemble 1 battle shirt; used items are removed from the shared decks.

#### Big-Screen Gauntlets, Pacing for `3–31` Finalists & Authentic Scoring
- **Adaptive Gauntlet Structure (`< 32` Finalists):**
  - **`3 <= N <= 8` Finalists:** 100% authentic PP3 cadence — **Round 0 Gauntlet 1** (`N - 1` battles) -> **Round 1 Top-Up & Gauntlet 2** (`N - 1` battles) -> **Round 2 Championship Final** (2–4 finalists).
  - **`9 <= N <= 16` Finalists:** Single unified creation cycle splits shirts across **Gauntlet 1** (`ceil(N/2)` = 5–8 shirts, 4–7 Big-Screen battles) and **Gauntlet 2** (`floor(N/2)` = 4–8 shirts, 3–7 Big-Screen battles) so **every single finalist's shirt fights on the Big Screen** -> **Championship Final** (2–4 finalists).
  - **`17 <= N <= 31` Finalists (e.g., 30 from 150-player Stage 1):** Runs a fast **20-second `S2_CrowdCut` phone showcase** (every player + audience votes on 3 randomized head-to-head shirt pairs from the `N` Stage 2 shirts; zero self-voting) to seed the **Top 16 shirts** into **Gauntlet 1 (8 shirts, 7 Big-Screen battles)** and **Gauntlet 2 (8 shirts, 7 Big-Screen battles)** -> **Championship Final (2–4 shirts)**. *(Host toggle also allows unpruned direct gauntlets if desired.)*
- **King-of-the-Hill Battle Rules (Authentic PP3):**
  - Winner stays on stage (`gauntletOrder.splice(loserIndex, 1)`); next challenger enters.
  - **Voting Timer:** `15 s` with audience (`10 s` without, `30 s` extended), early-closing `4 s` (`DELAY_WAITING_FOR_AUDIENCE = 4000 ms`) after all active players vote and crowd activity stabilizes.
  - **Audience Vote Weighting (Configurable — Default: Balanced 50/50):**
    - *Balanced Mode (Default for 150 players):* Active finalists' vote share (50%) + Audience crowd vote share (50%) prevents 120 spectators from drowning out finalists while keeping the crowd decisive.
    - *Authentic 1:1 Mode (Host toggle):* Direct `playerVotes + audienceVotes` sum matching original `RoundBattles._getNumVotes`.
  - **Tie-Breaking:** Exact PP3 rule — no overtime; defending **Left** incumbent wins ties (`lastBattleWinner == leftShirt`); Match 1 ties use a seeded 50/50 coin flip.
  - **Shirtality:** Triggers when `totalFinalistVotes >= 5`, winner captures **100% of finalist votes**, and winner captures **`>= 50%` of audience votes** -> plays `153886.ogg` + Shirtality K.O. overlay!
  - **Finalists & End-Game Points:** Each gauntlet advances its **Gauntlet Winner** + **Longest Win Streak Shirt** (deduplicated -> 2–4 finalists in Round 2). Champion shirt awards **+3 pts Designer**, **+1 pt Artist** (non-canned), **+1 pt Slogan Author** (non-canned), plus session leaderboard tracking (`gamesWon`, `roundsWon`, `streaksWon`, `shirtalities`).

---

## 3. 100% Offline LAN, Dynamic Join & Reconnect Architecture

### Zero-Internet LAN Networking
- **Host Binding:** HTTP + WebSocket server binds `0.0.0.0:<port>` (default `3001`), auto-detecting the Mac's primary IPv4 LAN interface (`en0` Wi-Fi / USB Ethernet via `os.networkInterfaces()`, preferring private `192.168.x.x` / `10.x.x.x` / `172.16-31.x.x` over loopback/VPN tunnels) with manual `--ip` override.
- **Optional Local mDNS:** Spawns macOS built-in `dns-sd -R "Tee K.O. LAN" _http._tcp local 3001` (when offline) for friendly local discovery, while always displaying the direct IP URL (`http://192.168.x.x:3001/play`) so Android devices (which sometimes ignore `.local`) connect with zero friction.
- **Dynamic QR Code + 4-Letter Room Code:**
  - Server generates an inline **pure-JS SVG QR code** (zero external QR API or CDN!) encoding `http://<lan-ip>:<port>/play?room=<CODE>` and broadcasts it to `/screen`.
  - 4-letter profanity-filtered uppercase room code (`A–Z` excluding ambiguous `I/O/L`) rotates per session and auto-fills when joining via QR.
- **Zero External Requests (Strict Offline Guarantee):**
  - All fonts (`Chinese Rocks` extracted from SWFs + system UI sans), icons, avatars, base templates, audio (`.ogg` + `.m4a` AAC fallback for iOS Safari where needed), and JS/CSS are served exclusively from `tee-ko/assets/` and `tee-ko/web/`.
  - HTTP responses enforce `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self' ws: wss:` — guaranteeing zero accidental CDN/font leaks.

### Bulletproof Phone Reconnects & Crash Recovery
- **Client Session Token (`localStorage`):**
  - On first join, server issues `{ playerId, reconnectToken, roomCode }` stored in `localStorage['teeko_session_v1']`.
  - On Wi-Fi drop, tab switch, or phone screen lock, client reconnects with exponential backoff (`500 ms -> 1 s -> 2 s -> 4 s` with jitter) and sends `{ type: "rejoin", roomCode, playerId, reconnectToken }`.
  - **Disconnect is a No-Op on Seat Ownership:** Mirroring `BlobCastGameState._onCustomerLeft`, disconnected players keep their avatar, selfie, group assignment, dealt drawings/slogans, and Stage 2 status; on reconnect, server immediately sends a targeted `state_sync` snapshot for the current `phaseId`.
  - **Heartbeat:** Server pings sockets every `15 s` and marks sockets stale after `35 s` without pong (closing zombie TCP sockets cleanly without evicting the player's logical seat).
- **Host Crash Recovery (`tee-ko/state-checkpoint.json`):**
  - Atomic write (`write temp -> rename`) at every phase boundary stores players, avatar metadata, Stage 1/2 shirts, gauntlet order, and scores. Restarting with `--resume` restores the match in `< 1 s` and phones auto-rejoin transparently.

### Optional `--online` Cloudflare Tunnel Mode
- Passing `--online` spawns the locally installed `/Users/bobo/.local/bin/cloudflared tunnel --url http://127.0.0.1:<port>` (Quick Tunnel, zero account config), parses the assigned `https://<slug>.trycloudflare.com` URL from stderr, switches the Big-Screen QR code and join URL to the HTTPS tunnel automatically, and cleanly terminates the `cloudflared` child process on `SIGINT`/`SIGTERM`.
- Client WebSocket auto-detects `wss://` when loaded over `https://` and `ws://` over LAN `http://`.

---

## 4. M1 8GB Performance, Bandwidth & Encoding Budget

### Drawing Encoding Strategy (`< 20 KB` Hard Cap per Shirt)
Tee K.O.'s native vector stroke format is a huge advantage over bitmaps — it stays crisp at 4K AND supports authentic `percentageDrawn` progressive stroke-reveal animations on the Big Screen!

1. **Primary Format — Compact Flat-Integer Vector Strokes (`<= 16 KB` target, `< 20 KB` hard server rejection limit):**
   - Logical canvas: `320×320` integer grid (matching `GameConstants.DRAWING_CANVAS_BOUNDS`).
   - Client-side **real-time point thinning**: ignore consecutive pointer samples with squared distance `< 9` (`3 px`), plus Ramer-Douglas-Peucker simplification (`epsilon = 1.2 px`) on `pointerup`, capped at **`1,800` total points** per drawing (vs. original `25,000` cap).
   - Compact tuple wire representation (cuts raw Jackbox JSON size by **~75%**, verified against 100 `AwShirtDrawings` samples: `41 KB -> 10.1 KB` raw, `3.5 KB` gzipped):
     ```json
     {
       "bg": "#1A335C",
       "baseId": 42,
       "s": [
         [1, 10, 68, 60, 69, 63, 74, 68],
         [2, 5, 110, 92, 118, 95]
       ]
     }
     ```
     Where each stroke array is `[paletteColorIndex, thicknessPx, x0, y0, x1, y1, ...]`, and `baseId` is an optional integer index into pre-cached base templates (`null` for blank canvas).
   - **Hard Validation:** Server rejects any drawing payload `> 20,480 bytes` (UTF-8 JSON), checks all coords in `[0, 320]`, and enforces valid palette indices.
2. **Optional Raster Fallback (Only if Stroke Budget Exceeded or Complex Stamp Tool Added):**
   - Client flattens to `256×256` WebP (`quality = 0.72`, PNG fallback if Safari lacks WebP encoding), strictly `< 18 KB` binary/base64, with the same `20 KB` server cap.
3. **Selfie Avatar Budget (`< 15 KB` Hard Cap):**
   - Client crops `1:1` and compresses to `128×128` WebP/JPEG `< 15 KB`, uploaded once via `POST /api/avatar` (served back with `Cache-Control: public, max-age=3600, immutable` keyed by `avatarHash` so selfies are **never** repeated inside WebSocket state broadcasts!).

### State-Diffing & LAN Traffic Control (150 Clients)
- **Zero Full-State Fan-Out:** Never broadcast all 150 shirts or all 150 player objects over WebSockets!
  - **Pre-Serialized Shared Frame (`room_state`):** Phase, `phaseId`, `endsAtMs`, round/wave counters, active matchup pair (only **2 shirts**, ~15–25 KB once per battle!), and vote tally percentages are serialized **once** per tick to a single `Buffer` and pushed to all sockets.
  - **Targeted Player Blobs (`player_state`):** Sent **only** on phase entry or player-specific change (e.g., dealt 3 base templates + 5 slogan IDs in Stage 1 = **< 300 bytes**; dealt 3 drawings + 4 slogans in Stage 2 `S2_Assemble` = **~25–35 KB** sent to `< 32` finalists only, never to all 150 phones!).
  - **Coalesced Big-Screen Tick (`10 Hz` max):** During fast voting or submission bursts, incoming votes/submissions mutate in-memory counters immediately while `/screen` receives at most **10 coalesced diffs/sec** (~500 bytes/frame).
  - **Static Asset HTTP Caching:** Extracted fonts, avatars, audio, and 60–100 curated base templates are served with `ETag` + `max-age=86400` and gzip/deflate compression.

### Host Memory & Network Budget (MacBook Air M1, 8 GB RAM)
| Component | Target Budget | Peak Worst-Case (150 Clients) | Notes |
|---|---|---|---|
| **Node.js Server Process (ARM64)** | ~90 MB | **< 220 MB** | 150 WS sockets (~15 MB), in-memory drawings (150 × 20 KB × 2 rounds = ~6 MB), 150 selfies (150 × 15 KB = ~2.25 MB), canned decks (~4 MB), V8 heap overhead (~80–150 MB). |
| **Big-Screen Browser Tab (`/screen`)** | ~280 MB | **< 550 MB** | 1280×720 Canvas2D + SVG, decoded active biome/arena textures (~40 MB), active Web Audio buffers (lazy-decoded, LRU-capped at ~40 MB instead of decoding all 538 `.ogg`s upfront!), GPU compositor. |
| **Host Control Tab (`/host`)** | ~80 MB | **< 150 MB** | Lightweight admin DOM table + thumbnails. |
| **Optional `cloudflared` (`--online`)** | ~35 MB | **< 60 MB** | Idle when offline (0 MB). |
| **Total Host Footprint** | **~450 MB** | **< 980 MB (well under 2 GB cap)** | Leaves **> 6 GB free** for macOS on an 8 GB M1 MacBook Air. |
| **LAN Peak Wi-Fi Burst** | ~2–4 MB / 60 s | **< 6 Mbps burst** | 150 drawing uploads (~1.5 MB spread over 60 s); 150 Stage 1 ballot deliveries (~4.5 MB spread over 1–2 s); Stage 2 battle start (2 shirts × 150 phones = ~3 MB). Comfortably handled by any single 5 GHz consumer Wi-Fi router. |

---

## 5. Offline Asset Extraction & Directory Layout (`tee-ko/`)

```text
tee-ko/
├── RE_REPORT.md                  # Phase 1 REA reverse engineering report (done)
├── ARCHITECTURE.md               # This technical spec
├── UI_SPEC.md                    # AAA visual, UX, audio & motion spec
├── game.manifest.json            # Party Pack launcher mount descriptor
├── package.json                  # Standalone ESM package (ws dependency only)
├── tools/
│   ├── extract_assets.py         # One-time read-only extractor from PP3 .app
│   ├── test_engine.mjs           # Deterministic state machine & derangement unit tests
│   └── load_test_150.mjs         # 150-client synthetic WS + drawing + selfie stress test
├── assets/                       # Generated by extract_assets.py (gitignored)
│   ├── fonts/                    # ChineseRocksRg-{Regular,Bold}.ttf/.woff2
│   ├── shirts/                   # shirtCutFill.svg, shirtOutlines.svg
│   ├── avatars/                  # 16 extracted yokai SVGs/PNGs + palette.json
│   ├── backgrounds/              # Lobby, Snow/Jungle/Swamp biomes, Battle arena WebPs
│   ├── templates/                # Curated pre-made base templates (compact JSON + preview SVGs)
│   ├── audio/                    # Extracted .ogg cues + audio-manifest.json
│   └── content/                  # canned-drawings.json, slogans.json, suggestions.json
├── server/
│   ├── index.mjs                 # Standalone CLI bootstrapper (--port, --ip, --online, --resume)
│   ├── app.mjs                   # Mountable createTeeKoServer() factory
│   ├── engine.mjs                # Pure Two-Stage Tee K.O. state machine (Stage 1 + Stage 2)
│   ├── routing.mjs               # Group partitioning (2-6) & cyclic shift derangement
│   ├── store.mjs                 # Avatar store (<15 KB) + atomic state-checkpoint.json
│   ├── qr.mjs                    # Zero-dependency offline SVG QR code generator
│   └── tunnel.mjs                # Optional --online cloudflared manager
└── web/
    ├── shared/                   # Deterministic shirt renderer (Canvas2D + SVG), stroke codec
    ├── screen/                   # 16:9 Big-Screen TV/Projector app + Web Audio mixer
    ├── play/                     # Portrait Mobile Controller SPA (Lobby, Selfie, Canvas, Vote)
    └── host/                     # Host Moderation & Pacing Dashboard
```

### Offline Extraction Pipeline (`tee-ko/tools/extract_assets.py`)
Runs once on the host Mac using already-installed `Python 3.13 + Pillow 12 + numpy + ffmpeg` (zero pip installs required):
1. **SWF Vector & Bitmap Extraction:** Decompresses `CWS` SWFs (`5690`, `5692`, `5694`, `5696`, `6220`, `6734`) to extract:
   - `shirtCutFill_21` and `Outlines_22` (`5696.swf`) -> clean vector SVGs (`shirts/`).
   - 16 yokai avatars -> clean vector SVGs / crisp `256×256` WebP sprites (`avatars/`).
   - Battle arena `DefineBitsJPEG3` & biome `DefineBitsLossless2` frames -> optimized WebP backdrops (`backgrounds/`).
2. **SWF Font Extraction (`DefineFont3` -> `.ttf`):** Pure-Python SFNT TrueType builder converts `ChineseRocksRg-Regular` (365 glyphs) and `ChineseRocksRg-Bold` (225 glyphs) from `5696.swf` into valid local `.ttf` files (`assets/fonts/`).
3. **Content & Base Template Compaction:** Compacts all 362 `AwShirtDrawings/*/data.jet` drawings into flat-integer thinned strokes (`canned-drawings.json`, `< 3.5 MB` total on disk), selects the top ~80 clearest medium-complexity drawings as **Pre-Made Base Templates** (`templates/`), and copies `AwShirtSlogans.jet` (249), `AwShirtDrawingSuggestions.jet` (385), and `AwShirtSloganSuggestions.jet` (253).
4. **Audio Manifest & Selective Copying:** Parses `TalkshowExport/project/data/start.swf` to map every verified music/SFX/VO `.ogg` file into `audio-manifest.json`, copying only needed cues (plus optional `ffmpeg` `.m4a` transcode for iOS Safari audio compatibility if phones play local SFX).

---

**Stopped after completing `tee-ko/ARCHITECTURE.md` (alongside `tee-ko/UI_SPEC.md`). Ready for your approval before implementing extraction scripts or application code.**
