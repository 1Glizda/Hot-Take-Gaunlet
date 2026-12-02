# Reverse Engineering Report: Bracketeering (The Jackbox Party Pack 4)

**Target:** `/Users/bobo/Library/Application Support/Steam/steamapps/common/The Jackbox Party Pack 4/The Jackbox Party Pack 4.app`  
**Analysis Method:** REA (`open_binary`, `inspect_macho`, `inspect_plist`, `inspect_signature`, `inspect_binary_hardening`, `inspect_analysis_view`) combined with SWF/AVM2 ActionScript 3 bytecode disassembly, Mach-O symbol/cstring cross-referencing, and `.jet`/JSON schema inspection.

---

## 1. Packaging & Runtime

### Native Host Executable
- **Binary:** `Contents/MacOS/The Jackbox Party Pack 4` (21,371,744 bytes, SHA-256 `faa352c81a1bb22bd164e88b0fcd96452b9ee73d1bc48b8d245c13ba672dd849`).
- **Architecture & Signing:** Thin **`x86_64` Mach-O** (runs via **Rosetta 2** on Apple Silicon M1), built against macOS 14.4 SDK (`LSMinimumSystemVersion: 10.13`, build timestamp `2024-08-07`), Developer ID signed (`com.jackboxgames.tjpp4`, Team `P9QZ6VC474`) with **Hardened Runtime** enabled and `NSAppTransportSecurity.NSAllowsArbitraryLoads: true`.
- **Engine Stack (verified via Mach-O dependencies & symbols):**
  - **UI / Logic Runtime:** **Autodesk Scaleform GFx** (ActionScript 3 / AVM2 VM; AS2 explicitly disabled) rendering via macOS **OpenGL** (`GFxShaders-%08x.cache`).
  - **Audio:** **FMOD** (`Contents/Frameworks/libfmod.dylib`, `libfmodstudio.dylib`) playing `.ogg` (Ogg Vorbis 44.1 kHz, libVorbis 1.3.3).
  - **Video:** **CriWare Sofdec/CriMv** (`CriMvEasyPlayer`, `.usm` files — used by the Pack Picker and other games; Bracketeering itself has **no `.usm` video files**).
  - **Networking:** Statically linked **`libcurl 7.72.0`**, **`libwebsockets`**, and **OpenSSL** bridged to AS3 via `jackboxgames::Mac::BlobCastClient`, `SocketIOClient`, and `WebSocket`.
  - **Platform Integration:** `Contents/MacOS/libsteam_api.dylib` (`SteamToolset`, Steam AppID `610180` in `gameManifest.json`).

### Bracketeering File Layout (`Contents/Resources/macos/games/Bracketeering/`)
| Path | Format & Size | Role |
|---|---|---|
| `Bracketeering.swf` | `CWS` SWF v26 (1280×720 @ 30fps, 581 KB) | **All game logic**: 398 `DoABC` tags / 400 unobfuscated AS3 classes (`jackboxgames.bracketeering.*`, `jackboxgames.blobcast.*`, `jackboxgames.talkshow.*`). Zero embedded art/fonts. |
| `TalkshowExport/project/data/start.swf` + 11 × `F_*.swf` | `CWS` SWF v14 (1.1–19 KB each) | Talkshow scene-graph flowcharts (`Main`, `Menu`, `Intro`, `Lobby`, `Gameplay`, `Question`, `PredictionZone`, `Matchup`, `MatchupWin`, `Scoreboard`, `EndLobby`). |
| `TalkshowExport/project/actions/*.swf` | 12 × `CWS` SWF v15 (1280×720, ~27 MB total) | **All visual assets, animations & fonts** (`DefineShape*`, `DefineSprite`, `DefineBitsLossless2`, `DefineBitsJPEG3`, `DefineFont3`/`DefineFontName`): `8039.swf` (11 MB Background/lasers/warp), `8042.swf` (11 MB Gameplay/battles/predictions), `8043.swf` (1.6 MB Lobby/avatars), `8433.swf` (1.5 MB Scoreboard), `9126.swf` (1.0 MB Intro), `8855.swf` (587 KB EndLobby), `8040.swf` (51 KB Menu), `8087.swf` (46 KB `BracketOf8`/`BracketOf16`), `8041.swf` (26 KB Global/censor bar), plus 3 empty stubs. |
| `TalkshowExport/project/media/*.ogg` | 566 × Ogg Vorbis (~30 MB) | Host banter, music loops, countdowns, overtime crowd layers, SFX, and 16 player avatar audio cues. |
| `content/BRKPrompt.jet` & `content/BRKPrompt/<id>/` | JSON + 325 dirs (325 × `data.jet` + 1,362 × `.ogg`, 39 MB) | **325 prompts** (237 family-friendly, 88 flagged `"x": true`), split across twist counts: **111** with 0 twists, **113** with 1 twist, **101** with 3 twists. Each prompt includes 8 decoys, a `category`, and per-prompt host voiceover `.ogg` files (`PromptAudio`, `Twist0..2Audio`, `PromptReactionAudio`, `Win0..4Audio`). |
| `content/BRKBracket.jet` | JSON (576 lines) | Exact graph definitions for `BracketOf8` (14 slots, 7 matchups) and `BracketOf16` (22 slots, 7 matchups with 4-way Round 0). |
| `jbg.config.jet`, `settings.jet`, `menu.jet`, `Localization.json` | JSON | Runtime config (`serverUrl: "blobcast.jackboxgames.com"`, `gameId: "ba051223-0c2e-4420-8f90-1356d94d6284"`, `joinUrl: "JACKBOX.TV"`), 14 settings toggles/sliders, English UI strings. |
| `PauseDialog.swf`, `platform.swf`, `TalkshowExport/project/plugins/ui.swf` | `CWS` SWF | Pause overlay, gamepad button icons, Talkshow UI plugin. |

