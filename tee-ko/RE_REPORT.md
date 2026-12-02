# Reverse Engineering Report: Tee K.O. (The Jackbox Party Pack 3)

**Target:** `/Users/bobo/Library/Application Support/Steam/steamapps/common/The Jackbox Party Pack 3/The Jackbox Party Pack 3.app`  
**Game Directory:** `Contents/Resources/macos/games/AwShirt/` (74 MB total)  
**Analysis Method:** REA (`open_binary`, `inspect_macho`, `inspect_plist`, `inspect_signature`, `inspect_binary_hardening`, `inspect_analysis_view`) combined with SWF/AVM2 ActionScript 3 bytecode disassembly (`AwShirt.swf`, Talkshow `start.swf` / `F_*.swf`, action SWFs) and `.jet`/JSON schema inspection.

---

## 1. Packaging & Runtime

### Native Host Executable
- **Binary:** `Contents/MacOS/The Jackbox Party Pack 3` (21,371,744 bytes, SHA-256 `5f4c99b8e0875b737447f3fa027ff8b6117daea28d64306745c19ff94f5e84c4`, UUID `7ED2CD85-047B-3B9D-AABD-B578F2037CF9`).
- **Architecture & Signing:** Thin **`x86_64` Mach-O** (runs via **Rosetta 2** on Apple Silicon M1), built against macOS `14.4` SDK (`LSMinimumSystemVersion: 10.13`, `buildTimeStamp: 2024-08-29 15:54:15`, `NSHighResolutionCapable: false`), Developer ID signed (`com.jackboxgames.tjpp3`, Team `P9QZ6VC474`) with **Hardened Runtime** enabled, PIE (`MH_PIE`) enabled, no encryption (`LC_ENCRYPTION_INFO` absent), and `NSAppTransportSecurity.NSAllowsArbitraryLoads: true`.
- **Engine Stack (verified via Mach-O `LC_LOAD_DYLIB` & binary strings):**
  - **UI / Logic Runtime:** **Autodesk Scaleform GFx** (ActionScript 3 / AVM2 VM; AS2 explicitly disabled) rendering via macOS **OpenGL** (`GFxShaders-%08x.cache`).
  - **Audio:** **FMOD** (`Contents/Frameworks/libfmod.dylib`, `libfmodstudio.dylib`) playing `.ogg` (Ogg Vorbis).
  - **Video:** **CriWare Sofdec/CriMv** (`CriMvEasyPlayer`) playing `.usm` video files (`videos/awshirt_intro_p1.usm` and `videos/awshirt_intro_p2.usm`).
  - **Networking:** Statically linked **`libcurl 7.72.0`**, **`libwebsockets`**, and **OpenSSL** bridged to AS3 via `BlobCastClient` and `SocketIOClient`.
  - **Platform Integration:** `Contents/MacOS/libsteam_api.dylib` (Steam AppID `434170` in `Contents/Resources/macos/gameManifest.json`).

