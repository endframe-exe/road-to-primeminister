# Pinch Siege
A webcam, hand-tracked slingshot physics game that runs fully in the browser.

## Stack
- Vite + TypeScript (strict). No UI framework.
- Canvas 2D for rendering, matter-js for physics.
- @mediapipe/tasks-vision HandLandmarker for tracking. Pin exact versions.
- Vitest for unit tests, Playwright for browser tests.

## Architecture
- src/input: InputSource interface emitting {x, y, pinching, confidence, t}.
  Implementations: HandInput, PointerInput, ReplayInput.
- src/game: physics, slingshot, projectiles, levels, scoring. No DOM or camera imports.
- src/render: all drawing. Reads game state, never changes it.
- src/ui: menus and HUD.
- All tuning numbers live in src/config.ts.

## Rules
- Fixed physics timestep of 1/60 s with an accumulator, independent of frame rate.
- One logical resolution of 1600x900, letterboxed to the window.
- Mirror the video and the landmark x coordinates in exactly one place.
- Target 60 fps rendering; tracking may run at 30 fps.
- Camera frames never leave the device. No analytics.
- Original art, names and sounds only. Nothing from Angry Birds or other games.
- Check library APIs against current official docs before using them.

## Definition of done for every task
- npm run typecheck, npm test and npm run build all pass.
- You opened the app in the browser and verified the acceptance criteria.
- List what you could not verify, especially anything needing a real hand.
- Commit and push all verified changes to `origin` (https://github.com/endframe-exe/road-to-primeminister.git) after every prompt that modifies the repository.
- Do not start the next feature.
