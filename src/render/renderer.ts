import { CONFIG, type ProjectileKind } from '../config.ts';
import type { BossSnapshot } from '../game/bossStateMachine.ts';
import type {
  CharacterMood,
  GameRenderState,
  GhostRenderState,
  PowerCooldownState,
  RenderBodySnapshot,
  ShouldersRenderState,
  TwoHandRenderState,
} from '../game/types.ts';
import type { SnowflakeSlot } from '../game/winter.ts';
import type { FaceMetrics } from '../input/FaceTracker.ts';
import type { HandDebugMetrics } from '../input/HandInput.ts';
import type { InputFrame } from '../input/InputSource.ts';
import type { SegmentationMetrics } from '../input/SegmentationTracker.ts';
import { computeCoverCrop, type NormalizedLandmark } from '../input/pinchMath.ts';
import type { FreezeFrameRenderState } from '../ui/reactions.ts';
import { HandOverlayController, type HandOverlaySnapshot } from './handOverlay.ts';

export interface RenderOverlayInfo {
  showDebug: boolean;
  fps: number;
  inputKind: 'pointer' | 'hand' | 'replay';
  inputFrame: InputFrame;
  handVideo: HTMLVideoElement | null;
  handLandmarks: readonly NormalizedLandmark[] | null;
  secondaryHandLandmarks?: readonly NormalizedLandmark[] | null;
  handMetrics: HandDebugMetrics | null;
  segmentationMetrics?: SegmentationMetrics | null;
  faceMetrics?: FaceMetrics | null;
  editorDraftBodies?: readonly EditorGhostItem[];
  hoverProgress?: number;
  openPalmProgress?: number;
  dtSeconds?: number;
  snowQualityScale?: number;
  disableSparkles?: boolean;
  qualityTier?: string;
  reactionFx?: FreezeFrameRenderState | null;
  frameTimes?: {
    avgMs: number;
    p95Ms: number;
    workAvgMs?: number;
    workP95Ms?: number;
    handDetectionMs?: number;
    handDetectionAvgMs?: number;
    segmentationMs?: number;
    segmentationAvgMs?: number;
    faceDetectionMs?: number;
    faceDetectionAvgMs?: number;
    physicsMs: number;
    physicsAvgMs?: number;
    renderMs: number;
    renderAvgMs?: number;
    trackingMs: number;
  };
}

