# Pinch Siege

A webcam, hand-tracked slingshot physics game that runs **100% locally in the browser** using Vite, strict TypeScript, Canvas 2D, Matter.js, and bundled MediaPipe Vision models (`HandLandmarker`, `ImageSegmenter`, `FaceDetector`).

## Setup

Prerequisites:
- Node.js 20+ (LTS)
- A modern Chromium/Edge/Chrome browser (HTTPS or `localhost` required for webcam and microphone access)

```bash
npm install
npm run dev
```

### Verification Commands

```bash
npm run typecheck   # Strict TypeScript check
npm test            # Vitest unit tests + 12-level headless stability/solvability suite (16 files, 82 tests)
npm run build       # Production build into dist/
npm run test:e2e    # Playwright end-to-end + feature-flag matrix suite (19 tests)
```

## Controls & Modes

### Webcam Hand Mode (Default)
- **Move & Pinch**: Cursor tracks the midpoint between thumb tip and index tip (One Euro filtered). Pinch anywhere in the slingshot half to grab the pouch, pull back relative to your grab point (`180 px` cap), and open fingers to fire (using a `150 ms` release buffer to avoid finger-opening drift).
- **Sensitivity & Slingshot Height**: Adjust **Sensitivity** (`1.0x–2.5x`, default `1.5x`) and cycle **Height** (`Low`, `Middle`, `High`) in Settings.
- **Mid-Air Abilities**: Perform a **new second pinch** in flight (`Splitter` splits into 3, `Dart` boosts speed, `Bomb` detonates, `Boomer` reverses horizontally).
- **Pause & Hover**: Hold an open palm for `10 s` (or press `Esc` / click **Pause**). Hover over any menu button or level card for `1.0 s` to select without a mouse.
- **Calibration**: Run **Calibrate Hand** (3 pinch/open cycles) in Settings. Toggle **Right-Handed / Left-Handed** anytime.

### Two-Hand Tracking & Powers
- Tracking `numHands: 2`: whichever hand pinches the pouch remains locked as your aiming hand until release (`DualHandTracker` prevents mid-drag swaps).
- With your **other hand** (each has a live cooldown ring):
  - **Open palm held up**: Frost **Shield** deflects falling debris and Boss snowballs.
  - **Fast sideways swipe**: **Wind Gust** bends the flying shot left or right.
  - **Pinch and hold**: **Time Freeze** for `2.0 s` + lets you nudge strictly **one** block.

### Game Modes
- **12 Campaign Levels & Daily Challenge**: Progressive winter levels (including **The Fortress**) plus a date-seeded Daily Challenge.
- **On Your Shoulders (Body Mode)**: `ImageSegmenter` silhouette turns your head and shoulders into live collision surfaces after a 3-second hold-still countdown; lean away from falling hazards for dodge bonus points.
- **Boss Fight: King Gloop**: Tracks your face at `6 Hz`, reacts to your preview line after a `300 ms` delay (quick flicks beat him), and cycles through **Exposed**, **Ice Shield**, and **Snowball Throws** (block with hand/shield), ending in slow-motion defeat.
- **Build & Stack (`Create -> Build & Stack`)**: Pick up blocks with a pinch, snap cleanly onto surfaces, steer rotation with two hands (`Q`/`E` fallback), respect the block/Gloop credit budget, and share stable towers via a `#fortress=` URL hash.
- **Challenge a Friend**: After any built-in or Daily level, generate a deterministic `#challenge=` link holding level ID, seed, and shot vectors so a friend sees your **GHOST** projectiles and tries to beat your score.
- **2P Versus, Sandbox & Level Editor**: Turn-based two-player mode, box sandbox, and JSON import/export Level Editor.

### Optional Audio & Video Features (Default OFF)
- **Highlights (`Settings -> Highlights`)**: Keeps a short (`4 s` / `48`-frame) **in-memory-only** rolling webcam reaction buffer while enabled. When a shot destroys many objects at once, offers **Save highlight** to export a vertical **`1080×1920`** slow-motion `.webm` with your score and reaction—recording only on button press and never uploading anything.
- **Shout Bomb (`Settings -> Shout Bomb`)**: Reads live WebAudio microphone RMS volume only (never records audio or runs speech recognition), includes a 2-second **Room Noise Cal** step, and temporarily elevates thresholds during game sounds so explosions don't self-trigger. Pinch still detonates Bomb if mic is off or denied.

