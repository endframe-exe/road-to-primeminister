import { CONFIG, type ProjectileKind } from '../config.ts';
import type { GameRenderState, RenderBodySnapshot } from '../game/types.ts';
import type { SnowflakeSlot } from '../game/winter.ts';
import type { HandDebugMetrics } from '../input/HandInput.ts';
import type { InputFrame } from '../input/InputSource.ts';
import { computeCoverCrop, type NormalizedLandmark } from '../input/pinchMath.ts';
import { HandOverlayController, type HandOverlaySnapshot } from './handOverlay.ts';

export interface RenderOverlayInfo {
  showDebug: boolean;
  fps: number;
  inputKind: 'pointer' | 'hand' | 'replay';
  inputFrame: InputFrame;
  handVideo: HTMLVideoElement | null;
  handLandmarks: readonly NormalizedLandmark[] | null;
  handMetrics: HandDebugMetrics | null;
  editorDraftBodies?: readonly EditorGhostItem[];
  hoverProgress?: number;
  openPalmProgress?: number;
  dtSeconds?: number;
  frameTimes?: {
    avgMs: number;
    p95Ms: number;
    workAvgMs?: number;
    workP95Ms?: number;
    physicsMs: number;
    renderMs: number;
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
      // Cool winter tint that preserves face visibility and clarity
      ctx.fillStyle = CONFIG.hand.coolTintColor;
      ctx.fillRect(0, 0, w, h);
    }

    // 2b. Festive string lights across top & far/mid snowfall layers
    this.drawStringLights(w, state.ticksElapsed, state.reducedMotion);
    if (state.snowEnabled) {
      this.drawSnowfall(state.snowflakes, 0, 1);
    }

    // World pass (with screen shake when reduced motion is off)
    ctx.save();
    if (!state.reducedMotion && (state.shakeOffsetX !== 0 || state.shakeOffsetY !== 0)) {
      ctx.translate(state.shakeOffsetX, state.shakeOffsetY);
    }

    // 4. Projectile queue beside slingshot (for level mode)
    if (state.mode === 'level') {
      this.drawProjectileQueue(state);
      this.drawSlingshotBack(state);
    }

    // 5. Physics bodies
    for (const body of state.bodies) {
      this.drawBody(
        body,
        state.ticksElapsed,
        state.reducedMotion,
        webcamActive,
        state.snowEnabled,
        state.groundSnowColumns,
      );
    }

    // 6. Editor selection / ghost overlays (if editor mode active)
    if (overlay.editorDraftBodies) {
      this.drawEditorOverlays(overlay.editorDraftBodies);
    }

