# Motion Party

Local two-player augmented reality party games using one webcam or phone camera. All video, pose tracking, and audio synthesis run 100% on-device inside the browser — no accounts, no cloud inference, no API keys, and zero outbound network traffic (enforced by a same-origin Content Security Policy in `index.html`).

## Included Games

| Key | Game | Action | Win Condition |
|---|---|---|---|
| G1 | **Pose Wall** | Fit moving silhouettes (`8` authored poses) | 8 walls or sole survivor |
| G2 | **Laser Dodge** | Duck, step or jump; touch gold orbs to counterattack | 3 hearts or 60 s |
| G3 | **Rhythm Strike** | Strike closing rings & duck on the beat (Versus or Co-op) | End of 48-cue chart |
| G4 | **Pose Copycat** | Invent a pose; partner copies it | 6 turns (3 each), best of 300 |
| G5 | **Sumo Aura** | Charge with jacks, punch to push, squat to shield | Ring out (`±100`) or 60 s |
| G6 | **Puppet Volley** | Return a virtual volleyball over a centre net | First to 5 |

Play any game individually in **Quick Play**, or run all six in table order in **Party Circuit** (`2` pts win, `1` pt each draw, `0` loss).

---

## Quick Start (Local Laptop Browser)

Requires **Node.js ≥ 20** and npm.

```bash
cd motion-party-app
npm install
npm run dev
```

Open the printed `http://localhost:5173/` URL in **Chrome** or **Safari** (landscape). `predev` automatically copies the pinned MediaPipe WASM runtime from `node_modules` into `public/mediapipe/wasm/` and verifies the SHA-256 checksums of the local pose models in `public/models/`.

### Production Build & Local Preview

```bash
npm run build
npm run preview
```

### Testing from a Phone on Your LAN (HTTPS)

Phone browsers require a secure origin (`https://`) to grant `getUserMedia` camera access on a LAN IP. This repository includes a local self-signed certificate generator using `openssl` (no external CA or `mkcert` required):

```bash
npm run dev:https
# or for a production build:
npm run build && npm run preview:https
```

1. Ensure your phone and laptop are on the same Wi-Fi network.
2. Open the printed `https://<your-lan-ip>:5173/` (or `:4173/` for preview) URL in Safari (iPhone) or Chrome (Android).
3. Accept the self-signed certificate warning once.
4. Hold or stand the phone in **landscape** orientation about 2–2.5 m away so both players fit from head to ankles.

---

## Commands

