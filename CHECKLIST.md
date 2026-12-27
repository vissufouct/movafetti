# Motion Party — Implementation & Verification Checklist

Tracks every game (G1–G6) and acceptance case (A01–A15) from `../MotionParty/PRD.md`.

## Games (G1–G6)

- [x] **G1 · Pose Wall** (`src/games/pose-wall.ts`) — 8 authored skeletons (`star`, `overhead-v`, `hands-hips`, `shallow-squat`, `left-reach`, `right-reach`, `left-lunge`, `right-lunge`), seeded shuffle, calibrated limb outline, 4s/5s/3s approach + 500ms hold (≥80% coverage, mean ≥75/65/85 & final ≤100ms ≥threshold), 3 lives, weakest-limb amber highlight, Low Impact, practice, result & rematch
- [x] **G2 · Laser Dodge** (`src/games/laser-dodge.ts`) — Seeded balanced blocks of 3 (Duck/Jump/Step), offset lanes, 1.2s/1.6s/0.9s warning + 300ms active + ≥900ms recovery, 80ms unsafe hit, 1s invulnerability, 3 lives / 60s, gold counterattack orbs at 12/27/42s, Low Impact (Step replaces Jump), practice, result & rematch
- [x] **G3 · Rhythm Strike** (`src/games/rhythm-strike.ts`) — Original local procedural percussion track (`src/audio/engine.ts`) + 48-cue charts (24 punch, 12 kick, 6 clap, 6 duck; 100/84/120 BPM), AudioContext clock, ±200ms offset, ±80ms Perfect (100) / ±180/230/140ms Good (60), Versus & Co-op (75% + 8 streak), Low Impact, bar-boundary resume, practice, result & rematch
- [x] **G4 · Pose Copycat** (`src/games/pose-copycat.ts`) — Alternating leader (6 turns, 3 each, swap on rematch), FREEZE/WATCH, 8s find + 2s hold (≥2 limbs ≥25° from neutral, ≥90 stability, circular mean over last 500ms, timeout fallback to G1), 4s/6s/3s copy window, best 500ms mean (≥80% coverage), strongest correction, Low Impact (arms+torso, grounded), practice, result & rematch
- [x] **G5 · Sumo Aura** (`src/games/sumo-aura.ts`) — Virtual balance B (−100..+100), energy 0..100 (start 40), Charge (+20/30/15), Push (−20 → 20 impulse, 300ms wind-up, 600ms cooldown), Brace (−75% impulse, 1.5s, 2s cooldown), priority Brace > Push > Charge, simultaneous resolution, 60s timer, Low Impact + diagonal punch, practice, result & rematch
- [x] **G6 · Puppet Volley** (`src/games/puppet-volley.ts`) — 16×9 uniform court, net at x=8 (h=3.2), gravity 15/12/18 at 1/120s fixed step, swept circle contacts (head/wrists/knees/ankles), 180ms cooldown, landing formula + ceiling clamp, wall/ceiling/net reflections, 1s net-rest replay, first to 5, Low Impact, practice, result & rematch

## Acceptance Cases (A01–A15)

- [x] **A01** — Enter without camera, deny access, then retry (`e2e/smoke.spec.ts`)
- [x] **A02** — Reverse detector output order, cross hands and lose one torso (`tests/core.test.ts`)
- [x] **A03** — Rotate during play and return (`e2e/smoke.spec.ts`, `tests/core.test.ts`)
- [x] **A04** — Replay the same timestamped trace at 30 and 60 render FPS (`tests/core.test.ts`, `tests/laser-dodge.test.ts`)
- [x] **A05** — Pause twice during a pending score, restart and exit (`e2e/smoke.spec.ts`, `tests/core.test.ts`)
- [x] **A06** — G1 at 74.9 and 75 mean with a valid final sample (`tests/games.test.ts`)
- [x] **A07** — G2 prolonged overlap and simultaneous last hearts (`tests/laser-dodge.test.ts`)
- [x] **A08** — G3 errors 80, 81, 180 and 181 ms + co-op streak reset (`tests/games.test.ts`)
- [x] **A09** — G4 leader moves after lock, follower differs in height (`tests/games.test.ts`)
- [x] **A10** — G5 simultaneous normal pushes, then one blocked attack (`tests/games.test.ts`)
- [x] **A11** — G6 high-speed wrist contact followed by floor bounce attempt at 4–4 (`tests/games.test.ts`)
- [x] **A12** — Complete all six in Circuit and re-enter results (`tests/core.test.ts`, `e2e/smoke.spec.ts`)
- [x] **A13** — Mute and enable Low Impact and reduced motion (`e2e/smoke.spec.ts`, `tests/laser-dodge.test.ts`, `tests/games.test.ts`)
- [x] **A14** — Inspect network and browser storage before and after play (`e2e/smoke.spec.ts` + strict same-origin CSP in `index.html`)
- [x] **A15** — Repeated loss during a cue followed by recovery (`tests/laser-dodge.test.ts`, `tests/games.test.ts`)
