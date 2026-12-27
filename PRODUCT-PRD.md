# Motion Party — Product Requirements Document

**Version:** 2.0  
**Date:** 27 December 2026  
**Scope:** Complete product specification for a local 1- and 2-player augmented-reality motion party game using a single camera.

---

## 1. Product Vision & Promise

One or two players stand in front of a single laptop or phone camera. Within a minute of granting camera access they can calibrate once, watch a short animated visual guide for the chosen game, raise a hand to start, play full-body augmented-reality rounds over their live camera feed, and immediately understand who won—even with the sound muted.

Everything runs **100% locally on the user's device**: no controllers, no wearable sensors, no second screen, no user accounts, no subscriptions, and no video, pose, or personal data ever transmitted or stored off-device.

### Supported Play Formats
- **1 Player (Solo):** Stand anywhere in the camera view, calibrate alone, ready up with one hand, and play every game—solo score/survival games directly, and versus games against an adaptive virtual sparring partner.
- **2 Players (Local Versus & Co-op):** Side-by-side play in one camera view (`P1` cyan on screen-left, `P2` orange on screen-right), with fixed lane ownership and zero physical contact required.
- **Devices & Orientation:** Landscape laptops/desktops with a webcam, landscape phones on a stable stand, and optional TV/monitor mirroring. Portrait orientation displays rotation guidance while keeping settings and exit accessible.

---

## 2. Game Catalogue (13 Complete Games)

| Key | Game | Core Action | Finish Condition | Intensity |
|---|---|---|---|---|
| **G1** | **Pose Wall** | Fit moving silhouette cutouts and hold still at impact | 8 walls or sole survivor | Moderate |
| **G2** | **Laser Dodge** | Duck, jump, or step clear of red beams; touch gold orbs to counterattack | 3 hearts or 60 s | High |
| **G3** | **Rhythm Strike** | Strike closing rings, clap, and duck on the beat (Versus or Shared-Combo Co-op) | End of 48-beat chart | High |
| **G4** | **Pose Copycat** | Alternate inventing a frozen pose and copying your partner's pose | 6 turns (3 attempts each) | Light |
| **G5** | **Sumo Aura** | Charge with jacks, punch to push, squat to shield over a virtual balance gauge | Ring out (`±100`) or 60 s | High |
| **G6** | **Puppet Volley** | Bounce a virtual volleyball over a centre net using head, wrists, knees, or ankles | First to 5 points | Moderate |
| **G7** | **Avatar Brawl** | Drive a body-mirrored fighter avatar: step to move, punch, kick, special & block | K.O. (0 HP) or 60 s | High |
| **G8** | **Lava Circle** | Jump or step outside a bubbling lava circle faster than your opponent | First to 5 points or 8 rounds | High |
| **G9** | **Punch Lines** | Crouch high sweeps, jump low sweeps, and side-dodge mid stretching punches | 3 hearts or 60 s | High |
| **G10** | **Bug Smash** | Swat bugs and golden bugs for points while sparing butterflies | Most points in 45 s | Moderate |
| **G11** | **Sky Juggle** | Keep multiple falling balls of different speeds alive in the air | Most balls alive at 45 s | Moderate |
| **G12** | **Pose Memory** | Study a 6-pose card before it flips, then strike as many poses as you remember | 3 escalating rounds (18 poses) | Light |
| **G13** | **Jump Tug** | Jump rapidly to push a moving flag on the top rope into the opponent's field | Flag edge or opponent side at 30 s | High |

---

## 3. Core User Journey & Modes

### 3.1 Home & Discovery
- Displays **1 Player / 2 Players** selector, **Quick Play**, **Party Circuit**, **Tournament**, **How to Play**, and **Settings**.
- Explains on-device privacy clearly before ever requesting camera permission; users can browse all 13 games and watch demos without enabling the camera.
- Each of the 13 game cards shows an illustrated thumbnail, one-line action, win condition, movement intensity, and a **▶ Watch Demo** button.
- **Hover Previews:** Hovering (or focusing) on any game card image on Home, on a game's Quick Play card, or over any game name in Party Circuit or Tournament pops up a live looping animated How-to-Play preview with short action labels (disabled automatically under Reduced Motion).