## Tuning Guide & Adaptive Quality

All tuning numbers and feature flags live in `src/config.ts`:
- `CONFIG.display` / `CONFIG.loop`: `1600×900` letterboxed canvas, fixed `1/60 s` physics timestep.
- `CONFIG.hand`, `CONFIG.slingshot`, `CONFIG.twoHand`: pinch thresholds (`0.35`/`0.50`), `250 ms` loss hold, One Euro filter, sensitivity, shield/wind/freeze durations & cooldowns.
- `CONFIG.segmentation`, `CONFIG.face`, `CONFIG.boss`: worker target rates (`12 Hz` seg, `6 Hz` face), reaction delay (`300 ms`), boss phases.
- `CONFIG.build`, `CONFIG.highlights`, `CONFIG.shout`, `CONFIG.challenge`: budget limits, `1080×1920` compositor constants, `450 ms` shout cooldown + `2.2x` self-ducking, format `v2`.
- `CONFIG.features`: toggleable in Settings (`winterSnow`, `winterArt`, `frostedHandOverlay`, `screenEffects`, `selfieSegmentation`, `bossFight`, `twoHandPowers`, `highlights`, `shoutDetonate`).
- **Automatic Adaptive Quality (`AdaptiveQualityGovernor`, 45 fps floor)**: monitors frame interval & active CPU work time and automatically steps `'high' -> 'medium' -> 'low'` if sustained FPS drops below `45 fps`, reducing snowfall density (`100% -> 45% -> 15%`), particle burst counts (`100% -> 55% -> 25%`), hand sparkles, hand tracking rate (`30 -> 20 -> 15 Hz`), Segmentation rate (`12 -> 8 -> 4 Hz`), and Face tracking rate (`6 -> 4 -> 2 Hz`). Low-memory devices (`deviceMemory <= 2` or `hardwareConcurrency <= 2`) start capped at `'medium'`.

## Open on Your Phone Over HTTPS

Mobile browsers (`Android Chrome` and `iPhone Safari`) require **HTTPS** for webcam (`getUserMedia`) and microphone permissions on any non-localhost IP address.

### Option A: Same Wi-Fi Local HTTPS Dev Server (Fastest for Testing)
1. Ensure your phone and development machine are on the same Wi-Fi network.
2. Run:
   ```bash
   npm run dev:https
   ```
3. Open the printed **Phone URL** (`https://<your-lan-ip>:5173`) in **Android Chrome** or **iPhone Safari**.
4. Accept the self-signed local Vite development certificate prompt once:
   - **Android Chrome**: tap **Advanced -> Proceed to `<ip>` (unsafe)**.
   - **iPhone Safari**: tap **Show Details -> visit this website -> Visit Website**.