### Tee K.O. File Layout (`Contents/Resources/macos/games/AwShirt/` — 74 MB)
| Path | Format & Size | Role |
|---|---|---|
| `AwShirt.swf` | `CWS` SWF v26 (1280×720 @ 30fps, 695 KB) | **All game logic:** 326 `DoABC` tags / 328 unobfuscated AS3 classes (`jackboxgames.awshirt.*`, `jackboxgames.blobcast.*`, `jackboxgames.talkshow.*`). Zero shapes/sprites/bitmaps (only fallback `Courier New`). |
| `TalkshowExport/project/data/start.swf` + 11 × `F_*.swf` | `CWS` SWF v14 (`start.swf` 24 KB; `F_*.swf` 1.1–2.3 KB each) | Talkshow scene-graph flowcharts: `F_4950` (`Main`), `F_4951` (`Intro`), `F_4953` (`Menu`), `F_4956` (`Lobby`), `F_6284` (`ContentCreation`), `F_4947` (`CreateDrawing`), `F_5407` (`CreateSlogans`), `F_4948` (`CreateShirts`), `F_4944` (`Round`), `F_5940` (`RoundBattles`), `F_4952` (`PostGame`). |
| `TalkshowExport/project/actions/*.swf` | 7 × `CWS` SWF v15/v17 (~15 MB total) | **All visual assets, animations, avatars, t-shirt templates & fonts:**<br>• `5696.swf` (6.6 MB, 30fps, 359 shapes, 186 sprites, 32 bitmaps): **Round / Battle / Endgame** — vector T-shirt templates (`shirtCutFill_21` dynamically tinted to `drawing.background` + `Outlines_22` shading/collar contour + `WinningShirt_148`), 16 large battle avatars (`Player*Behaviors` with `Win`/`Lose`), audience flower split animations (`mcAudienceAll_Yellow_60`: `L0R100`..`L100R0`), `mcVotesL_28` (`Votes1`..`Votes8`), Shirtality & starburst FX.<br>• `6220.swf` (3.8 MB, 24fps, 454 shapes, 66 sprites, 81 bitmaps): **Content Creation** — 16 idle yokai/animal sprites (`catfish`, `cat`, `kappa`, `redDemon`, `hair`, `fire`, `crow`, `blueDemon`, `fox`, `bun`, `raccoon`, `dog`, `snake`, `monkey`, `umbrella`, `baku`), player grids (`Layout3`..`Layout8`), counters, timer (`mcTimerMain_51`), audience suggestion clouds (`mcAudienceContainer_53`).<br>• `5690.swf` (2.8 MB, 30fps): **Lobby / Menu / Settings / Leaderboards**.<br>• `5692.swf` (1.2 MB, 30fps): **Intro** logo, island loop, explosion transition.<br>• `6734.swf` (868 KB, 30fps): **PostGame / Credits / Highlights**.<br>• `5694.swf` (61 KB, 30fps): **Global** HUD (room code bug, pause button, `AwShirtCensorBar`).<br>• `5695.swf` (974 B, 30fps): Empty `Gameplay` timeline stub. |
| `TalkshowExport/project/media/*.ogg` | 538 × Ogg Vorbis (~34 MB) | Host VO, music loops, countdown/timer ticks, audience wipe/suck-up SFX, Shirtality & victory cues. |
| `videos/awshirt_intro_p1.usm`, `awshirt_intro_p2.usm` | CriWare `.usm` (~9.8 MB total: 7.5 MB + 2.3 MB) | Intro cinematic video segments. |
| `content/` | JSON + 362 subdirs (~15 MB total) | `AwShirtDrawings.jet` (361 indexed IDs) + `AwShirtDrawings/0..361/data.jet` (**362 canned fallback vector drawings**, 4.1 KB–102.1 KB raw JSON, avg 40.2 KB); `AwShirtDrawingSuggestions.jet` (**385**); `AwShirtSlogans.jet` (**249**); `AwShirtSloganSuggestions.jet` (**253**); `manifest.jet`. |
| Config & Support | JSON + `CWS` SWF | `jbg.config.jet` (`serverUrl: "blobcast.jackboxgames.com"`, `gameId: "c531ca944bf9762cd63a032d87cb96e7"`, `joinUrl: "jackbox.tv"`), `settings.jet` (10 settings), `menu.jet`, `leaderboards.jet`, `Credits.html`, `PauseDialog.swf` (369 KB), `platform.swf` (10 KB), `TalkshowExport/project/plugins/ui.swf` (10 KB). |

### Embedded Fonts (SWF `DefineFont3` / `DefineFontName` — zero standalone `.ttf`/`.otf` on disk)
- **`Chinese Rocks`** family (primary display/slogan/UI typeface across `5690`, `5694`, `5696`, `6220`, `6734`): `Chinese Rocks Rg` (`ChineseRocksRg-Regular`, `ChineseRocksRg-Bold`), `Chinese Rocks Xp` (`ChineseRocksXp-Bold`), `Chinese Rocks Cd` (`ChineseRocksCd-Regular`), `Chinese Rocks Ft` (`ChineseRocksFt-Regular`).
- `Courier New` (`AwShirt.swf`), `VAG Rounded Std Black` (`platform.swf`).

---

## 2. Protocol & Drawing Format

### Mobile Controller UI: Remote-Only (`jackbox.tv`)
- **Verified:** A full recursive scan of `The Jackbox Party Pack 3.app` confirms **zero mobile controller HTML/JS/CSS assets are bundled locally** (only static `Credits.html` per game exists).
- Phones load the Tee K.O. controller SPA remotely from `jackbox.tv` (which also supplies the shirt background color palette — the host SWF defines only `DEFAULT_SHIRT_BACKGROUND = "#626060"`).

