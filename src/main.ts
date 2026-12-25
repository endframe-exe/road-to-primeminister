import { CONFIG, type FeatureFlagKey } from './config.ts';
import { AdaptiveQualityGovernor, type QualityTier } from './game/adaptiveQuality.ts';
import type { BuildPieceKind } from './game/buildMode.ts';
import {
  encodeBuildLevelHash,
  encodeChallengeHash,
  parseBuildLevelHash,
  parseChallengeHash,
  replayChallengeRun,
  resolveChallengeLevel,
  type ChallengePayload,
  type ChallengeReplayResult,
} from './game/challengeLink.ts';
import { generateDailyChallengeLevel } from './game/dailyChallenge.ts';
import { mirrorLevelForHandedness, type SlingshotHeight } from './game/levelSchema.ts';
import { BUILTIN_LEVELS } from './game/levels.ts';
import { GameSimulation } from './game/physics.ts';
import { SHOULDERS_LEVELS } from './game/shouldersLevels.ts';
import { TwoPlayerController } from './game/twoPlayer.ts';
import type { LevelDefinition, ProgressMap } from './game/types.ts';
import { resolveReactionForEvent } from './data/reactionLines.ts';
import {
  StoryDialogueDirector,
  findStoryChapterForLevel,
  loadStoryProgress,
  saveStoryLevelProgress,
} from './data/storyEngine.ts';
import { FaceTracker, type FaceMetrics } from './input/FaceTracker.ts';
import { HandInput, type HandStatus } from './input/HandInput.ts';
import type { InputFrame, InputSource } from './input/InputSource.ts';
import { MicrophoneVolumeInput, type MicStatus } from './input/MicrophoneVolumeInput.ts';
import { PointerInput } from './input/PointerInput.ts';
import { ReplayInput } from './input/ReplayInput.ts';
import { SegmentationTracker, type SegmentationMetrics } from './input/SegmentationTracker.ts';
import { PinchCalibrator } from './input/calibration.ts';
import { RoomNoiseCalibrator, ShoutDetector } from './input/shoutDetector.ts';
import { generateSyntheticSilhouetteMask } from './input/silhouetteMath.ts';
import { Renderer } from './render/renderer.ts';
import { AppUi, type TutorialProgress } from './ui/appUi.ts';
import { FpsCounter } from './ui/fpsCounter.ts';
import {
  HoverSelectTracker,
  OpenPalmPauseTracker,
  findMagneticHoverCandidate,
  type HoverRectLike,
} from './ui/hoverSelect.ts';
import { LevelEditorController } from './ui/levelEditor.ts';
import {
  isLevelUnlocked,
  loadCustomLevels,
  loadProgress,
  loadSettings,
  saveCustomLevels,
  saveLevelProgress,
  saveSettings,
  type UserSettings,
} from './ui/progressStorage.ts';
import { isBigHighlightShot } from './ui/highlightBuffer.ts';
import {
  WebcamReactionSampler,
  saveHighlightClip,
  type HighlightCandidate,
} from './ui/highlightRecorder.ts';
import { saveLastShotClip, type LastShotReplay } from './ui/shotClipRecorder.ts';
import { SoundEngine } from './ui/soundEngine.ts';
import { FreezeFrameController } from './ui/reactions.ts';
import { UiSnowOverlay } from './ui/uiSnowOverlay.ts';
import { clientToLogical, computeLetterboxRect, type LetterboxRect } from './ui/viewport.ts';
import {
  detectPhoneDevice,
  isLowMemoryDevice,
  readEffectiveViewportSize,
  shouldShowRotatePrompt,
  tryLockLandscapeOrientation,
} from './ui/mobileRuntime.ts';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiSnowCanvas = document.getElementById('ui-snow-canvas') as HTMLCanvasElement | null;
const videoEl = document.getElementById('webcam-video') as HTMLVideoElement;
const uiLayer = document.getElementById('ui-layer') as HTMLElement;

const renderer = new Renderer(canvas);
const uiSnowOverlay = new UiSnowOverlay(uiSnowCanvas);
const soundEngine = new SoundEngine();
const simulation = new GameSimulation(soundEngine);
const segmentationTracker = new SegmentationTracker(videoEl);
const faceTracker = new FaceTracker(videoEl);
const fpsCounter = new FpsCounter();
const editor = new LevelEditorController(BUILTIN_LEVELS[0]);
const twoPlayer = new TwoPlayerController();
const calibrator = new PinchCalibrator();
const micInput = new MicrophoneVolumeInput();
const noiseCalibrator = new RoomNoiseCalibrator();
const shoutDetector = new ShoutDetector();
const openPalmTracker = new OpenPalmPauseTracker();
const hoverTracker = new HoverSelectTracker();
const qualityGovernor = new AdaptiveQualityGovernor();

const reducedMotionQuery =
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
if (reducedMotionQuery) {
  simulation.setReducedMotion(reducedMotionQuery.matches);
  reducedMotionQuery.addEventListener?.('change', (ev) => {
    simulation.setReducedMotion(ev.matches);
  });
}

const params = new URLSearchParams(window.location.search);
const isPhone = detectPhoneDevice({
  queryForcePhone: params.get('phone') === '1',
});
let lowMemoryMode = isLowMemoryDevice() || params.get('lowmem') === '1';
if (lowMemoryMode) {
  qualityGovernor.setLowMemoryCap('medium');
}
let rotatePromptDismissed = false;

function handleAudioFirstTap(): void {
  soundEngine.unlock();
  if (isPhone && ui.getScreen() === 'playing') {
    tryLockLandscapeOrientation();
  }
}

window.addEventListener('touchstart', handleAudioFirstTap, { passive: true });
window.addEventListener('touchend', handleAudioFirstTap, { passive: true });
window.addEventListener('pointerdown', handleAudioFirstTap, { passive: true });
window.addEventListener('click', handleAudioFirstTap, { passive: true });
window.addEventListener('keydown', () => soundEngine.unlock(), { passive: true });

let progress: ProgressMap = loadProgress();
let storyProgress: ProgressMap = loadStoryProgress();
let customLevels: LevelDefinition[] = loadCustomLevels();
let settings: UserSettings = loadSettings();
const storyDirector = new StoryDialogueDirector();
const freezeFrame = new FreezeFrameController();
simulation.setFeatureFlags(settings.featureFlags);
soundEngine.setVolumes({
  musicVolume: settings.musicVolume,
  voiceVolume: settings.voiceVolume,
  effectsVolume: settings.effectsVolume,
});
if (settings.shoutNoiseFloor !== undefined && settings.shoutThreshold !== undefined) {
  shoutDetector.setThresholds(settings.shoutNoiseFloor, settings.shoutThreshold);
}
soundEngine.setOnSoundPlayed((durationMs) => {
  shoutDetector.notifyGameSound(durationMs, performance.now());
});
let currentLevel: LevelDefinition = BUILTIN_LEVELS[0]!;
let currentShouldersIdx = 0;
let syntheticSilhouetteCenterX = 680;
const syntheticMaskBuffer = new Float32Array(
  CONFIG.segmentation.gridCols * CONFIG.segmentation.gridRows,
);
let recordedWinForTick = -1;

let tutorial: TutorialProgress = {
  active: false,
  pinched: false,
  pulled: false,
  released: false,
};

let lastShotReplay: LastShotReplay | null = null;
let highlightCandidate: HighlightCandidate | null = null;
let highlightOfferUntilMs = 0;
let recordingSnapshot: LevelDefinition | null = null;
let recordingSeed = 1;
let recordingFrames: InputFrame[] = [];
let recordingStartMs = 0;
let savingClip = false;
let clipNotice: string | null = null;
let clipNoticeUntilMs = 0;
let shoutDetonations = 0;
const reactionSampler = new WebcamReactionSampler();