    // 7. Slingshot front fork, bands, active pouch projectile, and trajectory preview
    if (state.mode === 'level') {
      this.drawSlingshotFront(state);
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

    ctx.restore();

    // 8b. Foreground snowfall layer
    if (state.snowEnabled) {
      this.drawSnowfall(state.snowflakes, 2, 2);
    }

    // 8c. Frosted hand overlay, shrinking/snapping pinch ring, sparkles, & debug-only raw skeleton
    const handActiveReady = overlay.inputKind === 'hand' && overlay.handMetrics?.status === 'ready';
    const handPinching = overlay.handMetrics?.pinching ?? overlay.inputFrame.pinching;
    const videoW = overlay.handVideo?.videoWidth || w;
    const videoH = overlay.handVideo?.videoHeight || h;
    this.handOverlay.update({
      dtSeconds: overlay.dtSeconds ?? 1 / 60,
      handActive: handActiveReady,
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
      reducedMotion: state.reducedMotion,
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

    // 9. Cursor reticle + hover-select / open-palm pause progress arcs
    if (overlay.inputFrame.confidence > 0) {
      this.drawCursor(
        overlay.inputFrame,
        overlay.hoverProgress ?? 0,
        overlay.openPalmProgress ?? 0,
      );
    }

    // 10. Debug overlay (toggled with D key)
    if (overlay.showDebug) {
      this.drawDebugOverlay(state, overlay);
    }
  }

  getHandOverlaySnapshot(): HandOverlaySnapshot {
    return this.handOverlay.getSnapshot();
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

    // Back candy-cane fork prong
    this.drawCandyCaneProng(anchorX, moundTopY + 8, anchorX, anchorY + 38, anchorX + 18, anchorY - 10, '#dc2626');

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

    this.drawCandyCaneProng(anchorX, anchorY + 38, anchorX, anchorY + 38, anchorX - 18, anchorY - 8, '#ef4444');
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

  private drawSnowfall(snowflakes: readonly SnowflakeSlot[], minLayer: 0 | 1 | 2, maxLayer: 0 | 1 | 2): void {
    const ctx = this.ctx;
    ctx.save();
    for (let i = 0; i < snowflakes.length; i++) {
      const f = snowflakes[i]!;
      if (f.layer < minLayer || f.layer > maxLayer) continue;
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = f.layer === 0 ? '#bae6fd' : '#f8fafc';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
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

      if (body.material === 'glass') {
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
      // Holiday gift-box crate for TNT
      const s = body.width ?? CONFIG.tnt.size;
      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      ctx.strokeStyle = CONFIG.effects.darkOutlineColor;
      ctx.lineWidth = 5.5;
      ctx.strokeRect(-s / 2, -s / 2, s, s);

      ctx.fillStyle = '#dc2626';
      ctx.fillRect(-s / 2, -s / 2, s, s);

      // Golden cross ribbon
      ctx.fillStyle = '#facc15';
      ctx.fillRect(-5, -s / 2, 10, s);
      ctx.fillRect(-s / 2, -5, s, 10);

      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-s / 2, -s / 2, s, s);

      // Ribbon bow on top
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(-6, -s / 2 - 4, 6, 4, -0.4, 0, Math.PI * 2);
      ctx.ellipse(6, -s / 2 - 4, 6, 4, 0.4, 0, Math.PI * 2);
      ctx.stroke();

      // Crisp gift tag in center
      ctx.fillStyle = '#fef9c3';
      ctx.fillRect(-16, -9, 32, 18);
      ctx.strokeStyle = '#991b1b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-16, -9, 32, 18);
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

      // Glossy highlight
      ctx.beginPath();
      ctx.arc(-r * 0.32, -r * 0.34, r * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.fill();

      // Cute eyes
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-r * 0.28, -r * 0.08, r * 0.19, 0, Math.PI * 2);
      ctx.arc(r * 0.28, -r * 0.08, r * 0.19, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(-r * 0.26, -r * 0.06, r * 0.09, 0, Math.PI * 2);
      ctx.arc(r * 0.26, -r * 0.06, r * 0.09, 0, Math.PI * 2);
      ctx.fill();

      // Smile
      ctx.beginPath();
      ctx.arc(0, r * 0.14, r * 0.24, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.strokeStyle = '#f3e8ff';
      ctx.lineWidth = 2;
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
      this.drawProjectileIcon(ctx, body.projectileKind, 0, 0, r, 0, body.fuseRemaining);
      ctx.restore();
    }
  }

  private drawProjectileIcon(
    ctx: CanvasRenderingContext2D,
    kind: ProjectileKind,
    x: number,
    y: number,
    r: number,
    angle: number,
    fuseRemaining?: number,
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

  private drawDebugOverlay(state: GameRenderState, overlay: RenderOverlayInfo): void {
    const ctx = this.ctx;
    const lines = [
      `FPS: ${overlay.fps}`,
      `Physics ticks: ${state.ticksElapsed} (1/60s fixed)`,
      `Input: ${overlay.inputKind} (${Math.round(overlay.inputFrame.x)}, ${Math.round(overlay.inputFrame.y)}) pinch=${overlay.inputFrame.pinching}`,
    ];

    if (overlay.frameTimes) {
      const ft = overlay.frameTimes;
      const workAvg = ft.workAvgMs ?? ft.avgMs;
      const workP95 = ft.workP95Ms ?? ft.p95Ms;
      lines.push(
        `Work time: ${workAvg.toFixed(2)} ms avg / ${workP95.toFixed(2)} ms p95`,
        `Stage (ms): phys ${ft.physicsMs.toFixed(2)} | draw ${ft.renderMs.toFixed(2)} | track ${ft.trackingMs.toFixed(2)}`,
      );
    }

    if (overlay.handMetrics) {
      const hm = overlay.handMetrics;
      const ratioStr = Number.isFinite(hm.pinchRatio) ? hm.pinchRatio.toFixed(3) : 'n/a';
      lines.push(
        `Hand status: ${hm.status} | mode: ${hm.runningMode}`,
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