### Host-to-Backend Transport: BlobCast (HTTP REST + Socket.IO v0.9, NOT `ecast`)
Although the 2024 recompiled native wrapper's `libwebsockets` embeds the `ecast-v0` subprotocol string, `AwShirt.swf` and `jbg.config.jet` exclusively speak Jackbox's **BlobCast** protocol (`https://blobcast.jackboxgames.com`):
1. **HTTP REST (`BlobCastWebAPI` / `libcurl`):** `GET /room`, `GET /room/<roomId>`, `GET /me`, `POST /accessToken`, `POST /artifact` (uploads `ARTIFACT_TYPE = "TeeKOGame"` with `{players, shirts}` at game end), `POST/GET /storage/content`, `GET /storage/list/`.
2. **WebSocket (`BlobCastSocketAPI` / `SocketIOClient`):** Socket.IO v0.9 transport carrying `{type: "Action", action, ...}` packets signed via HMAC-SHA256 (`timestamp`, `nonce`, `signature` in `BlobCastClient._signPacket`): `CreateRoom`, `JoinRoom`, `LockRoom`, `SetRoomBlob`, `SetCustomerBlob`, `SendMessageToRoomOwner`, `StartSession`, `StopSession`, `GetSessionStatus`, `SendSessionMessage`.
3. **Server-Aggregated Session Modules:**
   - `audience` (`Audience`): polled every **3,000 ms** (fail timeout 7,500 ms).
   - `vote` (`Voting`): started with choices `["left", "right"]`, polled every **1,000 ms** (fail timeout 7,500 ms).
   - `comment` (`Comments`): live **Audience Suggestions** during Drawing & Slogan phases, polled every **2,000 ms** (`COMMENTS_PER_POLL = 10`, `MAX_COMMENTS = 1000`, fail timeout 7,500 ms).

### Room Join & Reconnect Flow (`BlobCastGameState`, `AwShirtLobby`, `GameState`)
- **`CustomerJoinedRoom`:** Creates `Player`, assigns a random unused character from the 16 `PLAYER_CHARACTERS`, and rejects new players once `numPlayers >= 8` (`MAX_PLAYERS = 8`).
- **`CustomerRejoinedRoom`:** Routes directly to `_onCustomerJoined`, which checks `getPlayerByUserId(userId)` and exits early if already seated — preserving player identity, dealt pools, and pushing the current customer blob.
- **`CustomerLeftRoom`:** Explicit **no-op** (players remain seated and can reconnect seamlessly under the same `userId`).
- **Lobby Avatar Selection:** Room blob broadcasts `usedAvatars`; players may swap to any unused avatar via `setCharacter`.

### Controller Blobs & Inbound Phone Messages
| Phase | Outbound Blob (`SetRoomBlob` / `SetCustomerBlob`) | Inbound Phone Message (`SendMessageToRoomOwner`) |
|---|---|---|
| **Lobby** (`AwShirtLobby`) | Room: `{usedAvatars}`<br>Customer: `{state: "Lobby_WaitingForMore" \| "Lobby_CanStart" \| "Lobby_Countdown"}` | Avatar change (`setCharacter`) or VIP `{start: true}` / `{cancel: true}` |
| **Drawing** (`CreateDrawings`) | Room: `{state: "Gameplay", event: "Suggestions", instruction: "What would you like to see drawn?", canDoSuggestions}`<br>Customer: `{state: "Gameplay_DrawingTime" \| "Gameplay_DrawingComplete", suggestion, task, bonus, canCensor, alert?}` | `{pictureLines: [...], background: "#rrggbb"}`, `{suggestion: true}`, or VIP `{censorAudience: true}` |
| **Slogans** (`CreateSlogans`) | Room: `{state: "Gameplay", event: "Suggestions", instruction: "What should the players write?", canDoSuggestions}`<br>Customer: `{state: "Gameplay_InputPrompt", suggestion, task, bonus, canCensor, alert?}` | `{answer: true, msg: "<text>"}` (uppercased, HTML-escaped, max **70 chars**), `{suggestion: true}`, or VIP `{censorAudience: true}` |
| **Shirt Assembly** (`CreateShirts`) | Room: `{state: "Gameplay", event: "Gameplay_ShirtTime", submit: false -> true}`<br>Customer: `{state: "Gameplay_ShirtTime", drawings: [{lines, background}, ...], prompts: ["SLOGAN", ...]}` (or `"Gameplay_ShirtsDone"`) | `{shirt: true, drawing: <idx>, prompt: <idx>}` *(Full raw vector `lines` for dealt drawings are embedded in `SetCustomerBlob`.)* |
| **Battle Voting** (`RoundBattles`) | Room: `{state: "Vote", choices: {left: {slogan, background}, right: {slogan, background}}, order: ["left", "right"], round: 1\|2\|3}`<br>Customer: `{state: "Vote_Vote" \| "Vote_DoneVoting", question, choices, isCensored: {left, right}, order, doneVoting, canCensor, censorOnly}` | `{vote: "left" \| "right"}` or VIP `{censor: "left" \| "right"}` (Audience submits `"left"`/`"right"` to `vote` module) |