export interface EditorGhostItem {
  kind: 'block' | 'gloop' | 'tnt';
  x: number;
  y: number;
  width?: number;
  height?: number;
  radius?: number;
  material?: 'glass' | 'wood' | 'stone';
  selected?: boolean;
}

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly handOverlay = new HandOverlayController();
  private readonly secondaryHandOverlay = new HandOverlayController();

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    this.ctx = context;
  }

  render(state: GameRenderState, overlay: RenderOverlayInfo): void {
    const ctx = this.ctx;
    const w = CONFIG.display.logicalWidth;
    const h = CONFIG.display.logicalHeight;

    ctx.clearRect(0, 0, w, h);

    // 1. Sky background
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, CONFIG.display.skyTopColor);
    sky.addColorStop(1, CONFIG.display.skyBottomColor);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const webcamActive = Boolean(
      overlay.handVideo &&
        overlay.handMetrics?.status === 'ready' &&
        overlay.handVideo.readyState >= 2 &&
        overlay.handVideo.videoWidth > 0 &&
        overlay.handVideo.videoHeight > 0,
    );

    // 2. Mirrored webcam (full-screen cover fit) when HandInput is active and ready
    if (webcamActive && overlay.handVideo) {
      this.drawMirroredWebcam(overlay.handVideo, w, h);
      // Cool winter tint when winterArt flag is enabled; subtle neutral tint otherwise
      ctx.fillStyle = state.features.winterArt
        ? CONFIG.hand.coolTintColor
        : `rgba(10, 15, 28, ${CONFIG.hand.webcamDarkenAlpha})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 2b. Festive string lights across top & far/mid snowfall layers
    if (state.features.winterArt) {
      this.drawStringLights(w, state.ticksElapsed, state.reducedMotion);
    }
    if (state.snowEnabled) {
      this.drawSnowfall(state.snowflakes, 0, 1, overlay.snowQualityScale ?? 1);
    }

    // 3. Silhouette overlay for On Your Shoulders mode
    if (state.mode === 'shoulders' && state.shoulders) {
      this.drawSilhouetteOverlay(state.shoulders);
    }

    // World pass (with screen shake & optional freeze-frame zoom when reduced motion is off)
    const fx =
      overlay.reactionFx &&
      overlay.reactionFx.active &&
      !state.reducedMotion &&
      state.features.screenEffects
        ? overlay.reactionFx
        : null;
    ctx.save();
    if (fx) {
      ctx.translate(fx.focusX, fx.focusY);
      ctx.scale(fx.zoomScale, fx.zoomScale);
      ctx.translate(-fx.focusX, -fx.focusY);
    }
    if (!state.reducedMotion && (state.shakeOffsetX !== 0 || state.shakeOffsetY !== 0)) {
      ctx.translate(state.shakeOffsetX, state.shakeOffsetY);
    }

    // 4. Projectile queue beside slingshot (for level, shoulders, or boss mode)
    if (state.mode === 'level' || state.mode === 'shoulders' || state.mode === 'boss') {
      this.drawProjectileQueue(state);
      this.drawSlingshotBack(state);
    }

    // 5. Physics bodies
    for (const body of state.bodies) {
      if (body.kind === 'boss_gloop' && state.boss) {
        this.drawKingGloop(state.boss, state.ticksElapsed, state.reducedMotion);
        continue;
      }
      this.drawBody(
        body,
        state.ticksElapsed,
        state.reducedMotion,
        webcamActive,
        state.snowEnabled,
        state.features.winterArt,
        state.groundSnowColumns,
      );
    }

    // 6. Editor selection / ghost overlays & Build & Stack snap/rotate guides
    if (overlay.editorDraftBodies) {
      this.drawEditorOverlays(overlay.editorDraftBodies);
    }
    if (state.mode === 'build' && state.build) {
      this.drawBuildOverlays(state, overlay);
    }

    // 7. Slingshot front fork, bands, active pouch projectile, trajectory preview, and friend ghost projectiles
    if (state.mode === 'level' || state.mode === 'shoulders' || state.mode === 'boss') {
      this.drawSlingshotFront(state);
    }
    if (state.ghost) {
      this.drawGhostProjectiles(state.ghost);
    }

    // 8. Pooled particles, explosions, and score popups
    this.drawParticles(state);

    for (const exp of state.explosions) {
      const progress = exp.age / exp.duration;
      ctx.save();
      ctx.beginPath();
      ctx.arc(exp.x, exp.y, exp.radius * (0.35 + 0.65 * progress), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(251, 146, 60, ${0.45 * (1 - progress)})`;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = `rgba(254, 240, 138, ${0.8 * (1 - progress)})`;
      ctx.stroke();
      ctx.restore();
    }

    for (const popup of state.popups) {
      const progress = popup.age / CONFIG.scoring.popupDurationSeconds;
      const y = popup.y - progress * CONFIG.scoring.popupRisePixels;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090d16';
      ctx.fillText(popup.text, popup.x + 2, y + 2);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.text, popup.x, y);
      ctx.restore();
    }

    if (state.defeatedGloops && state.defeatedGloops.length > 0) {
      for (const fl of state.defeatedGloops) {
        const p = Math.min(1, fl.age / fl.duration);
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p);
        ctx.translate(fl.x, fl.y - p * 22);
        ctx.scale(1 + p * 0.28, Math.max(0.45, 1 - p * 0.45));
        ctx.beginPath();
        ctx.arc(0, 0, fl.radius, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#f3e8ff';
        ctx.stroke();
        this.drawMoodExpression(ctx, fl.radius, 'defeated');
        ctx.restore();
      }
    }

    ctx.restore();

    // 8b. Foreground snowfall layer & Two-hand active power effects (shield, wind streaks, freeze)
    if (state.snowEnabled) {
      this.drawSnowfall(state.snowflakes, 2, 2, overlay.snowQualityScale ?? 1);
    }

    if (fx) {
      this.drawFreezeFrameOverlay(fx, w, h);
    }

    if (state.twoHand?.enabled) {
      this.drawTwoHandEffects(state, state.twoHand);
    }

    // 8c. Frosted hand overlays (primary + optional secondary hand), pinch ring, sparkles, & debug-only raw skeleton
    const handActiveReady = overlay.inputKind === 'hand' && overlay.handMetrics?.status === 'ready';
    const handPinching = overlay.handMetrics?.pinching ?? overlay.inputFrame.pinching;
    const videoW = overlay.handVideo?.videoWidth || w;
    const videoH = overlay.handVideo?.videoHeight || h;
    this.handOverlay.update({
      dtSeconds: overlay.dtSeconds ?? 1 / 60,
      handActive: handActiveReady && state.features.frostedHandOverlay,
      handDetected: Boolean(overlay.handMetrics?.handDetected),
      rawLandmarks: overlay.handLandmarks,
      pinching: handPinching,
      dragging: state.slingshot.aiming,
      pinchRatio: overlay.handMetrics?.pinchRatio ?? Number.POSITIVE_INFINITY,
      pinchOnThreshold: overlay.handMetrics?.pinchOnThreshold ?? CONFIG.hand.pinchOnThreshold,
      pinchOffThreshold: overlay.handMetrics?.pinchOffThreshold ?? CONFIG.hand.pinchOffThreshold,
      videoWidth: videoW,
      videoHeight: videoH,
      logicalWidth: w,
      logicalHeight: h,
      reducedMotion: state.reducedMotion || Boolean(overlay.disableSparkles),
    });
    this.handOverlay.render(ctx, {
      pinching: handPinching,
      dragging: state.slingshot.aiming,
      logicalWidth: w,
      logicalHeight: h,
      showDebugSkeleton: overlay.showDebug,
      rawLandmarks: overlay.handLandmarks,
      videoWidth: videoW,
      videoHeight: videoH,
    });

    const secLandmarks = overlay.secondaryHandLandmarks ?? null;
    const secPinching = Boolean(overlay.inputFrame.secondary?.pinching);
    this.secondaryHandOverlay.update({
      dtSeconds: overlay.dtSeconds ?? 1 / 60,
      handActive: handActiveReady && state.features.frostedHandOverlay && Boolean(secLandmarks),
      handDetected: Boolean(secLandmarks && secLandmarks.length >= 21),
      rawLandmarks: secLandmarks,
      pinching: secPinching,
      dragging: Boolean(state.twoHand?.freeze.active),
      pinchRatio: secPinching ? 0.15 : 0.85,
      pinchOnThreshold: CONFIG.hand.pinchOnThreshold,
      pinchOffThreshold: CONFIG.hand.pinchOffThreshold,
      videoWidth: videoW,
      videoHeight: videoH,
      logicalWidth: w,
      logicalHeight: h,
      reducedMotion: state.reducedMotion || Boolean(overlay.disableSparkles),
      suppressHint: true,
    });
    this.secondaryHandOverlay.render(ctx, {
      pinching: secPinching,
      dragging: Boolean(state.twoHand?.freeze.active),
      logicalWidth: w,
      logicalHeight: h,
      showDebugSkeleton: overlay.showDebug,
      rawLandmarks: secLandmarks,
      videoWidth: videoW,
      videoHeight: videoH,
    });

    // 8d. Countdown overlay for On Your Shoulders mode, Boss Fight HUD, & Two-hand Cooldown Rings
    if (state.mode === 'shoulders' && state.shoulders?.phase === 'countdown') {
      this.drawShouldersCountdown(state.shoulders);
    }
    if (state.mode === 'boss' && state.boss) {
      this.drawBossSpeechBubble(state.boss);
      this.drawBossHealthBar(state.boss);
    }
    if (state.twoHand?.enabled) {
      this.drawTwoHandCooldownRings(state.twoHand);
    }

    // 9. Cursor reticles (primary aiming hand + optional secondary power hand)
    if (overlay.inputFrame.confidence > 0) {
      this.drawCursor(
        overlay.inputFrame,
        overlay.hoverProgress ?? 0,
        overlay.openPalmProgress ?? 0,
      );
    }
    if (overlay.inputFrame.secondary && overlay.inputFrame.secondary.confidence > 0) {
      this.drawSecondaryCursor(overlay.inputFrame.secondary, state.twoHand);
    }

    // 10. Debug overlay (toggled with D key)
    if (overlay.showDebug) {
      this.drawDebugOverlay(state, overlay);
    }
  }

  getHandOverlaySnapshot(): HandOverlaySnapshot {
    return this.handOverlay.getSnapshot();
  }

  private drawSilhouetteOverlay(shoulders: ShouldersRenderState): void {
    const { contour, anchors } = shoulders;
    if (contour.length < 2) return;
    const ctx = this.ctx;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    ctx.save();
    // Translucent frost-tinted silhouette fill inside tracked contour down to ground
    ctx.beginPath();
    ctx.moveTo(contour[0]!.x, groundTopY);
    for (let i = 0; i < contour.length; i++) {
      ctx.lineTo(contour[i]!.x, contour[i]!.y);
    }
    ctx.lineTo(contour[contour.length - 1]!.x, groundTopY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fill();

    // Glowing outline along smoothed top contour
    ctx.beginPath();
    ctx.moveTo(contour[0]!.x, contour[0]!.y);
    for (let i = 1; i < contour.length; i++) {
      ctx.lineTo(contour[i]!.x, contour[i]!.y);
    }
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.85)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Subtle anchor markers on crown and shoulders
    for (const anchor of [anchors.head, anchors.leftShoulder, anchors.rightShoulder]) {
      if (!anchor) continue;
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(224, 242, 254, 0.9)';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawShouldersCountdown(shoulders: ShouldersRenderState): void {
    const ctx = this.ctx;
    const sec = Math.max(0, shoulders.countdownSeconds);
    const num = Math.max(1, Math.ceil(sec));
    const anchor = shoulders.anchors.head;
    const cx = anchor ? anchor.x : CONFIG.display.logicalWidth * 0.48;
    const cy = anchor ? Math.max(118, anchor.y - 72) : 200;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(cx - 135, cy - 34, 270, 68, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 24px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = shoulders.anchors.detected ? `Hold still... ${num}` : 'Step into frame...';
    ctx.fillText(label, cx, cy + 1);
    ctx.restore();
  }

  private drawKingGloop(boss: BossSnapshot, ticksElapsed: number, reducedMotion: boolean): void {
    const ctx = this.ctx;
    const r = boss.radius;
    const defeatScaleY = boss.phase === 'defeated' ? Math.max(0.28, 1 - boss.defeatProgress * 0.72) : 1;
    const defeatScaleX = boss.phase === 'defeated' ? 1 + boss.defeatProgress * 0.45 : 1;
    const wobble = reducedMotion || boss.phase === 'defeated' ? 0 : Math.sin(ticksElapsed * 0.1) * 0.035;
    const duckSquash = boss.pose === 'duck' ? 0.14 : 0;

    ctx.save();
    ctx.translate(boss.x, boss.y);
    ctx.scale((1 + wobble + duckSquash) * defeatScaleX, Math.max(0.28, (1 - wobble - duckSquash) * defeatScaleY));

    // Royal purple-indigo jelly body
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.lineWidth = 7;
    ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
    ctx.stroke();
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.15, 0, 0, r);
    grad.addColorStop(0, '#c084fc');
    grad.addColorStop(0.65, '#7e22ce');
    grad.addColorStop(1, '#4c1d95');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = boss.phase === 'snowballs' ? '#fda4af' : '#e9d5ff';
    ctx.stroke();

    // Glossy specular highlight
    ctx.beginPath();
    ctx.arc(-r * 0.34, -r * 0.36, r * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fill();

    // Face-following royal eyes
    const eyeRadius = r * 0.21;
    const pupilRadius = r * 0.095;
    const pupilShiftX = boss.eyeLookX * (eyeRadius * 0.45);
    const pupilShiftY = boss.eyeLookY * (eyeRadius * 0.45);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-r * 0.29, -r * 0.1, eyeRadius, 0, Math.PI * 2);
    ctx.arc(r * 0.29, -r * 0.1, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-r * 0.29 + pupilShiftX, -r * 0.1 + pupilShiftY, pupilRadius, 0, Math.PI * 2);
    ctx.arc(r * 0.29 + pupilShiftX, -r * 0.1 + pupilShiftY, pupilRadius, 0, Math.PI * 2);
    ctx.fill();

    // Expressive royal eyebrows
    ctx.strokeStyle = '#3b0764';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (boss.phase === 'defeated' || boss.pose === 'stunned') {
      ctx.moveTo(-r * 0.48, -r * 0.34);
      ctx.lineTo(-r * 0.14, -r * 0.42);
      ctx.moveTo(r * 0.48, -r * 0.34);
      ctx.lineTo(r * 0.14, -r * 0.42);
    } else {
      ctx.moveTo(-r * 0.48, -r * 0.38);
      ctx.lineTo(-r * 0.14, -r * 0.26);
      ctx.moveTo(r * 0.48, -r * 0.38);
      ctx.lineTo(r * 0.14, -r * 0.26);
    }
    ctx.stroke();

    // Mouth expression
    ctx.beginPath();
    if (boss.phase === 'defeated') {
      ctx.arc(0, r * 0.28, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = '#1e1b4b';
      ctx.fill();
    } else {
      ctx.arc(0, r * 0.18, r * 0.28, 0.12 * Math.PI, 0.88 * Math.PI);
      ctx.strokeStyle = '#f3e8ff';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Royal winter crown
    ctx.save();
    ctx.translate(0, -r * 0.92 - boss.defeatProgress * 46);
    ctx.rotate(boss.crownTiltRad);
    ctx.beginPath();
    ctx.moveTo(-r * 0.56, 8);
    ctx.lineTo(-r * 0.62, -26);
    ctx.lineTo(-r * 0.24, -8);
    ctx.lineTo(0, -34);
    ctx.lineTo(r * 0.24, -8);
    ctx.lineTo(r * 0.62, -26);
    ctx.lineTo(r * 0.56, 8);
    ctx.closePath();
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#92400e';
    ctx.stroke();
    // Fluffy white ermine trim + ice gems
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(-r * 0.6, 2, r * 1.2, 12, 6);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    for (const gx of [-r * 0.62, 0, r * 0.62]) {
      const gy = gx === 0 ? -34 : -26;
      ctx.beginPath();
      ctx.arc(gx, gy, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Phase 2 crystalline Ice Shield
    if (boss.phase === 'shielded' && boss.shieldHp > 0) {
      const shieldAlpha = 0.25 + 0.35 * (boss.shieldHp / Math.max(1, boss.maxShieldHp));
      const sr = r + 18;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI * 2) / 8 + ticksElapsed * 0.015;
        const px = Math.cos(a) * sr;
        const py = Math.sin(a) * sr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = `rgba(125, 211, 252, ${shieldAlpha})`;
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#e0f2fe';
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawBossSpeechBubble(boss: BossSnapshot): void {
    if (!boss.speechBubble) return;
    const ctx = this.ctx;
    const alpha = Math.max(0, Math.min(1, 1 - Math.max(0, boss.speechAge - 1.7) * 2));
    const bx = Math.max(165, Math.min(CONFIG.display.logicalWidth - 165, boss.x + 28));
    const by = Math.max(152, boss.y - boss.radius - 76);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 16px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
    const textW = Math.max(140, Math.ceil(ctx.measureText(boss.speechBubble).width) + 34);
    const boxH = 42;

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(bx - textW / 2, by - boxH / 2, textW, boxH, 16);
    ctx.fill();
    ctx.stroke();

    // Pointer tail
    ctx.beginPath();
    ctx.moveTo(bx - 10, by + boxH / 2 - 2);
    ctx.lineTo(boss.x + 10, boss.y - boss.radius - 26);
    ctx.lineTo(bx + 10, by + boxH / 2 - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(boss.speechBubble, bx, by + 1);
    ctx.restore();
  }

  private drawBossHealthBar(boss: BossSnapshot): void {
    const ctx = this.ctx;
    const cx = CONFIG.display.logicalWidth / 2;
    const topY = 84;
    const barW = 420;
    const barH = 18;
    const hpRatio = Math.max(0, boss.hp / Math.max(1, boss.maxHp));
    const phaseLabel =
      boss.phase === 'exposed'
        ? 'PHASE 1: EXPOSED'
        : boss.phase === 'shielded'
          ? 'PHASE 2: ICE SHIELD'
          : boss.phase === 'snowballs'
            ? 'PHASE 3: SNOWBALLS (BLOCK WITH HAND!)'
            : 'DEFEATED!';

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - barW / 2 - 18, topY - 26, barW + 36, 62, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 13px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('KING GLOOP', cx - barW / 2, topY - 11);

    ctx.textAlign = 'right';
    ctx.fillStyle = boss.phase === 'shielded' ? '#7dd3fc' : boss.phase === 'snowballs' ? '#fda4af' : '#fde047';
    ctx.fillText(phaseLabel, cx + barW / 2, topY - 11);

    // HP background + fill
    ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.beginPath();
    ctx.roundRect(cx - barW / 2, topY + 2, barW, barH, 9);
    ctx.fill();

    if (hpRatio > 0) {
      ctx.fillStyle = boss.phase === 'snowballs' ? '#ef4444' : '#a855f7';
      ctx.beginPath();
      ctx.roundRect(cx - barW / 2, topY + 2, Math.max(12, barW * hpRatio), barH, 9);
      ctx.fill();
    }

    // Ice Shield sub-bar
    if (boss.phase === 'shielded' && boss.shieldHp > 0) {
      const shRatio = Math.max(0, boss.shieldHp / Math.max(1, boss.maxShieldHp));
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(cx - barW / 2, topY + barH + 5, barW * shRatio, 6, 3);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMirroredWebcam(video: HTMLVideoElement, w: number, h: number): void {
    const ctx = this.ctx;
    const crop = computeCoverCrop(video.videoWidth, video.videoHeight, w, h);
    ctx.save();
    ctx.globalAlpha = CONFIG.hand.webcamOpacity;
    if (CONFIG.hand.mirrorVideo) {
      // Single mirror transform matching mirrorLandmarkX(x)
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
    ctx.restore();
  }

  private drawProjectileQueue(state: GameRenderState): void {
    const ctx = this.ctx;
    const isRightSide = state.slingshot.anchorX >= CONFIG.display.logicalWidth / 2;
    const dir = isRightSide ? 1 : -1;
    const baseX = state.slingshot.anchorX + dir * (CONFIG.slingshot.moundWidth * 0.55 + 24);
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    state.projectileQueue.forEach((kind, index) => {
      if (index === 0 && state.slingshot.activeProjectileKind === kind) {
        return; // Drawn on the slingshot pouch
      }
      const x = baseX + dir * (index - 1) * 42;
      const y = groundTopY - 18;
      this.drawProjectileIcon(ctx, kind, x, y, 14, 0);
    });
  }

  private drawSlingshotBack(state: GameRenderState): void {
    const ctx = this.ctx;
    const { anchorX, anchorY, pouchX, pouchY, aiming } = state.slingshot;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const moundHalfW = CONFIG.slingshot.moundWidth / 2;
    const moundTopY = Math.min(groundTopY - 18, anchorY + 62);

    // Snowy mound beneath the slingshot
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(anchorX - moundHalfW, groundTopY + 2);
    ctx.quadraticCurveTo(anchorX - moundHalfW * 0.55, moundTopY, anchorX, moundTopY);
    ctx.quadraticCurveTo(anchorX + moundHalfW * 0.55, moundTopY, anchorX + moundHalfW, groundTopY + 2);
    ctx.closePath();
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
    ctx.stroke();

    // Snow cap across the top of the mound
    ctx.beginPath();
    ctx.moveTo(anchorX - moundHalfW * 0.82, groundTopY - (groundTopY - moundTopY) * 0.34);
    ctx.quadraticCurveTo(anchorX - moundHalfW * 0.45, moundTopY - 4, anchorX, moundTopY - 4);
    ctx.quadraticCurveTo(anchorX + moundHalfW * 0.45, moundTopY - 4, anchorX + moundHalfW * 0.82, groundTopY - (groundTopY - moundTopY) * 0.34);
    ctx.quadraticCurveTo(anchorX, moundTopY + 26, anchorX - moundHalfW * 0.82, groundTopY - (groundTopY - moundTopY) * 0.34);
    ctx.closePath();
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#bae6fd';
    ctx.stroke();

    // Back fork prong (candy-cane in winterArt mode, wood otherwise)
    if (state.features.winterArt) {
      this.drawCandyCaneProng(anchorX, moundTopY + 8, anchorX, anchorY + 38, anchorX + 18, anchorY - 10, '#dc2626');
    } else {
      ctx.lineCap = 'round';
      ctx.lineWidth = 14;
      ctx.strokeStyle = '#78350f';
      ctx.beginPath();
      ctx.moveTo(anchorX, moundTopY + 6);
      ctx.lineTo(anchorX, anchorY + 38);
      ctx.lineTo(anchorX + 18, anchorY - 10);
      ctx.stroke();
    }

    // Back elastic band
    ctx.lineWidth = 6;
    ctx.strokeStyle = aiming ? '#fbbf24' : '#d97706';
    ctx.beginPath();
    ctx.moveTo(anchorX + 18, anchorY - 8);
    ctx.lineTo(pouchX, pouchY);
    ctx.stroke();
    ctx.restore();
  }

  private drawSlingshotFront(state: GameRenderState): void {
    const ctx = this.ctx;
    const { anchorX, anchorY, pouchX, pouchY, aiming, activeProjectileKind, previewPoints } =
      state.slingshot;

    // Dotted trajectory preview
    if (previewPoints.length > 0) {
      ctx.save();
      for (let i = 0; i < previewPoints.length; i += 2) {
        const pt = previewPoints[i]!;
        const alpha = Math.max(0.15, 0.9 - i / previewPoints.length);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(248, 250, 252, ${alpha})`;
        ctx.fill();
      }
      ctx.restore();
    }

    // Active projectile sitting in pouch
    if (activeProjectileKind) {
      const spec = CONFIG.projectiles[activeProjectileKind];
      this.drawProjectileIcon(ctx, activeProjectileKind, pouchX, pouchY, spec.radius, 0);
    }

    // Front elastic band + leather pouch + front candy-cane prong
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = aiming ? '#f59e0b' : '#b45309';
    ctx.beginPath();
    ctx.moveTo(anchorX - 18, anchorY - 6);
    ctx.lineTo(pouchX, pouchY);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pouchX, pouchY, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#451a03';
    ctx.fill();

    if (state.features.winterArt) {
      this.drawCandyCaneProng(anchorX, anchorY + 38, anchorX, anchorY + 38, anchorX - 18, anchorY - 8, '#ef4444');
    } else {
      ctx.lineWidth = 14;
      ctx.strokeStyle = '#92400e';
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY + 38);
      ctx.lineTo(anchorX - 18, anchorY - 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCandyCaneProng(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    stripeColor: string,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
    };

    // Dark contrast outline
    ctx.lineWidth = 18;
    ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
    tracePath();
    ctx.stroke();

    // Candy cane sugar white base
    ctx.lineWidth = 13;
    ctx.strokeStyle = '#f8fafc';
    tracePath();
    ctx.stroke();

    // Peppermint red diagonal stripes along the prong
    ctx.lineWidth = 12;
    ctx.strokeStyle = stripeColor;
    ctx.setLineDash([10, 11]);
    tracePath();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawParticles(state: GameRenderState): void {
    const ctx = this.ctx;
    for (const p of state.particles) {
      if (!p.active) continue;
      const alpha = Math.max(0, 1 - p.age / p.lifetime);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = p.stroke;
      ctx.lineWidth = 1.5;

      if (p.kind === 'glass') {
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.7, p.size * 0.6);
        ctx.lineTo(-p.size * 0.6, p.size * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'wood') {
        ctx.fillRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
        ctx.strokeRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
      } else if (p.kind === 'snow') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'gloop' || p.kind === 'smoke' || p.kind === 'spark') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.65, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size * 0.6, -p.size * 0.6, p.size * 1.2, p.size * 1.2);
        ctx.strokeRect(-p.size * 0.6, -p.size * 0.6, p.size * 1.2, p.size * 1.2);
      }
      ctx.restore();
    }
  }

  private drawSnowfall(
    snowflakes: readonly SnowflakeSlot[],
    minLayer: 0 | 1 | 2,
    maxLayer: 0 | 1 | 2,
    qualityScale = 1,
  ): void {
    const ctx = this.ctx;
    const count = Math.max(0, Math.floor(snowflakes.length * Math.max(0.15, Math.min(1, qualityScale))));
    ctx.save();
    for (let layer = minLayer; layer <= maxLayer; layer++) {
      ctx.globalAlpha = layer === 0 ? 0.42 : layer === 1 ? 0.65 : 0.88;
      ctx.fillStyle = layer === 0 ? '#bae6fd' : '#f8fafc';
      ctx.beginPath();
      for (let i = layer; i < count; i += 3) {
        const f = snowflakes[i]!;
        ctx.moveTo(f.x + f.radius, f.y);
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  private drawStringLights(width: number, ticksElapsed: number, reducedMotion: boolean): void {
    const ctx = this.ctx;
    const count = CONFIG.winter.stringLightCount;
    const colors = ['#fbbf24', '#f87171', '#38bdf8', '#4ade80', '#f8fafc'];
    const step = width / (count + 1);

    ctx.save();
    // Gentle sagging holiday wire
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 8);
    for (let i = 1; i <= count + 1; i++) {
      const x = i * step;
      const sag = 8 + Math.sin((i / (count + 1)) * Math.PI * 4) * 5 + 6;
      ctx.lineTo(x, sag);
    }
    ctx.stroke();

    for (let i = 1; i <= count; i++) {
      const x = i * step;
      const y = 8 + Math.sin((i / (count + 1)) * Math.PI * 4) * 5 + 10;
      const color = colors[i % colors.length]!;
      const twinkle = reducedMotion
        ? 0.85
        : 0.65 + 0.35 * Math.sin(ticksElapsed * 0.08 + i * 1.15);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x - 2.5, y - 6, 5, 4);

      ctx.globalAlpha = twinkle * 0.32;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = twinkle;
      ctx.beginPath();
      ctx.arc(x, y, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSnowCapOnRect(w: number, h: number, snowDepth: number): void {
    if (snowDepth <= 0.5) return;
    const ctx = this.ctx;
    const topY = -h / 2;
    const capH = Math.min(snowDepth, 15);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-w / 2 - 1, topY + 2);
    ctx.quadraticCurveTo(-w * 0.25, topY - capH * 1.25, 0, topY - capH * 0.85);
    ctx.quadraticCurveTo(w * 0.25, topY - capH * 1.25, w / 2 + 1, topY + 2);
    ctx.quadraticCurveTo(0, topY + 4, -w / 2 - 1, topY + 2);
    ctx.closePath();
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private drawBody(
    body: RenderBodySnapshot,
    ticksElapsed: number,
    reducedMotion: boolean,
    webcamActive: boolean,
    snowEnabled: boolean,
    winterArt: boolean,
    groundSnowColumns: Float32Array,
  ): void {
    const ctx = this.ctx;

    if (body.kind === 'ground') {
      const w = body.width ?? CONFIG.display.logicalWidth;
      const h = body.height ?? CONFIG.physics.groundHeight;
      const topY = body.y - h / 2;
      const leftX = body.x - w / 2;
      ctx.save();
      ctx.fillStyle = webcamActive ? 'rgba(15, 23, 42, 0.52)' : '#1e293b';
      ctx.fillRect(leftX, topY, w, h);
      // Crisp icy base trim
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(leftX, topY, w, 10);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(leftX, topY + 10, w, 4);

      if (snowEnabled && groundSnowColumns.length > 0) {
        const colW = w / groundSnowColumns.length;
        ctx.beginPath();
        ctx.moveTo(leftX, topY + 4);
        for (let i = 0; i < groundSnowColumns.length; i++) {
          const cx = leftX + (i + 0.5) * colW;
          const cy = topY - (groundSnowColumns[i] ?? 0);
          ctx.lineTo(cx, cy);
        }
        ctx.lineTo(leftX + w, topY + 4);
        ctx.closePath();
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (body.kind === 'sandbox_box') {
      const w = body.width ?? 80;
      const h = body.height ?? 80;
      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 3;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.restore();
      return;
    }

    if (body.kind === 'block' && body.material) {
      const spec = CONFIG.materials[body.material];
      const w = body.width ?? 40;
      const h = body.height ?? 40;
      const damageRatio = 1 - Math.max(0, body.hp) / Math.max(1, body.maxHp);

      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      // Dark outer contrast outline for legibility over webcam feed
      ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
      ctx.lineWidth = 5;
      ctx.strokeRect(-w / 2, -h / 2, w, h);

      if (body.material === 'glass' && winterArt) {
        // Crystalline winter ice block
        const iceGrad = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
        iceGrad.addColorStop(0, 'rgba(224, 242, 254, 0.85)');
        iceGrad.addColorStop(0.55, 'rgba(125, 211, 252, 0.68)');
        iceGrad.addColorStop(1, 'rgba(56, 189, 248, 0.72)');
        ctx.fillStyle = iceGrad;
        ctx.fillRect(-w / 2, -h / 2, w, h);

        // Specular diagonal ice glint
        ctx.beginPath();
        ctx.moveTo(-w * 0.35, -h * 0.42);
        ctx.lineTo(-w * 0.05, -h * 0.42);
        ctx.lineTo(-w * 0.35, h * 0.12);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.fill();

        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(-w / 2, -h / 2, w, h);
      } else {
        ctx.fillStyle = spec.fill;
        ctx.strokeStyle = spec.stroke;
        ctx.lineWidth = 2.5;
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.strokeRect(-w / 2, -h / 2, w, h);
      }

      if (damageRatio > 0.25) {
        ctx.strokeStyle = body.material === 'glass' ? 'rgba(240, 249, 255, 0.9)' : 'rgba(15, 23, 42, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-w * 0.3, -h * 0.25);
        ctx.lineTo(0, 0);
        ctx.lineTo(w * 0.25, h * 0.28);
        if (damageRatio > 0.6) {
          ctx.moveTo(w * 0.28, -h * 0.2);
          ctx.lineTo(-w * 0.1, h * 0.3);
        }
        ctx.stroke();
      }
      if (snowEnabled) {
        this.drawSnowCapOnRect(w, h, body.snowDepth ?? 0);
      }
      ctx.restore();
      return;
    }

    if (body.kind === 'tnt') {
      const s = body.width ?? CONFIG.tnt.size;
      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
      ctx.lineWidth = 5.5;
      ctx.strokeRect(-s / 2, -s / 2, s, s);

      if (winterArt) {
        // Holiday gift-box crate for TNT
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(-5, -s / 2, 10, s);
        ctx.fillRect(-s / 2, -5, s, 10);
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(-s / 2, -s / 2, s, s);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(-6, -s / 2 - 4, 6, 4, -0.4, 0, Math.PI * 2);
        ctx.ellipse(6, -s / 2 - 4, 6, 4, 0.4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#fef9c3';
        ctx.fillRect(-16, -9, 32, 18);
        ctx.strokeStyle = '#991b1b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-16, -9, 32, 18);
      } else {
        ctx.fillStyle = CONFIG.tnt.fill;
        ctx.strokeStyle = CONFIG.tnt.stroke;
        ctx.lineWidth = 3;
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.strokeRect(-s / 2, -s / 2, s, s);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(-s / 2 + 2, -9, s - 4, 18);
      }

      ctx.fillStyle = '#7f1d1d';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TNT', 0, 1);

      if (snowEnabled) {
        this.drawSnowCapOnRect(s, s, body.snowDepth ?? 0);
      }
      ctx.restore();
      return;
    }

    if (body.kind === 'gloop') {
      const r = body.radius ?? CONFIG.gloop.radius;
      const squash = reducedMotion ? 0 : (body.squash ?? 0);
      const wobble = reducedMotion ? 0 : Math.sin(ticksElapsed * 0.12 + body.x * 0.05) * 0.04;
      const scaleX = 1 + squash * 0.6 + wobble;
      const scaleY = Math.max(0.62, 1 - squash * 0.5 - wobble);

      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      ctx.scale(scaleX, scaleY);
      // Purple jelly blob (original Gloop art) with dark contrast rim
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.lineWidth = 6;
      ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
      ctx.stroke();
      ctx.fillStyle = CONFIG.gloop.fill;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = CONFIG.gloop.stroke;
      ctx.stroke();

      if (winterArt) {
        // Cozy striped winter scarf wrapped at base
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.roundRect(-r * 0.92, r * 0.34, r * 1.84, r * 0.38, r * 0.16);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-r * 0.5, r * 0.36, r * 0.24, r * 0.34);
        ctx.fillRect(r * 0.24, r * 0.36, r * 0.24, r * 0.34);
        // Scarf tail
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.roundRect(r * 0.42, r * 0.58, r * 0.32, r * 0.52, 4);
        ctx.fill();

        // Knit winter beanie + fluffy pom-pom perched on top
        ctx.beginPath();
        ctx.arc(0, -r * 0.48, r * 0.72, Math.PI, 0);
        ctx.closePath();
        ctx.fillStyle = '#0ea5e9';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#bae6fd';
        ctx.stroke();
        // White beanie cuff
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.roundRect(-r * 0.78, -r * 0.62, r * 1.56, r * 0.26, r * 0.1);
        ctx.fill();
        // Fluffy pom-pom
        ctx.beginPath();
        ctx.arc(0, -r * 1.24, r * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }

      // Glossy highlight
      ctx.beginPath();
      ctx.arc(-r * 0.32, -r * 0.34, r * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fill();

      // Live mood expression (idle, scared, taunt, defeated) driven by game events
      this.drawMoodExpression(ctx, r, body.mood ?? 'idle');
      ctx.restore();
      return;
    }

    if (body.kind === 'snowball') {
      const r = body.radius ?? CONFIG.boss.snowballRadius;
      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.beginPath();
      ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(125, 211, 252, 0.35)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#38bdf8';
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (body.kind === 'projectile' && body.projectileKind) {
      const r = body.radius ?? CONFIG.projectiles[body.projectileKind].radius;
      const speed = Math.hypot(body.vx ?? 0, body.vy ?? 0);
      const squash = reducedMotion ? 0 : (body.squash ?? 0);
      const stretch = reducedMotion ? 0 : Math.min(CONFIG.effects.stretchMaxFactor, speed * 0.008);
      const velAngle =
        !reducedMotion && speed > 3 ? Math.atan2(body.vy ?? 0, body.vx ?? 0) : body.angle;

      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(velAngle);
      ctx.scale(1 + stretch - squash * 0.45, Math.max(0.68, 1 - stretch * 0.5 + squash * 0.45));
      ctx.rotate(body.angle - velAngle);
      this.drawProjectileIcon(
        ctx,
        body.projectileKind,
        0,
        0,
        r,
        0,
        body.fuseRemaining,
        body.mood ?? 'idle',
      );
      ctx.restore();
    }
  }

  private drawMoodExpression(
    ctx: CanvasRenderingContext2D,
    r: number,
    mood: CharacterMood,
  ): void {
    const eyeY = -r * 0.08;
    const eyeOffsetX = r * 0.28;

    if (mood === 'defeated') {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      const s = r * 0.13;
      ctx.beginPath();
      ctx.moveTo(-eyeOffsetX - s, eyeY - s);
      ctx.lineTo(-eyeOffsetX + s, eyeY + s);
      ctx.moveTo(-eyeOffsetX + s, eyeY - s);
      ctx.lineTo(-eyeOffsetX - s, eyeY + s);
      ctx.moveTo(eyeOffsetX - s, eyeY - s);
      ctx.lineTo(eyeOffsetX + s, eyeY + s);
      ctx.moveTo(eyeOffsetX + s, eyeY - s);
      ctx.lineTo(eyeOffsetX - s, eyeY + s);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-r * 0.22, r * 0.26);
      ctx.quadraticCurveTo(-r * 0.08, r * 0.14, 0, r * 0.26);
      ctx.quadraticCurveTo(r * 0.08, r * 0.36, r * 0.22, r * 0.24);
      ctx.strokeStyle = '#f3e8ff';
      ctx.lineWidth = 2;
      ctx.stroke();
      return;
    }

    const eyeRadius = mood === 'scared' ? r * 0.23 : r * 0.19;
    const pupilRadius = mood === 'scared' ? r * 0.07 : r * 0.095;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-eyeOffsetX, eyeY, eyeRadius, 0, Math.PI * 2);
    ctx.arc(eyeOffsetX, eyeY, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-eyeOffsetX + (mood === 'taunt' ? r * 0.03 : 0), eyeY + (mood === 'scared' ? 0 : r * 0.02), pupilRadius, 0, Math.PI * 2);
    ctx.arc(eyeOffsetX + (mood === 'taunt' ? r * 0.03 : 0), eyeY + (mood === 'scared' ? 0 : r * 0.02), pupilRadius, 0, Math.PI * 2);
    ctx.fill();

    if (mood === 'scared') {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-eyeOffsetX - r * 0.14, eyeY - r * 0.26);
      ctx.lineTo(-eyeOffsetX + r * 0.1, eyeY - r * 0.36);
      ctx.moveTo(eyeOffsetX + r * 0.14, eyeY - r * 0.26);
      ctx.lineTo(eyeOffsetX - r * 0.1, eyeY - r * 0.36);
      ctx.stroke();

      ctx.fillStyle = '#1e1b4b';
      ctx.beginPath();
      ctx.ellipse(0, r * 0.26, r * 0.14, r * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.arc(r * 0.62, -r * 0.28, r * 0.1, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (mood === 'taunt') {
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-eyeOffsetX - r * 0.14, eyeY - r * 0.28);
      ctx.lineTo(-eyeOffsetX + r * 0.14, eyeY - r * 0.18);
      ctx.moveTo(eyeOffsetX + r * 0.14, eyeY - r * 0.28);
      ctx.lineTo(eyeOffsetX - r * 0.14, eyeY - r * 0.18);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, r * 0.12, r * 0.26, 0.08 * Math.PI, 0.88 * Math.PI);
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2.3;
      ctx.stroke();
      return;
    }

    ctx.beginPath();
    ctx.arc(0, r * 0.14, r * 0.24, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.strokeStyle = '#f3e8ff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawProjectileIcon(
    ctx: CanvasRenderingContext2D,
    kind: ProjectileKind,
    x: number,
    y: number,
    r: number,
    angle: number,
    fuseRemaining?: number,
    mood: CharacterMood = 'idle',
  ): void {
    const spec = CONFIG.projectiles[kind];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = spec.color;
    ctx.strokeStyle = spec.stroke;
    ctx.lineWidth = 2.5;

    if (kind === 'dart') {
      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(-r * 0.9, -r * 0.82);
      ctx.lineTo(-r * 0.55, 0);
      ctx.lineTo(-r * 0.9, r * 0.82);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'splitter') {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'boomer') {
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI * 0.75, Math.PI * 0.75);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'plain') {
      // Faceted chunky pebble (7-sided polygon)
      ctx.beginPath();
      const sides = 7;
      for (let i = 0; i < sides; i++) {
        const a = (i * Math.PI * 2) / sides;
        const rad = i % 2 === 0 ? r : r * 0.88;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (kind === 'bomb') {
        ctx.fillStyle = '#475569';
        ctx.fillRect(-5, -r - 3, 10, 6);
        ctx.fillStyle = fuseRemaining !== undefined ? '#ef4444' : '#facc15';
        ctx.beginPath();
        ctx.arc(0, -r - 5, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (mood !== 'idle') {
      this.drawMoodExpression(ctx, r * 0.72, mood);
    }
    ctx.restore();
  }

  private drawEditorOverlays(items: readonly EditorGhostItem[]): void {
    const ctx = this.ctx;
    ctx.save();
    for (const item of items) {
      if (!item.selected) continue;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      if (item.kind === 'gloop') {
        const r = (item.radius ?? CONFIG.gloop.radius) + 8;
        ctx.strokeRect(item.x - r, item.y - r, r * 2, r * 2);
      } else {
        const w = (item.width ?? CONFIG.tnt.size) + 10;
        const h = (item.height ?? CONFIG.tnt.size) + 10;
        ctx.strokeRect(item.x - w / 2, item.y - h / 2, w, h);
      }
    }
    ctx.restore();
  }

  private drawCursor(frame: InputFrame, hoverProgress = 0, openPalmProgress = 0): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(frame.x, frame.y, frame.pinching ? 12 : 17, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = frame.pinching ? '#4ade80' : '#f8fafc';
    ctx.stroke();

    if (hoverProgress > 0.02) {
      // Track ring + filling progress ring around cursor
      ctx.beginPath();
      ctx.arc(frame.x, frame.y, 24, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(frame.x, frame.y, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hoverProgress);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#38bdf8';
      ctx.stroke();
    }

    if (openPalmProgress > 0.05) {
      ctx.beginPath();
      ctx.arc(frame.x, frame.y, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * openPalmProgress);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#facc15';
      ctx.stroke();
    }

    if (frame.pinching) {
      ctx.beginPath();
      ctx.arc(frame.x, frame.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#4ade80';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSecondaryCursor(
    sec: NonNullable<InputFrame['secondary']>,
    twoHand?: TwoHandRenderState,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sec.x, sec.y, sec.pinching ? 11 : sec.openPalm ? 20 : 15, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = sec.pinching ? '#c084fc' : sec.openPalm ? '#38bdf8' : '#34d399';
    ctx.stroke();

    if (twoHand?.freeze.holdProgress && twoHand.freeze.holdProgress > 0.05 && !twoHand.freeze.active) {
      ctx.beginPath();
      ctx.arc(
        sec.x,
        sec.y,
        24,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * twoHand.freeze.holdProgress,
      );
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#c084fc';
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTwoHandEffects(state: GameRenderState, two: TwoHandRenderState): void {
    const ctx = this.ctx;
    const w = CONFIG.display.logicalWidth;
    const h = CONFIG.display.logicalHeight;

    // 1. Time Freeze frost vignette + highlighted nudged block
    if (two.freeze.active) {
      ctx.save();
      ctx.fillStyle = 'rgba(192, 132, 252, 0.08)';
      ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.42)';
      ctx.strokeRect(5, 5, w - 10, h - 10);

      if (two.freeze.nudgedBodyId) {
        const body = state.bodies.find((b) => b.id === two.freeze.nudgedBodyId);
        if (body) {
          const bw = (body.width ?? body.radius ?? 40) + 18;
          const bh = (body.height ?? body.radius ?? 40) + 18;
          ctx.translate(body.x, body.y);
          ctx.rotate(body.angle);
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 3.5;
          ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
        }
      }
      ctx.restore();
    }

    // 2. Wind Gust streaks across the flight zone
    if (two.wind.active && two.wind.dir !== 0 && !state.reducedMotion) {
      ctx.save();
      const phase = ((performance.now() * 0.0018 * two.wind.dir) % 1 + 1) % 1;
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.42)';
      ctx.lineCap = 'round';
      for (let i = 0; i < 10; i++) {
        const y = 140 + ((i * 53) % 440);
        const startX = ((phase + i * 0.13) % 1) * (w + 220) - 110;
        const len = 85 + (i % 3) * 35;
        ctx.lineWidth = 2.5 + (i % 2);
        ctx.beginPath();
        ctx.moveTo(startX, y);
        ctx.lineTo(startX + len * two.wind.dir, y - 6);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Frost Shield Dome around secondary palm
    if (two.shield.active) {
      const { x, y, radius } = two.shield;
      ctx.save();
      const grad = ctx.createRadialGradient(x, y, radius * 0.18, x, y, radius);
      grad.addColorStop(0, 'rgba(186, 230, 253, 0.12)');
      grad.addColorStop(0.75, 'rgba(56, 189, 248, 0.28)');
      grad.addColorStop(1, 'rgba(14, 165, 233, 0.55)');
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#7dd3fc';
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + state.ticksElapsed * 0.015;
        const px = x + Math.cos(a) * (radius * 0.86);
        const py = y + Math.sin(a) * (radius * 0.86);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawTwoHandCooldownRings(two: TwoHandRenderState): void {
    const items: Array<{
      label: string;
      hint: string;
      color: string;
      state: PowerCooldownState;
    }> = [
      { label: 'Shield', hint: 'Palm', color: '#38bdf8', state: two.shield },
      { label: 'Wind', hint: 'Swipe', color: '#34d399', state: two.wind },
      { label: 'Freeze', hint: 'Pinch', color: '#c084fc', state: two.freeze },
    ];

    const centerX = CONFIG.display.logicalWidth / 2;
    const baseY = 724;
    const spacing = 94;
    const ringRadius = 24;
    const ctx = this.ctx;

    ctx.save();
    // Subtle dark frosted pill backing so rings stand out clearly on white snow
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(centerX - 150, baseY - 38, 300, 82, 18);
    ctx.fill();
    ctx.stroke();

    items.forEach((item, idx) => {
      const cx = centerX + (idx - 1) * spacing;
      const cy = baseY - 6;
      const p = item.state;

      // Track ring
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.stroke();

      // Active / Cooldown progress arc
      const progress = p.ringProgress;
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        ringRadius,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, progress),
      );
      ctx.lineWidth = 5;
      ctx.strokeStyle = p.active ? '#fef08a' : p.cooldownRemaining > 0 ? '#94a3b8' : item.color;
      ctx.stroke();

      // Inner glyph / timer text
      ctx.fillStyle = p.active ? '#fef08a' : p.cooldownRemaining > 0 ? '#cbd5e1' : '#f8fafc';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const innerText = p.active
        ? `${p.activeRemaining.toFixed(1)}s`
        : p.cooldownRemaining > 0
          ? `${Math.ceil(p.cooldownRemaining)}s`
          : item.hint;
      ctx.fillText(innerText, cx, cy);

      // Label below ring
      ctx.fillStyle = item.color;
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(item.label, cx, cy + ringRadius + 16);
    });
    ctx.restore();
  }

  private drawGhostProjectiles(ghost: GhostRenderState): void {
    const ctx = this.ctx;

    if (ghost.trailPoints.length > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(125, 211, 252, 0.34)';
      for (const pt of ghost.trailPoints) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (ghost.activeProjectiles.length === 0) {
      return;
    }

    ctx.save();
    ghost.activeProjectiles.forEach((g, idx) => {
      ctx.save();
      ctx.globalAlpha = 0.48;
      ctx.translate(g.x, g.y);
      ctx.beginPath();
      ctx.arc(0, 0, g.radius + 6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      this.drawProjectileIcon(ctx, g.kind, 0, 0, g.radius, g.angle);
      if (idx === 0) {
        ctx.globalAlpha = 0.85;
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#bae6fd';
        ctx.fillText('GHOST', 0, -g.radius - 10);
      }
      ctx.restore();
    });
    ctx.restore();
  }

  private drawBuildOverlays(state: GameRenderState, overlay: RenderOverlayInfo): void {
    const build = state.build;
    if (!build) return;
    const ctx = this.ctx;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;

    ctx.save();
    // Build Zone dashed guide
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      CONFIG.build.zoneMinX,
      80,
      CONFIG.build.zoneMaxX - CONFIG.build.zoneMinX,
      groundTopY - 80,
    );
    ctx.setLineDash([]);

    // Snap-to-surface highlight line
    if (build.heldBodyId && build.snapped && build.snapY !== null) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(CONFIG.build.zoneMinX, build.snapY);
      ctx.lineTo(CONFIG.build.zoneMaxX, build.snapY);
      ctx.stroke();
    }

    // Highlight held block & two-hand rotate line
    if (build.heldBodyId) {
      const held = state.bodies.find((b) => b.id === build.heldBodyId);
      if (held) {
        const bw = (held.width ?? (held.radius ?? 24) * 2) + 12;
        const bh = (held.height ?? (held.radius ?? 24) * 2) + 12;
        ctx.save();
        ctx.translate(held.x, held.y);
        ctx.rotate(held.angle);
        ctx.strokeStyle = build.twoHandRotating ? '#facc15' : '#4ade80';
        ctx.lineWidth = 3;
        ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
        ctx.restore();
      }
      if (
        build.twoHandRotating &&
        overlay.inputFrame.confidence > 0 &&
        overlay.inputFrame.secondary &&
        overlay.inputFrame.secondary.confidence > 0
      ) {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(overlay.inputFrame.x, overlay.inputFrame.y);
        ctx.lineTo(overlay.inputFrame.secondary.x, overlay.inputFrame.secondary.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawFreezeFrameOverlay(fx: FreezeFrameRenderState, w: number, h: number): void {
    const ctx = this.ctx;
    const alpha = Math.max(0.15, Math.min(0.95, 1 - Math.abs(fx.progress - 0.45) * 1.4));

    ctx.save();
    // Subtle dark vignette framing the zoomed focus without washing out the screen
    const grad = ctx.createRadialGradient(
      fx.focusX,
      fx.focusY,
      140,
      fx.focusX,
      fx.focusY,
      Math.max(w, h) * 0.72,
    );
    grad.addColorStop(0, 'rgba(2, 6, 23, 0)');
    grad.addColorStop(1, `rgba(2, 6, 23, ${0.42 * alpha})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Comic radial speed lines centered on focus point
    ctx.strokeStyle = fx.accent;
    ctx.globalAlpha = 0.36 * alpha;
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.14;
      ctx.beginPath();
      ctx.moveTo(fx.focusX + Math.cos(a) * 190, fx.focusY + Math.sin(a) * 190);
      ctx.lineTo(fx.focusX + Math.cos(a) * 320, fx.focusY + Math.sin(a) * 320);
      ctx.stroke();
    }

    // Comic stamp pill above focus point (away from bottom subtitle & slingshot corner)
    const badgeX = Math.max(250, Math.min(w - 250, fx.focusX));
    const badgeY = Math.max(120, Math.min(250, fx.focusY - 125));
    ctx.translate(badgeX, badgeY);
    ctx.rotate(-0.04);
    ctx.globalAlpha = Math.min(1, alpha + 0.2);
    ctx.font = '900 22px ui-rounded, system-ui, sans-serif';
    const tw = Math.max(210, ctx.measureText(fx.stamp).width + 44);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = fx.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-tw / 2, -26, tw, 48, 14);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fx.accent;
    ctx.fillText(fx.stamp, 0, -2);
    ctx.restore();
  }

  private drawDebugOverlay(state: GameRenderState, overlay: RenderOverlayInfo): void {
    const ctx = this.ctx;
    const lines = [
      `FPS: ${overlay.fps} | Quality: ${overlay.qualityTier ?? 'high'}`,
      `Physics ticks: ${state.ticksElapsed} (1/60s fixed)`,
      `Input: ${overlay.inputKind} (${Math.round(overlay.inputFrame.x)}, ${Math.round(overlay.inputFrame.y)}) pinch=${overlay.inputFrame.pinching}`,
    ];

    if (overlay.frameTimes) {
      const ft = overlay.frameTimes;
      const workAvg = ft.workAvgMs ?? ft.avgMs;
      const workP95 = ft.workP95Ms ?? ft.p95Ms;
      const handAvg = ft.handDetectionAvgMs ?? ft.handDetectionMs ?? ft.trackingMs;
      const handLast = ft.handDetectionMs ?? ft.trackingMs;
      const segAvg = ft.segmentationAvgMs ?? ft.segmentationMs ?? 0;
      const segLast = ft.segmentationMs ?? 0;
      const segHz = overlay.segmentationMetrics?.rateHz ?? 0;
      const faceAvg = ft.faceDetectionAvgMs ?? ft.faceDetectionMs ?? 0;
      const faceLast = ft.faceDetectionMs ?? 0;
      const faceHz = overlay.faceMetrics?.rateHz ?? 0;
      const physAvg = ft.physicsAvgMs ?? ft.physicsMs;
      const rendAvg = ft.renderAvgMs ?? ft.renderMs;
      lines.push(
        `Frame time: ${workAvg.toFixed(2)} ms avg / ${workP95.toFixed(2)} ms p95 (rAF ${ft.avgMs.toFixed(1)} ms)`,
        `  Hand detection: ${handAvg.toFixed(2)} ms avg (${handLast.toFixed(2)} ms)`,
        `  Segmentation:   ${segAvg.toFixed(2)} ms avg (${segLast.toFixed(2)} ms @ ${segHz} Hz)`,
        `  Face detection: ${faceAvg.toFixed(2)} ms avg (${faceLast.toFixed(2)} ms @ ${faceHz} Hz)`,
        `  Physics:        ${physAvg.toFixed(2)} ms avg (${ft.physicsMs.toFixed(2)} ms)`,
        `  Rendering:      ${rendAvg.toFixed(2)} ms avg (${ft.renderMs.toFixed(2)} ms)`,
      );
    }

    if (overlay.handMetrics) {
      const hm = overlay.handMetrics;
      const ratioStr = Number.isFinite(hm.pinchRatio) ? hm.pinchRatio.toFixed(3) : 'n/a';
      lines.push(
        `Hand status: ${hm.status} | mode: ${hm.runningMode} | twoHands=${hm.twoHandsDetected}`,
        `Detection: ${hm.detectionRateHz} Hz | Latency: ${hm.latencyMs.toFixed(1)} ms (infer ${hm.inferenceMs.toFixed(1)} ms)`,
        `Pinch ratio: ${ratioStr} (on<=${hm.pinchOnThreshold.toFixed(2)}, off>=${hm.pinchOffThreshold.toFixed(2)})`,
      );
      if (hm.workerFallbackReason) {
        lines.push(`Worker fallback: ${hm.workerFallbackReason}`);
      }
    }

    ctx.save();
    ctx.font = '14px ui-monospace, SFMono-Regular, Menlo, monospace';
    let maxLineWidth = 340;
    for (const line of lines) {
      const w = ctx.measureText(line).width;
      if (w > maxLineWidth) maxLineWidth = w;
    }

    const boxX = 16;
    const boxY = 96;
    const boxW = Math.ceil(maxLineWidth) + 28;
    const boxH = 22 + lines.length * 22;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.84)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.fillStyle = '#e2e8f0';
    lines.forEach((line, idx) => {
      ctx.fillText(line, boxX + 12, boxY + 24 + idx * 22);
    });
    ctx.restore();
  }
}