### 3.2 Pre-Game Animated How-to-Play & Arena Entry
- Selecting a game and pressing **Continue** immediately plays a **4-second animated How-to-Play demonstration** (visible even before camera setup or calibration) with crisp short callout tags (`FIT OUTLINE`, `HOLD STILL!`, `▼ DUCK`, `▲ JUMP`, `STRIKE!`, `FREEZE`, `COPY`, `PUNCH!`, `BLOCK`, `LAVA! JUMP OUT!`, etc.) and a **Skip / Continue** control.
- Upon entering the arena, a large, bold, centred **`✋ HAND UP TO START`** prompt appears over the live camera feed.
- Each active player raises either wrist above shoulder height for **800 ms** (latched for **5 s**). Once ready, a visible and audible **3–2–1** countdown starts the match. A **Start Match** button / `Enter` key is also available whenever tracking is valid. Countdown cancels automatically if a player steps out of tracking.

### 3.3 Quick Play
- Choose any of the 13 games, **Difficulty** (`Easy`, `Standard`, `Expert`), **Low Impact** toggle, and **Versus / Shared-Combo Co-op** (for 2-player Rhythm Strike).
- Offers a short non-scoring **Practice** prompt with independent P1/P2 checkmarks and **Skip Practice**, followed by `✋ HAND UP TO START`, gameplay, **Result** (frozen scores, deciding reason, per-player stats), and **Rematch / Change Game / End Session**.

### 3.4 Party Circuit (Hands-Free Multi-Game Session)
- Includes **all 13 games with checkboxes (all selected by default)** plus **Select All** and **Clear** controls.
- **Total Circuit Duration:** Choose from presets (`3`, `7`, `10`, `15` min) or any whole number from `1` to `30` minutes. The default duration is the smallest whole minute that accommodates all selected games at the **30-second minimum per game** (7 min for all 13 games).
- **Equal Split & Smart Guardrail:** Total time splits equally across all checked games. If a chosen duration is too short for the checked games (under 30 s/game), a clear message states *"For X min (min 30 s/game), remove Y games"* alongside a one-click **🎲 Remove Y Random** button.
- **Shuffle Option:** Optional checkbox to randomize the order of selected games.
- **Hands-Free Flow:** Once started and calibrated, players never need to touch the device between games:
  - Raise hand to start each game.
  - After each round, big **P1 vs P2 Winner Cards** announce the winner and live Circuit Standings (`2` pts win, `1` pt each draw, `0` loss; each match ID committed once) with a **5-second automatic countdown** into the next game's short intro and **`✋ HAND UP TO START`**.
  - Ends on a **Circuit Champions** podium (declaring joint champions on tied totals).

### 3.5 Tournament Mode
- **Player Roster:** Enter player names (**minimum 3 players required**, clearly indicated with *"4 or 8 recommended for an even bracket"*, up to 16 players).
- **Inline Match Configuration:** Directly below the player roster, configure the games included per match (all 13 checkboxes selected by default, with live hover animations), **Time per Game in seconds starting at 30 s** (`30 s`, `45 s`, `60 s`, `90 s` presets + custom seconds input), **Shuffle**, **Difficulty**, and **Low Impact**.
- **Single-Elimination Bracket Tree:** Automatically seeds players into a visual bracket tree (granting Round-1 BYEs to top seeds when player count is not a power of 2).
- **Player Callout & Progression:** Highlights the active match on the bracket, calls the pair into place with large **P1 (Left) vs P2 (Right) Name Cards**, runs their selected games hands-free, automatically appends a **1-game Sudden Death Tiebreaker** if a match ends tied so a single winner always advances, and crowns the **Tournament Champion**.

---

## 4. Camera Framing, Tracking & Fair Adjudication