### Drawing Encoding Format (Pure Vector Strokes — NOT Bitmap)
- **Wire & Storage Schema (`CreateDrawings._onReceivedAnswer`, `content/AwShirtDrawings/*/data.jet`):**
  ```json
  {
    "background": "#626060",
    "lines": [
      {
        "thickness": 12,
        "color": "#ffffff",
        "points": [{ "x": 69, "y": 60 }, { "x": 69, "y": 63 }]
      }
    ]
  }
  ```
- **Canvas & Sanitization Rules (`GameConstants`, `DrawingCanvas`):**
  - Logical coordinate space: **`320 × 320`** (`DRAWING_CANVAS_BOUNDS = Rectangle(0, 0, 320, 320)`).
  - `DrawingCanvas.LINES_ARE_VALID`: verifies every stroke has a `points` array with numeric `x`/`y`.
  - `DrawingCanvas.PREPARE_LINES`: caps total points across all strokes at **`MAX_POINTS = 25,000`** (truncating excess), validates 7-char `#rrggbb` hex colors (fallback `#000000`), rounds `x`/`y` to integers, and clamps coordinates inside `[0, 320]`.
  - `DEFAULT_SHIRT_BACKGROUND = "#626060"` (used when `background` is omitted, including all 362 canned drawings). Canned drawings span **3 thicknesses** (`5`, `10`, `12`), **6 colors** (`#000`, `#0046ae`, `#44d582`, `#f32938`, `#f8e655`, `#ffffff`), and up to **5,828 points** (4.1–102.1 KB raw JSON, avg 40.2 KB).
- **Host Rendering (`DrawingCanvas._drawLines`):** Draws strokes progressively onto the shirt via `GTween` animating `percentageDrawn` (`0 -> 1`) by cumulative Euclidean arc length (`Point.distance` + `Point.interpolate`), rendering single-point strokes as circles (`drawEllipse`) and multi-point strokes as `lineTo` polylines over the color-tinted `shirtCutFill_21` + `Outlines_22` shirt template.

---

## 3. Game State Machine

### Players & 3-Round Structure (`GameConstants`, `GameState`, `F_*.swf`)
- **Players:** `MIN_PLAYERS = 3`, `MAX_PLAYERS = 8` (+ optional Audience).
- **Rounds (`currentRound = 0, 1, 2`):**
  1. **Round 0 (Gauntlet 1):** `CreateDrawing` -> `CreateSlogans` -> `CreateShirts` -> `RoundBattles` -> `RoundEnding`.
  2. **Round 1 (Gauntlet 2):** `setupRound` checks whether remaining `_drawingDeck.length < drawingHandSize * numPlayers` or `_sloganDeck.length < sloganHandSize * numPlayers` (`g.needsMoreContent`); triggers a shorter top-up (`CreateDrawing` + `CreateSlogans`) -> `CreateShirts` -> `RoundBattles` -> `RoundEnding`.
  3. **Round 2 (Final Round / Championship):** Skips creation (`needsMoreContent = false`); pits the **2–4 `_finalists`** in a championship gauntlet -> `GameEnding` (Champion, Artist & Author credits) -> `PostGame`.

### Creation Quotas & Dealing (`F_4947`, `CreateSlogans`, `GameState.dealCreatedContent`)
- **Drawings:** Round 0 = **3 sequential drawings** (`1/3`, `2/3`, `3/3`) in Standard mode, or **2 drawings** (`1/2`, `2/2`) with `QuickTraining` enabled. Round 1 = **1 additional drawing** (4 total Standard / 3 total Quick Training).
- **Slogans:** Target (`_inputTarget`) = **4** in Round 0 Standard, **3** in Round 0 Quick Training, **2** in Round 1. Max **70 chars** (`TEXT_LIMIT_SLOGANS`), uppercased. Players can enter unlimited **bonus** slogans (`bonus: true`) after reaching target until all players finish or timer expires.
- **Dealing (`dealCreatedContent`):** Hand sizes are **3 drawings + 4 slogans** (Standard) or **2 drawings + 3 slogans** (`QuickTraining`). Deals around shuffled player rings (`dealContentOfTypeInDirection`) to avoid self-dealing, fills gaps randomly from unused player content (`fillPlayersWithContentRandomly`), and pads any remaining shortfall with canned content (`AwShirtDrawings` / `AwShirtSlogans`).
- **Shirt Assembly (`CreateShirts`):** Each player picks 1 drawing + 1 slogan from their dealt hand (`addShirt`), removing both used items from the shared decks.

