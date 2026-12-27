# Motion Party — Test & Verification Report

**Build date:** 2026-12-26  
**Host hardware:** Apple M5 MacBook Pro (macOS), Node v26.9.0, npm 11.19.1  
**Browser tested (automated):** Google Chrome (Playwright `channel: 'chrome'`, headless with `--use-fake-device-for-media-stream`)  
**Model variants bundled locally:** `pose_landmarker_full.task` (9.4 MB, float16) and `pose_landmarker_lite.task` (5.8 MB, float16) with `@mediapipe/tasks-vision@1.5.0` WASM runtime.

> **Important separation of evidence:** Automated results below were verified with deterministic unit tests (`vitest`) and Playwright browser smoke tests using the development-only synthetic pose provider and Chrome's fake video stream. Synthetic passes verify rules, scoring, timing, UI flows, and privacy boundaries, but do **not** replace physical two-person camera playtesting on real laptops, Android phones, and iPhones. Outstanding physical-device checks are listed explicitly in Section 3.

---

## 1. Automated Verification Summary

| Suite | Command | Result |
|---|---|---|
| TypeScript strict check | `npm run typecheck` | Pass (0 errors) |
| Unit & Acceptance tests | `npm test` | Pass — 3 test files, 52/52 tests |
| Production bundle | `npm run build` | Pass (`dist/` built cleanly; Test Mode stripped) |
| Browser smoke tests | `npm run test:e2e` | Pass — 4/4 Playwright tests in Google Chrome |

---

## 2. Acceptance Matrix (A01–A15)

