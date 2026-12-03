# 150-Player Experience & Indirect-Communication Overhaul Plan

## Phase 1 Live Playtest Audit (149 Bots + 1 Human, `1920×1080` + `390×844`)

Live playthrough across **Lobby → Stage 1 (30 pods) → Stage 2 (Finalist & Audience VIP)** exposed these concrete gaps:

### A. Dead-Time & Audience VIP Sidelining (`~120` players)
1. **55-Second Dead Time in `STAGE2_WRITING` (`step_67_shot_3.png`):** Eliminated Audience VIPs (~120–129 people) stare at a tiny static box (*„Finaliștii scriu răspunsurile”*) with zero prompt preview, zero finalist progress, and nothing to tap for 55 seconds.
2. **Stage 1 Post-Submit Dead Time (`STAGE1_WRITING`):** Once a player submits early, `/play` shows a static text card with no group progress (`3/5 răspunsuri`) or countdown context.
3. **Silent Self-Bet Rejection in `STAGE2_PREDICT`:** When a Finalist taps their own answer in the 32-option Prediction grid, it fails silently or looks broken instead of clearly badging `RĂSPUNSUL TĂU` (disabled).
4. **Stale `0 BETS ON THE TABLE` (`step_76_shot_2_aud_predict_screen.png`):** `PREDICT_PICK` in `server/index.mjs` and `server/bots.mjs` didn't mark `/screen` dirty, so the Big Screen bet counter stayed stuck at `0` even with 149 bots + human betting.

### B. 150-Player Scale & Visual Bugs
1. **Lobby Capped at 36 Players (`step_8_shot_1.png`):** `getBigScreenSnapshot()` in `server/engine/tournament.mjs` slices `rosterPreview.slice(-36)`, so `.dense` (`>36`) and `.ultra-dense` (`>72`) never activate—hiding 114 players off-screen and clipping Row 6.
2. **Stage 1 30-Pod Grid Clipping (`step_22_shot_1.png`):** `.s1-grid` (`max-height: 506px`, 6 columns) clips the bottom row (`W1G25–W1G30`) on 1080p.
3. **Stage 2 Bracket Tree 32-Slot Text Clipping & Early Spoiling (`step_39_shot_1.png`):** 16 Round-1 boxes on the left column are ~27px tall, slicing 2-line answers in half vertically, AND revealing live answers on TV during `STAGE2_WRITING` spoils them before Prediction/Matchups.
4. **Floating `🔊 CLICK ANYWHERE FOR SOUND` Overlap:** Overlaps Lobby Row 6, Stage 1 Row 5, Stage 2 Bracket bottom edge, and Stage 2 Matchup meter (`step_8`, `step_22`, `step_39`, `step_52`, `step_56`).
5. **Bot `#ID` Suffixes & Duplicate Prediction Entries (`step_52`, `step_76`):** Bots showed `#415` tags and repeated `decoys` (`Întreabă-l pe Google`, `Nimic bun!`) 3–4 times in Prediction Zone.

### C. Indirect Communication & RO/EN Consistency
1. **No Visual 3-Second Lock-In Cue:** When all eligible voters lock in during `STAGE2_MATCHUP_VOTE`, the clock jumps to `3s` with no unmistakable `"🔒 SE BLOCHEAZĂ ÎN 3s"` pulse/badge.
2. **Crowd vs. Finalist Drama Buried (`step_52_shot_1.png`):** `19P · 58A` vs `11P · 60A` is tiny text inside the beam; when the ~120-person Crowd swings a close duel against the Finalists, there is no `"🌊 VOTUL PUBLICULUI SCHIMBĂ SOARTA!"` / `"CROWD SWING!"` moment.
3. **Mixed RO/EN Strings:** Join screen, `STAGE1_INTRO/RESULTS`, `STAGE2_TRANSITION`, `STAGE2_PREDICT` overlay, `ROUND OF 32`, `PINK SIDE`/`CYAN SIDE`, `AUDIENCE VOTING (118)`, and `UPSET!` stay English even when `language === 'ro'`.

---

## Phase 2 Upgrade Plan (3 Pillars)

### Pillar 1: Zero Dead-Time for All 150 Players
- **Stage 2 Writing Crowd Warm-Up (`audienceWarmup`):** During `STAGE2_WRITING` (`55s`), Audience VIPs (~120 players) see the **live Bracket prompt** on `/play` plus:
  1. An interactive **„Ghicește Răspunsul Clasic”** 4-option mini-poll (`+$250` bonus) **AND**
  2. Live **„HYPE METER”** pulse buttons (`🔥` / `⚡` / `😂`, rate-limited) that send collective crowd energy ripples to the `/screen` bracket footer (`118 SPECTATORI ÎNCĂLZESC ARENA!`), turning 55s of waiting into a stadium warm-up.