### Embedded Fonts (SWF `DefineFont3` / `DefineFontName` — no standalone `.ttf`/`.otf` on disk)
- `Revolution Gothic ExtraBold It` (`RevolutionGothic-ExtraBoldIt`), `RevGothicExtraBoldPhat`, `RevGothicOutline`, `Revolution Gothic Bold`
- `TRS Million Numbers` (timers & scores)
- `American Captain Eternal`, `American Captain Patrius` (EndLobby/credits)
- `VAG Rounded Std Black` (`platform.swf`), `Impact` (`8041.swf`)

---

## 2. Protocol & Controller

### Mobile Controller UI: Remote-Only (`jackbox.tv`)
- **Verified:** A full recursive scan of `The Jackbox Party Pack 4.app` confirms **zero mobile controller HTML/JS/CSS assets are bundled locally** (only `Credits.html` per game and an unused legacy `Fibbage3/index.html` Flash embed stub exist).
- Phones are directed to `JACKBOX.TV` (`jbg.config.jet`), which downloads the Bracketeering controller SPA from Jackbox's CDN and connects to the room's backend server.

### Host-to-Backend Transport: BlobCast (HTTP REST + Socket.IO v0.9)
Party Pack 4 uses Jackbox's **BlobCast** protocol (`jackboxgames.blobcast.*` in AS3, backed by native C++ `jackboxgames::Mac::BlobCastClient` + `SocketIOClient` + `WebSocket`). Note: while the 2024 recompiled native `libwebsockets` layer contains the subprotocol string `ecast-v0` (at `0x100afffb0`), `jbg.config.jet` and `BlobCastClient` speak the **BlobCast REST + Socket.IO v0.9** wire protocol:

1. **Room Allocation (HTTP REST via `BlobCastWebAPI` / `libcurl`):**
   - Host calls `GET https://<serverUrl>/room` (configured via `jbg.config.jet`: `protocol` + `serverUrl`, default `https://blobcast.jackboxgames.com`) to receive a server host/port and room assignment.
   - Other REST endpoints in `BlobCastWebAPI`: `GET /room/<roomId>`, `GET /me`, `POST /accessToken` (called immediately after `CreateRoom` succeeds with `{appId, roomId, userId}`), `POST /artifact`, `POST/GET /storage/content`.
2. **Socket.IO v0.9 Handshake & WebSocket Upgrade (`SocketIOClient`):**
   - Handshake: `GET http(s)://<server>:<port>/socket.io/1/?t=<ts>` -> returns session ID.
   - Upgrade: `ws(s)://<server>:<port>/socket.io/1/websocket/<sid>` with Socket.IO v0.9 framing (`^([^:]+):([0-9]+)?(\+)?:([^:]+)?:?(.*)?$`) and heartbeats (`sendHeartbeat`).