### Option B: Hosted HTTPS or Quick HTTPS Tunnel (No Certificate Prompt)
- Deploy `npm run build` (`dist/`) to **Vercel** or **Netlify** (pre-configured in [vercel.json](file:///vercel.json) and [netlify.toml](file:///netlify.toml) with `Permissions-Policy: camera=(self)`), **or** run an ephemeral tunnel against `npm run dev` (e.g. `cloudflared tunnel --url http://localhost:5173`).

## Mobile Test Checklist (Android Chrome & iPhone Safari)

Test directly on physical devices before releasing mobile updates:
1. **Default Touch & Portrait Rotate Prompt**: Open the HTTPS URL on both phones in portrait. Verify Touch plays immediately without requesting camera permission and the **Rotate to Landscape** overlay appears cleanly.
2. **Landscape Notch Safe Areas & 48 px Targets**: Rotate sideways (including notched iPhones in Safari and Android Chrome gesture bar). Confirm HUD pills, Pause button, modal buttons, and Settings controls sit clear of notches/home bars and respond crisply at >= 48 px.
3. **First-Tap Audio Unlock**: Mute/unmute check, then tap **Play** and fling a projectile — confirm slingshot creak, launch whoosh, and collision impacts play immediately on Android Chrome and iPhone Safari.
4. **Opt-In Front Camera & Prop Guide**: Tap **Try Front-Camera Hand Tracking (Opt-in)** or **Settings -> Hand Cam (Front)**. Verify the **Prop Your Phone Up** guide opens first, tapping **Start Front Camera** requests front camera (`facingMode: 'user'`), and denying camera permission shows the friendly HTTPS/settings instructions plus **Play with Touch**.
5. **Tab Switch, Incoming Call & Recovery**: Switch apps/tabs or accept a short call mid-pull. Verify the slingshot drag cancels cleanly without firing, the game auto-pauses, returning shows Pause, sound re-unlocks on tap, and interrupted camera offers **Resume Camera** / **Play with Touch**.
6. **Adaptive Quality Tiers on Phone**: Toggle **Debug (`D`)** or check frame rate under heavy Snow + explosions / Shoulders segmentation on a slower phone and confirm `qualityTier` steps down smoothly without freezing input.

## Measured App Performance (Chromium E2E + Vitest)

Measured on the live Vite app in headless Chromium (`tests/e2e/perfMatrix.spec.ts`, `D` key debug split telemetry; note headless CI uses software compositing so CPU main-thread work time `workAvgMs` reflects app cost directly):

| Scenario / Clash Check | CPU Work Avg | CPU P95 | CPU Headroom | Quality Tier |
| --- | --- | --- | --- | --- |
| Every Feature Flag (`OFF` & `ON`, all 9 flags) | `0.70 – 1.33 ms` | `< 2.0 ms` | `240+ fps` (`< 22.2 ms` budget) | `high` |
| Body Mode (`shoulders`) + Snow (`winterSnow` + `winterArt`) | `1.12 ms` | `1.70 ms` | `240+ fps` (`rAF 16.7 ms`) | `high` |
| Two Hands (`twoHandPowers`) + Pinch Calibration Modal | `1.15 ms` | `1.70 ms` | `240+ fps` | `high` |
| Boss Fight (`King Gloop`) + Voice (`Shout Bomb` WebAudio) | `1.63 ms` | `2.80 ms` | `240+ fps` | `high` |
| Headless 100-Body Winter Physics Stress (`vitest`) | `2.14 ms` | `7.47 ms` | `< 16.67 ms` (`60 fps` budget) | — |

## Privacy Note

- **No servers, no telemetry, no analytics.** All hand, body, face, and audio processing runs strictly inside your browser using self-hosted WASM/TFLite models in `public/wasm/` and `public/models/`.
- **Zero camera data in share links**: `#challenge=` and `#fortress=` URL hashes store only level IDs, seeds, block definitions, and shot launch vectors, and explicitly reject tampered media fields or older link versions.
- **No unprompted recording**: Highlights (`Highlights: OFF` by default) buffer only a capped `4 s` in-memory ring when opted in, export `.webm` files only when **Save highlight** or **Save Last Shot** is pressed, and never transmit data off-device.

## What You Must Test By Hand (Physical Hardware)

Automated tests verify deterministic physics, workers, URL codecs, UI states, and mocked camera/mic flows in Chromium; test these directly with real hardware before shipping:
1. **Real Hand & Two-Hand Crossing**: Play with two physical hands visible to verify persistent slot tracking across arm crossings, aiming lock until release, Open-Palm Shield deflection, Sideways Swipe Wind Gust, and Pinch-Hold 2 s Time Freeze + block nudge.
2. **Real Body Mode + Snow FPS**: Launch **On Your Shoulders** with **Snow: ON** on a real webcam (`D` overlay visible) to verify live `ImageSegmenter` + `HandLandmarker` dual-model FPS stays >= `45 fps` (or automatically steps quality tier if laptop CPU/GPU saturates) and stacks rest steadily on your real head/shoulders.
3. **Real Boss Fight Gaze + Flick Timing**: Play **King Gloop** with a real webcam to verify pupil tracking follows your actual head movement and `300 ms` dodge timing feels fair against natural flick throws.
4. **Real Room Noise Calibration + Speaker Echo**: Turn on **Shout Bomb**, run **Room Noise Cal** in a normal room, fire **Bomb** with laptop speakers unmuted to confirm explosions don't self-detonate the Bomb, then shout to detonate.
5. **Real 1080×1920 Webcam Highlight Playback**: Turn **Highlights: ON**, smash a multi-block Glass/TNT shot with a real webcam, press **Save highlight**, and open the downloaded `.webm` to inspect slow-motion framing and your mirrored facial reaction.
6. **Build & Stack & Cross-Device Links**: Pinch, snap, and two-hand rotate blocks in **Build & Stack**, wait for settlement, share both `#fortress=` and `#challenge=` links across two browser windows, and verify a friend sees ghost projectiles / attacks your stacked tower cleanly.
