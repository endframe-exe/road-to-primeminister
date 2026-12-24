# Pinch Siege

A webcam, hand-tracked slingshot physics game that runs **100% locally in the browser** using Vite, strict TypeScript, Canvas 2D, Matter.js, and MediaPipe `HandLandmarker`.

## Setup

Prerequisites:
- Node.js 20+ (LTS)
- A modern Chromium/Edge/Chrome browser (HTTPS or `localhost` required for webcam access)

```bash
npm install
npm run dev
```

### Verification Commands

```bash
npm run typecheck   # Strict TypeScript check
npm test            # Vitest unit tests + 12-level headless stability/solvability suite
npm run build       # Production build into dist/
npm run test:e2e    # Playwright end-to-end browser tests
```

## Controls

### Webcam Hand Mode (Default)
- **Move cursor**: Move your hand; cursor tracks the midpoint between thumb tip and index tip, smoothed with a One Euro filter.
- **Pinch & relative aim**: Pinch anywhere in the slingshot half of the screen, pull back relative to where you pinched (clamped to `180 px`), and open your fingers to fire.
- **Central comfort region & Sensitivity**: Adjust the **Sens** slider (`1.0x–2.5x`, default `1.5x`) so comfortable hand motion in the center of the camera reaches the entire playfield without approaching frame edges.
- **Slingshot Height**: Cycle **Height** (`Low`, `Middle`, `High`) to position the pouch comfortably above the snowy mound (`Middle` defaults to `52%` height).
- **Mid-air ability**: Perform a **second pinch** while a projectile is in flight (`Splitter` splits into 3, `Dart` boosts speed, `Bomb` detonates, `Boomer` reverses horizontally).
- **Pause**: Hold an open palm steady for `10 s` (or press `Esc` / click **Pause**).
- **Mouse-free menu navigation**: Hover the cursor over any menu button or level card for `1.0 s` to select it.
- **Calibration**: Click **Calibrate** and pinch/open 3 times to personalize your pinch on/off thresholds.
- **Handedness**: Defaults to **Right-Handed** (slingshot on the right side for right-hand webcam aiming); toggle **Left-Handed** to place the slingshot on the left.

### Mouse & Touch Fallback
- Click **Play with Mouse** (or open `/?input=mouse`) to aim with mouse/touch (`press = pinch`).
- **Debug overlay**: Press `D` (or click **Debug (D)**) to toggle FPS, physics tick count, detection rate, latency, and pinch ratio.
- **Level Editor**: Place, move, delete (`Delete`/`Backspace` or tool), test, export JSON, and import JSON.
- **Extras**: Interactive **Tutorial**, **Daily** seeded challenge, **2P Versus** turn mode, **Right/Left-Handed** layout toggle, **Mute**, and **Save Last Shot** (records via `MediaRecorder` only when pressed).

## Tuning Guide

All gameplay, physics, tracking, and audio constants live in `src/config.ts`:
- `CONFIG.display` / `CONFIG.loop`: `1600x900` logical resolution, `1/60 s` fixed timestep, `KeyD` debug toggle.
- `CONFIG.hand`: `pinchOnThreshold` (`0.35`), `pinchOffThreshold` (`0.50`), `handLostHoldMs` (`250 ms`), One Euro filter (`oneEuroMinCutoff`, `oneEuroBeta`, `oneEuroDCutoff`), `sensitivityDefault` (`1.5`), `webcamOpacity` (`0.86`), `webcamDarkenAlpha` (`0.16`), `lowLightLumaThreshold`, `handTooCloseSpan`, `openPalmPauseMs` (`10000 ms`), `hoverSelectMs` (`1000 ms`).
- `CONFIG.slingshot`: `anchorX` (`352`, `22%` width), `heightPresets` (`low: 540`, `middle: 468`, `high: 378`), `maxPull` (`180 px`), `minPull` (`25 px`), `launchSpeedMultiplier`, `aimBufferMs` (`150 ms`), `aimReleaseLookbackMs` (`80 ms`).
- `CONFIG.materials`, `CONFIG.gloop`, `CONFIG.tnt`, `CONFIG.projectiles`: Densities, health, damage thresholds, explosion radii/forces, and projectile abilities.
- `CONFIG.effects` & `CONFIG.audio`: Pooled particle cap (`140`), screen shake, slow-motion trigger distance/scale, webcam darkening alpha, and WebAudio gain/cooldowns.

## Privacy Note

- **Camera frames never leave your device.** Hand detection runs locally using bundled WASM files (`public/wasm/`) and the local model (`public/models/hand_landmarker.task`)—no CDN requests and no analytics.
- **Save Last Shot** uses `MediaRecorder` only when you click **Save Last Shot**, and downloads the `.webm` clip directly to your device without uploading anything.

## Offline PWA & Static HTTPS Deployment

- Manifest: `public/manifest.webmanifest`
- Service Worker: `public/sw.js` (caches app shell, WASM files, and `hand_landmarker.task` for offline use)
- Deploy configs included for HTTPS static hosts: `vercel.json`, `netlify.toml`, and `public/_headers`.
