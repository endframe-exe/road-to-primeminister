import { CONFIG } from '../config.ts';
import type { SecondaryHandFrame } from '../input/InputSource.ts';
import type { PowerCooldownState, TwoHandRenderState } from './types.ts';

interface SwipeSample {
  x: number;
  y: number;
  tMs: number;
}

export interface TwoHandStepEvents {
  shieldActivated: boolean;
  windActivated: boolean;
  windDir: -1 | 0 | 1;
  freezeActivated: boolean;
}

function computeRingProgress(
  active: boolean,
  activeRemaining: number,
  activeDuration: number,
  cooldownRemaining: number,
  cooldownDuration: number,
): number {
  if (active && activeDuration > 0) {
    return Math.max(0, Math.min(1, activeRemaining / activeDuration));
  }
  if (cooldownRemaining > 0 && cooldownDuration > 0) {
    return Math.max(0, Math.min(1, 1 - cooldownRemaining / cooldownDuration));
  }
  return 1;
}

function makeCooldownState(
  active: boolean,
  activeRemaining: number,
  activeDuration: number,
  cooldownRemaining: number,
  cooldownDuration: number,
): PowerCooldownState {
  return {
    active,
    activeRemaining,
    activeDuration,
    cooldownRemaining,
    cooldownDuration,
    ringProgress: computeRingProgress(
      active,
      activeRemaining,
      activeDuration,
      cooldownRemaining,
      cooldownDuration,
    ),
  };
}

/**
 * Pure, DOM-free state machine for secondary-hand powers:
 * - Open palm held up -> Frost Shield (deflects snowballs & debris)
 * - Fast sideways swipe -> Wind Gust (bends projectile flight)
 * - Pinch and hold -> 2s Time Freeze + 1-block nudge
 */
export class TwoHandPowerController {
  private simTimeMs = 0;

  private secondaryPresent = false;
  private secondaryX = 0;
  private secondaryY = 0;
  private secondaryPinching = false;
  private secondaryOpenPalm = false;

  // Shield
  private shieldPalmHoldMs = 0;
  private shieldActive = false;
  private shieldElapsed = 0;
  private shieldCooldown = 0;
  private shieldX = 0;
  private shieldY = 0;

  // Wind
  private readonly swipeHistory: SwipeSample[] = [];
  private windActive = false;
  private windDir: -1 | 0 | 1 = 0;
  private windRemaining = 0;
  private windCooldown = 0;

  // Freeze + 1-block nudge
  private freezeHoldMs = 0;
  private freezeActive = false;
  private freezeRemaining = 0;
  private freezeCooldown = 0;
  private nudgedBodyId: string | null = null;
  private nudgeOriginX = 0;
  private nudgeOriginY = 0;
  private nudgeGrabOffsetX = 0;
  private nudgeGrabOffsetY = 0;

  reset(): void {
    this.simTimeMs = 0;
    this.secondaryPresent = false;
    this.secondaryX = 0;
    this.secondaryY = 0;
    this.secondaryPinching = false;
    this.secondaryOpenPalm = false;

    this.shieldPalmHoldMs = 0;
    this.shieldActive = false;
    this.shieldElapsed = 0;
    this.shieldCooldown = 0;
    this.shieldX = 0;
    this.shieldY = 0;

    this.swipeHistory.length = 0;
    this.windActive = false;
    this.windDir = 0;
    this.windRemaining = 0;
    this.windCooldown = 0;

    this.freezeHoldMs = 0;
    this.freezeActive = false;
    this.freezeRemaining = 0;
    this.freezeCooldown = 0;
    this.nudgedBodyId = null;
    this.nudgeOriginX = 0;
    this.nudgeOriginY = 0;
    this.nudgeGrabOffsetX = 0;
    this.nudgeGrabOffsetY = 0;
  }

  isFrozen(): boolean {
    return this.freezeActive && this.freezeRemaining > 0;
  }