let lastTurnScore = 0;
let lastShotsCompleted = 0;
let activeChallenge: { payload: ChallengePayload; replay: ChallengeReplayResult } | null = null;
let challengeError: string | null = null;
let challengeShareUrl: string | null = null;
let buildShareUrl: string | null = null;

let currentRect: LetterboxRect = computeLetterboxRect(
  readEffectiveViewportSize().width,
  readEffectiveViewportSize().height,
);

function applyLetterboxLayout(): void {
  const vp = readEffectiveViewportSize();
  currentRect = computeLetterboxRect(
    vp.width,
    vp.height,
    CONFIG.display.logicalWidth,
    CONFIG.display.logicalHeight,
  );
  canvas.style.left = `${currentRect.left}px`;
  canvas.style.top = `${currentRect.top}px`;
  canvas.style.width = `${currentRect.width}px`;
  canvas.style.height = `${currentRect.height}px`;
  if (uiSnowCanvas) {
    uiSnowCanvas.style.left = `${currentRect.left}px`;
    uiSnowCanvas.style.top = `${currentRect.top}px`;
    uiSnowCanvas.style.width = `${currentRect.width}px`;
    uiSnowCanvas.style.height = `${currentRect.height}px`;
  }
}

applyLetterboxLayout();
window.addEventListener('resize', applyLetterboxLayout);
window.addEventListener('orientationchange', applyLetterboxLayout);
window.visualViewport?.addEventListener('resize', applyLetterboxLayout);

const toLogical = (clientX: number, clientY: number) =>
  clientToLogical(clientX, clientY, currentRect, CONFIG.display.logicalWidth, CONFIG.display.logicalHeight);

const pointerInput = new PointerInput(canvas, toLogical);
let handInput: HandInput | null = null;
let handStatus: HandStatus = 'idle';
let handErrorDetail: string | null = null;
let activeInput: InputSource = pointerInput;

function switchToMouse(): void {
  if (handInput) {
    handInput.dispose();
    handInput = null;
  }
  handStatus = 'idle';
  handErrorDetail = null;
  activeInput = pointerInput;
}

function switchToHand(): void {
  if (handInput) {
    handInput.dispose();
  }
  handStatus = 'loading';
  handErrorDetail = null;
  const nextHand = new HandInput(
    videoEl,
    (status, detail) => {
      handStatus = status;
      handErrorDetail = detail;
    },
    { isPhone },
  );
  if (settings.pinchOnThreshold !== undefined && settings.pinchOffThreshold !== undefined) {
    nextHand.setPinchThresholds(settings.pinchOnThreshold, settings.pinchOffThreshold);
  }
  nextHand.setSensitivity(settings.sensitivity);
  handInput = nextHand;
  activeInput = nextHand;
  void nextHand.start();
}

function resetShotCapture(): void {
  recordingSnapshot = null;
  recordingFrames = [];
  highlightCandidate = null;
  highlightOfferUntilMs = 0;
  reactionSampler.clear();
  lastTurnScore = 0;
  lastShotsCompleted = 0;
}

function syncSegmentationPipeline(): void {
  const mode = simulation.getRenderState().mode;
  if (mode === 'shoulders' && settings.featureFlags.selfieSegmentation) {
    void segmentationTracker.start();
  } else {
    segmentationTracker.stop();
  }
  if (mode === 'boss' && settings.featureFlags.bossFight) {
    void faceTracker.start();
  } else {
    faceTracker.stop();
  }
}

function syncMicPipeline(): void {
  if (settings.featureFlags.shoutDetonate || ui.isNoiseCalibrationOpen()) {
    void micInput.start();
  } else {
    micInput.stop();
    shoutDetector.reset();
    noiseCalibrator.reset();
  }
}

function loadPlayableLevel(level: LevelDefinition, options?: { keepChallenge?: boolean }): void {
  currentLevel = level;
  recordedWinForTick = -1;
  challengeShareUrl = null;
  if (!options?.keepChallenge) {
    activeChallenge = null;
  }
  resetShotCapture();
  if (activeChallenge) {
    simulation.loadLevel(activeChallenge.replay.orientedLevel, {
      seed: activeChallenge.payload.seed,
    });
    simulation.setGhostPlayback(
      activeChallenge.payload.score,
      activeChallenge.replay.ghostShots,
    );
  } else {
    const oriented = mirrorLevelForHandedness(level, settings.handedness, settings.slingshotHeight);
    simulation.loadLevel(oriented);
  }
  syncSegmentationPipeline();
  if (twoPlayer.isEnabled()) {
    twoPlayer.resetMatch();
  }
}

function loadChallengeFromHash(rawHash: string): boolean {
  const fortress = parseBuildLevelHash(rawHash);
  if (fortress) {
    if (!fortress.ok) {
      activeChallenge = null;
      challengeShareUrl = null;
      challengeError = fortress.message;
      return false;
    }
    challengeError = null;
    challengeShareUrl = null;
    buildShareUrl = null;
    activeChallenge = null;
    twoPlayer.setEnabled(false);
    tutorial.active = false;
    simulation.setPaused(false);
    loadPlayableLevel(fortress.level);
    clipNotice = `Attacking friend's fortress: ${fortress.level.name}`;
    clipNoticeUntilMs = performance.now() + 6000;
    return true;
  }

  const parsed = parseChallengeHash(rawHash);
  if (!parsed) {
    return false;
  }
  if (!parsed.ok) {
    activeChallenge = null;
    challengeShareUrl = null;
    challengeError = parsed.message;
    return false;
  }

  const replay = replayChallengeRun(parsed.payload);
  if (!replay) {
    activeChallenge = null;
    challengeShareUrl = null;
    challengeError = 'Unable to replay challenge level.';
    return false;
  }

  challengeError = null;
  challengeShareUrl = null;
  activeChallenge = { payload: parsed.payload, replay };
  twoPlayer.setEnabled(false);
  tutorial.active = false;
  simulation.setPaused(false);
  loadPlayableLevel(replay.level, { keepChallenge: true });
  return true;
}

function loadShouldersPlayable(levelIdx: number): void {
  currentShouldersIdx = Math.max(0, Math.min(SHOULDERS_LEVELS.length - 1, levelIdx));
  recordedWinForTick = -1;
  resetShotCapture();
  const anchorX =
    settings.handedness === 'left'
      ? CONFIG.display.logicalWidth - CONFIG.slingshot.anchorX
      : CONFIG.slingshot.anchorX;
  const anchorY = CONFIG.slingshot.heightPresets[settings.slingshotHeight];
  syntheticSilhouetteCenterX = settings.handedness === 'left' ? 920 : 680;
  simulation.loadShouldersLevel(SHOULDERS_LEVELS[currentShouldersIdx]!, { x: anchorX, y: anchorY });
  syncSegmentationPipeline();
}

function loadBossPlayable(): void {
  recordedWinForTick = -1;
  resetShotCapture();
  const anchorX =
    settings.handedness === 'right'
      ? CONFIG.display.logicalWidth - CONFIG.slingshot.anchorX
      : CONFIG.slingshot.anchorX;
  const anchorY = CONFIG.slingshot.heightPresets[settings.slingshotHeight];
  simulation.loadBossLevel({ anchorX, anchorY });
  syncSegmentationPipeline();
}

const startDirectlyInPlay =
  params.get('mode') === 'sandbox' ||
  params.get('input') === 'replay' ||
  params.get('screen') === 'playing';