3. **Host ↔ Server JSON Packets (`BlobCastSocketAPI` / `BlobCastClient`):**
   - **Host -> Server (`{type: "Action", action, userId, appId, ...}`):**
     - `CreateRoom` (`userId`, `appId`, `options: {platform, platformInformations, twitchLocked, forceRoomId?, licenseId?, generateSafeNames?, Store?}`)
     - `LockRoom` (`userId`, `roomId`)
     - `SetRoomBlob` (`roomId`, `blob` — broadcast to all clients; embeds `audience` sub-blob, `platformId`, optional `artifact`)
     - `SetCustomerBlob` (`roomId`, `customerUserId`, `blob` — per-player UI state + `playerInfo: {avatar}`)
     - `StartSession` / `StopSession` / `GetSessionStatus` / `SendSessionMessage` for server-aggregated modules:
       - `module: "audience"` — polled every **3,000 ms** (`Audience.TIME_BETWEEN_POLLS`, timeout 7,500 ms) to fetch `response.count`.
       - `module: "vote"` — started with `{choices: [0..N-1]}`, polled every **1,000 ms** (`Voting.TIME_BETWEEN_POLLS`, timeout 7,500 ms) to fetch per-choice audience vote totals.
   - **Server -> Host Events (`socketIOReceivedJson`):**
     - `CustomerJoinedRoom` / `CustomerRejoinedRoom` (`customerUserId`, `customerName`, `options`) — player names are truncated to **12 characters** (`TextUtils.truncateFilter(12)`), lowercased, and mapped in `_sessionPlayers[userId]`. Rejoins invoke `_onCustomerJoined`, which ignores duplicates if `getPlayerByUserId(userId)` already exists and rejects new players once `numPlayers >= 16`.
     - `CustomerLeftRoom` — **no-op** in `BlobCastGameState._onCustomerLeft` (players remain seated in the game and can reconnect under the same `userId`).
     - `CustomerMessage` (`userId`, `message`) — forwarded to active interaction handlers.
     - `RoomDestroyed` / disconnect -> forces `goBackToMenu()`.

### Controller Blobs & Inbound Phone Messages (Bracketeering-Specific)
| Phase | Outbound Blob (`SetRoomBlob` / `SetCustomerBlob` / `audience`) | Inbound Phone Message (`SendMessageToRoomOwner`) |
|---|---|---|
| **Lobby** | Room: `{state: "Lobby", lobbyState: "WaitingForMore" \| "CanStart" \| "Countdown"}` | VIP only: `{start: true}` or `{cancel: true}` |
| **Writing (`BracketTextEntryBehavior`)** | Customer: `{state: "EnterSingleText", text, entryId, placeholder, inputType: "textarea", maxLength: 50, doneText, error?}` | `{entry: "<string>"}` (<= 50 chars; exact case-insensitive match -> `Error`; close match via `BRKUtil.stringCloseness < 1` -> `Warning`, confirmed on resubmit) |
| **Prediction Zone (`MakeSingleChoice`)** | Customer: `{state: "MakeSingleChoice", text, choices: [{text}]}` | `{choice: <int>}` |
| **Live Voting (`RealTimeVoting`)** | Customer & Audience: `{state: "MakeSingleChoice", text, choices: [{text}]}` | `{action: "choose", choice: <int>}` (re-votable live until timer ends) |
| **Overtime (`MultiVote`)** | Customer (tied-entry voters only) & Audience: `{state: "MakeSingleChoice", text, choices}` | `{choice: <int>}` (repeated taps increment vote count; non-tied voters see waiting screen) |
| **End Lobby** | Room: `{state: "PostGame" \| "Countdown"}` | VIP: `{start: true, decision: "PostGame_Continue" \| "PostGame_NewGame"}` or `{cancel: true}` |

---

## 3. Game State Machine

### Top-Level Structure (`GameConstants`, `GameState`, `TalkshowExport/project/data/F_*.swf`)
- **Players:** `MIN_PLAYERS = 3`, `MAX_PLAYERS = 16` (+ optional Audience).
- **Brackets per Game:** `NUM_BRACKETS = 3` (`Bracket0`, `Bracket1`, `Bracket2`), each with **3 rounds** (`Round0` -> `Round1` Semifinals -> `Round2` Final).
- **Bracket Sizing & Entries (`putEntriesIntoBracket`, `numEntriesPerPlayer`):**
  - If `players.length <= 4`, each player writes **2 entries**; if `5..16` players, **1 entry** each.
  - If total entries `<= 8` -> **`BracketOf8`** (Round 0: four 2-way matchups; Round 1: two 2-way matchups; Round 2: one 2-way final).
  - If total entries `> 8` (up to 16) -> **`BracketOf16`** (Round 0: **four 4-way matchups**; Round 1: two 2-way matchups; Round 2: one 2-way final).
  - Unfilled Round 0 slots are padded randomly from the prompt's 8 `decoys` (`author = null`).
  - Prompt selection avoids repeating `category` within a game and filters `x == true` when `FamilyFriendly` is enabled.

