import {
  CONFIG,
  FEATURE_FLAG_SPECS,
  type FeatureFlagKey,
  type FeatureFlags,
  type ProjectileKind,
} from '../config.ts';
import type { BuildPieceKind } from '../game/buildMode.ts';
import type { Handedness, SlingshotHeight } from '../game/levelSchema.ts';
import { SHOULDERS_LEVELS } from '../game/shouldersLevels.ts';
import type { TwoPlayerState } from '../game/twoPlayer.ts';
import type { GameRenderState, LevelDefinition, ProgressMap } from '../game/types.ts';
import type { HandDebugMetrics, HandStatus } from '../input/HandInput.ts';
import type { MicStatus } from '../input/MicrophoneVolumeInput.ts';
import type { CalibrationResult, CalibrationSnapshot } from '../input/calibration.ts';
import type { NoiseCalibrationResult, NoiseCalibrationSnapshot } from '../input/shoutDetector.ts';
import type { EditorTool, LevelEditorController } from './levelEditor.ts';
import { isLevelUnlocked } from './progressStorage.ts';
import {
  getChapterBeatForLevel,
  getPromotionForCompletedLevel,
  getStoryCatalog,
  type StoryOffice,
} from '../data/storyContent.ts';
import {
  STORY_CHAPTERS,
  findStoryChapterForLevel,
  getStoryChapterPromotion,
  isChapterCompleted,
  isChapterUnlocked,
  isStoryLevelUnlocked,
  type ResolvedDialogueLine,
  type StoryLanguage,
} from '../data/storyEngine.ts';
import { CardSwapController, CARD_SWAP_CSS } from './cardSwap.ts';
import {
  CUTSCENE_CSS,
  NonBlockingStoryCutscene,
  StoryBubbleController,
  playPromotionCeremonyModal,
  playResultScoreStarsTimeline,
  playScreenTransitionTimeline,
} from './cutscenes.ts';
import type { MotionWidgetController } from './gsapMotion.ts';
import { LIGHT_BEAM_BUTTON_CSS, bindLightBeamButtons } from './lightBeamButton.ts';
import { MAGNIFICATION_DOCK_CSS, MagnificationDockController } from './magnificationDock.ts';
import { TiltedCardGroupController, TILTED_CARD_CSS } from './tiltedCard.ts';
import { REACTION_UI_CSS, SubtitleBarController } from './reactions.ts';
import {
  CHAPTER_RECAP_CARDS,
  DOCK_ICONS,
  WINTER_GALLERY_CARDS,
  buildLevelPreviewSvg,
} from './winterArt.ts';

export type AppScreen =
  | 'main-menu'
  | 'story'
  | 'levels'
  | 'modes'
  | 'gallery'
  | 'recaps'
  | 'promotion'
  | 'create'
  | 'settings'
  | 'playing'
  | 'pause'
  | 'calibration'
  | 'noise-calibration'
  | 'phone-hand-guide'
  | 'editor';

export interface TutorialProgress {
  active: boolean;
  pinched: boolean;
  pulled: boolean;
  released: boolean;
}

export interface UiCallbacks {
  onPlay(): void;
  onSelectLevel(level: LevelDefinition): void;
  onRestart(): void;
  onNextLevel(): void;
  onOpenSandbox(): void;
  onStartTutorial(): void;
  onStartDaily(): void;
  onStartShoulders(levelIndex?: number): void;
  onStartBoss(): void;
  onToggleTwoPlayer(): void;
  onToggleHandedness(): void;
  onToggleStoryLanguage(): void;
  onChangeMusicVolume(volume: number): void;
  onChangeVoiceVolume(volume: number): void;
  onChangeEffectsVolume(volume: number): void;
  onToggleSubtitles(): void;
  onCycleSlingshotHeight(): void;
  onChangeSensitivity(sensitivity: number): void;
  onTogglePause(): void;
  onResumeGame(): void;
  onGoMainMenu(): void;
  onOpenCalibration(): void;
  onCloseCalibration(): void;
  onResetCalibration(): void;
  onApplyCalibration(result: CalibrationResult): void;
  onOpenNoiseCalibration(): void;
  onStartNoiseCalibration(): void;
  onApplyNoiseCalibration(result: NoiseCalibrationResult): void;
  onCloseNoiseCalibration(): void;
  onSaveLastShot(): void;
  onSaveHighlight(): void;
  onCreateChallengeLink(): void;
  onDismissChallengeError(): void;
  onUseMouse(): void;
  onUseHand(): void;
  onConfirmPhoneHand(): void;
  onDismissRotatePrompt(): void;
  onToggleDebug(): void;
  onToggleMute(): void;
  onToggleFeature(flag: FeatureFlagKey): void;
  onOpenEditor(): void;
  onCloseEditor(): void;
  onEditorChanged(): void;
  onTestEditorLevel(level: LevelDefinition): void;
  onSaveCustomLevel(level: LevelDefinition): void;
  onOpenBuildMode(): void;
  onSpawnBuildPiece(kind: BuildPieceKind): void;
  onRemoveLastBuildPiece(): void;
  onShareBuildLink(): void;
  onDismissBuildShare(): void;
}

const STYLE_TEXT = `
  #ui-layer, #ui-layer * {
    font-family: ui-rounded, 'SF Pro Rounded', 'Segoe UI', system-ui, -apple-system, sans-serif;
  }
  .ps-hud {
    position: absolute;
    top: calc(16px + env(safe-area-inset-top));
    left: calc(16px + env(safe-area-inset-left));
    right: calc(16px + env(safe-area-inset-right));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    pointer-events: none;
    z-index: 20;
  }
  .ps-group {
    display: flex;
    align-items: center;
    gap: 12px;
    pointer-events: auto;
    flex-wrap: wrap;
  }
  .ps-pill {
    background: rgba(15, 23, 42, 0.62);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #f8fafc;
    padding: 10px 18px;
    border-radius: 999px;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
    backdrop-filter: blur(16px) saturate(140%);
    box-shadow: 0 8px 24px rgba(2, 6, 23, 0.35);
  }
  .ps-btn {
    min-width: 68px;
    min-height: 68px;
    padding: 14px 22px;
    border-radius: 16px;
    background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: #f8fafc;
    font-size: 16px;
    font-weight: 700;
    cursor: pointer;
    pointer-events: auto;
    backdrop-filter: blur(14px);
    box-shadow: 0 6px 18px rgba(2, 6, 23, 0.35);
    transition:
      transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 200ms ease,
      background-color 200ms ease,
      border-color 200ms ease;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }
  .ps-btn:hover:not(:disabled),
  .ps-btn.ps-hover-active:not(:disabled) {
    transform: translateY(-3px) scale(1.02);
    background: rgba(51, 65, 85, 0.88);
    border-color: rgba(125, 211, 252, 0.85);
    box-shadow: 0 12px 28px rgba(56, 189, 248, 0.32);
  }
  .ps-btn:active:not(:disabled) {
    transform: translateY(1px) scale(0.95);
    transition-duration: 120ms;
  }
  .ps-btn:disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }
  .ps-btn-primary {
    background: linear-gradient(135deg, rgba(37, 99, 235, 0.92), rgba(14, 165, 233, 0.92));
    border-color: rgba(147, 197, 253, 0.75);
  }
  .ps-btn-primary:hover:not(:disabled),
  .ps-btn-primary.ps-hover-active:not(:disabled) {
    background: linear-gradient(135deg, rgba(59, 130, 246, 0.98), rgba(56, 189, 248, 0.98));
    box-shadow: 0 14px 32px rgba(56, 189, 248, 0.48);
  }
  .ps-btn-active {
    background: rgba(13, 148, 136, 0.82);
    border-color: rgba(94, 234, 212, 0.8);
  }
  .ps-btn-compact {
    min-width: 48px;
    min-height: 48px;
    padding: 8px 12px;
    border-radius: 12px;
    font-size: 13px;
  }
  .ps-hint {
    position: absolute;
    bottom: calc(20px + env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
    background: rgba(15, 23, 42, 0.76);
    border: 1px solid rgba(250, 204, 21, 0.55);
    color: #fef08a;
    padding: 10px 20px;
    border-radius: 999px;
    font-size: 14px;
    font-weight: 700;
    backdrop-filter: blur(12px);
    pointer-events: none;
    z-index: 20;
    max-width: calc(100vw - 32px - env(safe-area-inset-left) - env(safe-area-inset-right));
    text-align: center;
  }
  .ps-modal-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(2, 6, 23, 0.54);
    backdrop-filter: blur(8px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: auto;
    z-index: 40;
    padding: calc(16px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left));
  }
  .ps-panel {
    background: rgba(15, 23, 42, 0.68);
    border: 1px solid rgba(255, 255, 255, 0.16);
    backdrop-filter: blur(20px) saturate(150%);
    border-radius: 24px;
    padding: 22px 24px;
    max-width: 860px;
    width: 100%;
    max-height: calc(100vh - 32px);
    max-height: calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    color: #f8fafc;
    box-shadow: 0 24px 64px rgba(2, 6, 23, 0.6);
  }
  .ps-rotate-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(2, 6, 23, 0.92);
    backdrop-filter: blur(16px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: auto;
    z-index: 60;
    padding: calc(20px + env(safe-area-inset-top)) calc(20px + env(safe-area-inset-right)) calc(20px + env(safe-area-inset-bottom)) calc(20px + env(safe-area-inset-left));
  }
  .ps-guide-steps {
    display: grid;
    gap: 10px;
    margin: 12px 0 18px 0;
    text-align: left;
  }
  .ps-guide-step {
    background: rgba(30, 41, 59, 0.68);
    border: 1px solid rgba(125, 211, 252, 0.25);
    border-radius: 14px;
    padding: 10px 14px;
    font-size: 14px;
    line-height: 1.45;
  }
  @media (max-height: 520px) {
    .ps-hud {
      top: calc(8px + env(safe-area-inset-top));
      gap: 8px;
    }
    .ps-pill {
      padding: 6px 12px;
      font-size: 13px;
    }
    .ps-btn {
      min-width: 48px;
      min-height: 48px;
      padding: 10px 14px;
      font-size: 14px;
      border-radius: 14px;
    }
    .ps-panel {
      padding: 14px 16px;
      border-radius: 18px;
    }
    .ps-panel h1 { font-size: 24px; }
    .ps-panel h2 { font-size: 19px; }
    .ps-panel p { font-size: 13px; margin-bottom: 10px; }
    .ps-setting-tile {
      min-height: 48px;
      padding: 8px 12px;
    }
  }
  .ps-setting-tile input[type="range"] {
    min-height: 48px;
    accent-color: #38bdf8;
  }
  @media (prefers-reduced-motion: reduce) {
    .ps-btn, .ps-level-card { transition: none; }
  }
  .ps-panel h1 { margin: 0 0 8px 0; font-size: 36px; letter-spacing: -0.02em; }
  .ps-panel h2 { margin: 0 0 10px 0; font-size: 24px; }
  .ps-panel p { margin: 0 0 18px 0; color: #cbd5e1; line-height: 1.5; font-size: 15px; }
  .ps-menu-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    margin-top: 12px;
  }
  .ps-menu-grid-single {
    display: grid;
    grid-template-columns: 1fr;
    gap: 12px;
  }
  .ps-settings-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin: 14px 0 20px 0;
  }
  .ps-setting-tile {
    background: rgba(30, 41, 59, 0.56);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 16px;
    padding: 12px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 64px;
  }
  .ps-level-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 12px 0 4px 0;
  }
  @media (max-width: 720px) {
    .ps-level-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .ps-level-card {
    background: rgba(30, 41, 59, 0.68);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 18px;
    padding: 10px;
    min-height: 138px;
    text-align: left;
    color: #f8fafc;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition:
      transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 200ms ease,
      background-color 200ms ease,
      border-color 200ms ease;
  }
  .ps-level-card:hover:not(:disabled),
  .ps-level-card.ps-hover-active:not(:disabled) {
    transform: translateY(-4px) scale(1.02);
    border-color: rgba(125, 211, 252, 0.85);
    background: rgba(51, 65, 85, 0.84);
    box-shadow: 0 14px 30px rgba(56, 189, 248, 0.28);
  }
  .ps-level-card:active:not(:disabled) {
    transform: scale(0.97);
    transition-duration: 120ms;
  }
  .ps-level-card:disabled {
    opacity: 0.48;
    cursor: not-allowed;
    filter: grayscale(0.5);
  }
  .ps-preview-svg {
    width: 100%;
    height: 56px;
    border-radius: 10px;
    background: linear-gradient(180deg, #16213e, #1f2d4d);
    border: 1px solid rgba(255, 255, 255, 0.12);
    display: block;
  }
  .ps-stars { color: #facc15; font-size: 16px; letter-spacing: 2px; }
  .ps-editor-bar {
    position: absolute;
    bottom: calc(12px + env(safe-area-inset-bottom));
    left: calc(14px + env(safe-area-inset-left));
    right: calc(14px + env(safe-area-inset-right));
    background: rgba(15, 23, 42, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.16);
    backdrop-filter: blur(16px);
    border-radius: 18px;
    padding: 10px 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 8px;
    pointer-events: auto;
    z-index: 30;
  }
  .ps-input, .ps-textarea {
    background: rgba(2, 6, 23, 0.8);
    border: 1px solid #475569;
    color: #f8fafc;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 14px;
  }
  .ps-textarea { width: 100%; min-height: 180px; font-family: ui-monospace, monospace; }
  .ps-error {
    background: rgba(127, 29, 29, 0.55);
    border: 1px solid #f87171;
    color: #fecaca;
    padding: 10px 14px;
    border-radius: 12px;
    font-size: 13px;
    margin: 10px 0;
  }
  .ps-banners {
    position: absolute;
    top: calc(88px + env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
    z-index: 22;
  }
  .ps-warning {
    background: rgba(120, 53, 15, 0.88);
    border: 1px solid #fbbf24;
    color: #fef3c7;
    padding: 8px 16px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
    backdrop-filter: blur(12px);
  }
  .ps-info-banner {
    background: rgba(15, 23, 42, 0.84);
    border: 1px solid #38bdf8;
    color: #e0f2fe;
    padding: 8px 18px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
    backdrop-filter: blur(12px);
  }
  .ps-hero-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 14px;
    margin: 14px 0 8px 0;
  }
  ${LIGHT_BEAM_BUTTON_CSS}
  ${MAGNIFICATION_DOCK_CSS}
  ${TILTED_CARD_CSS}
  ${CARD_SWAP_CSS}
  ${CUTSCENE_CSS}
  ${REACTION_UI_CSS}
`;