### Exact Timers (`ShowTimer(time, timeWithAudience, timeWithAudienceExtended)` from `F_*.swf`)
| Phase | Normal | With Audience | Extended Timers | Early-Finish Behavior |
|---|---|---|---|---|
| **Drawing** (per sub-drawing) | **90 s** | **90 s** | **120 s** | Ends immediately when all players submit that drawing |
| **Slogan Writing** (Round 0 Standard, target 4) | **60 s** | **60 s** | **90 s** | Ends immediately when all players reach target |
| **Slogan Writing** (Quick Training target 3 & Round 1 target 2) | **45 s** | **45 s** | **60 s** | Ends immediately when all players reach target |
| **Shirt Assembly** | **60 s** | **60 s** | **90 s** | Ends immediately when all players submit 1 shirt |
| **Gauntlet Battle Voting** (`F_5940`) | **10 s** | **15 s** | **30 s** | Without audience: ends when all players vote. With audience: waits for `AudienceVotesUpdate` (`DELAY_WAITING_FOR_AUDIENCE = 4,000 ms`) after vote activity stabilizes |

*(Debug flag `FastTimers` shortens all timers.)*

### Gauntlet Mechanics, Voting, Ties, Shirtality & Scoring
- **King-of-the-Hill Gauntlet (not a bracket):** `determineGauntletOrder()` shuffles all `N` round shirts (or `_finalists` in Round 2). Match 1 pits index `0` (Left) vs `1` (Right). After each vote, the **loser is spliced out** (`gauntletOrder.splice(loserIndex, 1)`), the **winner stays on stage**, and the next challenger enters — requiring **`N - 1` battles** per gauntlet (7 battles for 8 players).
- **Vote Tallying (`RoundBattles._getNumVotes`, `_endVoting`):** All players (including designers) vote `"left"` or `"right"`. **Audience votes sum 1:1 directly with player votes** (`total = playerVotes + audienceVotes`), displayed as rounded percentages forced to sum to 100%.
- **Tie-Breaking (`RoundBattles._endVoting`):** **No overtime round.** If `leftVotes == rightVotes`, the **defending Left incumbent** (`lastBattleWinner == fighters[LEFT].shirt`) automatically wins; if there is no incumbent (e.g., Match 1), a **50/50 coin flip** (`Random.roll(2)`) decides.
- **Shirtality (`RoundBattles._isShirtality`):** Triggers when **all three** hold: (1) total player votes `>= 5`, (2) winner receives **100% of player votes**, and (3) winner receives **`>= 50%` of audience votes**.
- **Finalist Selection (`GameState.endRound`):** Rounds 0 and 1 each advance up to **2 shirts** into `_finalists`: the **Gauntlet Winner** (last shirt standing) and the **Longest Streak Winner** (`_longestBattleWinStreakShirt`, if distinct) — yielding **2 to 4 finalists** for Round 2.
- **Scoring & Leaderboards (`GameState.endGame`, `leaderboards.jet`):** No running point scoreboard during rounds. On `endGame()`, the champion shirt awards `pendingPoints`: **3 pts to Designer**, **1 pt to Artist** (if non-canned), **1 pt to Slogan Author** (if non-canned). Leaderboards track `gamesWon` (Tournaments Won), `roundsWon` (Gauntlets Won), `streaksWon` (Streaks Won), and `shirtalities` (Shirtalities).

---

## 4. Feasibility Recommendation

**Target Constraints:** **150 concurrent players**, **100% offline LAN**, **MacBook Air M1 (8 GB RAM)**.