const ui = new AppUi(
  uiLayer,
  {
    onPlay() {
      if (isPhone) {
        tryLockLandscapeOrientation();
      }
      tutorial.active = false;
      simulation.setPaused(false);
      // Load the first unlocked uncompleted level (or Level 1 if all completed)
      let targetIdx = 0;
      for (let i = 0; i < BUILTIN_LEVELS.length; i++) {
        if (isLevelUnlocked(i, BUILTIN_LEVELS, progress) && !progress[BUILTIN_LEVELS[i]!.id]?.completed) {
          targetIdx = i;
          break;
        }
      }
      loadPlayableLevel(BUILTIN_LEVELS[targetIdx]!);
    },
    onSelectLevel(level) {
      tutorial.active = false;
      simulation.setPaused(false);
      loadPlayableLevel(level);
    },
    onRestart() {
      simulation.setPaused(false);
      const mode = simulation.getRenderState().mode;
      if (mode === 'sandbox') {
        simulation.loadSandbox();
        syncSegmentationPipeline();
      } else if (mode === 'shoulders') {
        loadShouldersPlayable(currentShouldersIdx);
      } else if (mode === 'boss') {
        loadBossPlayable();
      } else if (mode === 'build') {
        buildShareUrl = null;
        simulation.loadBuildMode();
        syncSegmentationPipeline();
      } else if (activeChallenge) {
        loadPlayableLevel(activeChallenge.replay.level, { keepChallenge: true });
      } else {
        loadPlayableLevel(currentLevel);
      }
    },
    onNextLevel() {
      if (simulation.getRenderState().mode === 'shoulders') {
        if (currentShouldersIdx + 1 < SHOULDERS_LEVELS.length) {
          simulation.setPaused(false);
          loadShouldersPlayable(currentShouldersIdx + 1);
        }
        return;
      }
      const storyChapter = findStoryChapterForLevel(currentLevel.id);
      if (storyChapter) {
        const sIdx = storyChapter.levels.findIndex((l) => l.id === currentLevel.id);
        if (sIdx >= 0 && sIdx + 1 < storyChapter.levels.length) {
          tutorial.active = false;
          simulation.setPaused(false);
          loadPlayableLevel(storyChapter.levels[sIdx + 1]!);
        }
        return;
      }
      const idx = BUILTIN_LEVELS.findIndex((l) => l.id === currentLevel.id);
      if (idx >= 0 && idx + 1 < BUILTIN_LEVELS.length) {
        tutorial.active = false;
        simulation.setPaused(false);
        loadPlayableLevel(BUILTIN_LEVELS[idx + 1]!);
      }
    },
    onOpenSandbox() {
      tutorial.active = false;
      simulation.setPaused(false);
      simulation.loadSandbox();
      syncSegmentationPipeline();
    },
    onStartTutorial() {
      tutorial = { active: true, pinched: false, pulled: false, released: false };
      simulation.setPaused(false);
      loadPlayableLevel(BUILTIN_LEVELS[0]!);
    },
    onStartDaily() {
      tutorial.active = false;
      simulation.setPaused(false);
      loadPlayableLevel(generateDailyChallengeLevel());
    },
    onStartShoulders(levelIndex = 0) {
      tutorial.active = false;
      simulation.setPaused(false);
      loadShouldersPlayable(levelIndex);
    },
    onStartBoss() {
      tutorial.active = false;
      simulation.setPaused(false);
      loadBossPlayable();
    },
    onToggleTwoPlayer() {
      twoPlayer.setEnabled(!twoPlayer.isEnabled());
      if (ui.getScreen() === 'playing') {
        loadPlayableLevel(currentLevel);
      }
    },
    onToggleHandedness() {
      settings = {
        ...settings,
        handedness: settings.handedness === 'right' ? 'left' : 'right',
      };
      saveSettings(settings);
      loadPlayableLevel(currentLevel);
    },
    onToggleStoryLanguage() {
      settings = {
        ...settings,
        storyLanguage: settings.storyLanguage === 'english' ? 'hinglish' : 'english',
      };
      saveSettings(settings);
    },
    onChangeMusicVolume(musicVolume: number) {
      settings = { ...settings, musicVolume };
      soundEngine.setVolumes({ musicVolume });
      saveSettings(settings);
    },
    onChangeVoiceVolume(voiceVolume: number) {
      settings = { ...settings, voiceVolume };
      soundEngine.setVolumes({ voiceVolume });
      saveSettings(settings);
    },
    onChangeEffectsVolume(effectsVolume: number) {
      settings = { ...settings, effectsVolume };
      soundEngine.setVolumes({ effectsVolume });
      saveSettings(settings);
    },
    onToggleSubtitles() {
      settings = { ...settings, subtitlesEnabled: !settings.subtitlesEnabled };
      ui.setSubtitlesEnabled(settings.subtitlesEnabled);
      saveSettings(settings);
    },
    onCycleSlingshotHeight() {
      const order: SlingshotHeight[] = ['low', 'middle', 'high'];
      const idx = order.indexOf(settings.slingshotHeight);
      const next = order[(idx + 1) % order.length]!;
      settings = { ...settings, slingshotHeight: next };
      saveSettings(settings);
      loadPlayableLevel(currentLevel);
    },
    onChangeSensitivity(sensitivity) {
      settings = { ...settings, sensitivity };
      saveSettings(settings);
      handInput?.setSensitivity(sensitivity);
    },
    onTogglePause() {
      const nextPaused = !simulation.isPaused();
      simulation.setPaused(nextPaused);
      ui.setScreen(nextPaused ? 'pause' : 'playing');
    },
    onResumeGame() {
      simulation.setPaused(false);
    },
    onGoMainMenu() {
      simulation.setPaused(false);
      tutorial.active = false;
      loadPlayableLevel(BUILTIN_LEVELS[0]!);
    },
    onOpenCalibration() {
      calibrator.reset();
      simulation.setPaused(true);
    },
    onCloseCalibration() {
      simulation.setPaused(false);
    },
    onResetCalibration() {
      calibrator.reset();
    },
    onApplyCalibration(result) {
      settings = {
        ...settings,
        pinchOnThreshold: result.onThreshold,
        pinchOffThreshold: result.offThreshold,
      };
      saveSettings(settings);
      handInput?.setPinchThresholds(result.onThreshold, result.offThreshold);
      simulation.setPaused(false);
    },
    onOpenNoiseCalibration() {
      noiseCalibrator.reset();
      simulation.setPaused(true);
      syncMicPipeline();
    },
    onStartNoiseCalibration() {
      noiseCalibrator.start(performance.now());
    },
    onApplyNoiseCalibration(result) {
      settings = {
        ...settings,
        shoutNoiseFloor: result.noiseFloor,
        shoutThreshold: result.threshold,
      };
      saveSettings(settings);
      shoutDetector.setThresholds(result.noiseFloor, result.threshold);
      simulation.setPaused(false);
      syncMicPipeline();
    },
    onCloseNoiseCalibration() {
      noiseCalibrator.reset();
      simulation.setPaused(false);
      syncMicPipeline();
    },
    onSaveLastShot() {
      if (!lastShotReplay || savingClip) return;
      savingClip = true;
      clipNotice = 'Recording last shot clip on your device...';
      clipNoticeUntilMs = performance.now() + 8000;
      void saveLastShotClip(lastShotReplay).then((res) => {
        savingClip = false;
        clipNotice = res.message;
        clipNoticeUntilMs = performance.now() + 6000;
      });
    },
    onSaveHighlight() {
      if (!highlightCandidate || savingClip || !settings.featureFlags.highlights) return;
      savingClip = true;
      clipNotice = 'Rendering 1080x1920 slow-mo highlight on your device...';
      clipNoticeUntilMs = performance.now() + 12000;
      void saveHighlightClip(highlightCandidate).then((res) => {
        savingClip = false;
        clipNotice = res.message;
        clipNoticeUntilMs = performance.now() + 7000;
      });
    },
    onCreateChallengeLink() {
      const run = simulation.getChallengeRunData();
      if (!run.levelId || !resolveChallengeLevel(run.levelId)) {
        return;
      }
      const handedness = activeChallenge ? activeChallenge.payload.handedness : settings.handedness;
      const slingshotHeight = activeChallenge
        ? activeChallenge.payload.slingshotHeight
        : settings.slingshotHeight;
      const hash = encodeChallengeHash({
        levelId: run.levelId,
        seed: run.seed,
        score: run.score,
        handedness,
        slingshotHeight,
        shots: run.shots,
      });
      const base = `${window.location.origin}${window.location.pathname}${window.location.search}`;
      challengeShareUrl = `${base}${hash}`;
      navigator.clipboard?.writeText(challengeShareUrl).catch(() => {});
      clipNotice = 'Challenge link created — ready to share!';
      clipNoticeUntilMs = performance.now() + 5000;
    },
    onDismissChallengeError() {
      challengeError = null;
      if (
        window.location.hash.includes(CONFIG.challenge.hashPrefix) ||
        window.location.hash.includes(CONFIG.challenge.buildHashPrefix)
      ) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
    },
    onOpenBuildMode() {
      tutorial.active = false;
      activeChallenge = null;
      buildShareUrl = null;
      simulation.setPaused(false);
      simulation.loadBuildMode();
      syncSegmentationPipeline();
    },
    onSpawnBuildPiece(kind: BuildPieceKind) {
      const res = simulation.spawnBuildPiece(kind);
      if (!res.ok && res.reason) {
        clipNotice = res.reason;
        clipNoticeUntilMs = performance.now() + 3000;
      }
    },
    onRemoveLastBuildPiece() {
      simulation.removeLastBuildPiece();
    },
    onShareBuildLink() {
      const exported = simulation.exportBuiltLevel('Friend Fortress');
      if (!exported.valid || !exported.level) {
        clipNotice = exported.errors[0] ?? 'Structure is invalid.';
        clipNoticeUntilMs = performance.now() + 4000;
        return;
      }
      const encoded = encodeBuildLevelHash(exported.level);
      if (!encoded.ok) {
        clipNotice = encoded.errors[0] ?? 'Could not encode fortress.';
        clipNoticeUntilMs = performance.now() + 4000;
        return;
      }
      const base = `${window.location.origin}${window.location.pathname}${window.location.search}`;
      buildShareUrl = `${base}${encoded.hash}`;
      navigator.clipboard?.writeText(buildShareUrl).catch(() => {});
    },
    onDismissBuildShare() {
      buildShareUrl = null;
    },
    onUseMouse() {
      switchToMouse();
    },
    onUseHand() {
      switchToHand();
    },
    onConfirmPhoneHand() {
      tryLockLandscapeOrientation();
      switchToHand();
    },
    onDismissRotatePrompt() {
      rotatePromptDismissed = true;
      tryLockLandscapeOrientation();
    },
    onToggleDebug() {
      fpsCounter.toggle();
    },
    onToggleMute() {
      soundEngine.toggleMute();
    },
    onToggleFeature(flag: FeatureFlagKey) {
      const nextValue = !settings.featureFlags[flag];
      const featureFlags = { ...settings.featureFlags, [flag]: nextValue };
      settings = {
        ...settings,
        featureFlags,
        snowEnabled: featureFlags.winterSnow,
      };
      saveSettings(settings);
      simulation.setFeatureFlags(featureFlags);
      if (flag === 'winterSnow' && featureFlags.winterSnow) {
        soundEngine.onWinterBell(1.08);
      }
      if (flag === 'selfieSegmentation' || flag === 'bossFight') {
        syncSegmentationPipeline();
      }
      if (flag === 'highlights' && !featureFlags.highlights) {
        reactionSampler.clear();
        highlightCandidate = null;
        highlightOfferUntilMs = 0;
      }
      if (flag === 'shoutDetonate') {
        syncMicPipeline();
      }
    },
    onOpenEditor() {
      tutorial.active = false;
      simulation.setPaused(false);
      simulation.loadLevel(editor.getDraft());
      syncSegmentationPipeline();
    },
    onCloseEditor() {
      loadPlayableLevel(currentLevel);
    },
    onEditorChanged() {
      const check = editor.validateDraft();
      if (check.valid && check.level) {
        simulation.loadLevel(check.level);
      }
    },
    onTestEditorLevel(level) {
      simulation.setPaused(false);
      loadPlayableLevel(level);
    },
    onSaveCustomLevel(level) {
      const existingIdx = customLevels.findIndex((l) => l.id === level.id);
      if (existingIdx >= 0) {
        customLevels[existingIdx] = level;
      } else {
        customLevels = [...customLevels, level];
      }
      saveCustomLevels(customLevels);
    },
  },
  startDirectlyInPlay ? 'playing' : 'main-menu',
);