### Blind-Bracket Twists (`GameConstants.REQUIRED_NUMBER_OF_TWISTS`, `MAIN_QUESTION_TEXT`, `VOTE_TEXT`)
| Bracket | Bumper Label | Required Twists | Writing Prompt | Round 0 Vote Prompt | Round 1 Vote Prompt | Round 2 (Final) Vote Prompt |
|---|---|---|---|---|---|---|
| **Bracket 0** | *(none)* | `0` | `Prompt` | `Prompt` | `Prompt` | `Prompt` |
| **Bracket 1** | `BLIND_BRACKET` | `1` | `Prompt` | `Prompt` → **`Twist(0)`** | `Twist(0)` | `Twist(0)` |
| **Bracket 2** | `TRIPLE_BLIND_BRACKET` | `3` | `Prompt` | `Prompt` → **`Twist(0)`** | `Twist(0)` → **`Twist(1)`** | `Twist(1)` → **`Twist(2)`** |

### Exact Timers (`Gameplay.handleActionSetupTimer`, `DelayedInputter._rescheduleTimer`)
| Phase | Normal Timer | `ExtendedTimers` On | Early-Finish Behavior |
|---|---|---|---|
| **Writing** (1 entry/player) | **30 s** | **45 s** | Ends immediately when all players finish valid entries |
| **Writing** (2 entries/player, ≤4 players) | **45 s** | **60 s** | Ends immediately when all players finish valid entries |
| **Prediction Zone** (Rounds 0 & 1 only; **skipped in Final**) | **30 s** | **30 s** | Ends when all predicting players submit |
| **Live Matchup Voting** | **20 s** | **20 s** | `DelayedInputter`: after voting activity stops, finishes in **4 s** (8 s extended), or **2 s** (4 s extended) if all players are unanimous (`DoneUnanimous`) |
| **Overtime (Tie-Breaker)** | **12 s** | **12 s** | Runs full 12 s tap frenzy (`fastTimerMode` debug flag forces 1 s on all timers) |

### Prediction Assignment, Voting, Tie-Breaking & Scoring
1. **Prediction Zone (`GameState.setupRound`):** Active only when `!model.roundIsFinal(roundIndex)` (Rounds 0 & 1). Players with an entry in a matchup are assigned to predict **that matchup**; remaining players are load-balanced to the matchup(s) with the fewest predictors (`FOLD_MIN`). Players choose which entry they predict will win.
2. **Voting (`RealTimeVoting`, `RealTimeVotingData`, `BracketModel.recordResult`):**
   - **All players** can vote on every matchup (`playerCanVoteOn` unconditionally returns `true`) and can switch votes live during the 20 s window.
   - **Audience votes** are summed **1:1** directly with player votes per entry (`playerVotes[i] + audienceVotes[i]`).
   - If `maxVotes == 0`, a winner is chosen uniformly at random.
3. **Overtime / Tie-Breaker (`MultiVote`, `TieBreakerData`, `BracketModel.breakTie`):**
   - Triggered when ≥2 entries tie for `maxVotes > 0`.
   - **Players:** Only players whose regular vote went to one of the **tied** entries can tap (for their chosen tied entry only); other players wait. Every tap increments that entry's overtime tally (`TIE_BREAKER_MAX_VOTES_PER_PLAYER = 10` and `TIE_BREAKER_MAX_VOTES_PER_AUDIENCE = 1` are used to normalize visual/audio intensity, not to hard-reject taps).
   - **Audience:** Votes across all tied entries via `AudienceOvertimeVote` (polled every 1 s, summed 1:1 with player taps).
   - If still tied after 12 s, `BracketModel.breakTie` picks randomly among remaining tied entries.
4. **Scoring (`GameConstants`, `GameState.doPostMatchupLogic`, `doPostBracketLogic`):**
   - **Matchup Vote-Share Points (every human author in the matchup, win or lose):**
     $$\text{points} = \text{round}\!\left(\text{TOTAL\_POINTS\_FOR\_MATCHUP} \times \frac{\text{entryVotes}}{\text{totalVotes}}\right)$$
     where `TOTAL_POINTS_FOR_MATCHUP` = **100** (Brackets 0 & 1) and **200** (Bracket 2). *(Decoy entries have `author == null` and award no points.)*
   - **Successful Prediction Bonus:** **+500** (Brackets 0 & 1) / **+1,000** (Bracket 2) for each player whose predicted entry wins that matchup.
   - **Bracket Champion Bonus:** **+1,000** (Brackets 0 & 1) / **+2,000** (Bracket 2) awarded to the author of the Final winning entry.
   - **Scoreboard:** Pending points apply after each bracket (`Scoreboard.handleActionGivePendingPoints`), and final winners are all players tied for `FOLD_MAX` total score.