| Criterion | (A) Patch/Proxy Original Binary + Local BlobCast | (B) Extract Original Assets into Local Web Big-Screen + Mobile Controller |
|---|---|---|
| **150-Player Participation** | **Broken for gameplay:** Hard `MAX_PLAYERS = 8` baked into `GameConstants` and SWF layouts (`Layout3`..`Layout8`, `Votes1`..`Votes8`). **142 players are stuck as passive Audience.** Raising the cap would require **149 consecutive 1v1 battles (~60+ min/gauntlet)** and break SWF stage layouts. | **Full participation:** All 150 players draw, write slogans, and design shirts in parallel (~3–4 min). Voting scales via **2–3 fast 15 s phone-side parallel matchup rounds** to seed the **Top-8 Big-Screen Gauntlet + Final Round** with all 150 players voting live. |
| **Audience Vote Skew** | `1:1` tally causes 142 audience members to drown out the 8 players (players = 5% weight). | Uniform 150-player voting across every matchup, preserving authentic Shirtality and percentage reveals. |
| **Mobile Controller Effort** | **Still requires building 100% of the mobile web app** (drawing canvas, slogan input, shirt assembler, voter) because `jackbox.tv` is remote-only. | Same mobile web app effort, with cleaner direct WebSocket schemas (no Socket.IO v0.9 + HMAC BlobCast emulation needed). |
| **100% Offline LAN & Code Signing** | Developer ID signed **`x86_64` Hardened Runtime** binary with `libsteam_api.dylib`; binary/TLS patching breaks code signatures and faces Steam/macOS signing constraints. | **Zero binary patching:** Self-contained native ARM64 Node.js HTTP/WebSocket server on LAN IP with QR-code join and `localStorage` `playerId` auto-reconnect. |
| **M1 8GB RAM & CPU Footprint** | Runs via **Rosetta 2 + OpenGL Scaleform + FMOD + CriWare** (~1.5–2.5 GB RAM) *plus* the local Node server/proxy. | Runs natively on **ARM64 Node.js + browser Big Screen** (~150–300 MB RAM total), leaving plenty of headroom. |
| **Asset Fidelity** | Original Scaleform rendering. | **100% authentic assets extractable:** Vector shirt templates (`shirtCutFill_21` + `Outlines_22`), 16 yokai avatars, battle/background art, 538 `.ogg` audio files, 362 canned drawings + 638 suggestions + 249 canned slogans, and `Chinese Rocks` font glyphs. |

### Recommendation: **Option B (Asset-Extracted Web Big-Screen + Mobile Controller)**
1. **Vector Drawings Scale Effortlessly to 150 Players:** Tee K.O.'s `320×320` polyline format averages ~10–40 KB raw (and drops to **~3–8 KB** with compact `[x,y]` tuples + stroke point capping/simplification). Total ingress for 150 players over 60–90 s is **~1–2 MB**, and during Shirt Assembly each phone receives *only* its dealt hand of 2–3 drawings (~15–25 KB), never all 150 drawings.
2. **Preserves Full Tee K.O. Identity at 150-Player Scale:** Extracting the vector shirt templates, 16 character rigs, 538 `.ogg` VO/SFX/music cues, canned fallback decks, and `Chinese Rocks` typography delivers authentic Tee K.O. presentation—including progressive `percentageDrawn` stroke-reveal animations and Shirtality FX—while letting all 150 people play actively on an 8 GB M1 MacBook Air with zero internet or Steam dependencies.
3. **Clean Workspace Isolation:** Everything lives self-contained inside `tee-ko/` with zero modification or coupling to existing Bracketeering files.

---

## 5. Visual DNA (Exact Asset Paths, Formats & Cues)

All paths below are relative to `The Jackbox Party Pack 3.app/Contents/Resources/macos/games/AwShirt/`.

### Island / Dojo / Arena Backgrounds & T-Shirt Mockups
- **Island Intro & Cinematics:**
  - `videos/awshirt_intro_p1.usm` (7.5 MB) & `videos/awshirt_intro_p2.usm` (2.3 MB) — CriWare `.usm` intro videos.
  - `TalkshowExport/project/actions/5692.swf` (`CWS` v17, 1.2 MB): 1 × `DefineBitsLossless` (`1280×720`) + animated island/logo symbols (`island_mc_2`, `islandloop_3`, `shirt_11`, `ko_13`, `shortieCloud1_10`, `shortieCloud2_9`).
- **Lobby / Menu / PostGame Backdrops:**
  - `TalkshowExport/project/actions/5690.swf` (`CWS` v15, 2.8 MB): 7 × `DefineBitsLossless2` bitmaps (`2000×1200`, `1280×720`, `1024×576`, `800×550`, `350×350`, `349×388`) + `cloud1_3`, `menuNest_1`, `lobbyNest_8`, `sidebar_10`.
  - `TalkshowExport/project/actions/6734.swf` (`CWS` v15, 868 KB): 1 × `DefineBitsLossless` (`1024×576`) + `creditsbg_1`, `mcEndClouds_25` (`CloudLoop1..8`), `endFeatureBlob_45`.