// Canvas pointer listeners for Level Editor placement/drag
canvas.addEventListener('pointerdown', (ev) => {
  if (!ui.isEditorOpen()) return;
  const pos = toLogical(ev.clientX, ev.clientY);
  editor.onPointerDown(pos.x, pos.y);
});
canvas.addEventListener('pointermove', (ev) => {
  if (!ui.isEditorOpen()) return;
  const pos = toLogical(ev.clientX, ev.clientY);
  editor.onPointerMove(pos.x, pos.y);
});
window.addEventListener('pointerup', () => {
  if (!ui.isEditorOpen()) return;
  editor.onPointerUp();
  const check = editor.validateDraft();
  if (check.valid && check.level) {
    simulation.loadLevel(check.level);
  }
});

// Toggle FPS / Debug overlay with D key, Delete in editor, Escape to pause
window.addEventListener('keydown', (ev) => {
  const target = ev.target as HTMLElement | null;
  const isTyping =
    target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (isTyping) return;

  if (ev.code === CONFIG.display.fpsToggleKey) {
    fpsCounter.toggle();
    return;
  }

  if (ev.code === 'Escape' && !ui.isEditorOpen() && !ui.isCalibrationOpen()) {
    const scr = ui.getScreen();
    if (scr === 'playing') {
      simulation.setPaused(true);
      ui.setScreen('pause');
    } else if (scr === 'pause') {
      simulation.setPaused(false);
      ui.setScreen('playing');
    } else if (scr === 'levels' || scr === 'modes' || scr === 'create' || scr === 'settings') {
      ui.setScreen('main-menu');
    }
    return;
  }

  if (simulation.getRenderState().mode === 'shoulders') {
    if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') {
      syntheticSilhouetteCenterX = Math.max(260, syntheticSilhouetteCenterX - 36);
      return;
    }
    if (ev.code === 'ArrowRight') {
      syntheticSilhouetteCenterX = Math.min(960, syntheticSilhouetteCenterX + 36);
      return;
    }
  }

  if (simulation.getRenderState().mode === 'build') {
    if (ev.code === 'KeyQ') {
      simulation.rotateHeldBuildPiece(-Math.PI / 12);
      return;
    }
    if (ev.code === 'KeyE') {
      simulation.rotateHeldBuildPiece(Math.PI / 12);
      return;
    }
  }

  if (ui.isEditorOpen() && (ev.code === 'Delete' || ev.code === 'Backspace')) {
    if (editor.deleteSelected()) {
      const check = editor.validateDraft();
      if (check.valid && check.level) {
        simulation.loadLevel(check.level);
      }
    }
  }
});