---

## 4. Feasibility Recommendation

**Target Requirements:** **150 concurrent players**, **100% offline LAN**, **MacBook Air M1 (8 GB RAM)**.

| Criterion | Option A: Patch/Proxy Original Binary | Option B: Local Web Big-Screen + Mobile Controller (Using Extracted Assets) |
|---|---|---|
| **150 Concurrent Players** | **Blocked / Broken.** `MAX_PLAYERS = 16`, 16 avatars, `BracketOf8`/`BracketOf16` SWF timelines, and 16-slot scoreboards are hardcoded in AS3 & SWF art. At most 16 play while 134 sit in Audience — and because audience votes count **1:1**, 134 audience votes completely swamp the 16 players. | **Native Support.** Full control over 150-player game design (e.g., all 150 submit answers into multi-heat/seeded brackets or a 16-slot main bracket with all 150 predicting, voting with balanced weights, and tracked on a live 150-player leaderboard). |
| **100% Offline LAN** | **Fragile.** Requires spoofing `blobcast.jackboxgames.com` / editing `jbg.config.jet`, reimplementing the full Socket.IO v0.9 + BlobCast REST/session server, **building a custom mobile controller from scratch anyway** (none is bundled), and dealing with Steamworks (`libsteam_api.dylib`) + macOS Hardened Runtime code-signing if patching binaries. | **Trivial & Rock-Solid.** Single self-contained LAN HTTP + WebSocket server (e.g., `http://<mac-lan-ip>:3000`) with QR code join, zero external DNS/TLS/Steam dependencies, and deterministic `localStorage` reconnect tokens for flaky conference/party Wi-Fi. |
| **MacBook Air M1 (8 GB RAM)** | **Heavy.** Runs thin `x86_64` binary under **Rosetta 2** + OpenGL Scaleform renderer + Steam client + local Socket.IO proxy + web server — high memory pressure and thermal throttling risk on 8 GB RAM. | **Ultra-Lightweight.** Native ARM64 Node.js/Bun/Go server + 1 local Chromium/Safari big-screen tab serving 150 WebSockets uses **~100–200 MB RAM** and **<5% CPU**, leaving massive headroom on 8 GB M1. |
| **Visual/Audio Fidelity** | Native Scaleform SWF animations play out of the box (for ≤16 players only). | High fidelity: all **325 prompts**, **1,928 `.ogg` audio files** (host VO, music, SFX — playable directly on macOS desktop Chrome/Firefox big-screen), **raster sprites/vector shapes**, and **font glyphs** can be extracted directly from the local `.jet`/`.ogg`/`.swf` files and rendered with crisp CSS/Canvas/SVG animations at native Retina resolution. |

### Recommendation: **Choose Option B**

**Option B (lightweight local web big-screen + mobile controller powered by the extracted Bracketeering prompt packs, audio, sprites, and fonts)** is decisively the right architecture:
1. Even under Option A, you would **still have to build the entire mobile web controller from scratch** (since `jackbox.tv` is not bundled) *and* emulate BlobCast's Socket.IO v0.9 + REST backend — only to hit a hardcoded **16-player ceiling**, 1:1 audience vote distortion, Rosetta 2/Steam overhead, and unmaintainable SWF limits.
2. With Option B, every core Bracketeering asset (`BRKPrompt.jet`, 1,928 `.ogg` VO/SFX/music tracks, SWF sprites/vectors/fonts) is cleanly readable on disk, the exact state machine/twists/timers/scoring documented above can be reproduced faithfully, and you gain the flexibility to adapt bracket seeding, prediction, and voting for **150 simultaneous LAN players** smoothly on an 8 GB M1 MacBook Air.
3. **Audio Compatibility Note for Option B:** Keep all audio playback on the big-screen host browser (Chrome/Firefox on macOS natively decode Ogg Vorbis `.ogg` with zero transcoding needed, while mobile phones remain silent like official Jackbox — avoiding iOS Safari's lack of native Ogg Vorbis support).

---

*Awaiting your approval on this report and Option B (including how you'd like 150 players mapped into Bracketeering rounds—e.g., all 150 submitting with automated/voting qualification into 16-entry brackets, or multi-group brackets) before writing any application code.*