- **Training / Content-Creation Biomes (Snow, Jungle, Swamp):**
  - `TalkshowExport/project/actions/6220.swf` (`CWS` v15, 3.8 MB): 81 × `DefineBitsLossless2` frames + 454 vector shapes driving `contentcreationBG_4` (`BG1Round1`..`BG3Round1`, `BG1Round2`..`BG3Round2`), `r1_bg1_mc_5`..`r2_bg3_mc_10`, and `contentcreationClouds_13` (`contentcloud1..9`).
- **Battle Arena & T-Shirt Mockup Sprites / Colors:**
  - `TalkshowExport/project/actions/5696.swf` (`CWS` v15, 6.6 MB): 32 × `DefineBitsJPEG3` arena textures + 359 vector shapes driving `mcShortieBackgrounds_3` (`AppearR1..3`, `VersusR1..3`, `WinnerLeftR1..3`, `WinnerRightR1..3`, `ResetR1..3`), `shortieClouds_9`, and `endbgbehaviors_145`.
  - **T-Shirt Mockup (`5696.swf`):** Vector silhouette `shirtCutFill_21` (dynamically tinted with `drawing.background`, default `#626060` in `GameConstants.DEFAULT_SHIRT_BACKGROUND`) + shading/collar vector overlay `Outlines_22` + victory showcase `WinningShirt_148`.
  - **Drawing Ink & Round Accent Palette:** Canned drawings use 6 ink colors (`#000000`, `#ffffff`, `#f32938`, `#f8e655`, `#44d582`, `#0046ae`) and 3 stroke weights (`5`, `10`, `12`) on a `320×320` canvas; `GameConstants.TEXT_COLORS_PER_ROUND` defines `#8FF8FF` (Round 1) and `#B8FF61` (Round 2).

### Character Avatars & UI Frames
- **16 Yokai / Animal Avatars** (`catfish`, `cat`, `kappa`, `redDemon`, `hair`, `fire`, `crow`, `blueDemon`, `fox`, `bun`, `raccoon`, `dog`, `snake`, `monkey`, `umbrella`, `baku`), stored as vector MovieClips in four contexts:
  - **Lobby icons:** `5690.swf` -> `playerIcon_17`, `playerEntrywidget_12`, `vipBadge_18`.
  - **Content-creation & PostGame idle rigs:** `6220.swf` & `6734.swf` -> `creationmodeCharacter_28` / `creationmodeCharacter_8` (`contentPlayerFire`..`contentPlayerCrow`, 21–315 frames each).
  - **Battle / Endgame fighter rigs:** `5696.swf` -> `PlayersLarge_87`, `Player*Behaviors` (`Park`/`Win`/`Lose`), `winningcharacterBehaviors_150`, `mcPlayerCharsAll_Voting_30`.
  - **Avatar Color Metadata (`AwShirt.swf` -> `GameState.PLAYER_CHARACTERS`):** Primary/controller hex pairs include `catfish` (`#4A3396`/`#8C66FF`), `cat` (`#4155B1`/`#5E9EF0`), `kappa` (`#2E657A`/`#00D5FF`), `redDemon` (`#35613B`/`#6DCA59`), `hair` (`#73704A`/`#E0DB99`), `fire` (`#785730`/`#E09C4A`), `crow` (`#8A4545`/`#F26E6F`), `blueDemon` (`#6E416B`/`#E37CE5`), `fox` (`#63806C`/`#95B798`), `bun` (`#664546`/`#9D6F72`), `raccoon` (`#498C9E`/`#74BDDC`), and `dog`/`snake`/`monkey`/`umbrella`/`baku` (`#636363`/`#8F8F8F`).
- **UI Frames & HUD:**
  - `5694.swf`: `mcRoomCodeBug_8`, `AwShirtCensorBar`, `mcPauseButton_3`, `mcAudiencePrompt_12`, `smoketransition_14`.
  - `6220.swf`: `creationmodePlayers_23` (`Layout3`..`Layout8`), `characterBlob_24`, `creationmodeCharacterBG_25` (`Round1`/`Round1Win`/`Round2`/`Round2Win`), `writingcounter_45`, `mcTimerMain_51`, `drawingprompt_49`, `mcAudienceContainer_53`.
  - `5696.swf`: `mcTimerMain_138`, `mcVoteCounterContainer_140`, `mcAudienceCounterContainer_142`, `PlayerLargeNameTag_83`, `mcRoundIntro_183` (`chapterText_184`, `TitleFill_186`).
  - `5690.swf`: `mcMenuButton_56`, `mcSettingsScreen_60`, `mcLeaderboardScreen_71`, `mcInfo_Behaviors_41`, `mcEverybodysInContainer_42`.