| Command | Purpose |
|---|---|
| `npm run assets` | Copy MediaPipe WASM runtime + verify SHA-256 of local `.task` models |
| `npm run dev` | Start Vite dev server on `http://localhost:5173` (Test Mode available) |
| `npm run dev:https` | Generate self-signed cert in `.cert/` and serve over HTTPS on LAN |
| `npm run typecheck` | Run TypeScript 7 strict type check (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & acceptance tests (`tests/*.test.ts`) |
| `npm run build` | Type check + production bundle in `dist/` (Test Mode stripped out) |
| `npm run test:e2e` | Build `dist-e2e` and run Playwright Chrome smoke tests (`e2e/smoke.spec.ts`) |
| `npm run verify` | Run `typecheck`, `test`, `build`, and `test:e2e` in sequence |

### Synthetic Test Mode (Development Only)

In `npm run dev` (or `e2e` builds), a **Dev: Synthetic Test Mode** button is available on the Camera Setup screen (or via `/?testmode=1`). It activates a conspicuous yellow **`TEST MODE · SYNTHETIC POSES`** badge and control dock so all six games can be exercised without a physical camera. It is **never** silently substituted for live camera input and is compiled out of `npm run build` (`__TEST_MODE_ALLOWED__ = false`).

---

## Architecture & Tuning Guide

All simulation rules, collision tests, pose scoring, and timers are pure TypeScript modules independent of DOM and Canvas 2D rendering:

| Area | Path | Tuning constants |
|---|---|---|
| Lane assignment | `src/core/lanes.ts` | `LANE_TUNING` (`p1Max: 0.46`, `p2Min: 0.54`, `acquireMs: 750`, `centreMs: 250`) |
| Joint filtering | `src/core/filter.ts` | `FILTER_TUNING` (`minConfidence: 0.60`, `motionTauMs: 55`, `holdTauMs: 100`, `displayBridgeMs: 150`) |
| Calibration | `src/core/calibration.ts` | `CAL_TUNING` (`relaxedMs: 1500`, `wideMs: 1000`, `overheadMs: 1000`, `margin: 0.03`, `driftLimit: 0.15`) |
| Pose comparison | `src/core/similarity.ts` | Limb weight `1`, torso weight `2`, `max(0, 1 - d/90)` |
| Match engine | `src/core/engine.ts` | `ENGINE_TUNING` (`fixedStepMs: 16.67`, `gapPauseMs: 250`, `minPoseHz: 12`) |
| G1 · Pose Wall | `src/games/pose-wall.ts` | `POSE_WALL_TUNING`, `WALL_POSES` |
| G2 · Laser Dodge | `src/games/laser-dodge.ts` | `LASER_TUNING` |
| G3 · Rhythm Strike | `src/games/rhythm-strike.ts` | `RHYTHM_TUNING` |
| G4 · Pose Copycat | `src/games/pose-copycat.ts` | `COPYCAT_TUNING` |
| G5 · Sumo Aura | `src/games/sumo-aura.ts` | `SUMO_TUNING` |
| G6 · Puppet Volley | `src/games/puppet-volley.ts` | `VOLLEY_TUNING` |
| UI Strings | `src/core/strings.ts` | `GAMES`, `UI` (single replaceable English catalogue) |

To tune any threshold, edit the corresponding `*_TUNING` object and re-run `npm test` to verify acceptance boundaries.

---

## Model & Asset Attribution

| Asset | Source / Version | Licence | Local Path |
|---|---|---|---|
| MediaPipe Vision Tasks Runtime | `@mediapipe/tasks-vision@1.5.0` (Google LLC) | Apache-2.0 (`public/mediapipe/LICENSE`, `NOTICE`) | `public/mediapipe/wasm/` |
| Pose Landmarker Full (float16) | MediaPipe Models `pose_landmarker_full/float16/1` (`sha256: 5134a3aa...`) | Apache-2.0 | `public/models/pose_landmarker_full.task` |
| Pose Landmarker Lite (float16) | MediaPipe Models `pose_landmarker_lite/float16/1` (`sha256: 59929e1d...`) | Apache-2.0 | `public/models/pose_landmarker_lite.task` |
| Percussion track & SFX | Original Web Audio procedural synthesis (`src/audio/engine.ts`) | Original project code | In-bundle |
| Game diagrams & AR overlays | Original SVG & Canvas 2D vectors (`src/ui/diagrams.ts`, `src/render/canvas.ts`) | Original project code | In-bundle |

Reference PNGs in `../MotionParty/images/` were used solely as art-direction references and are **not** bundled or used as gameplay backgrounds.

---

## Privacy & Security Decisions

- **Strict Same-Origin CSP** (`index.html`): `connect-src 'self' data: blob:` prevents any third-party library telemetry (including `@mediapipe/tasks-vision`'s default `odml.pa.googleapis.com/v1/log` beacon) from leaving the device.
- **No persistence of biometric/pose data**: Only non-sensitive preferences (`motion-party:prefs:v1`) are stored in `localStorage` (with in-memory fallback if storage is blocked) and can be cleared via **Settings → Reset Settings**.
- **Camera hygiene**: Camera is requested only on explicit user click, displays a persistent **Camera on** badge and **Stop camera** button, releases automatically after 90 s of menu inactivity (with a 10 s warning), releases when the tab is hidden, and tears down all tracks and pose workers on **End Session**.