### 4.1 Framing & Lane Identity
- Displays the full mirrored camera image with aspect-preserving contain fit (no stretching); all overlays stay inside the active image rectangle.
- **2-Player Mode:** `P1` permanently owns screen-left (`x < 0.46`) and `P2` permanently owns screen-right (`x > 0.54`). Identity is anchored to each torso's lane and proximity—never affected by detection ordering or hands crossing the centre line. Interactive hits and targets are clipped to their owner's half. If both torsos enter one lane or a torso lingers in the centre band for `250 ms`, play freezes with **"Return to your side"**.
- **1-Player Mode:** `P1` may stand anywhere in the full frame with no centre-line restriction.

### 4.2 Calibration
- Calibrates once per session (and offers **New Players** to reset): **Relaxed stance (1.5 s)** → **Arms wide (1 s)** → **Hands overhead (1 s)**, using medians of reliable samples per player.
- Measures neutral hip centre, shoulder width `W`, floor line `F` (mean ankles), standing height `H` (nose to `F`), limb lengths, and reachable wrist envelope. If full arm span cannot fit, automatically falls back to a bent-elbow reduced range.
- Expresses gameplay thresholds in player-relative local units `u = (x − neutralHipX)/H` and `v = (F − y)/H` so players of different heights compete fairly.
- Monitors standing-height drift at readiness (`>15%` for 2 s prompts recalibration).

### 4.3 Tracking Confidence, Timing & Pause Recovery
- Adjudicates only reliable joint measurements (`confidence ≥ 0.60`); missing joints immediately suspend affected judgements and never infer hits, misses, or holds.
- Brief display bridging (`≤150 ms`) smooths visuals without affecting scoring.
- A tracking gap beyond `250 ms`, tab switch, orientation rotation, or manual pause (`Escape` / `Space` / Pause button) immediately freezes match clocks and audio.
- **Fair Recovery:** Resuming requires `1 s` of good tracking followed by a **3-second countdown**. Interrupted scoring cues (e.g., an active laser or approaching pose wall) restore pre-cue state and replay from their warning so no points are lost or farmed.
- **Camera Lifecycle & Privacy:** Camera starts only on explicit user click, shows a persistent **Camera on** indicator and **Stop camera** button, releases automatically after **90 s** of menu inactivity (with a 10 s warning), releases when the tab is hidden, and stops completely on **End Session**. Only non-sensitive user preferences are saved locally (with a **Reset Settings** button).

### 4.4 Common Pose Comparison (G1, G4, G12)
- Compares directed screen-space limb angles (8 limb segments weighted `1`, hip-to-shoulder torso weighted `2`).
- Similarity score: `100 × weighted mean of max(0, 1 − d/90)`, where `d` is shortest circular angular difference in degrees. Scale- and translation-invariant. Rounding uses nearest integer with halves up.

---

## 5. Game Specifications (G1–G13)

### G1 · Pose Wall
- 8 authored silhouettes (`Star`, `Overhead V`, `Hands on Hips`, `Shallow Squat`, `Left Reach`, `Right Reach`, `Left Lunge`, `Right Lunge`), shuffled per match and fitted to each player's calibrated limb lengths.
- **Timing & Thresholds:** Standard `4 s` approach / `75` pass; Easy `5 s` / `65`; Expert `3 s` / `85`. Final `500 ms` hold requires `≥80%` reliable coverage, unrounded mean `≥ threshold`, and final reliable sample within `100 ms` of impact `≥ threshold`.
- Pass awards rounded mean; fail loses 1 of 3 lives and highlights the weakest limb in amber. Low Impact replaces lunges and squats with standing reaches.

### G2 · Laser Dodge
- 3 hearts, `60 s`. Seeded balanced blocks of 3 hazards (`Duck`, `Jump`, `Step`), offset between lanes.
- **Zones:** Duck beam at `v = 0.78` (`nose + 0.10 H` below); Jump sweep at `v = 0.06` (both ankles above); Step vertical strip (`u = −0.35..+0.05` or mirror, hips clear by `0.05 H`).
- **Timing:** Warning `1.2 s` (Easy `1.6 s`, Expert `0.9 s`), active `300 ms`, recovery `≥900 ms`. One hit after `80 ms` unsafe overlap + `1 s` invulnerability.
- **Gold Counterattack Orbs:** Appear at `12`, `27`, `42 s` (Standard & Expert) for `2 s`; fresh wrist entry within `0.09 H` queues one extra telegraphed Step for the opponent. Low Impact replaces Jump with Step.