export class AppUi {
  private readonly root: HTMLElement;
  private readonly callbacks: UiCallbacks;

  private hudEl!: HTMLElement;
  private statusTitleEl!: HTMLElement;
  private scoreEl!: HTMLElement;
  private targetsEl!: HTMLElement;
  private twoPlayerEl!: HTMLElement;
  private pauseBtn!: HTMLButtonElement;
  private backToEditorBtn!: HTMLButtonElement;

  private bannersEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private modalEl!: HTMLElement;
  private editorBarEl!: HTMLElement;
  private jsonModalEl!: HTMLElement;
  private rotateEl!: HTMLElement;
  private storyOverlayEl!: HTMLElement;
  private bubbleCtrl!: StoryBubbleController;
  private subtitleCtrl!: SubtitleBarController;

  private screen: AppScreen = 'main-menu';
  private lastRenderedScreen: AppScreen = 'main-menu';
  private settingsReturnScreen: 'main-menu' | 'pause' = 'main-menu';
  private phoneGuideReturnScreen: AppScreen = 'settings';
  private testingFromEditor = false;
  private dismissedResultForTick = -1;
  private motionWidgets: MotionWidgetController[] = [];
  private activeStoryCutscene: NonBlockingStoryCutscene | null = null;
  private lastTriggeredBeatKey: string | null = null;
  private pendingPromotion: { fromOffice: StoryOffice; toOffice: StoryOffice } | null = null;
  private promotionReturnScreen: AppScreen = 'recaps';
  private recapFrontIndex = 0;

  constructor(root: HTMLElement, callbacks: UiCallbacks, initialScreen: AppScreen = 'main-menu') {
    this.root = root;
    this.callbacks = callbacks;
    this.screen = initialScreen;
    this.buildDom();
  }