  getNudgeState(): {
    nudgedBodyId: string | null;
    originX: number;
    originY: number;
    grabOffsetX: number;
    grabOffsetY: number;
  } {
    return {
      nudgedBodyId: this.nudgedBodyId,
      originX: this.nudgeOriginX,
      originY: this.nudgeOriginY,
      grabOffsetX: this.nudgeGrabOffsetX,
      grabOffsetY: this.nudgeGrabOffsetY,
    };
  }

  assignNudgedBody(
    bodyId: string,
    bodyX: number,
    bodyY: number,
    handX: number,
    handY: number,
  ): void {
    if (!this.freezeActive || this.nudgedBodyId !== null) {
      return;
    }
    this.nudgedBodyId = bodyId;
    this.nudgeOriginX = bodyX;
    this.nudgeOriginY = bodyY;
    this.nudgeGrabOffsetX = bodyX - handX;
    this.nudgeGrabOffsetY = bodyY - handY;
  }

  update(
    realDtSeconds: number,
    secondary: SecondaryHandFrame | undefined,
    enabled: boolean,
  ): TwoHandStepEvents {
    const dt = Math.max(0, realDtSeconds);
    const dtMs = dt * 1000;
    this.simTimeMs += dtMs;

    const events: TwoHandStepEvents = {
      shieldActivated: false,
      windActivated: false,
      windDir: 0,
      freezeActivated: false,
    };

    if (!enabled) {
      this.reset();
      return events;
    }

    // Cooldown recovery
    if (!this.shieldActive && this.shieldCooldown > 0) {
      this.shieldCooldown = Math.max(0, this.shieldCooldown - dt);
    }
    if (!this.windActive && this.windCooldown > 0) {
      this.windCooldown = Math.max(0, this.windCooldown - dt);
    }
    if (!this.freezeActive && this.freezeCooldown > 0) {
      this.freezeCooldown = Math.max(0, this.freezeCooldown - dt);
    }

    // Advance active timed effects (Wind & Freeze)
    if (this.windActive) {
      this.windRemaining = Math.max(0, this.windRemaining - dt);
      if (this.windRemaining <= 0) {
        this.windActive = false;
        this.windDir = 0;
        this.windCooldown = CONFIG.twoHand.windCooldownSeconds;
      }
    }

    if (this.freezeActive) {
      this.freezeRemaining = Math.max(0, this.freezeRemaining - dt);
      if (this.freezeRemaining <= 0) {
        this.freezeActive = false;
        this.freezeCooldown = CONFIG.twoHand.freezeCooldownSeconds;
        this.nudgedBodyId = null;
      }
    }

    const secActive = Boolean(secondary && secondary.confidence > 0);
    this.secondaryPresent = secActive;

    if (!secActive || !secondary) {
      this.secondaryPinching = false;
      this.secondaryOpenPalm = false;
      this.shieldPalmHoldMs = 0;
      this.freezeHoldMs = 0;
      this.swipeHistory.length = 0;
      if (this.shieldActive) {
        this.shieldActive = false;
        this.shieldCooldown = CONFIG.twoHand.shieldCooldownSeconds;
      }
      return events;
    }

    this.secondaryX = secondary.x;
    this.secondaryY = secondary.y;
    this.secondaryPinching = secondary.pinching;
    this.secondaryOpenPalm = secondary.openPalm;

    // 1. Open palm held up -> Deflecting Shield
    if (secondary.openPalm && !secondary.pinching) {
      this.shieldPalmHoldMs += dtMs;
      if (
        !this.shieldActive &&
        this.shieldCooldown <= 0 &&
        this.shieldPalmHoldMs >= CONFIG.twoHand.shieldActivationMs
      ) {
        this.shieldActive = true;
        this.shieldElapsed = 0;
        this.shieldX = secondary.x;
        this.shieldY = secondary.y;
        events.shieldActivated = true;
      }
      if (this.shieldActive) {
        this.shieldX = secondary.x;
        this.shieldY = secondary.y;
        this.shieldElapsed += dt;
        if (this.shieldElapsed >= CONFIG.twoHand.shieldMaxDurationSeconds) {
          this.shieldActive = false;
          this.shieldCooldown = CONFIG.twoHand.shieldCooldownSeconds;
        }
      }
    } else {
      this.shieldPalmHoldMs = 0;
      if (this.shieldActive) {
        this.shieldActive = false;
        this.shieldCooldown = CONFIG.twoHand.shieldCooldownSeconds;
      }
    }

    // 2. Fast sideways swipe -> Wind Gust
    if (!secondary.pinching && !this.windActive && this.windCooldown <= 0) {
      this.swipeHistory.push({ x: secondary.x, y: secondary.y, tMs: this.simTimeMs });
      const cutoff = this.simTimeMs - CONFIG.twoHand.windSwipeWindowMs;
      while (this.swipeHistory.length > 1 && (this.swipeHistory[0]?.tMs ?? 0) < cutoff) {
        this.swipeHistory.shift();
      }
      const oldest = this.swipeHistory[0];
      if (oldest) {
        const dtWinSec = (this.simTimeMs - oldest.tMs) / 1000;
        const dx = secondary.x - oldest.x;
        if (dtWinSec >= 0.015 && Math.abs(dx) >= CONFIG.twoHand.windMinSwipeDxPx) {
          const speed = Math.abs(dx) / dtWinSec;
          if (speed >= CONFIG.twoHand.windMinSwipeSpeedPxPerSec) {
            this.windActive = true;
            this.windDir = dx > 0 ? 1 : -1;
            this.windRemaining = CONFIG.twoHand.windDurationSeconds;
            this.swipeHistory.length = 0;
            events.windActivated = true;
            events.windDir = this.windDir;
          }
        }
      }
    } else {
      this.swipeHistory.length = 0;
    }

    // 3. Pinch and hold -> 2s Time Freeze + 1-block nudge
    if (secondary.pinching) {
      if (!this.freezeActive && this.freezeCooldown <= 0) {
        this.freezeHoldMs += dtMs;
        if (this.freezeHoldMs >= CONFIG.twoHand.freezeHoldTriggerMs) {
          this.freezeActive = true;
          this.freezeRemaining = CONFIG.twoHand.freezeDurationSeconds;
          this.nudgedBodyId = null;
          events.freezeActivated = true;
        }
      }
    } else {
      this.freezeHoldMs = 0;
    }

    return events;
  }