### G3 · Rhythm Strike
- 4 count-in beats + 96 playable beats (`48` cues, one every 2 beats: `24` punches, `12` kicks, `6` claps, `6` ducks).
- **Tempo & Windows:** Standard `100 BPM` / `±180 ms`; Easy `84 BPM` / `±230 ms`; Expert `120 BPM` / `±140 ms`. Perfect (`≤80 ms`) = `100` pts; Good = `60` pts; Miss = `0`. Includes `±200 ms` user timing offset and bar-boundary resume.
- **Modes:** Versus compares total points → Perfects → draw. Shared-Combo Co-op increments a shared streak only when both hit and succeeds at `≥75%` combined accuracy and `≥8` best shared streak. Low Impact swaps kicks for wrist targets and ducks for two-hand low touches.

### G4 · Pose Copycat
- 6 alternating turns (3 scoring attempts each; starting leader swaps on rematch).
- Leader has `8 s` to hold a pose (`≥2` limbs `≥25°` from neutral, `≥90` stability) for `2 s` (timeout falls back to an authored pose). Leader movement after lock is ignored.
- Follower has `4 s` (Easy `6 s`, Expert `3 s`) to match the frozen pose projected onto their own limb lengths; scored on best continuous `500 ms` mean (`≥80%` coverage) with a directional correction tip. Low Impact grades arms and torso with feet grounded.

### G5 · Sumo Aura
- Virtual balance `B ∈ [−100, +100]` (starts `0`), energy `0..100` (starts `40`), `60 s`.
- **Actions (Priority: Brace > Push > Charge):**
  - *Charge:* Jumping jack open/close within `2.5 s` → `+20` energy (Easy `+30`, Expert `+15`).
  - *Push:* Elbow `<105°` extending `>150°` inward `≥0.15 H` in `450 ms` → spends `20` energy, `300 ms` wind-up, `20` impulse, `600 ms` cooldown (below 20 shows `"Charge first"`).
  - *Brace:* Lower hip `0.12 H` with bent knees for `200 ms` → reduces incoming impulse by `75%` (to `5`) for `1.5 s`, `2 s` cooldown.
- Equal simultaneous pushes cancel (`ΔB = 0`). Ring out at `±100` or sign of `B` at `60 s` wins. Low Impact uses overhead arm raises to charge and crossed forearms at chest height to shield.

### G6 · Puppet Volley
- Uniform `16 × 9` logical court fitted to the camera view; floor `y = 0`, ceiling `y = 9`, net at `x = 8` (`h = 3.2`), ball radius `0.32`.
- Gravity `15` (Easy `12`, Expert `18`) with swept circle contacts on head, wrists, knees, and ankles (`180 ms` cooldown), dotted physics forecast, wall/ceiling/net reflections, and `1 s` net-rest replay.
- Floor touch scores `1` point for the opponent and feeds the player who conceded after a `1.5 s` freeze. First to `5` wins immediately. Low Impact feeds in standing range with `+25%` wrist contact radius.

### G7 · Avatar Brawl
- Both players drive stylized, articulated arcade fighter avatars facing each other on a 2D arena over the live camera feed (`100 HP`, `60 s`).
- Lateral lean/step moves the avatar; wrist thrust throws a **Punch** (`10` dmg); foot lift throws a **Kick** (`14` dmg; overhead power strike in Low Impact); two-hand thrust at `≥50%` meter fires a **Special Shockwave** (`22` dmg); both hands raised near chest/face **Blocks** (`75%` damage reduction).
- Includes knockback, hit sparks, combo tracking, and K.O. or highest HP at `60 s` victory.