| ID | PRD Requirement | Automated Evidence (Simulated / Browser) | Physical-Device Follow-Up |
|---|---|---|---|
| **A01** | Enter without camera, deny access, then retry | **Pass** — `e2e/smoke.spec.ts` ("A01 & A14"): verifies 6 games + How to Play load without permission, `NotAllowedError` surfaces clear alert while keeping rules available, and Retry Camera reaches Setup with `Camera on` badge. | Repeat with real macOS/iOS/Android permission prompt denial and OS settings re-enable. |
| **A02** | Reverse detector output order, cross hands, lose one torso | **Pass** — `tests/core.test.ts` ("A02"): verifies `LaneTracker` keeps P1/P2 fixed on array reversal and crossed wrists, marks lost torso invalid without transferring scores, and freezes if torso stays in centre band ≥250 ms. | Verify with two real people crossing hands across the centre mark and one stepping out of frame. |
| **A03** | Rotate during play and return | **Pass** — `e2e/smoke.spec.ts` ("A03 & A05") & `tests/core.test.ts`: portrait resize triggers `pauseReason = 'rotated'`, stops match clock, shows portrait guidance; returning to landscape + Resume triggers 3 s countdown before play. | Repeat physically rotating an iPhone and Android phone during a live match. |
| **A04** | Replay same timestamped trace at 30 and 60 render FPS | **Pass** — `tests/core.test.ts` & `tests/laser-dodge.test.ts` ("A04"): `MatchEngine.replayTrace` at 30 FPS and 60 FPS yields identical events, scores, and winner. | — (fully verified deterministically) |
| **A05** | Pause twice during pending score, restart and exit | **Pass** — `e2e/smoke.spec.ts` ("A03 & A05") & `tests/core.test.ts`: Escape pause, resume countdown, second pause, confirmed Restart, Leave, and Stop Camera leave no duplicate events, stale audio, or active stream. | Confirm macOS green camera LED turns off immediately on Stop Camera / End Session. |
| **A06** | G1 at 74.9 and 75.0 mean with valid final sample | **Pass** — `tests/games.test.ts` ("A06"): `evaluateWallHold` fails at `74.9` (0 pts) and passes at `75.0` (75 pts) on Standard before rounding; also verifies dropping arms before impact fails. | — (fully verified deterministically) |
| **A07** | G2 prolonged overlap and simultaneous last hearts | **Pass** — `tests/laser-dodge.test.ts` ("A07"): 300 ms continuous overlap counts exactly 1 hit; simultaneous final heart loss resolves as `draw`. | — (fully verified deterministically) |
| **A08** | G3 errors 80, 81, 180, 181 ms + co-op streak reset | **Pass** — `tests/games.test.ts` ("A08"): Standard awards `100`, `60`, `60`, `0`; Co-op increments shared streak on paired hit and resets to `0` when either misses. | Playtest audio/visual beat sync on Bluetooth vs built-in speakers and test ±200 ms offset slider. |
| **A09** | G4 leader moves after lock, follower differs in height | **Pass** — `tests/games.test.ts` ("A09"): leader dropping to relaxed after lock leaves `lockedTarget` unchanged; follower at 0.8× height scores ≥95 on identical angles; 6 turns (3 each). | Playtest with two players of visibly different heights. |
| **A10** | G5 simultaneous normal pushes, then blocked attack | **Pass** — `tests/games.test.ts` ("A10"): simultaneous pushes cancel to `B = 0` (both spend 20 energy); blocked push moves `B` by `+5`; 0-energy push rejected with `"Charge first"` and energy never negative. | Playtest jumping-jack Charge, diagonal Push, and Squat/Low-Impact Brace recognition rate (target ≥18/20). |
| **A11** | G6 high-speed wrist contact + floor bounce at 4–4 | **Pass** — `tests/games.test.ts` ("A11"): swept wrist contact registers 1 return (180 ms cooldown); floor touch at 4–4 ends match immediately at 5–4 with zero subsequent serves. | Test head, wrist, knee, and ankle returns physically in good lighting. |
| **A12** | Complete all six in Circuit and re-enter results | **Pass** — `tests/core.test.ts` (3W/2L/1D = 7–5, idempotent commit, joint champions) & `e2e/smoke.spec.ts` ("A12 & A13": completes all 6 games in browser with 0 page reloads). | — (fully verified; repeat manually with live camera) |
| **A13** | Mute + Low Impact + reduced motion | **Pass** — `e2e/smoke.spec.ts` ("A12 & A13"), `tests/laser-dodge.test.ts`, `tests/games.test.ts`: jumps/kicks/ducks/lunges replaced with standing alternatives, audio muted, motion/particles disabled, all 6 games playable. | Confirm visual beat cue in G3 is clear with sound muted on phone & laptop. |
| **A14** | Network and browser storage inspection | **Pass** — `e2e/smoke.spec.ts` ("A01 & A14"): 0 external requests (strict same-origin CSP blocks MediaPipe's `odml.pa.googleapis.com` telemetry beacon), `sessionStorage` empty, `localStorage` contains only `motion-party:prefs:v1`. | Spot-check Chrome/Safari DevTools Network & Application tabs on live camera session. |
| **A15** | Repeated loss during cue followed by recovery | **Pass** — `tests/laser-dodge.test.ts` & `tests/games.test.ts` ("A15"): `replayInterruptedCues` and `replayCurrentWall` restore pre-cue lives/scores and restart from warning so cues cannot be farmed. | Verify physically by stepping out of frame mid-cue and returning. |

---

## 3. Outstanding Physical-Device Verification Steps

Because two live human players and physical iPhone/Android devices were not connected during automated runs, complete the following manual checks before shipping to end users:

1. **Laptop live camera (Chrome & Safari on M5 MacBook Pro):**
   - Run `npm run dev` → open `http://localhost:5173/`.
   - Stand two players side by side ~2.2 m from the MacBook camera.
   - Enable **Settings → Developer Diagnostics Overlay** and play a 15-minute mixed session with 10 game switches.
   - **Expected:** ≥30 render FPS, ≥15 reliable pose updates/s per player, capture-to-overlay delay ≤150 ms (p95), green camera LED turns off immediately on **End Session** or after 90 s idle in menus.
2. **Android phone (Chrome, landscape) & iPhone (Safari, landscape):**
   - Run `npm run dev:https` and open `https://<lan-ip>:5173/` on each phone (accept self-signed cert once).
   - If full model drops below 15 Hz on mobile, switch **Settings → Pose Model → Lite** and re-measure.
   - **Expected:** Smooth play in landscape; rotating to portrait pauses immediately with rotation banner and resumes after 3 s countdown on return to landscape.
3. **Real-world conditions & gesture accuracy:**
   - Test daylight, dim room, unequal player heights, loose clothing, and a bystander walking behind the players.
   - **Expected:** ≥18/20 deliberate gestures recognised in good lighting; 0/20 wrong-lane awards on centre-line reach challenges; bystander in a lane freezes play instead of awarding free points.