  getRenderState(enabled: boolean): TwoHandRenderState {
    const shieldRem = Math.max(0, CONFIG.twoHand.shieldMaxDurationSeconds - this.shieldElapsed);
    const shieldBase = makeCooldownState(
      this.shieldActive,
      this.shieldActive ? shieldRem : 0,
      CONFIG.twoHand.shieldMaxDurationSeconds,
      this.shieldCooldown,
      CONFIG.twoHand.shieldCooldownSeconds,
    );
    const windBase = makeCooldownState(
      this.windActive,
      this.windRemaining,
      CONFIG.twoHand.windDurationSeconds,
      this.windCooldown,
      CONFIG.twoHand.windCooldownSeconds,
    );
    const freezeBase = makeCooldownState(
      this.freezeActive,
      this.freezeRemaining,
      CONFIG.twoHand.freezeDurationSeconds,
      this.freezeCooldown,
      CONFIG.twoHand.freezeCooldownSeconds,
    );

    return {
      enabled,
      secondaryPresent: this.secondaryPresent,
      secondaryX: this.secondaryX,
      secondaryY: this.secondaryY,
      secondaryPinching: this.secondaryPinching,
      secondaryOpenPalm: this.secondaryOpenPalm,
      shield: {
        ...shieldBase,
        x: this.shieldX,
        y: this.shieldY,
        radius: CONFIG.twoHand.shieldRadius,
      },
      wind: {
        ...windBase,
        dir: this.windDir,
      },
      freeze: {
        ...freezeBase,
        nudgedBodyId: this.nudgedBodyId,
        holdProgress: Math.max(
          0,
          Math.min(1, this.freezeHoldMs / CONFIG.twoHand.freezeHoldTriggerMs),
        ),
      },
    };
  }
}