// Initial mode from query params
const forceHoverSelect = params.get('hover') === '1';
let pointerHoverPos: { x: number; y: number } | null = null;
if (forceHoverSelect) {
  window.addEventListener('pointermove', (ev) => {
    pointerHoverPos = toLogical(ev.clientX, ev.clientY);
  });
}
const forcedInput = params.get('input');
if (params.get('mode') === 'sandbox') {
  simulation.loadSandbox();
  switchToMouse();
} else if (forcedInput === 'mouse' || forcedInput === 'touch') {
  loadPlayableLevel(BUILTIN_LEVELS[0]!);
  switchToMouse();
} else if (forcedInput === 'replay') {
  loadPlayableLevel(BUILTIN_LEVELS[0]!);
  activeInput = new ReplayInput([], true);
} else if (forcedInput === 'hand') {
  loadPlayableLevel(BUILTIN_LEVELS[0]!);
  switchToHand();
} else if (isPhone) {
  // Touch is the default on phones; hand tracking is opt-in via the Prop Your Phone Up guide.
  loadPlayableLevel(BUILTIN_LEVELS[0]!);
  switchToMouse();
} else {
  loadPlayableLevel(BUILTIN_LEVELS[0]!);
  switchToHand();
}

function releaseHeavyTransientBuffers(): void {
  reactionSampler.clear();
  highlightCandidate = null;
  highlightOfferUntilMs = 0;
  recordingFrames = [];
}

function handleAppBackgrounded(): void {
  simulation.cancelAimDrag();
  if (ui.getScreen() === 'playing' && !simulation.isPaused()) {
    simulation.setPaused(true);
    ui.setScreen('pause');
  }
  handInput?.setAppHidden(true);
  segmentationTracker.setAppHidden(true);
  faceTracker.setAppHidden(true);
  qualityGovernor.notifyBackgroundTransition();
  releaseHeavyTransientBuffers();
}

function handleAppForegrounded(): void {
  applyLetterboxLayout();
  lastFrameMs = performance.now();
  qualityGovernor.notifyBackgroundTransition();
  handInput?.setAppHidden(false);
  segmentationTracker.setAppHidden(false);
  faceTracker.setAppHidden(false);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    handleAppBackgrounded();
  } else {
    handleAppForegrounded();
  }
});
window.addEventListener('pagehide', handleAppBackgrounded);
window.addEventListener('pageshow', handleAppForegrounded);
window.addEventListener('blur', () => {
  if (ui.getScreen() === 'playing' && !simulation.isPaused()) {
    handleAppBackgrounded();
  }
});
window.addEventListener('lowmemory' as keyof WindowEventMap, () => {
  lowMemoryMode = true;
  qualityGovernor.forceLowMemoryDrop();
  releaseHeavyTransientBuffers();
  if (activeInput.kind !== 'hand') {
    segmentationTracker.stop();
    faceTracker.stop();
  }
});

if (loadChallengeFromHash(window.location.hash)) {
  ui.setScreen('playing');
}
window.addEventListener('hashchange', () => {
  if (loadChallengeFromHash(window.location.hash)) {
    ui.setScreen('playing');
  }
});

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function findMagneticHoverTarget(
  logicalX: number,
  logicalY: number,
): { target: HTMLButtonElement | null; snappedX: number; snappedY: number } {
  const buttons = Array.from(
    uiLayer.querySelectorAll<HTMLButtonElement>(
      'button.ps-btn, button.ps-lightbeam-btn, button.ps-dock-item, button.ps-level-card',
    ),
  );

  if (typeof document === 'undefined' || currentRect.width <= 0 || currentRect.height <= 0) {
    for (const b of buttons) b.classList.remove('ps-hover-active');
    return { target: null, snappedX: logicalX, snappedY: logicalY };
  }

  const clientX = currentRect.left + (logicalX / CONFIG.display.logicalWidth) * currentRect.width;
  const clientY = currentRect.top + (logicalY / CONFIG.display.logicalHeight) * currentRect.height;

  const visibleButtons: HTMLButtonElement[] = [];
  const rects: HoverRectLike[] = [];
  for (const btn of buttons) {
    const r = btn.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || btn.offsetParent === null) {
      btn.classList.remove('ps-hover-active');
      continue;
    }
    visibleButtons.push(btn);
    rects.push({
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      disabled: btn.disabled,
    });
  }

  const match = findMagneticHoverCandidate(
    clientX,
    clientY,
    rects,
    CONFIG.hand.hoverMagnetMarginPx,
    CONFIG.hand.hoverMagnetStrength,
  );

  if (!match) {
    for (const b of buttons) b.classList.remove('ps-hover-active');
    return { target: null, snappedX: logicalX, snappedY: logicalY };
  }

  const matchedBtn = visibleButtons[match.index]!;
  for (const b of buttons) {
    b.classList.toggle('ps-hover-active', b === matchedBtn);
  }
  const snappedLogical = toLogical(match.snappedX, match.snappedY);
  return {
    target: matchedBtn,
    snappedX: snappedLogical.x,
    snappedY: snappedLogical.y,
  };
}

// Expose read-only inspection hook for Playwright E2E assertions without mutating state
declare global {
  interface Window {
    __PINCH_SIEGE_DEBUG__?: () => {
      fpsVisible: boolean;
      fps: number;
      rect: LetterboxRect;
      state: ReturnType<GameSimulation['getRenderState']>;
      inputKind: InputSource['kind'];
      handStatus: HandStatus;
      handedness: UserSettings['handedness'];
      twoPlayer: ReturnType<TwoPlayerController['getState']>;
      tutorial: TutorialProgress;
      hasLastShot: boolean;
      hasHighlight: boolean;
      highlightBufferSize: number;
      micStatus: MicStatus;
      shoutThreshold: number;
      noiseFloor: number;
      shoutDetonations: number;
      qualityTier: QualityTier;
      qualitySnowScale: number;
      qualityParticleScale: number;
      qualityHandTargetFps: number;
      qualitySegTargetFps: number;
      isPhone: boolean;
      showRotatePrompt: boolean;
      lowMemoryMode: boolean;
      audioReady: boolean;
      audioState: string;
      volumes: { musicVolume: number; voiceVolume: number; effectsVolume: number };
      subtitlesEnabled: boolean;
      freezeFrameActive: boolean;
      activeMotionWidgets: number;
      frameTimes: {
        avgMs: number;
        p95Ms: number;
        workAvgMs: number;
        workP95Ms: number;
        handDetectionMs: number;
        handDetectionAvgMs: number;
        segmentationMs: number;
        segmentationAvgMs: number;
        faceDetectionMs: number;
        faceDetectionAvgMs: number;
        physicsMs: number;
        physicsAvgMs: number;
        renderMs: number;
        renderAvgMs: number;
        trackingMs: number;
        sampleCount: number;
      };
      segmentationMetrics: SegmentationMetrics;
      faceMetrics: FaceMetrics;
    };
    __PINCH_SIEGE_SET_REPLAY__?: (frames: InputFrame[]) => void;
  }
}

window.__PINCH_SIEGE_SET_REPLAY__ = (frames: InputFrame[]) => {
  hoverTracker.reset();
  activeInput = new ReplayInput(frames, true);
};

uiLayer.addEventListener(
  'click',
  (ev) => {
    if (!settings.featureFlags.winterSnow) return;
    const btn = (ev.target as HTMLElement | null)?.closest(
      'button.ps-btn, button.ps-lightbeam-btn, button.ps-dock-item, button.ps-level-card',
    );
    if (!btn) return;
    const pt = uiSnowOverlay.puffElement(btn, currentRect);
    if (pt) {
      simulation.spawnSnowPuff(pt.x, pt.y, CONFIG.winter.puffCountButton);
      soundEngine.onSnowCrunch(0.5);
    }
  },
  true,
);

let lastFrameMs = performance.now();
let prevCursorX = 0;
let prevCursorY = 0;
let hasPrevCursor = false;