### Fonts (Embedded SWF `DefineFont3` / `DefineFontName` — no `.ttf`/`.otf` on disk)
| PostScript / Font Name | Source SWF(s) | Usage |
|---|---|---|
| `ChineseRocksRg-Regular` (`Chinese Rocks Rg`) | `5690.swf`, `5694.swf`, `5696.swf`, `6220.swf`, `6734.swf` | Primary UI, headings, lobby, slogans, credits |
| `ChineseRocksRg-Bold` (`Chinese Rocks Rg`) | `5694.swf`, `5696.swf`, `6220.swf` | Emphasis, shirts, battle titles (`AwShirtTheFont`) |
| `ChineseRocksXp-Bold` (`Chinese Rocks Xp`) | `5690.swf` | Wide lobby/menu headers |
| `ChineseRocksCd-Regular` (`Chinese Rocks Cd`) | `5694.swf` | Condensed HUD/slogans (`AwShirtTheFontCondensedBold`) |
| `ChineseRocksFt-Regular` (`Chinese Rocks Ft`) | `5696.swf`, `6220.swf` | Timers, counters, bold chapter banners |
| `VAG Rounded Std Black` | `platform.swf` | Controller button glyphs |
| `Courier New` | `AwShirt.swf` | Debug/fallback text |

### Key Battle / Vote / K.O. Animations & Music / SFX Cues
- **Battle, Vote & K.O. Animations (`5696.swf`):**
  - **Matchup & Lightning:** `vs_7` (`Appear`/`Disappear`), `lightning_6` (`Round1`..`Round3`), `explosionTransistion_12`.
  - **Shirt Reveal & Outcome:** `mcAnswerBubbleLeftBehaviors_15` & `mcAnswerBubbleRightBehaviors_57` (`Appear`, `AppearDrawing`, `AppearSlogan`, `ChallengerAppears`, `Ready`, `Votes`, `Win`, `WinDisappear`, `Lose`, `Shirtality`, `WinnerNewRound`).
  - **Vote Tally & Audience Split:** `mcVotesL_28` (`Votes1`..`Votes8`), `mcAnswerPercentBehaviors_Left_50` / `_Right_58` (`AppearPercent`, `Result`, `Flip`), `mcAudienceAll_Yellow_60` (`L0R100`..`L100R0`), `mcAudienceFave_53`.
  - **K.O. / Shirtality & Victory:** `shirtality_137`, `WinnerText_136`, `mcWinnerStarburstBehaviors_16` / `mcWinnerStarburst_17`, `PlayersLargeGameBehaviors_82` (`Win`/`Lose`/`Shirtality`), `endroundAnim_179`, `gameEndingAnim_144` (`WinningShirt_148`, `winningArtist_154`, `WinningWriter_176`, `taunt_151`).
- **Key Music & SFX Cues (`TalkshowExport/project/media/*.ogg`, Ogg Vorbis):**
  - **Music Loops:** Theme `127992.ogg` (226 s); Lobby "Boat" `141566.ogg` (87 s); Creation/Write loops `120207.ogg` (96 s), `120208.ogg` (72 s), `120209.ogg` (80 s); Background loop `120122.ogg` (34 s); Final Round Intro `135793.ogg` (19 s) & Final Round Gameplay `135792.ogg` (77 s); Round Winner bumper `154451.ogg` (3.6 s); Final Winner bumper `154461.ogg` (25.6 s); PostGame/Endgame `133200.ogg` (199 s).
  - **Battle / Vote / K.O. SFX:** Lightning strike `130343.ogg` & electricity loop `130329.ogg`; Shirt fly-in `130334.ogg`–`130337.ogg`; Art/slogan pop-in `149592.ogg` / `149600.ogg`; Timer tick `143376.ogg`, 5-sec warning `140795.ogg`, time-up gong `130333.ogg`; Player vote pop `134482.ogg`; Audience flowers wipe/move/suck-up `154870.ogg`, `154873.ogg`, `154871.ogg`; Matchup winner sting `143379.ogg`, sunglow `149593.ogg`, loser knock-away `127088.ogg`–`127094.ogg`, shirt slice `154408.ogg`, matchup end wipe `130330.ogg`; **Shirtality** `153886.ogg`; Intro explosion `149957.ogg`; Task-done chime `149595.ogg`; Biome ambience (snow/jungle/swamp) `153790.ogg`–`153795.ogg`.

---

**Stopped after completing `tee-ko/RE_REPORT.md` as requested. Ready for your approval before designing or writing any extraction tools or application code.**
