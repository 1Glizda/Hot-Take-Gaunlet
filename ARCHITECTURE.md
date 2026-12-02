# Technical Architecture: Offline 150-Player Bracketeering (LAN Edition)

**Target Hardware:** MacBook Air M1 (8 GB Unified Memory, macOS)  
**Target Scale:** ~150 concurrent mobile phone players + 1 Big-Screen host display  
**Network Constraint:** 100% offline local Wi-Fi router (zero internet, zero CDNs, zero Steam/BlobCast dependency)  
**Asset Source:** Read-only offline extraction from locally installed `The Jackbox Party Pack 4.app` (verified in [RE_REPORT.md](file:///Users/bobo/Downloads/JackboxReverseEngineer/RE_REPORT.md))

---

## High-Level System Topology

```mermaid
flowchart LR
    subgraph Extract["One-Time Offline Asset Pipeline (Build-Time)"]
        App["The Jackbox Party Pack 4.app\n(Read-Only Source)"]
        Py["Python Extractor\n(Pillow + ffmpeg + SWF/TTF parser)"]
        Assets["assets/\n(prompts.json, audio-manifest.json,\n.ogg/.m4a, .webp, .svg, .ttf/.woff2)"]
        App --> Py --> Assets
    end

    subgraph Host["MacBook Air M1 (8 GB RAM) - 100% Offline LAN"]
        Srv["Node.js + ws Server\n0.0.0.0:3000\n(Authoritative State Machine +\nStatic Asset Server)"]
        MDNS["macOS dns-sd\n(bracket.local mDNS)"]
        Screen["Big-Screen Browser Tab (/screen)\n1280x720 Scaled 16:9\nCanvas2D + SVG/CSS + Web Audio"]
        Admin["Host Control Overlay (/host)\nPause / Skip / Censor / Recover"]
        Disk["state-checkpoint.json\n(Crash Recovery)"]

        Assets --> Srv
        Srv <-->|"10 Hz Coalesced WS"| Screen
        Srv <-->|"Admin WS"| Admin
        Srv -.->|"Phase Checkpoints"| Disk
        MDNS -.-> Srv
    end

    subgraph LAN["Local Wi-Fi Router (Offline)"]
        Phones["~150 Mobile Browsers (/play)\nZero-Framework SPA (~40 KB gzip)\nlocalStorage Session Token"]
    end

    Srv <-->|"RFC 6455 WebSocket\n(Pre-Serialized Broadcasts +\nTargeted Player Blobs)"| Phones
```

---

## 1. Two-Stage Tournament State Machine

The server is the **single source of truth** for tournament state, timers (epoch-based `endsAtMs`), prompt selection, cross-group routing, voting tallies, and scoring. Every state transition increments a monotonic `phaseId` so delayed packets from slow phones can never corrupt subsequent phases.

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Stage1_Intro: Host Starts (N > 32)
    Lobby --> Stage2_Intro: Host Starts (3 <= N <= 32)

    state "Stage 1: Parallel Qualifier Heats (N > 32)" as S1 {
        Stage1_Intro --> Stage1_Partition
        Stage1_Partition --> Stage1_Writing: Groups of 2-6 Assigned
        Stage1_Writing --> Stage1_CrossRoute: Timer Ends or All Submitted
        Stage1_CrossRoute --> Stage1_Voting: Cyclic Derangement Routing
        Stage1_Voting --> Stage1_TieBreak: Any Ballot Tied
        Stage1_Voting --> Stage1_WaveResults: All Ballots Resolved
        Stage1_TieBreak --> Stage1_WaveResults: 8s Parallel Runoff Done
        Stage1_WaveResults --> Stage1_Partition: Survivors > 32 (Next Wave)
    }

    Stage1_WaveResults --> Stage2_Transition: Survivors <= 32
    Stage2_Transition --> Stage2_Intro: Eliminated Become Audience

    state "Stage 2: Classic Big-Screen Bracketeering (<= 32)" as S2 {
        Stage2_Intro --> S2_Writing: Bracket 0/1/2 Prompt
        S2_Writing --> S2_BracketSeed: 30s/45s Ends
        S2_BracketSeed --> S2_TwistReveal: Blind / Triple Blind Reveal
        S2_TwistReveal --> S2_PredictionZone: Rounds 0 & 1 (Skipped in Final)
        S2_PredictionZone --> S2_MatchupBattle: 30s Ends
        S2_TwistReveal --> S2_MatchupBattle: Final Round
        S2_MatchupBattle --> S2_Overtime: Tied for 1st (maxVotes > 0)
        S2_MatchupBattle --> S2_MatchupWin: Winner Determined
        S2_Overtime --> S2_MatchupWin: 12s Tap Frenzy Ends
        S2_MatchupWin --> S2_MatchupBattle: Next Matchup in Round
        S2_MatchupWin --> S2_TwistReveal: Next Round in Bracket
        S2_MatchupWin --> S2_Scoreboard: Bracket Complete
        S2_Scoreboard --> S2_Writing: Next Bracket (0->1->2)
    }

    S2_Scoreboard --> EndLobby: All Brackets Done
    EndLobby --> Lobby: Play Again (Same or New Players)
```

### 1.1 Stage 1: Large-Crowd Qualifier Heats ($N_{\text{active}} > 32$)

Stage 1 shrinks an arbitrary crowd (e.g., 150 players) down to `<= 32` (or directly to `<= 16` via a host-selectable target `stage2Target ∈ {16, 32}`) in **1–2 fast waves (~3–4 minutes per wave)** while keeping every player actively writing and judging.

#### Group Partitioning Algorithm (Size 2–6)
Given $N > 32$ active players and target group size $k_{\text{target}} \in \{4, 5, 6\}$ (default **$k_{\text{target}} = 5$** for 1-wave reduction from 150 to 30, or **$k_{\text{target}} = 4$** for 2-wave reduction `150 -> 38 -> 10..16`):
1. Shuffle active players using Fisher-Yates (seeded RNG logged for replayability).
2. Compute group count:
   $$G = \left\lceil \frac{N}{k_{\text{target}}} \right\rceil$$
   Because $N > 32$ and $k_{\text{target}} \le 6$, we always have **$G \ge 6$ groups**, and every group has size $\lfloor N/G \rfloor$ or $\lceil N/G \rceil \in [2, 6]$ (strictly respecting the `[2, 6]` invariant for every integer $N \ge 33$).
3. Distribute $r = N \bmod G$ groups of size $\lceil N/G \rceil$ and $G - r$ groups of size $\lfloor N/G \rfloor$.
   - *Example ($N = 150, k = 5$):* $G = 30$ groups of 5 players -> top 1 per group advances -> **30 players** enter Stage 2 in **1 wave**.
   - *Example ($N = 150, k = 4$):* Wave 1 has $G = 38$ groups (36 of 4, 2 of 3) -> **38 survivors** ($> 32$) -> Wave 2 has $G = 10$ groups (8 of 4, 2 of 3) -> **10 winners + 6 highest vote-share wildcards = 16 players** for classic `BracketOf16`.

#### Writing Phase & Dropout / AFK Handling (45 s)
- Each group $g \in \{0, \dots, G-1\}$ is assigned a prompt $P_g$ from `BRKPrompt.jet` (preferring 1-twist Blind Bracket prompts so voters get the classic Bracketeering twist reveal!). Prompts are sampled without duplicating categories across waves where possible; `FamilyFriendly` filters `x === true`.
- Each player submits 1 answer (`maxLength = 50`, HTML-escaped). Duplicate / near-duplicate detection (`caseInsensitiveCompare` + `BRKUtil.stringCloseness < 1`) runs scoped to group $g$.
- **AFK / Disconnected Players:**
  - Players who fail to submit before the 45 s timer expire are **marked AFK-eliminated for that wave** (so dropped phones never steal Stage 2 slots from active players).
  - Resulting group outcomes before routing:
    - **$0$ human submissions:** Group produces no ballot (`status = DROPPED`).
    - **$1$ human submission:** Sole submitter gets an automatic **Bye** (`status = BYE`, advances automatically; their group still acts as a voting group for another ballot).
    - **$\ge 2$ human submissions:** Group produces a valid **Ballot** (`status = VOTABLE`) with 2–6 entries.

#### Cross-Group Answer Routing (Guaranteed Zero Self-Voting)
Naive pairwise swapping (`0 <-> 1, 2 <-> 3`) breaks on odd $G$ and on uneven dropouts. Instead, we use a **Cyclic Shift Derangement** over active ballots:
- Let $\mathcal{B} = [b_0, b_1, \dots, b_{M-1}]$ be the ordered list of $M$ `VOTABLE` group IDs, and $\mathcal{V} = [0, \dots, G-1]$ be all voting groups (all non-dropped players + any already-eliminated spectators in later waves).
- **Normal Case ($M \ge 2$):**
  1. Choose a non-zero cyclic offset $s \in [1, M-1]$ (e.g. $s = 1$, or random $s$). Each ballot-producing group $b_j \in \mathcal{B}$ is assigned to vote on ballot:
     $$\text{target}(b_j) = b_{(j + s) \bmod M}$$
     Since $s \not\equiv 0 \pmod M$, $\text{target}(b_j) \neq b_j$ unconditionally — **handling even and odd $M$ identically** with exact 1-to-1 primary voter assignment.
  2. Any extra voting groups $v \in \mathcal{V} \setminus \mathcal{B}$ (e.g., `BYE` groups or eliminated players opting into judging) are distributed round-robin across $\mathcal{B}$. Since $v \notin \mathcal{B}$, self-voting is impossible.
- **Extreme Dropout Fallback ($M = 1$):** All groups $v \neq b_0$ vote on $b_0$.
- **Voter-Dropout Safety Net (Bonus Judge Queue):**
  - During the **25 s** Stage 1 voting window, entries on each ballot are shuffled per voter to eliminate position bias, and the Blind Twist (if any) is revealed above the choices.
  - Once a player submits their primary ballot vote, they are optionally offered a **"Judge Another Group (+50 pts)"** button that dynamically routes them to whichever ballot $b \in \mathcal{B}$ (with $b \neq \text{player.groupId}$ and not yet voted on by them) currently has the **fewest votes**. This guarantees no ballot is starved if its assigned voting group had Wi-Fi dropouts.
  - All Stage 1 scoring and wildcard comparisons use **vote ratio** ($\text{votes}_i / \text{totalBallotVotes}$), making ballots immune to small differences in voter count.

#### Stage 1 Parallel Tie-Breaking & Advancement
- **Tie-Break:** If any ballot(s) end in a tie for 1st place (with `maxVotes > 0`), the server triggers a single synchronized **8 s Lightning Runoff** (`Stage1_TieBreak`): only voters who have not authored an entry on a tied ballot receive a rapid single-choice runoff for one tied ballot (prioritizing the ballot's original voters + Bonus Judges). If a ballot still ties (or had 0 votes), tie-break falls back to earliest submission timestamp, then deterministic RNG among human entries.
- **Advancement:** Top 1 per `VOTABLE` group (+ `BYE` players) advance. If the host enabled `wildcardFillTo16` and survivors fall between 9 and 15 (or 17 and 31 for `BracketOf32`), highest vote-share runners-up fill remaining slots cleanly.
- **Big-Screen Stage 1 Experience:** Displays an animated neon **Qualifier Grid** showing all $G$ group pods pulsing live as submissions and votes lock in, a giant `TRS Million Numbers` countdown clock, and a 10 s **Stage 1 Spotlight Reel** celebrating the highest-percentage winning answers before transitioning!

---

### 1.2 Stage 2: Classic Big-Screen Bracketeering ($3 \le N_{\text{active}} \le 32$)

When $N_{\text{active}} \le 32$ (either directly from the Lobby or after Stage 1 completes), the game seamlessly enters the authentic big-screen Bracketeering loop documented in [RE_REPORT.md](file:///Users/bobo/Downloads/JackboxReverseEngineer/RE_REPORT.md):

#### Bracket Topology & Player Count Scaling
| Active Players ($N$) | Bracket Graph | Round 0 | Round 1 | Round 2 | Round 3 | Total Matchups / Bracket |
|---|---|---|---|---|---|---|
| **3–4** (2 entries each) | `BracketOf8` | 4 × 2-way (padded w/ decoys) | 2 × 2-way | 1 × 2-way Final | — | 7 |
| **5–8** (1 entry each) | `BracketOf8` | 4 × 2-way (padded w/ decoys) | 2 × 2-way | 1 × 2-way Final | — | 7 |
| **9–16** (1 entry each) | `BracketOf16` | **4 × 4-way** (padded w/ decoys) | 2 × 2-way | 1 × 2-way Final | — | 7 |
| **17–32** (1 entry each) | `BracketOf32` (Dual-Conference) | **8 × 4-way** (padded w/ decoys) | 4 × 2-way QF | 2 × 2-way SF | 1 × 2-way Final | 15 |

*(Host Setting: `stage2Target` defaults to **16** so Stage 1 cleanly feeds the brisk 7-matchup classic `BracketOf16`, with an option to enter Stage 2 immediately at `<= 32` using `BracketOf32`.)*

#### Faithful Bracketeering Mechanics (Verified from AS3 Bytecode)
- **Brackets & Twists (`GameConstants`):** Configurable `numBrackets ∈ {1, 2, 3}` (default **3**, or **2** for tighter 150-player event schedules):
  - **Bracket 0 (Standard):** `0` twists — `Prompt` used throughout.
  - **Bracket 1 (`BLIND_BRACKET`):** `1` twist — players answer `Prompt`, then Round 0 morphs `Prompt -> Twist(0)` for all rounds.
  - **Bracket 2 (`TRIPLE_BLIND_BRACKET`):** `3` twists — Round 0 `Prompt -> Twist(0)`, Round 1 `Twist(0) -> Twist(1)`, Final `Twist(1) -> Twist(2)`.
- **Exact Timers (`Gameplay.handleActionSetupTimer`):**
  - Writing: **30 s** (1 entry) / **45 s** (2 entries); Extended: **45 s / 60 s**.
  - Prediction Zone (all non-final rounds): **30 s** (authors predict their own matchup; remaining Stage 2 players balanced via `FOLD_MIN`; eliminated Audience members may also predict for a separate **Audience Oracle** badge!).
  - Live Voting: **20 s** with `DelayedInputter` early-finish (**4 s** idle / **8 s** extended; **2 s** unanimous / **4 s** extended). Players can switch votes live until lock.
  - Overtime (Tie-Breaker): **12 s** tap frenzy. Only Stage 2 voters who voted for a tied entry tap to boost that entry; Audience votes across all tied entries. Still tied after 12 s -> random tiebreak.
- **Exact Scoring (`doPostMatchupLogic`, `doPostBracketLogic`):**
  - Matchup Vote-Share (all human authors in matchup): $\text{round}(\text{TOTAL\_POINTS} \times \text{voteRatio})$, where `TOTAL_POINTS` = `100` (Brackets 0–1) / `200` (Bracket 2).
  - Successful Prediction: `+500` (Brackets 0–1) / `+1,000` (Bracket 2).
  - Bracket Champion Bonus: `+1,000` (Brackets 0–1) / `+2,000` (Bracket 2).
- **Normalized Audience Voting (Solving the 150-Player 1:1 Distortion):**
  - Eliminated Stage 1 players (~120–134 phones) automatically become **Audience** voters (`role: "audience"`).
  - Rather than raw 1:1 summation (where 134 audience votes would overwhelm 16 players), the server computes a **weighted blend** controlled by Host Setting `audienceWeight` (default **`0.30`**, configurable `0.00`..`0.50` or `"classic-1to1"`):
    $$S_i = (1 - w_{\text{aud}})\frac{P_i}{\sum_k P_k} + w_{\text{aud}}\frac{A_i}{\sum_k A_k}$$
    (If either pool has 0 votes, the other pool receives weight `1.0`.) The big-screen contention meter displays both the combined bar and a subtle Audience Split indicator so the crowd feels their impact without rigging out the finalists.

---

## 2. 100% Offline LAN Stack

### Network & Server Binding
- **Single-Port HTTP + WebSocket Server:** Binds `0.0.0.0:3000` (unprivileged, configurable via `PORT` env var) using Node's native `node:http` + `ws`. Serving static assets and WebSocket upgrade on the exact same origin (`http://<LAN-IP>:3000` and `ws://<LAN-IP>:3000/ws`) eliminates CORS preflights and avoids self-signed HTTPS certificate trust warnings across 150 diverse iOS/Android devices.
- **Zero-External-Dependency Enforcement:**
  - Every HTML, JS, CSS, SVG, WebP, `.ttf`/`.woff2`, `.ogg`/`.m4a`, and QR generator runs 100% locally.
  - HTTP responses enforce:
    `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:;`
    guaranteeing no accidental external font, CDN, or telemetry call can ever stall page loads offline.

### LAN Discovery, QR Join & Room Code
- **Primary Address Detection:** At startup, the server inspects `os.networkInterfaces()` for active non-internal IPv4 addresses, prioritizing wired Ethernet (`en1`..`en9` / USB-C dongle) over Wi-Fi (`en0`) if both are present, and logs all reachable LAN URLs.
- **Dual Discovery (IPv4 Primary + mDNS Convenience):**
  - Spawns macOS's built-in `/usr/bin/dns-sd -R "Bracketeering" _http._tcp local 3000` (and registers hostname `<mac-name>.local`) for iOS/macOS convenience.
  - **Big-Screen QR Code encodes the direct IPv4 URL** (`http://192.168.x.x:3000/?r=ABCD`) generated locally as crisp vector SVG (zero external QR API). Using direct IPv4 in the QR code bypasses Android's inconsistent `.local` mDNS support!
  - Room code (`4` uppercase non-ambiguous letters from `ABCDEFGHJKLMNPQRSTUVWXYZ`, excluding `I/O`) is shown next to the QR code and pre-filled when scanned; manual URL entry still asks for Room Code + Player Name (truncated to 12 chars, matching `TextUtils.truncateFilter(12)`).

### Resilient Mobile Reconnect & Session Persistence
- **Client Token Persistence:**
  - First successful `join` mints `{ playerId, sessionToken (16-byte random hex), roomCode, name, avatarId }` saved in `localStorage` (with `sessionStorage` + `window.location.hash` fallback for iOS Private Relay / Private Browsing tabs where `localStorage` may throw or clear).
- **Surviving Phone Sleep & Wi-Fi Drops:**
  - **Never evict player records on socket close** (matching original `BlobCastGameState._onCustomerLeft`). Disconnected players show as dimmed on the Host Admin console and seamlessly resume when they return.
  - **Server Keepalive:** WebSocket protocol-level `ping` every **15 s**; sockets silent for **45 s** are terminated cleanly to free file descriptors.
  - **Client Reconnect Strategy:**
    - Exponential backoff with **±30% random jitter**: `500 ms -> 1 s -> 2 s -> 4 s` (capped at `5 s`), preventing 150-phone thundering-herd spikes after a router hiccup.
    - Immediate reconnect attempt on `document.addEventListener('visibilitychange', ...)` (phone woken from sleep) and `window.addEventListener('online', ...)`.
    - *(Note: Browser Screen Wake Lock API requires HTTPS on mobile browsers; we feature-detect `navigator.wakeLock` safely as a progressive enhancement without depending on it, since plain HTTP LAN is required to avoid SSL cert errors.)*
  - **Authoritative Snapshot Sync:** On `rejoin`, server replies with a single `sync` payload containing the exact current `phaseId`, player's `role` (`player` / `audience` / `eliminated`), `serverNowMs` + `endsAtMs` (for skew-free countdown timers), and whether the player has already submitted their answer/prediction/vote for this phase.
- **Host Admin & Crash Recovery (`/host`):**
  - Protected by a random 4-digit PIN displayed in the Mac terminal on boot (plus big-screen hotkeys: `Space` Pause/Resume, `N` Force Next Phase, `M` Mute).
  - Supports manual **Censor Entry / Censor Name** (replaces text with `********`, triggers original `BracketeeringCensorBar` visual + censoring SFX), **Extend Timer (+15 s)**, **Kick Player**, and **Export Scores**.
  - **Disk Checkpointing:** After every phase transition, the server asynchronously writes an atomic `state-checkpoint.json` (temp file + rename, ~50 KB). If the Node process or Mac browser crashes mid-tournament, restarting with `--resume` restores the exact wave/bracket/scores and all 150 phones auto-rejoin cleanly!

### Event Wi-Fi Router Operational Recommendations
- Connect the MacBook Air M1 to the router via **USB-C Gigabit Ethernet** if possible (avoids Wi-Fi half-duplex contention with 150 phones).
- Configure router DHCP subnet with **≥ 200 addresses** (standard `/24`, e.g. `192.168.1.10–240`), enable **dual-band 5 GHz + 2.4 GHz** (single SSID or split if older phones struggle), and **disable AP / Client Isolation** so phones can reach the MacBook's LAN IP.
- Run the MacBook with `caffeinate -di` (built into macOS) to prevent display/system sleep during the event.

---

## 3. Original UI & Visual Fidelity

### 3.1 Read-Only Build-Time Asset Extraction Pipeline (`tools/extract_assets.py`)
Runs once on the MacBook Air against `/Users/bobo/Library/Application Support/Steam/steamapps/common/The Jackbox Party Pack 4/The Jackbox Party Pack 4.app` (read-only; never modifies the Steam install) and outputs a self-contained `assets/` directory:

| Asset Category | Original Source inside `.app` | Extracted Format & Pipeline | Estimated Output Size |
|---|---|---|---|
| **Prompts & Decoys** | `content/BRKPrompt.jet` + 325 × `content/BRKPrompt/<id>/data.jet` | `assets/data/prompts.json` (all **325 prompts**: 111 zero-twist, 113 1-twist, 101 3-twist, `category`, `x` flag, 8 decoys, audio ID map) | ~220 KB |
| **Audio Manifest & Clips** | `TalkshowExport/project/data/start.swf` (`str[17]` + `dict`) + 566 `media/*.ogg` + 1,362 `BRKPrompt/*/*.ogg` | `assets/data/audio-manifest.json` (all 181 Talkshow audio groups / 575 clips with durations & designer cue metadata) + `assets/audio/*.ogg` (native on Chrome/Firefox big screen; optional `ffmpeg` `--aac` flag to generate `.m4a` if Safari is used as big screen) | ~68 MB on disk (streamed on demand; <80 MB RAM) |
| **Raster Sprites & Avatars** | `actions/8039.swf`, `8042.swf`, `8043.swf`, `8433.swf`, `8855.swf`, `9126.swf` (278 bitmaps: `DefineBitsLossless/2` + `DefineBitsJPEG2/3`) | Pure Python SWF tag parser + installed **Pillow 12.1.0** (composites JPEG3 RGB + zlib alpha mask) -> `assets/sprites/*.webp` (lossy q=88 / lossless alpha WebP) including all **16 player avatars (`Player0..15`) + Stand-In (`Player16`)**, battle frames, coin spinners, chrome headers, lightning/lasers | **~3.5–5 MB** (down from 27 MB raw SWFs) |
| **Vector Shapes & Bracket Art** | `actions/8087.swf` (`BracketOf8`, `BracketOf16`), `8040.swf`, `8041.swf` (`BracketeeringCensorBar`), `8042.swf` (`StarburstTransition`, UI badges) | SWF `DefineShape*` edge/fill record parser -> clean `assets/svg/*.svg` paths | ~250 KB |
| **Original Typography** | SWF `DefineFont3` tags in `8042.swf`, `8043.swf`, `8855.swf`, `8041.swf` (verified full 95-char ASCII coverage: 178–236 glyphs per font!) | Convert `DefineFont3` quadratic Bézier `SHAPERECORD`s + advance tables -> true self-hosted `.ttf` (and `.woff2` via `fontTools` if installed, else pure-Python `.ttf` writer) in `assets/fonts/`: `RevolutionGothic-ExtraBoldIt`, `RevGothicExtraBoldPhat`, `RevGothicOutline`, `RevolutionGothic-Bold`, `TRSMillionNumbers`, `AmericanCaptainEternal` | ~300 KB total |

### 3.2 Big-Screen Renderer (`/screen` — 1280×720 Aspect-Locked Stage)
Designed for **Chrome or Firefox in fullscreen (`F11` / macOS Green Fullscreen)** on the MacBook Air connected via HDMI/AirPlay to the venue projector:
- **Layer 0 — Synthwave Animated Backdrop (Canvas 2D @ 30–60 fps):**
  - Recreates `BGPlane` (`Quarter` / `Third` horizon modes, scrolling perspective `vLines`/`hLines` at `Slow`/`Med`/`Fast`), `BGWarp` hyperspace streaks, `BGLasers` victory sweeps, and `ElectricitySequence` arcs — composited with extracted `8039.swf` WebP textures.
- **Layer 1 — Bracket Tree & Camera Rig (SVG + GPU CSS Transforms):**
  - Renders `BracketOf8`, `BracketOf16`, and `BracketOf32` using `BRKBracket.jet` slot topology and extracted `8087.swf` styling, with smooth `MovieClipCamera` pan/zoom (`translate3d` + `scale`) into each active matchup, line lighting states (`Default`/`Dark`/`Bright`), and elimination fade-outs.
- **Layer 2 — Gameplay & Battle Overlay (DOM + CSS Keyframes):**
  - **Exact Color System (`GameConstants`):** Bracket 0 Magenta `#FF00FF` vs Cyan `#00FFFF`; Bracket 1 Purple `#7200FF` vs Magenta `#FF00FF`; Bracket 2 Magenta `#FF00FF` vs Red `#FF0000`; 4-Way Battles Magenta / Red / Purple / Cyan.
  - **Live Contention Battle Arena (`Battle2Entries` & `Battle4Entries`):** Implements exact tug-of-war ratio interpolation (`2.0 ratio/sec`), battle bar tilt (`-4.6°..+4.6°`), dynamic entry scaling (`0.65..1.35`), entry tilt (`±3°`), and 4-tier `ShakeAndWobble` intensity (`0.0–0.35`, `0.35–0.65`, `0.65–0.90`, `0.90–1.0`).
  - **Blind Twist Gliss & Starburst Wipes:** CSS/SVG starburst wipe (`8042.swf`), Blind Bracket / Triple Blind Bracket bumper banners, prompt morph animation, coin-spinner Prediction Results reveal, and Scoreboard chrome headers (`8433.swf`).
- **Web Audio API Multi-Bus Mixer (Big Screen Only):**
  - 4 independent gain buses (`Master`, `Host VO`, `Music`, `SFX`) matching `settings.jet`.
  - Automatic music ducking (`-8 dB` over 200 ms) whenever Host VO plays.
  - Exact 4-stem adaptive **Overtime Crowd Mixer** directly following `start.swf`'s designer spec (`16.2 s` loops; Layer 1 base plays continuously; Layers 2/3/4 fade in over `1.0 s` as `IntensityLevel` crosses `0.25 / 0.50 / 0.75`, Layer 4 gated after `2.8 s`).

### 3.3 Mobile Controller SPA (`/play` — Zero-Framework Lightweight Web App)
- **Bundle Footprint:** Plain ES module JS + CSS + 1 subsetted `RevolutionGothic` font = **< 45 KB gzipped** (loads in `< 200 ms` even with 150 simultaneous Wi-Fi joins).
- **Layout & Ergonomics:** Uses `100dvh` dynamic viewport height, `touch-action: manipulation` (disables iOS double-tap zoom during Overtime tap frenzy!), large ≥56 px neon tap targets, and `inputmode="text"` with `maxlength="50"` live character counter.
- **Avatars for 150 Players:** Reuses all 16 extracted `8043.swf` avatar illustrations (`Player0..15`), pairing each with a distinct neon rim color (`10` palette colors × `16` avatars = **160 unique avatar+color combos**) so every player has an authentic visual identity!
- **Controller Views:**
  1. `JoinView` — Room Code (auto-filled from QR) + Name input (12 char max) + Reconnect indicator.
  2. `LobbyView` — Assigned avatar badge, "You're In!" status, VIP "EVERYBODY'S IN" start/cancel button (if VIP & gamepad-start off).
  3. `WriteView` — Prompt card, 50-char textarea, exact/close duplicate error & confirmation prompt (`BracketTextEntryBehavior`), live countdown bar.
  4. `VoteView` — Used in Stage 1 Cross-Group Voting, Stage 2 Prediction Zone, and Stage 2 Live Voting (instant tap-to-switch highlight, optional Stage 1 "Judge Another Group" bonus prompt).
  5. `OvertimeView` — Full-screen neon **TAP!** button (for eligible tied-entry voters / Audience) with local tap ripple & 100 ms tap-count batching, or witty waiting screen for non-tied voters.
  6. `AudienceBanner` — Persistent badge + live Audience Score / Prediction streak once eliminated from Stage 1, keeping all ~134 spectators actively playing every Stage 2 matchup!

---

## 4. M1 8GB Memory & Performance Budget

### 4.1 Server Runtime & Protocol Optimization
- **Stack:** **Node.js (native ARM64 v22 LTS recommended; fully compatible with installed Node v20)** + **`ws`** (raw RFC 6455 WebSockets) + **`node:http`**.
  - *Host Note:* Currently installed `/usr/local/opt/node@20/bin/node` is an `x86_64` binary running under Rosetta 2. Switching to native **`arm64` Node.js 22 LTS** eliminates Rosetta 2 overhead entirely (recommended before event day, though even Node 20 stays well within budget).
  - *Why raw `ws` instead of Socket.IO?* No polling upgrade storm on 150 simultaneous joins, ~3–5× lower per-socket memory overhead, and direct access to pre-serialized `Buffer` broadcasting.
- **Critical Memory & Bandwidth Optimizations for 150 Clients:**
  1. **Disable WebSocket `permessage-deflate`:** `permessage-deflate` allocates a zlib context (~256–300 KB RAM) per socket = ~45 MB wasted RAM plus CPU stalls on tiny JSON frames. Keeping WS uncompressed uses **~15–25 KB per socket** (~3–4 MB total for 150 clients!).
  2. **Pre-Compressed Static Assets (Gzip/Brotli):** Static mobile SPA files (`index.html`, `play.js`, `play.css`, fonts, avatar spritesheet) are cached in RAM in pre-gzipped `Buffer`s with `Cache-Control: public, max-age=31536000, immutable`. Total Wi-Fi burst for 150 concurrent phone joins: `150 × ~45 KB ≈ 6.7 MB` (completes in < 2 seconds on a basic LAN router).
  3. **Pre-Serialized Broadcast Buffers:** Room-wide phase changes call `Buffer.from(JSON.stringify(msg))` **once** and send the shared buffer to all target sockets (zero per-client GC churn).
  4. **Overtime Tap Batching & 10 Hz Coalescing:**
     - Worst-case load: 150 phones furiously tapping during 12 s Overtime (~10 taps/sec/phone = 1,500 taps/sec).
     - Mobile clients buffer taps locally and flush `{ t: "tap", p: phaseId, c: idx, n: count }` every **100 ms** (server enforces a hard cap of `max 15 taps/sec` per client to block spam/autoclickers).
     - Server mutates integer tally arrays in $O(1)$ and pushes **one coalesced tick** (`~60 bytes`) at **10 Hz** exclusively to the **Big Screen** (1 socket), and **0.5–1 Hz** (only when percentages shift) to phones.
     - **Peak Network Traffic:** Inbound ≤ 45 KB/s; Outbound ≤ 35 KB/s (< 0.1% of Wi-Fi capacity).
  5. **On-Demand Scene Asset & Audio Eviction on Big Screen:**
     - Only the active scene's textures (e.g. Lobby vs Gameplay vs Scoreboard) are held in decoded GPU memory (`img.decode()`).
     - Audio clips are **never bulk-preloaded** (all 1,928 `.ogg` files decoded simultaneously to PCM would exceed 2.5 GB RAM!). Instead, the Big Screen keeps only core UI SFX + the active music bed (~15 MB PCM) resident, and decodes the **single active prompt's ~8–10 voiceover `.ogg` files** (~5 MB PCM) at bracket start, releasing references (`AudioBuffer = null`) at bracket end for GC!

### 4.2 End-to-End Resource Budget (MacBook Air M1, 8 GB RAM)

| Component | Idle / Lobby | Peak (150 Active Overtime) | Budget Notes |
|---|---|---|---|
| **Node.js + `ws` Host Server** | ~45 MB | **~85 MB** | 150 WS connections (~4 MB) + state/prompts (~10 MB) + V8 heap (~40–70 MB); CPU **< 3%** |
| **Big-Screen Browser Tab** (`/screen`) | ~280 MB | **~520 MB** | Chromium/Firefox base (~220 MB) + Canvas/DOM (~80 MB) + active scene WebP textures (~120 MB) + active Web Audio PCM (~60–100 MB); CPU **8–15%** (hardware-composited) |
| **Host Admin Panel** (overlay or 2nd tab) | ~30 MB | **~45 MB** | Lightweight DOM table updated at 1 Hz |
| **mDNS (`dns-sd`) + Disk Checkpoints** | ~5 MB | **~5 MB** | Negligible |
| **Total Our Application Stack** | **~360 MB** | **~655 MB** | **< 0.7 GB total — 3× below the 2 GB target!** |
| **macOS Baseline + WindowServer** | ~2,400 MB | ~2,800 MB | Leaves **~4.5 GB free/cached headroom** on 8 GB M1 (zero swap pressure) |

---

## 5. Proposed Workspace Structure & Implementation Phases

Once approved, implementation will follow 4 clean, testable phases inside `/Users/bobo/Downloads/JackboxReverseEngineer`:

```text
JackboxReverseEngineer/
├── RE_REPORT.md                     # Completed reverse-engineering analysis
├── ARCHITECTURE.md                  # This document
├── package.json                     # Node.js server ("ws" dependency only)
├── tools/
│   ├── extract_assets.py            # Offline read-only extractor (.jet, .ogg, SWF sprites/SVG/DefineFont3->TTF)
│   └── load_test.mjs                # 150-bot WebSocket stress + reconnect + Stage 1/2 simulator
├── assets/                          # Generated locally (gitignored) from Steam install
│   ├── data/                        # prompts.json, brackets.json, audio-manifest.json
│   ├── fonts/                       # Extracted Revolution Gothic, TRS Million Numbers, American Captain (.ttf)
│   ├── sprites/                     # Extracted WebP avatars, battle frames, lasers, chrome UI
│   ├── svg/                         # Extracted BracketOf8/16, censor bar, starburst shapes
│   └── audio/                       # Symlinked or copied .ogg (and optional .m4a) audio files
├── server/
│   ├── index.mjs                    # HTTP static server + WS upgrade + LAN IP/mDNS + QR SVG generator
│   ├── engine/
│   │   ├── tournament.mjs           # Two-stage state machine, phase timers, checkpointing
│   │   ├── stage1.mjs               # 2-6 partitioning, cyclic-shift derangement router, Bonus Judge queue, parallel tie-break
│   │   ├── stage2.mjs               # Classic BracketOf8/16/32, Blind/Triple-Blind twists, Prediction, Normalized Audience voting, Overtime
│   │   └── similarity.mjs           # Exact/close duplicate entry detector (BRKUtil.stringCloseness port)
│   └── protocol.mjs                 # Pre-serialized broadcast helpers, tap batching, rate limiting, rejoin sync
└── web/
    ├── screen/                      # Big-Screen app (/screen): Canvas2D backdrop, SVG bracket rig, battle arena, Web Audio mixer
    ├── play/                        # Mobile Controller SPA (/play): <45 KB gzipped, localStorage reconnect, all game views
    └── host/                        # Host Admin controls (/host): PIN auth, pause/skip/censor/kick/export
```

### Verification Plan (Built into Implementation)
1. **Unit & Routing Proofs:** Automated tests verifying zero self-voting across all group counts $N \in [33, 200]$ (even, odd, heavy AFK dropouts, $M = 1$ edge case) and exact Bracketeering scoring/twist parity.
2. **150-Bot Load & Chaos Test (`tools/load_test.mjs`):** Spawns 150 simulated WebSocket players through a full Stage 1 (writing + cross-voting + tie-breaks + random mid-wave disconnects/rejoins) -> Stage 2 (16 finalists + 134 audience voters + 150-phone overtime tap frenzy), measuring Node RSS memory, event-loop lag, and frame broadcast latency on the M1 MacBook Air.
3. **Real-Device LAN Check:** Verify QR scan join, phone lock/wake reconnect, audio playback, and visual fidelity on real iOS/Android phones over Wi-Fi.

---

*Stopping here as requested. Please review `ARCHITECTURE.md` and let me know if you approve this design or want any adjustments (e.g., Stage 1 default group size `4` vs `5`, Stage 2 entry cap `16` vs `32`, or Safari `.m4a` audio transcoding) before I begin building!*