const FRAME_SAMPLE_CAP = 120;
const frameIntervalSamples: number[] = [];
const frameWorkSamples: number[] = [];
const handDetectionSamples: number[] = [];
const segmentationSamples: number[] = [];
const faceDetectionSamples: number[] = [];
const physicsSamples: number[] = [];
const renderSamples: number[] = [];
let latestFrameTimes = {
  avgMs: 16.67,
  p95Ms: 16.67,
  workAvgMs: 0,
  workP95Ms: 0,
  handDetectionMs: 0,
  handDetectionAvgMs: 0,
  segmentationMs: 0,
  segmentationAvgMs: 0,
  faceDetectionMs: 0,
  faceDetectionAvgMs: 0,
  physicsMs: 0,
  physicsAvgMs: 0,
  renderMs: 0,
  renderAvgMs: 0,
  trackingMs: 0,
  sampleCount: 0,
};

function pushFrameSample(arr: number[], value: number): void {
  arr.push(value);
  if (arr.length > FRAME_SAMPLE_CAP) {
    arr.shift();
  }
}

function summarizeSamples(arr: readonly number[]): { avg: number; p95: number } {
  if (arr.length === 0) return { avg: 0, p95: 0 };
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i]!;
  const sorted = [...arr].sort((a, b) => a - b);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return { avg: sum / arr.length, p95: sorted[p95Idx]! };
}