### G8 · Lava Circle
- A glowing magma circle (`0.20 H` radius) forms beneath each player's current stance, warns briefly (`0.85 s` Standard; `1.2 s` Easy; `0.6 s` Expert), then erupts for `1.8 s`.
- **First player to jump or step completely outside their circle earns `+1` point** (simultaneous escapes award `+1` each). First to `5` points or highest after `8` rounds wins, reporting fastest reaction time. Low Impact uses quick side-steps without jumping.

### G9 · Punch Lines
- 3 hearts, `60 s`. Balanced blocks of 3 stretching punch hazards per lane:
  - **High Punch (`▼ CROUCH!`):** Full-lane high sweep at `v = 0.78`; must duck below beam.
  - **Mid Punch (`◀/▶ DODGE!`):** Launches from left or right edge to the middle of the lane; must step/lean to the open half.
  - **Low Sweep (`▲ JUMP!`):** Full-lane low sweep at `v = 0.08`; must jump with both ankles clear.
- Low Impact replaces Low Sweep Jumps with extra Mid Side-Dodges. Most hearts wins (tiebreaker: total dodges).

### G10 · Bug Smash
- `45 s`. Mirrored, fair streams of critters cross each lane: **Bugs** (`+10` pts), **Golden Bugs** (`+25` pts), and **Butterflies** (`−15` pts, marked with a dashed red warning ring; score floors at `0`).
- Swat with wrists (or stomp low bugs with ankles; Low Impact keeps all critters in standing wrist range). Highest score wins (tiebreaker: fewest butterflies hit).

### G11 · Sky Juggle
- `45 s`. Both players start with `1` ball; new balls drop in at regular intervals (up to `6` active per lane) across three distinct fall-speed tiers (`Slow`, `Medium`, `Fast`).
- Bounce balls upward with wrists, head, or knees; any ball touching the floor pops and is lost. Most balls still alive in the air when time expires wins (tiebreaker: total bounces). Low Impact widens wrist hit circles by `+25%`.

### G12 · Pose Memory
- `3` rounds of escalating pose complexity (Round 1: simple arm poses; Round 2: asymmetric arm+torso poses; Round 3: full-body poses).
- Each round flashes a **2×3 Pose Card** of **6 poses** (`6 s` Standard; `8 s` Easy; `4.5 s` Expert), then hides it for an `18 s` recall phase.
- Holding any unguessed pose from the card (`≥72%` Standard; `65%` Easy; `80%` Expert) for `450 ms` locks it in (`+100` pts, revealed checkmark on the player's 6-slot tracker). Highest total poses recalled out of 18 wins. Low Impact uses upper-body poses across all rounds.

### G13 · Jump Tug
- `30 s` sprint. A horizontal rope spans the top of the screen with a moving golden flag (`−100` to `+100`).
- Each jump pushes the flag toward the opponent's field; rapid consecutive jumps build a momentum multiplier (up to `1.5×`).
- Reaching the opponent's edge (`±100`) wins immediately; otherwise whichever side holds the flag on the opponent's field at `30 s` wins. Low Impact replaces two-foot jumps with alternating overhead arm pumps.

---

## 6. Visual, Audio & Accessibility Requirements

- **Visual Hierarchy:** Live camera feed remains clearly visible; upper 12% reserved for status HUD (P1 cyan left, italic display title centre, P2 orange right), lower 10% for shared timelines or balance gauges. Players are always distinguished by `P1`/`P2` labels and shapes as well as colour.
- **Music & Sound Effects:** Every one of the 13 games has its own distinct background music groove plus responsive sound effects for ready, countdown, go, hits, dodges, blocks, charges, pushes, orbs, smashes, bounces, pops, recalls, jumps, points, and finish.
- **Controls & Accessibility:** Independent **Music Volume**, **Effects Volume**, and **Mute** toggle; visual equivalents for all audio cues; **Low Impact** (no jumping or kicking across all 13 games); **Reduced Motion**; **High Contrast**; full keyboard, mouse, and touch navigation (`≥44 px` touch targets, visible focus outlines); and zero full-screen white strobe effects.