  private buildDom(): void {
    const style = document.createElement('style');
    style.textContent = STYLE_TEXT;
    this.root.appendChild(style);

    // Minimal in-game HUD: Level Name, Score, Targets Left, Pause (plus 2P turn pill when active)
    this.hudEl = document.createElement('div');
    this.hudEl.className = 'ps-hud';
    this.hudEl.innerHTML = `
      <div class="ps-group">
        <span class="ps-pill" data-testid="hud-level">Pinch Siege</span>
        <span class="ps-pill" data-testid="hud-score">Score: 0</span>
        <span class="ps-pill" data-testid="hud-targets">Targets left: 0</span>
        <span class="ps-pill" data-testid="hud-2p" style="display:none"></span>
      </div>
      <div class="ps-group">
        <button class="ps-btn ps-btn-primary" data-action="back-editor" style="display:none">Back to Editor</button>
        <button class="ps-btn" data-action="pause" data-testid="pause-toggle">Pause</button>
      </div>
    `;
    this.root.appendChild(this.hudEl);

    this.statusTitleEl = this.hudEl.querySelector('[data-testid="hud-level"]')!;
    this.scoreEl = this.hudEl.querySelector('[data-testid="hud-score"]')!;
    this.targetsEl = this.hudEl.querySelector('[data-testid="hud-targets"]')!;
    this.twoPlayerEl = this.hudEl.querySelector('[data-testid="hud-2p"]')!;
    this.pauseBtn = this.hudEl.querySelector('[data-action="pause"]')!;
    this.backToEditorBtn = this.hudEl.querySelector('[data-action="back-editor"]')!;

    this.hudEl.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest('button[data-action]') as HTMLButtonElement | null;
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'pause') {
        this.callbacks.onTogglePause();
      } else if (action === 'back-editor') {
        this.testingFromEditor = false;
        this.screen = 'editor';
        this.callbacks.onOpenEditor();
      }
    });

    this.bannersEl = document.createElement('div');
    this.bannersEl.className = 'ps-banners';
    this.root.appendChild(this.bannersEl);

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'ps-hint';
    this.hintEl.style.display = 'none';
    this.root.appendChild(this.hintEl);

    this.modalEl = document.createElement('div');
    this.modalEl.className = 'ps-modal-backdrop';
    this.modalEl.style.display = 'none';
    this.root.appendChild(this.modalEl);

    this.editorBarEl = document.createElement('div');
    this.editorBarEl.className = 'ps-editor-bar';
    this.editorBarEl.style.display = 'none';
    this.root.appendChild(this.editorBarEl);

    this.jsonModalEl = document.createElement('div');
    this.jsonModalEl.className = 'ps-modal-backdrop';
    this.jsonModalEl.style.display = 'none';
    this.root.appendChild(this.jsonModalEl);

    this.storyOverlayEl = document.createElement('div');
    this.storyOverlayEl.className = 'ps-story-overlay';
    this.storyOverlayEl.style.display = 'none';
    this.root.appendChild(this.storyOverlayEl);

    this.bubbleCtrl = new StoryBubbleController(this.root);
    this.subtitleCtrl = new SubtitleBarController(this.root);

    this.rotateEl = document.createElement('div');
    this.rotateEl.className = 'ps-rotate-backdrop';
    this.rotateEl.dataset.testid = 'rotate-prompt';
    this.rotateEl.style.display = 'none';
    this.rotateEl.innerHTML = `
      <div class="ps-panel" style="max-width:420px;text-align:center">
        <div style="font-size:44px;line-height:1;margin-bottom:8px" aria-hidden="true">📱↻</div>
        <h2>Rotate to Landscape</h2>
        <p>Pinch Siege plays sideways in widescreen so the slingshot and targets both fit comfortably.</p>
        <button class="ps-btn ps-btn-primary" data-rotate="dismiss" data-testid="dismiss-rotate-prompt">Play Anyway</button>
      </div>
    `;
    this.rotateEl
      .querySelector('[data-rotate="dismiss"]')
      ?.addEventListener('click', () => {
        this.callbacks.onDismissRotatePrompt();
      });
    this.root.appendChild(this.rotateEl);
  }

  getScreen(): AppScreen {
    return this.screen;
  }

  private cleanupMotionWidgets(): void {
    while (this.motionWidgets.length > 0) {
      this.motionWidgets.pop()?.destroy();
    }
  }

  private dismissStoryCutscene(): void {
    if (this.activeStoryCutscene) {
      this.activeStoryCutscene.destroy();
      this.activeStoryCutscene = null;
    }
  }

  skipActiveCutscene(): boolean {
    if (this.activeStoryCutscene) {
      this.activeStoryCutscene.skip();
      return true;
    }
    return false;
  }

  getActiveMotionWidgetCount(): number {
    return this.motionWidgets.length;
  }

  showStoryBubble(line: ResolvedDialogueLine, slingshotOnRight: boolean): void {
    this.bubbleCtrl.show(line, slingshotOnRight);
  }

  hideStoryBubble(): void {
    this.bubbleCtrl.hide();
  }

  setSubtitlesEnabled(enabled: boolean): void {
    this.subtitleCtrl.setEnabled(enabled);
  }

  showSubtitle(speaker: string, text: string, durationSec?: number): void {
    this.subtitleCtrl.show(speaker, text, durationSec);
  }

  hideSubtitle(): void {
    this.subtitleCtrl.hide();
  }

  isStoryCutsceneVisible(): boolean {
    return this.activeStoryCutscene !== null;
  }

  updateMotionCursor(clientX: number | null, clientY: number | null, isHandCursor = false): void {
    for (const widget of this.motionWidgets) {
      widget.updateCursor?.(clientX, clientY, isHandCursor);
    }
  }

  setScreen(screen: AppScreen): void {
    if (screen !== this.screen) {
      this.cleanupMotionWidgets();
    }
    this.screen = screen;
    if (screen !== 'settings') {
      this.modalEl.dataset.sig = '';
    }
  }

  closeOverlays(): void {
    this.cleanupMotionWidgets();
    this.screen = 'playing';
    this.testingFromEditor = false;
    this.jsonModalEl.style.display = 'none';
  }

  isEditorOpen(): boolean {
    return this.screen === 'editor';
  }

  isCalibrationOpen(): boolean {
    return this.screen === 'calibration';
  }

  isNoiseCalibrationOpen(): boolean {
    return this.screen === 'noise-calibration';
  }

  isMenuBlockingPlay(): boolean {
    return (
      this.screen === 'main-menu' ||
      this.screen === 'story' ||
      this.screen === 'levels' ||
      this.screen === 'modes' ||
      this.screen === 'gallery' ||
      this.screen === 'recaps' ||
      this.screen === 'promotion' ||
      this.screen === 'create' ||
      this.screen === 'settings' ||
      this.screen === 'pause' ||
      this.screen === 'calibration' ||
      this.screen === 'noise-calibration' ||
      this.screen === 'phone-hand-guide'
    );
  }

  setTestingFromEditor(testing: boolean): void {
    this.testingFromEditor = testing;
    if (testing) {
      this.screen = 'playing';
    }
  }

  update(params: {
    state: GameRenderState;
    levels: readonly LevelDefinition[];
    customLevels: readonly LevelDefinition[];
    progress: ProgressMap;
    storyProgress: ProgressMap;
    storyLanguage: StoryLanguage;
    musicVolume: number;
    voiceVolume: number;
    effectsVolume: number;
    subtitlesEnabled: boolean;
    inputKind: 'pointer' | 'hand' | 'replay';
    handStatus: HandStatus;
    handErrorDetail: string | null;
    handMetrics: HandDebugMetrics | null;
    showDebug: boolean;
    muted: boolean;
    featureFlags: FeatureFlags;
    handedness: Handedness;
    slingshotHeight: SlingshotHeight;
    sensitivity: number;
    twoPlayer: TwoPlayerState;
    tutorial: TutorialProgress;
    calibration: CalibrationSnapshot;
    noiseCalibration: NoiseCalibrationSnapshot;
    micStatus: MicStatus;
    micErrorDetail: string | null;
    shoutThreshold: number;
    hasLastShot: boolean;
    hasHighlight: boolean;
    highlightOffer: { destroyedCount: number; scoreDelta: number } | null;
    savingClip: boolean;
    clipNotice: string | null;
    challengeTargetScore: number | null;
    challengeShareUrl: string | null;
    challengeError: string | null;
    canChallenge: boolean;
    buildShareUrl: string | null;
    fps: number;
    editor: LevelEditorController;
    isPhone: boolean;
    showRotatePrompt: boolean;
  }): void {
    const {
      state,
      storyProgress,
      storyLanguage,
      musicVolume,
      voiceVolume,
      effectsVolume,
      subtitlesEnabled,
      inputKind,
      handStatus,
      handErrorDetail,
      handMetrics,
      showDebug,
      muted,
      featureFlags,
      handedness,
      slingshotHeight,
      sensitivity,
      twoPlayer,
      tutorial,
      calibration,
      noiseCalibration,
      micStatus,
      micErrorDetail,
      shoutThreshold,
      hasLastShot,
      hasHighlight,
      highlightOffer,
      savingClip,
      clipNotice,
      challengeTargetScore,
      challengeShareUrl,
      challengeError,
      canChallenge,
      buildShareUrl,
      isPhone,
      showRotatePrompt,
    } = params;

    this.rotateEl.style.display = showRotatePrompt ? 'flex' : 'none';

    // Clear lingering motion widgets synchronously whenever the screen changes
    if (this.lastRenderedScreen !== this.screen) {
      this.cleanupMotionWidgets();
      this.lastRenderedScreen = this.screen;
    }

    // Show HUD only during active gameplay (or editor/sandbox)
    const showHud = this.screen === 'playing' || this.screen === 'pause' || this.screen === 'editor';
    this.hudEl.style.display = showHud ? 'flex' : 'none';
    this.pauseBtn.style.display = this.screen === 'playing' ? 'inline-flex' : 'none';
    this.backToEditorBtn.style.display =
      this.testingFromEditor && this.screen === 'playing' ? 'inline-flex' : 'none';

    this.statusTitleEl.textContent = state.levelName;
    if (state.mode === 'build' && state.build) {
      this.scoreEl.textContent = `Budget: ${state.build.budgetUsed}/${state.build.budgetMax}`;
      this.targetsEl.textContent = state.build.stable
        ? `Stable • Gloops: ${state.build.gloopsCount}/${state.build.maxGloops}`
        : `Settling... (${state.build.blocksCount}/${state.build.maxBlocks} blk)`;
    } else {
      this.scoreEl.textContent = `Score: ${state.score}`;
      this.targetsEl.textContent =
        state.mode === 'sandbox'
          ? state.sandboxBoxSettled
            ? 'Box: Settled'
            : 'Box: Falling'
          : `Targets left: ${state.targetsLeft}`;
    }

    if (twoPlayer.enabled) {
      this.twoPlayerEl.style.display = 'inline-block';
      this.twoPlayerEl.textContent = `P1: ${twoPlayer.scores[0]} | P2: ${twoPlayer.scores[1]} — P${twoPlayer.activePlayer}'s Turn`;
    } else {
      this.twoPlayerEl.style.display = 'none';
    }

    this.renderBanners(
      handMetrics,
      tutorial,
      clipNotice,
      challengeTargetScore,
      highlightOffer,
      savingClip,
      featureFlags.shoutDetonate,
      micStatus,
    );

    if (state.activeHint && this.screen === 'playing' && state.status === 'playing') {
      this.hintEl.textContent = state.activeHint;
      this.hintEl.style.display = 'block';
    } else {
      this.hintEl.style.display = 'none';
    }

    const showBuildBar = this.screen === 'playing' && state.mode === 'build' && Boolean(state.build);
    this.editorBarEl.style.display = this.screen === 'editor' || showBuildBar ? 'flex' : 'none';
    if (this.screen === 'editor') {
      this.renderEditorBar(params.editor);
    } else if (showBuildBar && state.build) {
      this.renderBuildBar(state.build);
    }

    // 0. Clear rejection modal for outdated / invalid challenge links
    if (challengeError) {
      this.renderChallengeErrorModal(challengeError);
      return;
    }

    if (buildShareUrl) {
      this.renderBuildShareModal(buildShareUrl);
      return;
    }

    this.subtitleCtrl.setEnabled(subtitlesEnabled);

    // 1. Hand camera friendly error/loading screen when Hand mode is selected and not ready
    if (inputKind === 'hand' && handStatus !== 'ready' && handStatus !== 'idle') {
      this.renderHandStatusModal(
        handStatus,
        handErrorDetail,
        handMetrics?.modelLoadProgress ?? 0,
        isPhone,
      );
      return;
    }

    // 2. Menu / Modal screens
    if (this.screen === 'phone-hand-guide') {
      this.renderPhoneHandGuideModal();
      return;
    }
    if (this.screen === 'main-menu') {
      this.dismissStoryCutscene();
      this.hideStoryBubble();
      this.hideSubtitle();
      this.renderMainMenu(isPhone, inputKind);
      return;
    }
    if (this.screen === 'story') {
      this.dismissStoryCutscene();
      this.hideStoryBubble();
      this.renderStoryModal(storyProgress, storyLanguage, isPhone);
      return;
    }
    if (this.screen === 'levels') {
      this.renderLevelSelectModal(params.levels, params.customLevels, params.progress, isPhone);
      return;
    }
    if (this.screen === 'modes') {
      this.dismissStoryCutscene();
      this.renderModesModal(twoPlayer, featureFlags.bossFight);
      return;
    }
    if (this.screen === 'gallery') {
      this.dismissStoryCutscene();
      this.renderGalleryModal(isPhone);
      return;
    }
    if (this.screen === 'recaps') {
      this.dismissStoryCutscene();
      this.renderRecapsModal(params.levels);
      return;
    }
    if (this.screen === 'promotion' && this.pendingPromotion) {
      this.dismissStoryCutscene();
      this.renderPromotionModal();
      return;
    }
    if (this.screen === 'create') {
      this.dismissStoryCutscene();
      this.renderCreateModal();
      return;
    }
    if (this.screen === 'settings') {
      this.dismissStoryCutscene();
      this.renderSettingsModal({
        inputKind,
        handedness,
        slingshotHeight,
        sensitivity,
        muted,
        musicVolume,
        voiceVolume,
        effectsVolume,
        subtitlesEnabled,
        featureFlags,
        showDebug,
        isPhone,
        storyLanguage,
      });
      return;
    }
    if (this.screen === 'calibration') {
      this.dismissStoryCutscene();
      this.renderCalibrationModal(calibration, handMetrics, inputKind);
      return;
    }
    if (this.screen === 'noise-calibration') {
      this.dismissStoryCutscene();
      this.renderNoiseCalibrationModal(noiseCalibration, micStatus, micErrorDetail, shoutThreshold);
      return;
    }
    if (this.screen === 'pause' || (state.paused && this.screen === 'playing')) {
      this.dismissStoryCutscene();
      this.screen = 'pause';
      this.renderPauseModal(hasLastShot, hasHighlight, savingClip);
      return;
    }

    // 3. Win / Lose modal
    if (
      (state.mode === 'level' || state.mode === 'shoulders' || state.mode === 'boss') &&
      this.screen === 'playing' &&
      (state.status === 'won' || state.status === 'lost') &&
      this.dismissedResultForTick !== state.ticksElapsed
    ) {
      this.dismissStoryCutscene();
      this.renderResultModal(
        state,
        params.levels,
        storyProgress,
        twoPlayer,
        hasLastShot,
        hasHighlight,
        savingClip,
        challengeTargetScore,
        challengeShareUrl,
        canChallenge,
      );
      return;
    }

    this.cleanupMotionWidgets();
    this.modalEl.style.display = 'none';
    this.modalEl.dataset.sig = '';

    // 4. Non-blocking story cutscene (chapter title card -> villain entrance -> dialogue)
    const beatLookupId = state.mode === 'boss' ? 'boss-king-gloop' : state.levelId;
    if (
      this.screen === 'playing' &&
      state.status === 'playing' &&
      !state.paused &&
      (state.mode === 'level' || state.mode === 'boss') &&
      state.ticksElapsed < 90 &&
      beatLookupId &&
      beatLookupId !== this.lastTriggeredBeatKey
    ) {
      const beat = getChapterBeatForLevel(beatLookupId);
      if (beat) {
        this.lastTriggeredBeatKey = beatLookupId;
        this.dismissStoryCutscene();
        this.activeStoryCutscene = new NonBlockingStoryCutscene(
          this.storyOverlayEl,
          beat,
          () => {
            this.activeStoryCutscene = null;
          },
        );
      }
    } else if (this.screen !== 'playing' || state.status !== 'playing') {
      this.dismissStoryCutscene();
    }
  }

  private renderMainMenu(isPhone = false, inputKind: 'pointer' | 'hand' | 'replay' = 'hand'): void {
    const sig = `main-menu:${isPhone}:${inputKind}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'main-menu-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    const subtitle =
      isPhone && inputKind === 'pointer'
        ? 'Touch & pull the slingshot to fire — or opt into front-camera hand tracking.'
        : 'Hand-tracked slingshot physics. Pinch, pull back, and release—100% locally in your browser.';

    const dockItems = [
      { id: 'levels', testId: 'menu-levels', label: 'Levels', icon: DOCK_ICONS.levels },
      { id: 'modes', testId: 'menu-modes', label: 'Modes', icon: DOCK_ICONS.modes },
      { id: 'create', testId: 'menu-create', label: 'Create', icon: DOCK_ICONS.create },
      { id: 'gallery', testId: 'menu-gallery', label: 'Gallery', icon: DOCK_ICONS.gallery },
      { id: 'recaps', testId: 'menu-recaps', label: 'Recaps', icon: DOCK_ICONS.recaps },
      { id: 'settings', testId: 'menu-settings', label: 'Settings', icon: DOCK_ICONS.settings },
      ...(isPhone
        ? [
            {
              id: 'phone-hand',
              testId: 'menu-phone-hand',
              label: inputKind === 'hand' ? 'Touch Mode' : 'Hand Cam',
              icon: DOCK_ICONS.hand,
            },
          ]
        : []),
    ];

    const dockHtml = dockItems
      .map(
        (item) => `
        <button
          class="ps-dock-item ${item.id === 'phone-hand' && inputKind === 'hand' ? 'ps-dock-active' : ''}"
          data-menu="${item.id}"
          data-testid="${item.testId}"
          aria-label="${item.label}"
        >
          <span class="ps-dock-icon">${item.icon}</span>
          <span class="ps-dock-tooltip" role="tooltip">${item.label}</span>
        </button>
      `,
      )
      .join('');

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:640px;text-align:center">
        <h1>Pinch Siege</h1>
        <p>${subtitle}</p>
        <div class="ps-hero-actions">
          <button class="ps-lightbeam-btn" data-menu="play" data-testid="menu-play">
            <span class="ps-lightbeam-ring" aria-hidden="true"></span>
            <span class="ps-lightbeam-core" aria-hidden="true"></span>
            <span class="ps-lightbeam-shine" aria-hidden="true"></span>
            <span class="ps-lightbeam-label">Play</span>
          </button>
          <button class="ps-lightbeam-btn ps-lightbeam-btn-secondary" data-menu="continue-story" data-testid="menu-continue-story">
            <span class="ps-lightbeam-ring" aria-hidden="true"></span>
            <span class="ps-lightbeam-core" aria-hidden="true"></span>
            <span class="ps-lightbeam-shine" aria-hidden="true"></span>
            <span class="ps-lightbeam-label">Continue Story</span>
          </button>
        </div>
        <div class="ps-dock-shell">
          <nav class="ps-dock-panel" data-testid="main-menu-dock" aria-label="Main Menu Navigation">
            ${dockHtml}
          </nav>
        </div>
        <div style="margin-top:10px;font-size:12px;color:#94a3b8">Fictional satire • Original winter slapstick • Camera never leaves your device</div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="play"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'playing';
      this.callbacks.onPlay();
    });
    this.modalEl.querySelector('[data-menu="continue-story"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'story';
    });
    this.modalEl.querySelector('[data-menu="levels"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'levels';
    });
    this.modalEl.querySelector('[data-menu="modes"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'modes';
    });
    this.modalEl.querySelector('[data-menu="create"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'create';
    });
    this.modalEl.querySelector('[data-menu="gallery"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'gallery';
    });
    this.modalEl.querySelector('[data-menu="recaps"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'recaps';
    });
    this.modalEl.querySelector('[data-menu="settings"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.settingsReturnScreen = 'main-menu';
      this.screen = 'settings';
    });
    this.modalEl.querySelector('[data-menu="phone-hand"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      if (inputKind === 'hand') {
        this.callbacks.onUseMouse();
      } else {
        this.phoneGuideReturnScreen = 'main-menu';
        this.screen = 'phone-hand-guide';
      }
    });

    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
    this.motionWidgets.push(bindLightBeamButtons(this.modalEl));
    const dockEl = this.modalEl.querySelector<HTMLElement>('[data-testid="main-menu-dock"]');
    if (dockEl) {
      this.motionWidgets.push(
        new MagnificationDockController(dockEl, {
          isTouchDevice: isPhone,
          baseSize: isPhone ? 50 : 56,
          magnification: isPhone ? 50 : 78,
        }),
      );
    }
  }

  private renderPhoneHandGuideModal(): void {
    const sig = 'phone-hand-guide';
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'phone-hand-guide-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:520px;text-align:center">
        <h2>Prop Your Phone Up</h2>
        <p>Hand tracking on phones uses your <strong>front camera</strong> while your hands stay free.</p>
        <div class="ps-guide-steps">
          <div class="ps-guide-step"><strong>1. Stand your phone upright</strong> on a desk or shelf in landscape orientation, about 40–60 cm away.</div>
          <div class="ps-guide-step"><strong>2. Step back slightly</strong> so your shoulders and pinching hand sit comfortably in the front camera view.</div>
          <div class="ps-guide-step"><strong>3. Private by design:</strong> camera frames are processed on-device and never leave your phone.</div>
        </div>
        <div class="ps-group" style="justify-content:center">
          <button class="ps-btn ps-btn-primary" data-modal="confirm-phone-hand" data-testid="confirm-phone-hand">Start Front Camera</button>
          <button class="ps-btn" data-modal="cancel-phone-hand" data-testid="cancel-phone-hand">Stay on Touch</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="confirm-phone-hand"]')?.addEventListener('click', () => {
      this.screen = this.phoneGuideReturnScreen;
      this.callbacks.onConfirmPhoneHand();
    });
    this.modalEl.querySelector('[data-modal="cancel-phone-hand"]')?.addEventListener('click', () => {
      this.screen = this.phoneGuideReturnScreen;
    });
  }

  private renderModesModal(twoPlayer: TwoPlayerState, bossFightEnabled = true): void {
    const sig = `modes:${twoPlayer.enabled}:${bossFightEnabled}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'modes-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:480px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <h2>Modes</h2>
          <button class="ps-btn" data-menu="back">Back</button>
        </div>
        <div class="ps-menu-grid-single">
          <button class="ps-btn ps-btn-primary" data-menu="story-campaign" data-testid="modes-story">Story Mode: Chapter 1</button>
          <button class="ps-btn" data-menu="daily" data-testid="menu-daily">Daily Challenge</button>
          <button class="ps-btn" data-menu="shoulders" data-testid="menu-shoulders">On Your Shoulders (5 Levels)</button>
          ${bossFightEnabled ? `<button class="ps-btn" data-menu="boss" data-testid="menu-boss">Boss Fight: King Gloop</button>` : ''}
          <button class="ps-btn ${twoPlayer.enabled ? 'ps-btn-active' : ''}" data-menu="two-player" data-testid="two-player-toggle">2P Versus: ${twoPlayer.enabled ? 'ON' : 'OFF'}</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
    });
    this.modalEl.querySelector('[data-menu="story-campaign"]')?.addEventListener('click', () => {
      this.screen = 'story';
    });
    this.modalEl.querySelector('[data-menu="daily"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onStartDaily();
    });
    this.modalEl.querySelector('[data-menu="shoulders"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onStartShoulders(0);
    });
    this.modalEl.querySelector('[data-menu="boss"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onStartBoss();
    });
    this.modalEl.querySelector('[data-menu="two-player"]')?.addEventListener('click', () => {
      this.callbacks.onToggleTwoPlayer();
    });
  }

  private renderCreateModal(): void {
    const sig = 'create-modal';
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'create-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:480px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <h2>Create</h2>
          <button class="ps-btn" data-menu="back">Back</button>
        </div>
        <div class="ps-menu-grid-single">
          <button class="ps-btn ps-btn-primary" data-menu="build" data-testid="menu-build">Build & Stack (Share Fortress)</button>
          <button class="ps-btn" data-menu="editor" data-testid="menu-editor">Level Editor</button>
          <button class="ps-btn" data-menu="sandbox" data-testid="menu-sandbox">Box Sandbox</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
    });
    this.modalEl.querySelector('[data-menu="story-campaign"]')?.addEventListener('click', () => {
      this.screen = 'story';
    });
    this.modalEl.querySelector('[data-menu="build"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onOpenBuildMode();
    });
    this.modalEl.querySelector('[data-menu="editor"]')?.addEventListener('click', () => {
      this.screen = 'editor';
      this.callbacks.onOpenEditor();
    });
    this.modalEl.querySelector('[data-menu="sandbox"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onOpenSandbox();
    });
  }

  private renderSettingsModal(opts: {
    inputKind: 'pointer' | 'hand' | 'replay';
    handedness: Handedness;
    slingshotHeight: SlingshotHeight;
    sensitivity: number;
    muted: boolean;
    musicVolume: number;
    voiceVolume: number;
    effectsVolume: number;
    subtitlesEnabled: boolean;
    featureFlags: FeatureFlags;
    showDebug: boolean;
    isPhone: boolean;
    storyLanguage: StoryLanguage;
  }): void {
    const flagSig = FEATURE_FLAG_SPECS.map((s) => `${s.key}=${opts.featureFlags[s.key]}`).join(',');
    const musicPct = Math.round(opts.musicVolume * 100);
    const voicePct = Math.round(opts.voiceVolume * 100);
    const effectsPct = Math.round(opts.effectsVolume * 100);
    const sig = `settings:${opts.inputKind}:${opts.isPhone}:${opts.handedness}:${opts.slingshotHeight}:${opts.sensitivity.toFixed(1)}:${opts.muted}:${musicPct}:${voicePct}:${effectsPct}:${opts.subtitlesEnabled}:${opts.showDebug}:${opts.storyLanguage}:${flagSig}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'settings-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    const inputToggleLabel =
      opts.inputKind === 'hand'
        ? opts.isPhone
          ? 'Switch to Touch'
          : 'Switch to Mouse'
        : opts.isPhone
          ? 'Hand Cam (Front)'
          : 'Use Hand Cam';

    const featureButtonsHtml = FEATURE_FLAG_SPECS.map((spec) => {
      const enabled = opts.featureFlags[spec.key];
      return `<button class="ps-btn ${enabled ? 'ps-btn-active' : ''}" data-feature-flag="${spec.key}" data-testid="${spec.testId}">${spec.label}: ${enabled ? 'ON' : 'OFF'}</button>`;
    }).join('');

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:680px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2>Settings</h2>
          <button class="ps-btn" data-menu="back">Back</button>
        </div>
        <div class="ps-settings-grid">
          <button class="ps-btn" data-menu="calibrate">Calibrate Hand</button>
          <button class="ps-btn" data-menu="calibrate-noise" data-testid="calibrate-noise-btn">Room Noise Cal</button>
          <button class="ps-btn" data-menu="handedness" data-testid="handedness-toggle">${opts.handedness === 'left' ? 'Left-Handed' : 'Right-Handed'}</button>
          <button class="ps-btn" data-menu="toggle-input" data-testid="input-toggle">${inputToggleLabel}</button>
          <button class="ps-btn" data-menu="slingshot-height" data-testid="slingshot-height-toggle">Height: ${opts.slingshotHeight.charAt(0).toUpperCase()}${opts.slingshotHeight.slice(1)}</button>
          <button class="ps-btn ${opts.muted ? 'ps-btn-active' : ''}" data-menu="mute" data-testid="mute-toggle">${opts.muted ? 'Sound: Muted' : 'Sound: On'}</button>
          <button class="ps-btn ${opts.showDebug ? 'ps-btn-active' : ''}" data-menu="debug" data-testid="debug-toggle">Debug (D): ${opts.showDebug ? 'ON' : 'OFF'}</button>
          <button class="ps-btn" data-menu="tutorial" data-testid="menu-tutorial">Tutorial</button>
          <button class="ps-btn" data-menu="story-language" data-testid="language-toggle">Dialogue: ${opts.storyLanguage === 'english' ? 'English' : 'Hinglish'}</button>
          <button class="ps-btn ${opts.subtitlesEnabled ? 'ps-btn-active' : ''}" data-menu="subtitles" data-testid="subtitles-toggle">Subtitles: ${opts.subtitlesEnabled ? 'ON' : 'OFF'}</button>
          ${featureButtonsHtml}
          <div class="ps-setting-tile" style="grid-column:1 / -1">
            <span style="font-weight:700;font-size:15px">Music Volume</span>
            <input type="range" min="0" max="100" step="5" value="${musicPct}" data-testid="music-volume-slider" style="width:160px;cursor:pointer" />
            <span data-testid="music-volume-value" style="font-weight:700;min-width:46px;text-align:right">${musicPct}%</span>
          </div>
          <div class="ps-setting-tile" style="grid-column:1 / -1">
            <span style="font-weight:700;font-size:15px">Voice Volume</span>
            <input type="range" min="0" max="100" step="5" value="${voicePct}" data-testid="voice-volume-slider" style="width:160px;cursor:pointer" />
            <span data-testid="voice-volume-value" style="font-weight:700;min-width:46px;text-align:right">${voicePct}%</span>
          </div>
          <div class="ps-setting-tile" style="grid-column:1 / -1">
            <span style="font-weight:700;font-size:15px">Effects Volume</span>
            <input type="range" min="0" max="100" step="5" value="${effectsPct}" data-testid="effects-volume-slider" style="width:160px;cursor:pointer" />
            <span data-testid="effects-volume-value" style="font-weight:700;min-width:46px;text-align:right">${effectsPct}%</span>
          </div>
          <div class="ps-setting-tile" style="grid-column:1 / -1">
            <span style="font-weight:700;font-size:15px">Sensitivity</span>
            <input type="range" min="${CONFIG.hand.sensitivityMin}" max="${CONFIG.hand.sensitivityMax}" step="${CONFIG.hand.sensitivityStep}" value="${opts.sensitivity.toFixed(1)}" data-testid="sensitivity-slider" style="width:160px;cursor:pointer" />
            <span data-testid="sensitivity-value" style="font-weight:700;min-width:42px;text-align:right">${opts.sensitivity.toFixed(1)}x</span>
          </div>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.screen = this.settingsReturnScreen;
    });
    this.modalEl.querySelector('[data-menu="calibrate"]')?.addEventListener('click', () => {
      this.screen = 'calibration';
      this.callbacks.onOpenCalibration();
    });
    this.modalEl.querySelector('[data-menu="calibrate-noise"]')?.addEventListener('click', () => {
      this.screen = 'noise-calibration';
      this.callbacks.onOpenNoiseCalibration();
    });
    this.modalEl.querySelector('[data-menu="handedness"]')?.addEventListener('click', () => {
      this.callbacks.onToggleHandedness();
    });
    this.modalEl.querySelector('[data-menu="toggle-input"]')?.addEventListener('click', () => {
      if (opts.inputKind === 'hand') {
        this.callbacks.onUseMouse();
      } else if (opts.isPhone) {
        this.phoneGuideReturnScreen = 'settings';
        this.screen = 'phone-hand-guide';
      } else {
        this.callbacks.onUseHand();
      }
    });
    this.modalEl.querySelector('[data-menu="slingshot-height"]')?.addEventListener('click', () => {
      this.callbacks.onCycleSlingshotHeight();
    });
    this.modalEl.querySelector('[data-menu="mute"]')?.addEventListener('click', () => {
      this.callbacks.onToggleMute();
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-feature-flag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.featureFlag as FeatureFlagKey;
        this.callbacks.onToggleFeature(key);
      });
    });
    this.modalEl.querySelector('[data-menu="debug"]')?.addEventListener('click', () => {
      this.callbacks.onToggleDebug();
    });
    this.modalEl.querySelector('[data-menu="tutorial"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onStartTutorial();
    });
    this.modalEl.querySelector('[data-menu="story-language"]')?.addEventListener('click', () => {
      this.callbacks.onToggleStoryLanguage();
    });
    this.modalEl.querySelector('[data-menu="subtitles"]')?.addEventListener('click', () => {
      this.callbacks.onToggleSubtitles();
    });

    const musicSlider = this.modalEl.querySelector<HTMLInputElement>('[data-testid="music-volume-slider"]');
    musicSlider?.addEventListener('input', () => {
      const val = Number(musicSlider.value);
      if (Number.isFinite(val)) this.callbacks.onChangeMusicVolume(val / 100);
    });
    const voiceSlider = this.modalEl.querySelector<HTMLInputElement>('[data-testid="voice-volume-slider"]');
    voiceSlider?.addEventListener('input', () => {
      const val = Number(voiceSlider.value);
      if (Number.isFinite(val)) this.callbacks.onChangeVoiceVolume(val / 100);
    });
    const effectsSlider = this.modalEl.querySelector<HTMLInputElement>('[data-testid="effects-volume-slider"]');
    effectsSlider?.addEventListener('input', () => {
      const val = Number(effectsSlider.value);
      if (Number.isFinite(val)) this.callbacks.onChangeEffectsVolume(val / 100);
    });

    const slider = this.modalEl.querySelector<HTMLInputElement>('[data-testid="sensitivity-slider"]');
    slider?.addEventListener('input', () => {
      const val = Number(slider.value);
      if (Number.isFinite(val)) {
        this.callbacks.onChangeSensitivity(val);
      }
    });
  }

  private renderHandStatusModal(
    status: HandStatus,
    detail: string | null,
    modelProgress = 0,
    isPhone = false,
  ): void {
    const pct = Math.round(Math.max(0, Math.min(1, modelProgress)) * 100);
    const sig = `hand:${status}:${detail ?? ''}:${status === 'loading' ? pct : 0}:${isPhone}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = `hand-status-${status}`;
    if (this.modalEl.dataset.sig === sig) {
      return;
    }
    this.modalEl.dataset.sig = sig;
    let title = 'Starting Hand Tracking...';
    let message = 'Loading local MediaPipe HandLandmarker model and opening webcam...';
    const pointerBtnLabel = isPhone ? 'Play with Touch' : 'Play with Mouse';

    if (status === 'permission_denied') {
      title = 'Camera Permission Denied';
      message = isPhone
        ? 'Camera access was denied (make sure you opened Pinch Siege over HTTPS, then allow Camera in Safari aA or Android Chrome Site Settings). Camera frames never leave your device, or you can play with Touch right now.'
        : 'Pinch Siege could not access your webcam because camera permission was denied. Camera frames never leave your device. You can allow camera access in your browser settings or play with your mouse right now.';
    } else if (status === 'no_camera') {
      title = 'No Camera Detected';
      message = isPhone
        ? 'No working front camera was detected. You can play right away using Touch.'
        : 'No working webcam was found on this device. You can plug in a camera later or play with your mouse right now.';
    } else if (status === 'camera_interrupted') {
      title = 'Camera Paused or Interrupted';
      message =
        'Your front camera was stopped by a phone call, tab switch, or another app. Tap Resume Camera when ready or keep playing with Touch.';
    } else if (status === 'model_failed') {
      title = 'Hand Model Failed to Load';
      message = `The local hand tracking model failed to initialize. You can play with ${isPhone ? 'Touch' : 'your mouse'} instead.`;
    }

    const progressHtml =
      status === 'loading'
        ? `
        <div style="margin:12px 0 16px 0" data-testid="model-loading-bar">
          <div style="display:flex;justify-content:space-between;font-size:13px;color:#cbd5e1;margin-bottom:6px">
            <span>HandLandmarker Model</span>
            <span>${pct}%</span>
          </div>
          <div style="width:100%;height:12px;background:#1e293b;border-radius:999px;overflow:hidden;border:1px solid #334155">
            <div style="width:${pct}%;height:100%;background:linear-gradient(90deg,#38bdf8,#4ade80);transition:width 0.12s linear"></div>
          </div>
        </div>`
        : '';

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:520px">
        <h2>${title}</h2>
        <p>${message}</p>
        ${progressHtml}
        ${detail ? `<div class="ps-error">${escapeHtml(detail)}</div>` : ''}
        <div class="ps-group">
          <button class="ps-btn ps-btn-primary" data-modal="play-mouse">${pointerBtnLabel}</button>
          ${status !== 'loading' ? `<button class="ps-btn" data-modal="retry-hand">${status === 'camera_interrupted' ? 'Resume Camera' : 'Retry Camera'}</button>` : ''}
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="play-mouse"]')?.addEventListener('click', () => {
      this.callbacks.onUseMouse();
    });
    this.modalEl.querySelector('[data-modal="retry-hand"]')?.addEventListener('click', () => {
      this.callbacks.onUseHand();
    });
  }

  private renderLevelSelectModal(
    levels: readonly LevelDefinition[],
    customLevels: readonly LevelDefinition[],
    progress: ProgressMap,
    isPhone = false,
  ): void {
    const sig = `levels:${levels.length}:${customLevels.map((l) => l.id).join(',')}:${isPhone}:${JSON.stringify(progress)}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'level-select-modal';
    if (this.modalEl.dataset.sig === sig) {
      return;
    }
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    const builtInCards = levels.map((lvl, idx) => {
      const unlocked = isLevelUnlocked(idx, levels, progress);
      const p = progress[lvl.id];
      const stars = p?.stars ?? 0;
      const starIcons = '★'.repeat(stars) + '☆'.repeat(3 - stars);
      return `
        <button class="ps-level-card ${unlocked ? 'ps-tilt-card' : ''}" data-level-id="${escapeHtml(lvl.id)}" ${unlocked ? '' : 'disabled data-locked="true"'}>
          <div class="ps-tilt-inner">
            <div class="ps-tilt-glare" aria-hidden="true"></div>
            ${buildLevelPreviewSvg(lvl)}
            <div class="ps-tilt-overlay" style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#94a3b8">
              <span>Level ${idx + 1}</span>
              <span>${unlocked ? `Best: ${p?.bestScore ?? 0}` : '🔒 Locked'}</span>
            </div>
            <div class="ps-tilt-overlay" style="font-weight:800;font-size:15px">${escapeHtml(lvl.name)}</div>
            <div class="ps-stars ps-tilt-overlay">${unlocked ? starIcons : '🔒'}</div>
          </div>
          ${unlocked ? `<div class="ps-tilt-tooltip" aria-hidden="true">Play ${escapeHtml(lvl.name)}</div>` : ''}
        </button>
      `;
    });

    const customCards = customLevels.map((lvl) => {
      const p = progress[lvl.id];
      const stars = p?.stars ?? 0;
      const starIcons = '★'.repeat(stars) + '☆'.repeat(3 - stars);
      return `
        <button class="ps-level-card ps-tilt-card" data-level-id="${escapeHtml(lvl.id)}">
          <div class="ps-tilt-inner">
            <div class="ps-tilt-glare" aria-hidden="true"></div>
            ${buildLevelPreviewSvg(lvl)}
            <div class="ps-tilt-overlay" style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#94a3b8">
              <span>Custom</span>
              <span>Best: ${p?.bestScore ?? 0}</span>
            </div>
            <div class="ps-tilt-overlay" style="font-weight:800;font-size:15px">${escapeHtml(lvl.name)}</div>
            <div class="ps-stars ps-tilt-overlay">${starIcons}</div>
          </div>
          <div class="ps-tilt-tooltip" aria-hidden="true">Play ${escapeHtml(lvl.name)}</div>
        </button>
      `;
    });

    this.modalEl.innerHTML = `
      <div class="ps-panel">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h2>Select Level</h2>
          <button class="ps-btn" data-modal="close">Back</button>
        </div>
        <div class="ps-level-grid">${builtInCards.join('')}${customCards.join('')}</div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="close"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'main-menu';
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-level-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const id = btn.dataset.levelId;
        const found = [...levels, ...customLevels].find((l) => l.id === id);
        if (found) {
          this.cleanupMotionWidgets();
          this.screen = 'playing';
          this.testingFromEditor = false;
          this.callbacks.onSelectLevel(found);
        }
      });
    });

    const gridEl = this.modalEl.querySelector<HTMLElement>('.ps-level-grid');
    if (gridEl) {
      this.motionWidgets.push(
        new TiltedCardGroupController(gridEl, {
          isTouchDevice: isPhone,
          rotateAmplitude: 11,
          scaleOnHover: 1.04,
        }),
      );
    }
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
  }

  private renderGalleryModal(isPhone = false): void {
    const sig = `gallery:${isPhone}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'gallery-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    const cardsHtml = WINTER_GALLERY_CARDS.map(
      (c) => `
      <div class="ps-gallery-card ps-tilt-card" data-gallery-id="${escapeHtml(c.id)}" tabindex="0">
        <div class="ps-tilt-inner">
          <div class="ps-tilt-glare" aria-hidden="true"></div>
          <img class="ps-gallery-art" src="${c.imageSrc}" alt="${escapeHtml(c.name)}" />
          <div class="ps-tilt-overlay" style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
            <span style="font-weight:800;font-size:15px">${escapeHtml(c.name)}</span>
            <span class="ps-gallery-badge" style="border-color:${c.badgeColor}">${escapeHtml(c.role)}</span>
          </div>
          <p class="ps-tilt-overlay" style="margin:2px 0 0 0;font-size:12px;color:#cbd5e1;line-height:1.35">${escapeHtml(c.ability)}</p>
        </div>
        <div class="ps-tilt-tooltip" aria-hidden="true">${escapeHtml(c.name)} • ${escapeHtml(c.role)}</div>
      </div>
    `,
    ).join('');

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:860px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h2>Winter Cast Gallery</h2>
          <button class="ps-btn" data-menu="back" data-testid="gallery-back">Back</button>
        </div>
        <p style="margin-bottom:8px">Original winter characters. Tilt cards with mouse or hand cursor.</p>
        <div class="ps-gallery-grid" data-testid="gallery-grid">${cardsHtml}</div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'main-menu';
    });

    const gridEl = this.modalEl.querySelector<HTMLElement>('[data-testid="gallery-grid"]');
    if (gridEl) {
      this.motionWidgets.push(
        new TiltedCardGroupController(gridEl, {
          isTouchDevice: isPhone,
          rotateAmplitude: 14,
          scaleOnHover: 1.07,
        }),
      );
    }
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
  }

  private renderStoryModal(
    storyProgress: ProgressMap,
    storyLanguage: StoryLanguage,
    isPhone: boolean,
  ): void {
    const sig = `story:${storyLanguage}:${isPhone}:${JSON.stringify(storyProgress)}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'story-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    const catalog = getStoryCatalog();
    const chaptersHtml = STORY_CHAPTERS.map((ch, chIdx) => {
      const unlocked = isChapterUnlocked(chIdx, STORY_CHAPTERS, storyProgress);
      const completed = isChapterCompleted(ch, storyProgress);
      const title = storyLanguage === 'english' ? ch.titleEnglish : ch.titleHinglish;
      const subtitle = storyLanguage === 'english' ? ch.subtitleEnglish : ch.subtitleHinglish;
      const statusBadge = !ch.implemented
        ? unlocked
          ? '🔜 Coming Next'
          : `🔒 Unlocks after Chapter ${chIdx}`
        : completed
          ? '✓ Cleared'
          : unlocked
            ? '● Unlocked'
            : `🔒 Unlocks after Chapter ${chIdx}`;

      const levelsHtml = ch.implemented
        ? `
          <div class="ps-level-grid" style="margin-top:10px">
            ${ch.levels
              .map((lvl, lvlIdx) => {
                const lvlUnlocked = isStoryLevelUnlocked(chIdx, lvlIdx, STORY_CHAPTERS, storyProgress);
                const entry = storyProgress[lvl.id];
                const stars = entry?.stars ?? 0;
                const starIcons = '★'.repeat(stars) + '☆'.repeat(3 - stars);
                return `
                  <button class="ps-level-card ${lvlUnlocked ? 'ps-tilt-card' : ''}" data-story-level-id="${escapeHtml(lvl.id)}" data-testid="story-level-${escapeHtml(lvl.id)}" ${lvlUnlocked ? '' : 'disabled data-locked="true"'}>
                    <div class="ps-tilt-inner">
                      <div class="ps-tilt-glare" aria-hidden="true"></div>
                      ${buildLevelPreviewSvg(lvl)}
                      <div class="ps-tilt-overlay" style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#94a3b8">
                        <span>Stage ${chIdx + 1}.${lvlIdx + 1}</span>
                        <span>${lvlUnlocked ? `Best: ${entry?.bestScore ?? 0}` : '🔒 Locked'}</span>
                      </div>
                      <div class="ps-tilt-overlay" style="font-weight:800;font-size:14px">${escapeHtml(lvl.name)}</div>
                      <div class="ps-stars ps-tilt-overlay">${lvlUnlocked ? starIcons : '🔒'}</div>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
        : `<div style="margin-top:8px;font-size:12px;color:#94a3b8">Play and defeat ${escapeHtml(STORY_CHAPTERS[chIdx - 1]?.villainName ?? 'Chapter 1')} first — Chapters unlock strictly in order.</div>`;

      return `
        <div class="ps-chapter-card ${unlocked && ch.implemented ? '' : 'ps-chapter-locked'}" data-testid="story-chapter-${escapeHtml(ch.id)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;font-weight:800;color:#7dd3fc;text-transform:uppercase">${escapeHtml(ch.numberLabel)} • ${escapeHtml(ch.villainName)}</div>
              <h3 style="margin:2px 0 4px 0;font-size:18px">${escapeHtml(title)}</h3>
            </div>
            <span class="ps-gallery-badge" data-testid="chapter-status-${escapeHtml(ch.id)}">${statusBadge}</span>
          </div>
          <p style="margin:0;font-size:13px;color:#cbd5e1">${escapeHtml(subtitle)}</p>
          ${levelsHtml}
        </div>
      `;
    }).join('');

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:860px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <div>
            <h2 style="margin:0">Story Mode</h2>
            <div style="font-size:12px;color:#93c5fd;margin-top:2px" data-testid="story-satire-notice">${escapeHtml(catalog.satireNotice)}</div>
          </div>
          <div class="ps-group">
            <button class="ps-btn" data-story="toggle-lang" data-testid="story-language-toggle">Language: ${storyLanguage === 'english' ? 'English' : 'Hinglish'}</button>
            <button class="ps-btn" data-story="open-recaps" data-testid="story-open-recaps">Recaps</button>
            <button class="ps-btn" data-menu="back" data-testid="story-back">Back</button>
          </div>
        </div>
        <div style="margin-top:12px">${chaptersHtml}</div>
      </div>
    `;

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'main-menu';
    });
    this.modalEl.querySelector('[data-story="toggle-lang"]')?.addEventListener('click', () => {
      this.callbacks.onToggleStoryLanguage();
    });
    this.modalEl.querySelector('[data-story="open-recaps"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'recaps';
    });
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-story-level-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const id = btn.dataset.storyLevelId;
        for (const ch of STORY_CHAPTERS) {
          const found = ch.levels.find((l) => l.id === id);
          if (found) {
            this.cleanupMotionWidgets();
            this.lastTriggeredBeatKey = null;
            this.screen = 'playing';
            this.testingFromEditor = false;
            this.callbacks.onSelectLevel(found);
            return;
          }
        }
      });
    });

    const storyGrid = this.modalEl.querySelector<HTMLElement>('.ps-level-grid');
    if (storyGrid) {
      this.motionWidgets.push(
        new TiltedCardGroupController(storyGrid, {
          isTouchDevice: isPhone,
          rotateAmplitude: 10,
          scaleOnHover: 1.04,
        }),
      );
    }
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
  }

  private renderRecapsModal(levels: readonly LevelDefinition[]): void {
    const sig = 'recaps-modal';
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'recaps-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    const cardsHtml = CHAPTER_RECAP_CARDS.map(
      (c, idx) => `
      <div class="ps-swap-card" data-recap-card="${idx}" data-testid="recap-card-${idx}">
        <img class="ps-swap-card-art" src="${c.imageSrc}" alt="${escapeHtml(c.title)}" />
        <div class="ps-swap-card-body">
          <div class="ps-swap-chip">${escapeHtml(c.chapterLabel)}</div>
          <h3 class="ps-swap-title">${escapeHtml(c.title)}</h3>
          <p class="ps-swap-summary">${escapeHtml(c.summary)}</p>
        </div>
      </div>
    `,
    ).join('');

    this.recapFrontIndex = 0;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:560px;text-align:center">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h2>Chapter Recaps</h2>
          <button class="ps-btn" data-menu="back" data-testid="recaps-back">Back</button>
        </div>
        <div style="font-size:12px;color:#93c5fd;margin-top:2px" data-testid="satire-notice">Fictional satire • Tap deck or Next Recap to advance (no auto timer)</div>
        <div class="ps-cardswap-stage" data-testid="cardswap-stage" role="button" tabindex="0" aria-label="Tap to swap recap card">
          <div class="ps-cardswap-stack">${cardsHtml}</div>
        </div>
        <div style="font-size:13px;color:#cbd5e1;margin-bottom:10px" data-testid="recap-counter">Chapter 1 of ${CHAPTER_RECAP_CARDS.length}</div>
        <div class="ps-group" style="justify-content:center">
          <button class="ps-btn" data-recap="next" data-testid="recap-next">Next Recap →</button>
          <button class="ps-btn ps-btn-primary" data-recap="play-chapter" data-testid="recap-play-chapter">Play Chapter →</button>
          <button class="ps-btn" data-recap="preview-promotion" data-testid="preview-promotion-btn">Promotion Ceremony</button>
        </div>
      </div>
    `;

    const counterEl = this.modalEl.querySelector<HTMLElement>('[data-testid="recap-counter"]');
    const stageEl = this.modalEl.querySelector<HTMLElement>('[data-testid="cardswap-stage"]');
    let swapCtrl: CardSwapController | null = null;
    if (stageEl) {
      swapCtrl = new CardSwapController(stageEl, {
        cardDistance: 24,
        verticalDistance: 18,
        skewAmount: 3.5,
        onAdvance: (frontIdx) => {
          this.recapFrontIndex = frontIdx;
          if (counterEl) {
            counterEl.textContent = `Chapter ${frontIdx + 1} of ${CHAPTER_RECAP_CARDS.length}`;
          }
        },
      });
      this.motionWidgets.push(swapCtrl);
    }
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));

    this.modalEl.querySelector('[data-menu="back"]')?.addEventListener('click', () => {
      this.cleanupMotionWidgets();
      this.screen = 'main-menu';
    });
    this.modalEl.querySelector('[data-recap="next"]')?.addEventListener('click', () => {
      swapCtrl?.advance();
    });
    this.modalEl.querySelector('[data-recap="play-chapter"]')?.addEventListener('click', () => {
      const spec = CHAPTER_RECAP_CARDS[this.recapFrontIndex] ?? CHAPTER_RECAP_CARDS[0]!;
      const found = levels.find((l) => l.id === spec.levelId) ?? levels[0];
      if (found) {
        this.cleanupMotionWidgets();
        this.lastTriggeredBeatKey = null;
        this.screen = 'playing';
        this.callbacks.onSelectLevel(found);
      }
    });
    this.modalEl.querySelector('[data-recap="preview-promotion"]')?.addEventListener('click', () => {
      const offices = getStoryCatalog().offices;
      const idx = Math.min(offices.length - 1, Math.max(1, this.recapFrontIndex + 1));
      this.pendingPromotion = {
        fromOffice: offices[idx - 1]!,
        toOffice: offices[idx]!,
      };
      this.promotionReturnScreen = 'recaps';
      this.cleanupMotionWidgets();
      this.screen = 'promotion';
    });
  }

  private renderPromotionModal(): void {
    const promo = this.pendingPromotion;
    if (!promo) return;
    const sig = `promotion:${promo.fromOffice.id}:${promo.toOffice.id}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'promotion-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();

    this.motionWidgets.push(
      playPromotionCeremonyModal(this.modalEl, promo, () => {
        this.pendingPromotion = null;
        this.screen = this.promotionReturnScreen;
        this.cleanupMotionWidgets();
      }),
    );
  }

  private renderBanners(
    handMetrics: HandDebugMetrics | null,
    tutorial: TutorialProgress,
    clipNotice: string | null,
    challengeTargetScore: number | null,
    highlightOffer: { destroyedCount: number; scoreDelta: number } | null,
    savingClip: boolean,
    shoutEnabled: boolean,
    micStatus: MicStatus,
  ): void {
    const items: string[] = [];
    if (handMetrics?.status === 'ready') {
      if (handMetrics.lowLight) {
        items.push(`<div class="ps-warning" data-testid="warn-low-light">Low light detected — add room lighting for steadier tracking.</div>`);
      }
      if (handMetrics.handTooClose) {
        items.push(`<div class="ps-warning" data-testid="warn-too-close">Hand too close to camera — move back slightly.</div>`);
      }
    }

    if (shoutEnabled && (micStatus === 'denied' || micStatus === 'unavailable')) {
      items.push(
        `<div class="ps-warning" data-testid="warn-mic-denied">Mic ${micStatus} — pinch still detonates Bomb normally.</div>`,
      );
    }

    if (highlightOffer && this.screen === 'playing') {
      items.push(
        `<button class="ps-btn ps-btn-primary" style="min-height:48px;padding:10px 20px;font-size:15px" data-banner-act="save-highlight" data-testid="save-highlight-btn" ${savingClip ? 'disabled' : ''}>${savingClip ? 'Recording Highlight...' : `Save highlight (${highlightOffer.destroyedCount} smashed!)`}</button>`,
      );
    }

    if (challengeTargetScore !== null && this.screen === 'playing') {
      items.push(
        `<div class="ps-info-banner" data-testid="challenge-banner">Challenge Mode: Beat ${challengeTargetScore} pts (Ghost Active)</div>`,
      );
    }

    if (tutorial.active && this.screen === 'playing') {
      const check = (done: boolean, label: string) => `${done ? '✓' : '○'} ${label}`;
      items.push(
        `<div class="ps-info-banner" data-testid="tutorial-banner">Tutorial: ${check(tutorial.pinched, '1. Pinch near pouch')} → ${check(tutorial.pulled, '2. Pull back')} → ${check(tutorial.released, '3. Release to fire!')}</div>`,
      );
    }

    if (clipNotice) {
      items.push(`<div class="ps-info-banner" data-testid="clip-notice">${escapeHtml(clipNotice)}</div>`);
    }

    const html = items.join('');
    if (this.bannersEl.dataset.sig !== html) {
      this.bannersEl.dataset.sig = html;
      this.bannersEl.innerHTML = html;
      this.bannersEl
        .querySelector('[data-banner-act="save-highlight"]')
        ?.addEventListener('click', () => {
          this.callbacks.onSaveHighlight();
        });
    }
  }

  private renderPauseModal(hasLastShot: boolean, hasHighlight: boolean, savingClip: boolean): void {
    const sig = `pause-modal:${hasLastShot}:${hasHighlight}:${savingClip}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'pause-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:520px;text-align:center">
        <h2>Game Paused</h2>
        <p>Hold an open palm for 10 s or hover any button for 1 s to select without a mouse.</p>
        <div class="ps-menu-grid">
          <button class="ps-btn ps-btn-primary" style="grid-column:1 / -1" data-modal="resume">Resume</button>
          <button class="ps-btn" data-modal="restart">Restart</button>
          <button class="ps-btn" data-modal="levels">Levels</button>
          <button class="ps-btn" data-modal="settings">Settings</button>
          <button class="ps-btn" data-modal="save-shot" data-testid="save-shot-btn" ${!hasLastShot || savingClip ? 'disabled' : ''}>${savingClip ? 'Saving...' : 'Save Last Shot'}</button>
          ${hasHighlight ? `<button class="ps-btn" style="grid-column:1 / -1;border-color:rgba(56,189,248,0.65)" data-modal="save-highlight" data-testid="save-highlight-modal-btn" ${savingClip ? 'disabled' : ''}>${savingClip ? 'Saving...' : 'Save Highlight (1080×1920)'}</button>` : ''}
          <button class="ps-btn" style="grid-column:1 / -1" data-modal="main-menu">Main Menu</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="save-highlight"]')?.addEventListener('click', () => {
      this.callbacks.onSaveHighlight();
    });

    this.modalEl.querySelector('[data-modal="resume"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onResumeGame();
    });
    this.modalEl.querySelector('[data-modal="restart"]')?.addEventListener('click', () => {
      this.screen = 'playing';
      this.callbacks.onResumeGame();
      this.callbacks.onRestart();
    });
    this.modalEl.querySelector('[data-modal="levels"]')?.addEventListener('click', () => {
      this.screen = 'levels';
      this.callbacks.onResumeGame();
    });
    this.modalEl.querySelector('[data-modal="settings"]')?.addEventListener('click', () => {
      this.settingsReturnScreen = 'pause';
      this.screen = 'settings';
    });
    this.modalEl.querySelector('[data-modal="save-shot"]')?.addEventListener('click', () => {
      this.callbacks.onSaveLastShot();
    });
    this.modalEl.querySelector('[data-modal="main-menu"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
      this.callbacks.onGoMainMenu();
    });
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
  }

  private renderCalibrationModal(
    calibration: CalibrationSnapshot,
    handMetrics: HandDebugMetrics | null,
    inputKind: 'pointer' | 'hand' | 'replay',
  ): void {
    const ratioStr =
      handMetrics && Number.isFinite(handMetrics.pinchRatio)
        ? handMetrics.pinchRatio.toFixed(2)
        : 'n/a';
    const sig = `cal:${calibration.completedCycles}:${calibration.phase}:${ratioStr}:${inputKind}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'calibration-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    const promptText =
      calibration.phase === 'done'
        ? `Calibration complete! Computed on=${calibration.result?.onThreshold}, off=${calibration.result?.offThreshold}.`
        : calibration.phase === 'pinch'
          ? 'Pinch your thumb and index finger together firmly.'
          : 'Now open your fingers wide.';

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:520px">
        <h2>Hand Pinch Calibration (${calibration.completedCycles} / ${calibration.targetCycles})</h2>
        <p>${promptText}</p>
        <p style="font-size:13px;color:#94a3b8">Live pinch ratio: <strong>${ratioStr}</strong> ${inputKind !== 'hand' ? '(Switch to Hand Cam in Settings for live hand samples)' : ''}</p>
        <div class="ps-group">
          ${
            calibration.result
              ? `<button class="ps-btn ps-btn-primary" data-modal="apply-cal">Apply Thresholds</button>`
              : ''
          }
          <button class="ps-btn" data-modal="reset-cal">Reset</button>
          <button class="ps-btn" data-modal="close-cal">Close</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="apply-cal"]')?.addEventListener('click', () => {
      if (calibration.result) {
        this.callbacks.onApplyCalibration(calibration.result);
        this.screen = 'settings';
      }
    });
    this.modalEl.querySelector('[data-modal="reset-cal"]')?.addEventListener('click', () => {
      this.callbacks.onResetCalibration();
    });
    this.modalEl.querySelector('[data-modal="close-cal"]')?.addEventListener('click', () => {
      this.screen = 'settings';
      this.callbacks.onCloseCalibration();
    });
  }

  private renderNoiseCalibrationModal(
    cal: NoiseCalibrationSnapshot,
    micStatus: MicStatus,
    micErrorDetail: string | null,
    currentThreshold: number,
  ): void {
    const pct = Math.round(cal.progress * 100);
    const rmsPct = Math.min(100, Math.round(cal.latestRms * 250));
    const sig = `noisecal:${cal.phase}:${pct}:${Math.round(rmsPct / 4)}:${micStatus}:${currentThreshold.toFixed(3)}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'noise-cal-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    const statusLine =
      micStatus === 'ready'
        ? 'Microphone ready (WebAudio RMS volume only — no recording or speech recognition).'
        : micStatus === 'denied' || micStatus === 'unavailable'
          ? `Mic ${micStatus}${micErrorDetail ? ` (${escapeHtml(micErrorDetail)})` : ''}. A pinch still detonates Bomb!`
          : 'Starting microphone volume monitor...';

    const resultLine = cal.result
      ? `Calibrated noise floor: ${cal.result.noiseFloor.toFixed(3)} → shout threshold: ${cal.result.threshold.toFixed(3)}`
      : cal.phase === 'sampling'
        ? `Stay quiet to measure room noise... ${pct}%`
        : `Current shout threshold: ${currentThreshold.toFixed(3)}`;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:540px">
        <h2>Room Noise Calibration</h2>
        <p>${statusLine}</p>
        <p data-testid="noise-cal-status" style="font-weight:700;color:#bae6fd">${resultLine}</p>
        <div style="width:100%;height:14px;border-radius:999px;background:rgba(15,23,42,0.75);overflow:hidden;border:1px solid rgba(148,163,184,0.35);margin:10px 0 16px">
          <div style="height:100%;width:${rmsPct}%;background:#38bdf8;transition:width 80ms linear"></div>
        </div>
        <div class="ps-group">
          <button class="ps-btn" data-modal="start-noise-cal" data-testid="start-noise-cal-btn" ${micStatus !== 'ready' ? 'disabled' : ''}>${cal.phase === 'sampling' ? 'Sampling...' : 'Sample Room Noise (2s)'}</button>
          ${cal.result ? `<button class="ps-btn ps-btn-primary" data-modal="apply-noise-cal" data-testid="apply-noise-cal-btn">Apply Threshold</button>` : ''}
          <button class="ps-btn" data-modal="close-noise-cal" data-testid="close-noise-cal-btn">Back</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="start-noise-cal"]')?.addEventListener('click', () => {
      this.callbacks.onStartNoiseCalibration();
    });
    this.modalEl.querySelector('[data-modal="apply-noise-cal"]')?.addEventListener('click', () => {
      if (cal.result) {
        this.callbacks.onApplyNoiseCalibration(cal.result);
        this.screen = 'settings';
      }
    });
    this.modalEl.querySelector('[data-modal="close-noise-cal"]')?.addEventListener('click', () => {
      this.screen = 'settings';
      this.callbacks.onCloseNoiseCalibration();
    });
  }

  private renderBuildShareModal(url: string): void {
    const sig = `build-share:${url}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'build-share-modal';
    if (this.modalEl.dataset.sig === sig) return;
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:540px;text-align:center">
        <h2>Fortress Link Ready!</h2>
        <p>Your structure passed validation and settled cleanly. Send this link so a friend can attack it—no server or camera data included.</p>
        <input class="ps-input" style="width:100%;box-sizing:border-box;font-size:12px" readonly value="${escapeHtml(url)}" data-testid="build-share-input" />
        <div class="ps-group" style="margin-top:16px;justify-content:center">
          <button class="ps-btn ps-btn-primary" data-modal="close-build-share" data-testid="build-share-close">Keep Building</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="close-build-share"]')?.addEventListener('click', () => {
      this.callbacks.onDismissBuildShare();
    });
  }

  private renderBuildBar(build: NonNullable<GameRenderState['build']>): void {
    const canShare = build.stable && build.validationErrors.length === 0;
    const sig = `buildbar:${build.budgetUsed}:${build.blocksCount}:${build.gloopsCount}:${canShare}:${build.twoHandRotating}:${build.validationErrors.join('|')}`;
    if (this.editorBarEl.dataset.sig === sig) return;
    this.editorBarEl.dataset.sig = sig;

    const pieces: Array<{ kind: BuildPieceKind; label: string }> = [
      { kind: 'wood-pillar', label: `+Wood (${CONFIG.build.costs.wood})` },
      { kind: 'wood-beam', label: `+Beam (${CONFIG.build.costs.wood})` },
      { kind: 'glass', label: `+Glass (${CONFIG.build.costs.glass})` },
      { kind: 'stone', label: `+Stone (${CONFIG.build.costs.stone})` },
      { kind: 'tnt', label: `+TNT (${CONFIG.build.costs.tnt})` },
      { kind: 'gloop', label: `+Gloop (${CONFIG.build.costs.gloop})` },
    ];

    const buttonsHtml = pieces
      .map(
        (p) =>
          `<button class="ps-btn ps-btn-compact" data-build-spawn="${p.kind}" data-testid="build-spawn-${p.kind}">${p.label}</button>`,
      )
      .join('');

    const hintMsg = build.twoHandRotating
      ? 'Rotating with 2nd hand!'
      : !canShare && build.validationErrors.length > 0
        ? build.validationErrors[0]!
        : !canShare
          ? `Settling (${build.stableTicks}/${build.stableRequiredTicks})...`
          : 'Pinch blocks to stack • 2nd hand rotates';

    this.editorBarEl.innerHTML = `
      ${buttonsHtml}
      <button class="ps-btn ps-btn-compact" data-build-act="remove-last" data-testid="build-remove-last">Undo</button>
      <span style="color:#bae6fd;font-size:12px;font-weight:700" data-testid="build-status-text">${escapeHtml(hintMsg)}</span>
      <button class="ps-btn ps-btn-compact ps-btn-primary" data-build-act="share" data-testid="share-build-btn" ${canShare ? '' : 'disabled'}>Share Fortress</button>
    `;

    this.editorBarEl.querySelectorAll<HTMLButtonElement>('[data-build-spawn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onSpawnBuildPiece(btn.dataset.buildSpawn as BuildPieceKind);
      });
    });
    this.editorBarEl.querySelector('[data-build-act="remove-last"]')?.addEventListener('click', () => {
      this.callbacks.onRemoveLastBuildPiece();
    });
    this.editorBarEl.querySelector('[data-build-act="share"]')?.addEventListener('click', () => {
      this.callbacks.onShareBuildLink();
    });
  }

  private renderChallengeErrorModal(message: string): void {
    const sig = `challenge-error:${message}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'challenge-error-modal';
    if (this.modalEl.dataset.sig === sig) {
      return;
    }
    this.modalEl.dataset.sig = sig;

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:520px;text-align:center">
        <h2>Challenge Link Rejected</h2>
        <div class="ps-error" data-testid="challenge-error-message">${escapeHtml(message)}</div>
        <div class="ps-menu-grid-single" style="margin-top:16px">
          <button class="ps-btn ps-btn-primary" data-modal="dismiss-challenge-err" data-testid="challenge-error-close">Back to Main Menu</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('[data-modal="dismiss-challenge-err"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
      this.callbacks.onDismissChallengeError();
    });
  }

  private renderResultModal(
    state: GameRenderState,
    levels: readonly LevelDefinition[],
    storyProgress: ProgressMap,
    twoPlayer: TwoPlayerState,
    hasLastShot: boolean,
    hasHighlight: boolean,
    savingClip: boolean,
    challengeTargetScore: number | null,
    challengeShareUrl: string | null,
    canChallenge: boolean,
  ): void {
    const sig = `result:${state.levelId}:${state.status}:${state.score}:${state.stars}:${twoPlayer.enabled}:${twoPlayer.scores.join(',')}:${hasLastShot}:${hasHighlight}:${savingClip}:${challengeTargetScore}:${challengeShareUrl ?? ''}:${canChallenge}`;
    this.modalEl.style.display = 'flex';
    this.modalEl.dataset.testid = 'result-modal';
    if (this.modalEl.dataset.sig === sig) {
      return;
    }
    this.modalEl.dataset.sig = sig;
    this.cleanupMotionWidgets();
    const won = state.status === 'won';
    const stars = won ? state.stars : 0;
    const storyChapter = findStoryChapterForLevel(state.levelId);
    const storyPromo = won ? getStoryChapterPromotion(state.levelId, storyProgress) : null;
    const earnedPromotion = won
      ? storyPromo
        ? { fromOffice: storyPromo.fromOffice, toOffice: storyPromo.toOffice }
        : getPromotionForCompletedLevel(state.levelId)
      : null;
    const activeList =
      state.mode === 'shoulders'
        ? SHOULDERS_LEVELS
        : storyChapter
          ? storyChapter.levels
          : levels;
    const hasNext =
      won &&
      state.levelId !== null &&
      activeList.findIndex((l) => l.id === state.levelId) >= 0 &&
      activeList.findIndex((l) => l.id === state.levelId) < activeList.length - 1;

    const twoPlayerText = twoPlayer.enabled
      ? `<p style="color:#38bdf8;font-weight:700">2P Match: P1 ${twoPlayer.scores[0]} vs P2 ${twoPlayer.scores[1]}</p>`
      : '';

    let challengeComparisonHtml = '';
    if (challengeTargetScore !== null) {
      if (state.score > challengeTargetScore) {
        challengeComparisonHtml = `<p style="color:#4ade80;font-weight:800" data-testid="challenge-outcome">You beat your friend! (${state.score} vs ${challengeTargetScore})</p>`;
      } else if (state.score === challengeTargetScore) {
        challengeComparisonHtml = `<p style="color:#facc15;font-weight:800" data-testid="challenge-outcome">Dead heat! Tied at ${state.score} pts</p>`;
      } else {
        challengeComparisonHtml = `<p style="color:#f87171;font-weight:800" data-testid="challenge-outcome">Friend leads (${state.score} vs ${challengeTargetScore}) — try again!</p>`;
      }
    }

    const shareBoxHtml = challengeShareUrl
      ? `
        <div style="margin-top:12px;text-align:left" data-testid="challenge-link-box">
          <div style="font-size:12px;color:#94a3b8;margin-bottom:4px">Share this link (contains level, seed & shot vectors only — zero camera data):</div>
          <input class="ps-input" style="width:100%;box-sizing:border-box;font-size:12px" readonly value="${escapeHtml(challengeShareUrl)}" data-testid="challenge-link-input" />
        </div>
      `
      : '';

    this.modalEl.innerHTML = `
      <div class="ps-panel" style="max-width:500px;text-align:center">
        <h2>${won ? 'Level Cleared!' : 'Out of Projectiles'}</h2>
        <div class="ps-stars" style="font-size:34px;margin:10px 0" data-testid="result-stars">
          <span class="ps-result-star" data-result-star="0">${stars >= 1 ? '★' : '☆'}</span>
          <span class="ps-result-star" data-result-star="1">${stars >= 2 ? '★' : '☆'}</span>
          <span class="ps-result-star" data-result-star="2">${stars >= 3 ? '★' : '☆'}</span>
        </div>
        ${twoPlayerText}
        ${challengeComparisonHtml}
        <p style="font-size:18px;color:#f8fafc">Score: <strong data-testid="result-score-value">${state.score}</strong> <button class="ps-btn ps-btn-compact" style="margin-left:8px;vertical-align:middle" data-testid="result-skip-anim">Skip Anim</button></p>
        <div class="ps-menu-grid">
          ${earnedPromotion ? `<button class="ps-btn ps-btn-primary" style="grid-column:1 / -1" data-modal="promotion" data-testid="claim-promotion-btn">Claim Promotion: ${escapeHtml(earnedPromotion.toOffice.title)} →</button>` : ''}
          ${hasNext ? `<button class="ps-btn ${earnedPromotion ? '' : 'ps-btn-primary'}" style="grid-column:1 / -1" data-modal="next">Next Level</button>` : ''}
          ${canChallenge ? `<button class="ps-btn" style="grid-column:1 / -1;border-color:rgba(125,211,252,0.55)" data-modal="challenge" data-testid="challenge-friend-btn">Challenge a Friend</button>` : ''}
          ${hasHighlight ? `<button class="ps-btn" style="grid-column:1 / -1;border-color:rgba(250,204,21,0.55)" data-modal="save-highlight" data-testid="save-highlight-modal-btn" ${savingClip ? 'disabled' : ''}>${savingClip ? 'Saving...' : 'Save highlight (1080×1920)'}</button>` : ''}
          <button class="ps-btn" data-modal="replay">Replay</button>
          <button class="ps-btn" data-modal="levels">Levels</button>
          <button class="ps-btn" data-modal="save-shot" ${!hasLastShot || savingClip ? 'disabled' : ''}>${savingClip ? 'Saving...' : 'Save Last Shot'}</button>
          <button class="ps-btn" data-modal="main-menu">Main Menu</button>
        </div>
        ${shareBoxHtml}
      </div>
    `;

    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
    this.motionWidgets.push(playResultScoreStarsTimeline(this.modalEl, state.score, stars));

    this.modalEl.querySelector('[data-modal="promotion"]')?.addEventListener('click', () => {
      if (!earnedPromotion) return;
      this.pendingPromotion = earnedPromotion;
      this.promotionReturnScreen = hasNext ? 'levels' : 'main-menu';
      this.cleanupMotionWidgets();
      this.screen = 'promotion';
    });

    this.modalEl.querySelector('[data-modal="challenge"]')?.addEventListener('click', () => {
      this.callbacks.onCreateChallengeLink();
    });
    this.modalEl.querySelector('[data-modal="save-highlight"]')?.addEventListener('click', () => {
      this.callbacks.onSaveHighlight();
    });
    this.modalEl.querySelector('[data-modal="replay"]')?.addEventListener('click', () => {
      this.dismissedResultForTick = state.ticksElapsed;
      this.callbacks.onRestart();
    });
    this.modalEl.querySelector('[data-modal="next"]')?.addEventListener('click', () => {
      this.dismissedResultForTick = state.ticksElapsed;
      this.callbacks.onNextLevel();
    });
    this.modalEl.querySelector('[data-modal="levels"]')?.addEventListener('click', () => {
      this.screen = 'levels';
    });
    this.modalEl.querySelector('[data-modal="save-shot"]')?.addEventListener('click', () => {
      this.callbacks.onSaveLastShot();
    });
    this.modalEl.querySelector('[data-modal="main-menu"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
      this.callbacks.onGoMainMenu();
    });
    this.motionWidgets.push(playScreenTransitionTimeline(this.modalEl));
  }

  private renderEditorBar(editor: LevelEditorController): void {
    const tools: Array<{ id: EditorTool; label: string }> = [
      { id: 'select', label: 'Move/Select' },
      { id: 'delete', label: 'Delete' },
      { id: 'wood-pillar', label: '+ Wood Pillar' },
      { id: 'wood-beam', label: '+ Wood Beam' },
      { id: 'glass-panel', label: '+ Glass' },
      { id: 'stone-block', label: '+ Stone' },
      { id: 'gloop', label: '+ Gloop' },
      { id: 'tnt', label: '+ TNT' },
    ];

    const draft = editor.getDraft();
    const activeTool = editor.getTool();
    const projKinds: ProjectileKind[] = ['plain', 'splitter', 'dart', 'bomb', 'boomer'];

    const signature = `${activeTool}|${draft.name}|${draft.projectiles.join(',')}`;
    if (this.editorBarEl.dataset.sig === signature) {
      return;
    }
    this.editorBarEl.dataset.sig = signature;

    const toolButtons = tools
      .map(
        (t) =>
          `<button class="ps-btn ps-btn-compact ${activeTool === t.id ? 'ps-btn-active' : ''}" data-ed-tool="${t.id}">${t.label}</button>`,
      )
      .join('');

    const queueBadges = draft.projectiles
      .map(
        (p, idx) =>
          `<button class="ps-btn ps-btn-compact" data-ed-rem-proj="${idx}" title="Click to remove">${p} ×</button>`,
      )
      .join('');

    const addProjOptions = projKinds
      .map((k) => `<option value="${k}">${k}</option>`)
      .join('');

    this.editorBarEl.innerHTML = `
      <input class="ps-input" data-ed-name value="${escapeHtml(draft.name)}" placeholder="Level name" style="width:150px" />
      ${toolButtons}
      <span style="color:#94a3b8;font-size:12px">Queue:</span>
      ${queueBadges}
      <select class="ps-input" data-ed-proj-select>${addProjOptions}</select>
      <button class="ps-btn ps-btn-compact" data-ed-action="add-proj">+ Shot</button>
      <button class="ps-btn ps-btn-compact ps-btn-primary" data-ed-action="test">Test</button>
      <button class="ps-btn ps-btn-compact" data-ed-action="save">Save</button>
      <button class="ps-btn ps-btn-compact" data-ed-action="export">Export JSON</button>
      <button class="ps-btn ps-btn-compact" data-ed-action="import">Import JSON</button>
      <button class="ps-btn ps-btn-compact" data-ed-action="exit">Menu</button>
    `;

    const nameInput = this.editorBarEl.querySelector<HTMLInputElement>('[data-ed-name]')!;
    nameInput.addEventListener('input', () => {
      editor.setLevelName(nameInput.value);
    });

    this.editorBarEl.querySelectorAll<HTMLButtonElement>('[data-ed-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editor.setTool(btn.dataset.edTool as EditorTool);
        this.editorBarEl.dataset.sig = '';
        this.callbacks.onEditorChanged();
      });
    });

    this.editorBarEl.querySelectorAll<HTMLButtonElement>('[data-ed-rem-proj]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editor.removeProjectile(Number(btn.dataset.edRemProj));
        this.editorBarEl.dataset.sig = '';
        this.callbacks.onEditorChanged();
      });
    });

    this.editorBarEl.querySelector('[data-ed-action="add-proj"]')?.addEventListener('click', () => {
      const sel = this.editorBarEl.querySelector<HTMLSelectElement>('[data-ed-proj-select]')!;
      editor.addProjectile(sel.value as ProjectileKind);
      this.editorBarEl.dataset.sig = '';
      this.callbacks.onEditorChanged();
    });

    this.editorBarEl.querySelector('[data-ed-action="test"]')?.addEventListener('click', () => {
      const check = editor.validateDraft();
      if (!check.valid || !check.level) {
        this.openJsonModal('Cannot Test Level', editor.exportJson(), check.errors, editor);
        return;
      }
      this.setTestingFromEditor(true);
      this.callbacks.onTestEditorLevel(check.level);
    });

    this.editorBarEl.querySelector('[data-ed-action="save"]')?.addEventListener('click', () => {
      const check = editor.validateDraft();
      if (!check.valid || !check.level) {
        this.openJsonModal('Validation Errors', editor.exportJson(), check.errors, editor);
        return;
      }
      this.callbacks.onSaveCustomLevel(check.level);
    });

    this.editorBarEl.querySelector('[data-ed-action="export"]')?.addEventListener('click', () => {
      this.openJsonModal('Export Level JSON', editor.exportJson(), [], editor);
    });

    this.editorBarEl.querySelector('[data-ed-action="import"]')?.addEventListener('click', () => {
      this.openJsonModal('Import Level JSON', editor.exportJson(), [], editor, true);
    });

    this.editorBarEl.querySelector('[data-ed-action="exit"]')?.addEventListener('click', () => {
      this.screen = 'main-menu';
      this.callbacks.onGoMainMenu();
    });
  }

  private openJsonModal(
    title: string,
    jsonText: string,
    errors: string[],
    editor: LevelEditorController,
    allowImport = false,
  ): void {
    this.jsonModalEl.style.display = 'flex';
    const errHtml =
      errors.length > 0
        ? `<div class="ps-error">${errors.map((e) => escapeHtml(e)).join('<br/>')}</div>`
        : '';

    this.jsonModalEl.innerHTML = `
      <div class="ps-panel" style="max-width:640px">
        <h2>${escapeHtml(title)}</h2>
        ${errHtml}
        <textarea class="ps-textarea" data-json-text>${escapeHtml(jsonText)}</textarea>
        <div class="ps-group" style="margin-top:14px">
          ${allowImport ? `<button class="ps-btn ps-btn-primary" data-json-act="apply">Load JSON</button>` : ''}
          <button class="ps-btn" data-json-act="copy">Copy</button>
          <button class="ps-btn" data-json-act="close">Close</button>
        </div>
      </div>
    `;

    const textarea = this.jsonModalEl.querySelector<HTMLTextAreaElement>('[data-json-text]')!;
    this.jsonModalEl.querySelector('[data-json-act="apply"]')?.addEventListener('click', () => {
      const res = editor.importJson(textarea.value);
      if (!res.ok) {
        this.openJsonModal(title, textarea.value, res.errors, editor, true);
        return;
      }
      this.jsonModalEl.style.display = 'none';
      this.editorBarEl.dataset.sig = '';
      this.callbacks.onEditorChanged();
    });

    this.jsonModalEl.querySelector('[data-json-act="copy"]')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(textarea.value).catch(() => {});
    });

    this.jsonModalEl.querySelector('[data-json-act="close"]')?.addEventListener('click', () => {
      this.jsonModalEl.style.display = 'none';
    });
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