- **Stage 1 Post-Submit Live Pod Tracker:** After submitting in `STAGE1_WRITING`, `/play` shows live pod completion (`3/5 gata`) + a subtle `"Pregătește-te să votezi grupa vecină"` status ring.
- **Stage 2 Prediction Polish:**
  - Mark a Finalist's own answer with a locked `AL TĂU` badge (cannot bet on self, no silent failure).
  - Deduplicate/tag identical answers cleanly, remove `#ID` suffixes from bot quips, and call `markScreenDirty()` on `PREDICT_PICK` so the **live bet pot & bet counter** (`$148,000 ÎN JOC · 148 PARIURI`) surges in real time on `/screen`!

### Pillar 2: Purpose-Built 150-Player Broadcast Scale (`/screen` & `/host`)
- **True 150-Player Lobby Grid:** Expand `rosterPreview` in `tournament.mjs` from `.slice(-36)` to `.slice(-150)` and add responsive `.lobby-roster.dense` (`10`-col) and `.ultra-dense` (`15`-col × `10`-row compact tiles showing avatar + first 8 chars) so all **150 players fit simultaneously** inside `1280×720` with zero bottom clipping.
- **Fit-All Stage 1 Pod Grid:** Dynamically adjust `.s1-grid` column count (`6`, `8`, or `10` cols) and compact pod height when `groups.length > 24` so all **30 pods** fit cleanly above the safe bottom margin without clipping.
- **Clean Stage 2 Bracket Tree (32 slots):**
  - During `STAGE2_WRITING`, display **`✓ ÎNSCRIS` / `SCRIE…`** slot badges instead of spoiling live text early; reveal full answers once `STAGE2_PREDICT` / `STAGE2_MATCHUP_INTRO` begins.
  - Enforce `white-space: nowrap; text-overflow: ellipsis;` single-line text in 16-slot Round-1 pills (`boxH <= 28`) so text is never sliced in half vertically.
- **Crowd vs. Finalist Drama on Battle Beams:** Split vote telemetry cleanly into a **Finalist Bar vs. Audience VIP Bar** (`Finaliști` + `Public VIP (118)`) and fire a kinetic **`🌊 VALUL PUBLICULUI!`** / **`CROWD SWING!`** banner whenever the Audience majority overturns the Finalist majority!
- **Move Sound Pill Out of Content Zones:** Dock `🔊 CLICK PENTRU SUNET` cleanly in the **top broadcast HUD bar** (replacing `SOUND OFF` button styling until unlocked) so it **never** overlaps Lobby rows, Pods, Bracket trees, or Battle meters.
- **Host Admin Narrow-Width Fix:** Make `.kpi-row` in `web/host/host.css` wrap cleanly (`grid-template-columns: repeat(auto-fit, minmax(110px, 1fr))`) so KPIs never clip at ~769px.

### Pillar 3: Show-Don't-Tell Indirect Communication & 100% RO/EN Parity
- **Unmistakable `"📱 PRIVEȘTE TELEFONUL"` vs. `"📺 OCHII PE ECRAN"` Cues:** Color-coded phase transition flashes + icon lockups (`📱` pulse when action is required on phone; `📺` pulse when eyes should be on the TV; green check pulse once locked in).
- **3-Second Lock-In Countdown Ring:** When `allVoted` triggers the 3s no-modification countdown in `STAGE2_MATCHUP_VOTE`, broadcast a `{ lockInEndsAt }` flag via `TIMER_SYNC` so `/screen` and `/play` light up a golden **`🔒 SE BLOCHEAZĂ ÎN 3… 2… 1…`** lock-in bar (which visibly resets if someone flips their vote!).
- **Tactile Mobile Haptics & Press Confirmation:** Distinct vibration patterns (`[15]` lock-in, `[10, 40, 20]` win, `[30]` urgency) + instant optimistic selection highlight before server roundtrip.
- **100% RO / EN String Parity:** Localize every remaining English string on Join (`/?room=`), `STAGE1_*`, `STAGE2_TRANSITION`, `STAGE2_PREDICT`, `ROUND OF 32 / SF / FINAL`, `PINK SIDE / CYAN SIDE`, `UPSET! / UNANIMOUS!`, and Scoreboard when `language === 'ro'` (and clean English when `'en'`).

---

**Ready to execute Phase 3 upon your approval.**