function frame(nowMs: number): void {
  const workStartMs = performance.now();
  const dtSeconds = Math.max(0, (nowMs - lastFrameMs) / 1000);
  if (lastFrameMs > 0 && dtSeconds > 0 && dtSeconds < 0.25) {
    pushFrameSample(frameIntervalSamples, dtSeconds * 1000);
  }
  lastFrameMs = nowMs;

  if (clipNotice && !savingClip && nowMs > clipNoticeUntilMs) {
    clipNotice = null;
  }

  const fps = fpsCounter.recordFrame(nowMs);
  const trackStartMs = performance.now();
  const rawInputFrame: InputFrame = ui.isEditorOpen()
    ? { x: 0, y: 0, pinching: false, confidence: 0, t: nowMs }
    : activeInput.poll(nowMs);

  const handMetrics = handInput ? handInput.getMetrics(nowMs) : null;
  const trackingMs = performance.now() - trackStartMs;
  const handDetectionMs =
    (handInput && handMetrics && handMetrics.runningMode !== 'none' ? handMetrics.inferenceMs : 0) +
    trackingMs;

  // Calibration sampling
  if (ui.isCalibrationOpen() && handMetrics && Number.isFinite(handMetrics.pinchRatio)) {
    calibrator.update(handMetrics.pinchRatio);
  }

  // Room-noise calibration & optional WebAudio Shout Bomb detonation (bomb-only)
  const micStatus = micInput.getStatus();
  if (micStatus === 'ready') {
    const liveRms = micInput.sampleRms();
    if (ui.isNoiseCalibrationOpen()) {
      noiseCalibrator.update(liveRms, nowMs);
    } else if (
      settings.featureFlags.shoutDetonate &&
      !ui.isEditorOpen() &&
      !ui.isMenuBlockingPlay() &&
      !simulation.isPaused() &&
      simulation.getRenderState().shotPhase === 'flying'
    ) {
      const shoutRes = shoutDetector.update(liveRms, nowMs);
      if (shoutRes.triggered) {
        if (simulation.triggerBombAbility()) {
          shoutDetonations += 1;
        }
      }
    }
  }

  // Open palm 1.5s pause gesture (active only in hand mode when not in editor/calibration)
  let openPalmProgress = 0;
  if (
    activeInput.kind === 'hand' &&
    handMetrics?.status === 'ready' &&
    !ui.isEditorOpen() &&
    !ui.isCalibrationOpen()
  ) {
    const palmRes = openPalmTracker.update(handMetrics.openPalm, nowMs);
    openPalmProgress = palmRes.progress;
    if (palmRes.triggered && (ui.getScreen() === 'playing' || ui.getScreen() === 'pause')) {
      const nextPaused = !simulation.isPaused();
      simulation.setPaused(nextPaused);
      ui.setScreen(nextPaused ? 'pause' : 'playing');
    }
  } else {
    openPalmTracker.reset();
  }

  // Hover-to-click menu buttons (1.0 s dwell + slight magnetic pull) in hand/replay mode (or ?hover=1)
  let hoverProgress = 0;
  let displayCursorFrame: InputFrame = rawInputFrame;
  const hoverEnabled =
    activeInput.kind === 'hand' || activeInput.kind === 'replay' || forceHoverSelect;
  const hoverCoord =
    activeInput.kind === 'hand' || activeInput.kind === 'replay'
      ? rawInputFrame
      : pointerHoverPos
        ? { x: pointerHoverPos.x, y: pointerHoverPos.y, confidence: 1, pinching: rawInputFrame.pinching }
        : rawInputFrame;

  if (hoverEnabled && hoverCoord.confidence > 0 && !hoverCoord.pinching && !ui.isEditorOpen()) {
    const mag = findMagneticHoverTarget(hoverCoord.x, hoverCoord.y);
    const hoverRes = hoverTracker.update(mag.target, nowMs);
    hoverProgress = hoverRes.progress;
    displayCursorFrame = { ...rawInputFrame, x: mag.snappedX, y: mag.snappedY };
  } else {
    hoverTracker.reset();
    for (const b of uiLayer.querySelectorAll('.ps-hover-active')) {
      b.classList.remove('ps-hover-active');
    }
  }

  const physStartMs = performance.now();
  // Capture lightweight replay frames for the current shot so "Save Last Shot" works on demand
  const preAdvanceState = simulation.getRenderState();
  if (handInput) {
    handInput.setAnchorX(preAdvanceState.slingshot.anchorX);
    handInput.setAllowAimLock(!ui.isMenuBlockingPlay() && !ui.isEditorOpen() && !preAdvanceState.paused);
  }
  const canPlaySimulation =
    !ui.isEditorOpen() && !ui.isMenuBlockingPlay() && !preAdvanceState.paused;

  const segMetrics = segmentationTracker.getMetrics(nowMs);
  const segGrid = segmentationTracker.getLatestGrid();
  let segmentationMs = segMetrics.runningMode !== 'none' ? segMetrics.inferenceMs : 0;

  const fMetrics = faceTracker.getMetrics(nowMs);
  const facePoint = faceTracker.getLatestFaceLogical();
  const faceDetectionMs = fMetrics.runningMode !== 'none' ? fMetrics.inferenceMs : 0;
  if (preAdvanceState.mode === 'boss') {
    if (fMetrics.status === 'ready' && fMetrics.faceDetected && facePoint) {
      simulation.setPlayerFaceTarget(facePoint.x, facePoint.y);
    } else if (rawInputFrame.confidence > 0) {
      simulation.setPlayerFaceTarget(rawInputFrame.x, rawInputFrame.y);
    } else {
      simulation.setPlayerFaceTarget(null, null);
    }
  }

  if (canPlaySimulation && preAdvanceState.mode === 'shoulders') {
    if (segMetrics.status === 'ready' && segGrid && settings.featureFlags.selfieSegmentation) {
      const segIngestT0 = performance.now();
      simulation.updateSegmentationMask(segGrid);
      segmentationMs += performance.now() - segIngestT0;
    } else if (settings.featureFlags.selfieSegmentation) {
      // No live camera / headless fallback: drive smooth synthetic torso via pointer/A-D lean
      if (activeInput.kind === 'pointer' && rawInputFrame.pinching && rawInputFrame.x < CONFIG.display.logicalWidth * 0.52) {
        syntheticSilhouetteCenterX = Math.max(260, Math.min(960, rawInputFrame.x));
      }
      const segSynT0 = performance.now();
      generateSyntheticSilhouetteMask(syntheticSilhouetteCenterX, 420, CONFIG.segmentation.gridCols, CONFIG.segmentation.gridRows, syntheticMaskBuffer);
      simulation.updateSegmentationMask(syntheticMaskBuffer);
      segmentationMs += performance.now() - segSynT0;
    }
  }

  if (canPlaySimulation && (preAdvanceState.mode === 'level' || preAdvanceState.mode === 'shoulders' || preAdvanceState.mode === 'boss')) {
    // Only capture rolling reaction buffer & shot frames when highlights are enabled (or for last-shot)
    reactionSampler.sampleIfEnabled(
      settings.featureFlags.highlights && activeInput.kind === 'hand' && handStatus === 'ready',
      handInput ? handInput.getVideoElement() : null,
      nowMs,
    );
    if (
      recordingSnapshot === null &&
      preAdvanceState.shotPhase === 'ready' &&
      rawInputFrame.pinching
    ) {
      recordingSnapshot = simulation.captureCurrentLevelSnapshot();
      recordingSeed = simulation.getSeed();
      recordingFrames = [];
      recordingStartMs = nowMs;
    }
    if (recordingSnapshot !== null) {
      recordingFrames.push({ ...rawInputFrame, t: nowMs - recordingStartMs });
    }
    simulation.advance(dtSeconds, rawInputFrame);
  } else if (canPlaySimulation) {
    reactionSampler.sampleIfEnabled(false, null, nowMs);
    simulation.advance(dtSeconds, rawInputFrame);
  }

  const cursorX =
    displayCursorFrame.confidence > 0
      ? displayCursorFrame.x
      : pointerHoverPos
        ? pointerHoverPos.x
        : undefined;
  const cursorY =
    displayCursorFrame.confidence > 0
      ? displayCursorFrame.y
      : pointerHoverPos
        ? pointerHoverPos.y
        : undefined;
  let cursorSpeed = 0;
  if (cursorX !== undefined && cursorY !== undefined) {
    if (hasPrevCursor) {
      cursorSpeed = Math.hypot(cursorX - prevCursorX, cursorY - prevCursorY);
    }
    prevCursorX = cursorX;
    prevCursorY = cursorY;
    hasPrevCursor = true;
  } else {
    hasPrevCursor = false;
  }

  simulation.stepSnowEffects(dtSeconds, cursorX, cursorY, cursorSpeed);
  const physicsMs = performance.now() - physStartMs;

  const state = simulation.getRenderState();

  // Tutorial progress tracking
  if (tutorial.active && state.mode === 'level') {
    if (state.slingshot.aiming) {
      tutorial.pinched = true;
      const pullDist = Math.hypot(
        state.slingshot.pouchX - state.slingshot.anchorX,
        state.slingshot.pouchY - state.slingshot.anchorY,
      );
      if (pullDist >= 45) {
        tutorial.pulled = true;
      }
    }
    if (state.shotPhase === 'flying' && tutorial.pulled) {
      tutorial.released = true;
    }
  }

  // Finalize last-shot replay buffer, highlight detection, & Two-player turn advancement when a shot ends
  if (state.shotsCompleted > lastShotsCompleted) {
    lastShotsCompleted = state.shotsCompleted;
    const summary = state.lastShotSummary;
    if (
      settings.featureFlags.highlights &&
      recordingSnapshot &&
      recordingFrames.length > 0 &&
      summary &&
      isBigHighlightShot(summary.destroyedCount, summary.scoreDelta)
    ) {
      highlightCandidate = {
        snapshotLevel: recordingSnapshot,
        seed: recordingSeed,
        frames: [...recordingFrames],
        reactionFrames: reactionSampler.snapshotFrozen(),
        levelName: state.levelName,
        finalScore: state.score,
        shotScoreDelta: summary.scoreDelta,
        destroyedCount: summary.destroyedCount,
      };
      highlightOfferUntilMs = nowMs + CONFIG.highlights.offerDurationMs;
    }
    if (recordingSnapshot && recordingFrames.length > 0) {
      lastShotReplay = {
        snapshotLevel: recordingSnapshot,
        frames: recordingFrames,
      };
    }
    recordingSnapshot = null;
    recordingFrames = [];

    const shotDelta = state.score - lastTurnScore;
    lastTurnScore = state.score;
    twoPlayer.recordShotDelta(shotDelta);
  }

  if (
    state.mode === 'level' &&
    state.status === 'won' &&
    state.levelId &&
    recordedWinForTick !== state.ticksElapsed
  ) {
    if (!ui.isEditorOpen() && !twoPlayer.isEnabled()) {
      recordedWinForTick = state.ticksElapsed;
      if (findStoryChapterForLevel(state.levelId)) {
        storyProgress = saveStoryLevelProgress(state.levelId, state.stars, state.score);
      } else {
        progress = saveLevelProgress(state.levelId, state.stars, state.score);
      }
    }
  }

  // Trigger short non-overlapping event dialogue bubbles, meme reactions, freeze-frame zoom & subtitles
  const storyEvents = simulation.consumeStoryEvents();
  if (storyEvents.length > 0 && ui.getScreen() === 'playing' && !ui.isEditorOpen()) {
    const ch = findStoryChapterForLevel(state.levelId);
    if (ch || state.mode === 'level' || state.mode === 'boss') {
      const chosenEvent = storyEvents[storyEvents.length - 1]!;
      const resolved = storyDirector.trigger(chosenEvent.type, {
        chapterId: ch?.id ?? 'ch-1',
        language: settings.storyLanguage,
      });
      const reaction = resolveReactionForEvent(
        chosenEvent.type,
        settings.storyLanguage,
        chosenEvent.ticksElapsed,
      );
      if (resolved) {
        const slingshotOnRight = state.slingshot.anchorX >= CONFIG.display.logicalWidth / 2;
        ui.showStoryBubble(resolved, slingshotOnRight);
        if (settings.subtitlesEnabled) {
          ui.showSubtitle(resolved.speaker, resolved.text);
        }
      }
      if (reaction) {
        soundEngine.playMemeReaction(reaction.kind, reaction.spec.fileName);
        if (settings.subtitlesEnabled) {
          ui.showSubtitle(reaction.spec.speaker, reaction.subtitleText);
        }
        if (reaction.freezeFrame) {
          const targetBody =
            state.bodies.find((b) => b.kind === 'boss_gloop' || b.kind === 'gloop') ??
            state.bodies.find((b) => b.kind === 'projectile');
          freezeFrame.trigger({
            focusX: targetBody?.x ?? CONFIG.display.logicalWidth * 0.65,
            focusY: targetBody?.y ?? CONFIG.display.logicalHeight * 0.45,
            stamp: reaction.spec.stamp,
            subline: reaction.subtitleText,
            accent: reaction.spec.accent,
            nowMs,
            enabled: settings.featureFlags.screenEffects,
            reducedMotion: state.reducedMotion,
          });
        }
      } else if (resolved?.sound) {
        soundEngine.playStoryCue(resolved.sound);
      }
    }
  }

  const reactionFx = freezeFrame.update(
    dtSeconds,
    state.slingshot.aiming || ui.getScreen() !== 'playing',
  );

  const renderStartMs = performance.now();
  const qSettings = qualityGovernor.getSettings();
  simulation.setParticleScale(qSettings.particleScale);
  simulation.setSnowQualityScale(qSettings.snowScale);
  handInput?.setTargetFps(qSettings.handTargetFps);
  segmentationTracker.setTargetFps(qSettings.segmentationTargetFps);
  faceTracker.setTargetFps(qSettings.faceTargetFps);
  renderer.render(state, {
    showDebug: fpsCounter.isVisible(),
    fps,
    inputKind: activeInput.kind,
    inputFrame: displayCursorFrame,
    handVideo: handInput ? handInput.getVideoElement() : null,
    handLandmarks: handInput ? handInput.getLatestLandmarks() : null,
    secondaryHandLandmarks: handInput ? handInput.getSecondaryLandmarks() : null,
    handMetrics,
    segmentationMetrics: segMetrics,
    faceMetrics: fMetrics,
    editorDraftBodies: ui.isEditorOpen() ? editor.getOverlayItems() : undefined,
    hoverProgress,
    openPalmProgress,
    dtSeconds,
    snowQualityScale: qSettings.snowScale,
    disableSparkles: !qSettings.handSparkles,
    qualityTier: qSettings.tier,
    reactionFx,
    frameTimes: latestFrameTimes,
  });

  const uiSwipe = uiSnowOverlay.update({
    uiLayer,
    rect: currentRect,
    dtSeconds,
    snowEnabled: state.snowEnabled && qSettings.snowScale >= 0.4,
    reducedMotion: state.reducedMotion,
    cursorX: cursorX ?? -9999,
    cursorY: cursorY ?? -9999,
    cursorSpeed,
  });
  if (uiSwipe) {
    simulation.spawnSnowPuff(uiSwipe.x, uiSwipe.y, 4);
    soundEngine.onSnowCrunch(0.35);
  }
  const renderMs = performance.now() - renderStartMs;

  const vpNow = readEffectiveViewportSize();
  const showRotatePrompt = shouldShowRotatePrompt(
    vpNow.width,
    vpNow.height,
    isPhone,
    rotatePromptDismissed,
  );

  ui.update({
    state,
    levels: BUILTIN_LEVELS,
    customLevels,
    progress,
    storyProgress,
    storyLanguage: settings.storyLanguage,
    musicVolume: settings.musicVolume,
    voiceVolume: settings.voiceVolume,
    effectsVolume: settings.effectsVolume,
    subtitlesEnabled: settings.subtitlesEnabled,
    inputKind: activeInput.kind,
    handStatus,
    handErrorDetail,
    handMetrics,
    showDebug: fpsCounter.isVisible(),
    muted: soundEngine.isMuted(),
    featureFlags: settings.featureFlags,
    handedness: settings.handedness,
    slingshotHeight: settings.slingshotHeight,
    sensitivity: settings.sensitivity,
    twoPlayer: twoPlayer.getState(),
    tutorial,
    calibration: calibrator.getSnapshot(),
    noiseCalibration: noiseCalibrator.getSnapshot(nowMs),
    micStatus,
    micErrorDetail: micInput.getErrorDetail(),
    shoutThreshold: shoutDetector.getThresholds().threshold,
    hasLastShot: lastShotReplay !== null,
    hasHighlight: settings.featureFlags.highlights && highlightCandidate !== null,
    highlightOffer:
      settings.featureFlags.highlights &&
      highlightCandidate !== null &&
      nowMs <= highlightOfferUntilMs
        ? {
            destroyedCount: highlightCandidate.destroyedCount,
            scoreDelta: highlightCandidate.shotScoreDelta,
          }
        : null,
    savingClip,
    clipNotice,
    challengeTargetScore: activeChallenge ? activeChallenge.payload.score : null,
    challengeShareUrl,
    challengeError,
    canChallenge:
      state.mode === 'level' &&
      state.shotsCompleted > 0 &&
      Boolean(state.levelId && resolveChallengeLevel(state.levelId)),
    buildShareUrl,
    fps,
    editor,
    isPhone,
    showRotatePrompt,
  });

  if (
    ui.getScreen() !== 'playing' &&
    currentRect.width > 0 &&
    currentRect.height > 0 &&
    displayCursorFrame.confidence > 0 &&
    (activeInput.kind === 'hand' || activeInput.kind === 'replay')
  ) {
    const clientX =
      currentRect.left + (displayCursorFrame.x / CONFIG.display.logicalWidth) * currentRect.width;
    const clientY =
      currentRect.top + (displayCursorFrame.y / CONFIG.display.logicalHeight) * currentRect.height;
    ui.updateMotionCursor(clientX, clientY, true);
  } else if (ui.getScreen() === 'playing') {
    ui.updateMotionCursor(null, null, false);
  }

  const workMs = performance.now() - workStartMs;
  if (lastFrameMs > 0 && dtSeconds > 0 && dtSeconds < 0.25) {
    qualityGovernor.recordFrame(dtSeconds * 1000, workMs);
  }
  pushFrameSample(frameWorkSamples, workMs);
  pushFrameSample(handDetectionSamples, handDetectionMs);
  pushFrameSample(segmentationSamples, segmentationMs);
  pushFrameSample(faceDetectionSamples, faceDetectionMs);
  pushFrameSample(physicsSamples, physicsMs);
  pushFrameSample(renderSamples, renderMs);
  const intervalStats = summarizeSamples(frameIntervalSamples);
  const workStats = summarizeSamples(frameWorkSamples);
  const handStats = summarizeSamples(handDetectionSamples);
  const segStats = summarizeSamples(segmentationSamples);
  const faceStats = summarizeSamples(faceDetectionSamples);
  const physStats = summarizeSamples(physicsSamples);
  const rendStats = summarizeSamples(renderSamples);
  latestFrameTimes = {
    avgMs: intervalStats.avg || 16.67,
    p95Ms: intervalStats.p95 || 16.67,
    workAvgMs: workStats.avg,
    workP95Ms: workStats.p95,
    handDetectionMs,
    handDetectionAvgMs: handStats.avg,
    segmentationMs,
    segmentationAvgMs: segStats.avg,
    faceDetectionMs,
    faceDetectionAvgMs: faceStats.avg,
    physicsMs,
    physicsAvgMs: physStats.avg,
    renderMs,
    renderAvgMs: rendStats.avg,
    trackingMs,
    sampleCount: frameIntervalSamples.length,
  };

  window.__PINCH_SIEGE_DEBUG__ = () => ({
    fpsVisible: fpsCounter.isVisible(),
    fps: fpsCounter.getFps(),
    rect: currentRect,
    state,
    inputKind: activeInput.kind,
    handStatus,
    handedness: settings.handedness,
    twoPlayer: twoPlayer.getState(),
    tutorial: { ...tutorial },
    hasLastShot: lastShotReplay !== null,
    hasHighlight: settings.featureFlags.highlights && highlightCandidate !== null,
    highlightBufferSize: reactionSampler.size(),
    micStatus,
    shoutThreshold: shoutDetector.getThresholds().threshold,
    noiseFloor: shoutDetector.getThresholds().noiseFloor,
    shoutDetonations,
    qualityTier: qualityGovernor.getSettings().tier,
    qualitySnowScale: qualityGovernor.getSettings().snowScale,
    qualityParticleScale: qualityGovernor.getSettings().particleScale,
    qualityHandTargetFps: qualityGovernor.getSettings().handTargetFps,
    qualitySegTargetFps: qualityGovernor.getSettings().segmentationTargetFps,
    isPhone,
    showRotatePrompt,
    lowMemoryMode,
    audioReady: soundEngine.isAudioReady(),
    audioState: soundEngine.getContextState(),
    volumes: soundEngine.getVolumes(),
    subtitlesEnabled: settings.subtitlesEnabled,
    freezeFrameActive: Boolean(reactionFx?.active),
    activeMotionWidgets: ui.getActiveMotionWidgetCount(),
    frameTimes: latestFrameTimes,
    segmentationMetrics: segMetrics,
    faceMetrics: fMetrics,
  });

  window.requestAnimationFrame(frame);
}

window.requestAnimationFrame(frame);
