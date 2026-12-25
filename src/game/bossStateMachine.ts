import { CONFIG } from '../config.ts';
import type { CharacterMood } from './types.ts';

export type BossPhase = 'exposed' | 'shielded' | 'snowballs' | 'defeated';
export type BossPose = 'idle' | 'duck' | 'lean' | 'stunned';

export interface PreviewSample {
  tMs: number;
  aiming: boolean;
  predictedYAtBoss: number | null;
}

export interface BossSnapshot {
  active: boolean;
  phase: BossPhase;
  pose: BossPose;
  hp: number;
  maxHp: number;
  shieldHp: number;
  maxShieldHp: number;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  radius: number;
  eyeLookX: number;
  eyeLookY: number;
  speechBubble: string | null;
  speechAge: number;
  defeatProgress: number;
  snowballsBlocked: number;
  crownTiltRad: number;
  mood: CharacterMood;
}

const MISS_TAUNTS = [
  'Nice breeze! Too slow!',
  'Missed my royal crown!',
  'Flick faster, jelly-hands!',
  'Ducking champion right here!',
  'Haha! My jelly reflexes win!',
] as const;

/**
 * Deterministic, DOM-free state machine for King Gloop:
 * - Reacts to slingshot preview predictions after a 300 ms delay (duck/lean)
 * - Tracks player face look vector for royal eyes
 * - Three phases: exposed -> ice shield -> snowball throws
 * - Speech bubbles on miss and slow-motion defeat sequence
 */
export class KingGloopStateMachine {
  private baseX: number;
  private baseY: number;
  private awayDir: -1 | 1;

  private phase: BossPhase = 'exposed';
  private pose: BossPose = 'idle';
  private hp: number = CONFIG.boss.maxHp;
  private readonly maxHp: number = CONFIG.boss.maxHp;
  private shieldHp = 0;
  private readonly maxShieldHp: number = CONFIG.boss.iceShieldMaxHp;

  private offsetX = 0;
  private offsetY = 0;
  private targetOffsetX = 0;
  private targetOffsetY = 0;

  private eyeLookX = 0.6;
  private eyeLookY = -0.15;

  private readonly previewHistory: PreviewSample[] = [];
  private simTimeMs = 0;
  private stunRemaining = 0;
  private snowballTimer = 0;
  private defeatElapsed = 0;

  private speechBubble: string | null = null;
  private speechAge = 0;
  private tauntIdx = 0;
  private snowballsBlocked = 0;

  constructor(baseX: number = CONFIG.boss.baseX, baseY: number = 592, awayDir: -1 | 1 = -1) {
    this.baseX = baseX;
    this.baseY = baseY;
    this.awayDir = awayDir;
  }

  reset(baseX: number, baseY: number, awayDir: -1 | 1): void {
    this.baseX = baseX;
    this.baseY = baseY;
    this.awayDir = awayDir;
    this.phase = 'exposed';
    this.pose = 'idle';
    this.hp = this.maxHp;
    this.shieldHp = 0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.targetOffsetX = 0;
    this.targetOffsetY = 0;
    this.eyeLookX = -awayDir * 0.6;
    this.eyeLookY = -0.15;
    this.previewHistory.length = 0;
    this.simTimeMs = 0;
    this.stunRemaining = 0;
    this.snowballTimer = 0;
    this.defeatElapsed = 0;
    this.speechBubble = 'Bow before King Gloop!';
    this.speechAge = 0;
    this.snowballsBlocked = 0;
  }

  /**
   * Advances state by `dtSeconds`, evaluates the 300 ms delayed preview sample,
   * updates eye gaze, and returns whether a snowball should be thrown plus defeat completion.
   */
  step(
    dtSeconds: number,
    aiming: boolean,
    predictedYAtBoss: number | null,
    faceTarget: { x: number; y: number } | null,
  ): { spawnSnowball: boolean; defeatCompleted: boolean } {
    this.simTimeMs += dtSeconds * 1000;

    if (this.speechBubble !== null) {
      this.speechAge += dtSeconds;
      if (this.speechAge >= CONFIG.boss.bubbleDurationSeconds) {
        this.speechBubble = null;
        this.speechAge = 0;
      }
    }

    // Eye gaze tracking toward player face (or default anchor side)
    if (faceTarget) {
      const dx = faceTarget.x - (this.baseX + this.offsetX);
      const dy = faceTarget.y - (this.baseY + this.offsetY);
      const dist = Math.max(1, Math.hypot(dx, dy));
      const tx = Math.max(-1, Math.min(1, dx / Math.max(220, dist)));
      const ty = Math.max(-1, Math.min(1, dy / Math.max(220, dist)));
      const eyeAlpha = Math.min(1, dtSeconds * 8);
      this.eyeLookX += (tx - this.eyeLookX) * eyeAlpha;
      this.eyeLookY += (ty - this.eyeLookY) * eyeAlpha;
    }

    if (this.phase === 'defeated') {
      return {
        spawnSnowball: false,
        defeatCompleted: this.stepDefeat(dtSeconds),
      };
    }

    // Record current preview prediction and prune old history
    this.previewHistory.push({
      tMs: this.simTimeMs,
      aiming,
      predictedYAtBoss,
    });
    const pruneCutoff = this.simTimeMs - 1500;
    while (this.previewHistory.length > 1 && (this.previewHistory[0]?.tMs ?? 0) < pruneCutoff) {
      this.previewHistory.shift();
    }

    // Look up preview sample from 300 ms ago so quick flicks fool him
    if (this.stunRemaining > 0) {
      this.stunRemaining = Math.max(0, this.stunRemaining - dtSeconds);
      this.pose = 'stunned';
      this.targetOffsetX = 0;
      this.targetOffsetY = 0;
    } else {
      const delayedSample = this.sampleDelayedPreview(this.simTimeMs - CONFIG.boss.reactionDelayMs);
      if (delayedSample && delayedSample.aiming && delayedSample.predictedYAtBoss !== null) {
        if (delayedSample.predictedYAtBoss <= this.baseY + 8) {
          this.pose = 'duck';
          this.targetOffsetX = 0;
          this.targetOffsetY = CONFIG.boss.duckDropPx;
        } else {
          this.pose = 'lean';
          this.targetOffsetX = this.awayDir * CONFIG.boss.leanShiftPx;
          this.targetOffsetY = 8;
        }
      } else {
        this.pose = 'idle';
        this.targetOffsetX = 0;
        this.targetOffsetY = 0;
      }
    }

    const poseAlpha = 1 - Math.exp(-CONFIG.boss.poseSmoothRate * dtSeconds);
    this.offsetX += (this.targetOffsetX - this.offsetX) * poseAlpha;
    this.offsetY += (this.targetOffsetY - this.offsetY) * poseAlpha;

    // Phase 3 snowball throws
    let spawnSnowball = false;
    if (this.phase === 'snowballs' && this.stunRemaining <= 0) {
      this.snowballTimer += dtSeconds;
      if (this.snowballTimer >= CONFIG.boss.snowballIntervalSeconds) {
        this.snowballTimer = 0;
        spawnSnowball = true;
      }
    }

    return { spawnSnowball, defeatCompleted: false };
  }

  stepDefeat(realDtSeconds: number): boolean {
    if (this.phase !== 'defeated') return false;
    this.defeatElapsed += Math.max(0, realDtSeconds);
    this.offsetY += Math.max(0, realDtSeconds) * 14;
    return this.defeatElapsed >= CONFIG.boss.defeatSlowMoDurationSeconds;
  }

  onHit(rawDamage: number): 'shield_hit' | 'shield_break' | 'boss_hit' | 'defeated' | 'ignored' {
    if (this.phase === 'defeated' || rawDamage <= 0) {
      return 'ignored';
    }

    if (this.phase === 'shielded' && this.shieldHp > 0) {
      this.shieldHp = Math.max(0, this.shieldHp - rawDamage);
      if (this.shieldHp <= 0) {
        this.say('My Ice Shield!! Wait till I throw snowballs!');
        this.phase = this.hp <= CONFIG.boss.phase3HpThreshold ? 'snowballs' : 'exposed';
        return 'shield_break';
      }
      return 'shield_hit';
    }

    const prevPhase = this.phase;
    const nextHp = Math.max(0, this.hp - rawDamage);

    // Guarantee each phase is experienced cleanly before reaching defeat
    if (prevPhase === 'exposed' && this.hp > CONFIG.boss.phase2HpThreshold && nextHp <= CONFIG.boss.phase2HpThreshold) {
      this.hp = Math.max(CONFIG.boss.phase3HpThreshold + 1, nextHp);
      this.phase = 'shielded';
      this.shieldHp = this.maxShieldHp;
      this.say('Rise, Royal Ice Shield!');
      return 'boss_hit';
    }

    this.hp = nextHp;
    if (this.hp <= 0) {
      this.hp = 0;
      this.phase = 'defeated';
      this.defeatElapsed = 0;
      this.say('NOOO! My royal winter crown!!');
      return 'defeated';
    }

    if (this.hp <= CONFIG.boss.phase3HpThreshold && this.phase !== 'snowballs') {
      this.phase = 'snowballs';
      this.snowballTimer = CONFIG.boss.snowballIntervalSeconds * 0.6;
      this.say('Snowball barrage! Block THIS!');
    } else if (this.phase === 'exposed' && this.hp <= CONFIG.boss.phase2HpThreshold) {
      // Returned to exposed after shield break; stay vulnerable until <= phase3 threshold
    }

    return 'boss_hit';
  }

  onShotMissed(): string {
    if (this.phase === 'defeated') return '';
    const line = MISS_TAUNTS[this.tauntIdx % MISS_TAUNTS.length]!;
    this.tauntIdx += 1;
    this.say(line);
    return line;
  }

  onSnowballBlocked(): void {
    if (this.phase === 'defeated') return;
    this.snowballsBlocked += 1;
    this.stunRemaining = 1.25;
    this.pose = 'stunned';
    this.targetOffsetX = 0;
    this.targetOffsetY = 0;
    this.say('Oof! You swatted my snowball!');
  }

  onSnowballHitPlayer(): void {
    if (this.phase === 'defeated') return;
    this.say('Direct frosty hit! Haha!');
  }

  getSnapshot(): BossSnapshot {
    const mood: CharacterMood =
      this.phase === 'defeated'
        ? 'defeated'
        : this.pose === 'duck' || this.pose === 'lean' || this.pose === 'stunned'
          ? 'scared'
          : this.speechBubble !== null || this.phase === 'snowballs'
            ? 'taunt'
            : 'idle';

    return {
      active: true,
      phase: this.phase,
      pose: this.pose,
      hp: this.hp,
      maxHp: this.maxHp,
      shieldHp: this.shieldHp,
      maxShieldHp: this.maxShieldHp,
      baseX: this.baseX,
      baseY: this.baseY,
      x: this.baseX + this.offsetX,
      y: this.baseY + this.offsetY,
      radius: CONFIG.boss.radius,
      eyeLookX: this.eyeLookX,
      eyeLookY: this.eyeLookY,
      speechBubble: this.speechBubble,
      speechAge: this.speechAge,
      defeatProgress:
        this.phase === 'defeated'
          ? Math.min(1, this.defeatElapsed / CONFIG.boss.defeatSlowMoDurationSeconds)
          : 0,
      snowballsBlocked: this.snowballsBlocked,
      crownTiltRad:
        this.phase === 'defeated'
          ? 0.85 * Math.min(1, this.defeatElapsed / CONFIG.boss.defeatSlowMoDurationSeconds)
          : this.offsetX * 0.004,
      mood,
    };
  }

  private sampleDelayedPreview(targetMs: number): PreviewSample | null {
    if (this.previewHistory.length === 0) return null;
    const first = this.previewHistory[0]!;
    if (targetMs < first.tMs) {
      // Fewer than reactionDelayMs have elapsed since simulation started: stay idle
      return null;
    }
    let chosen: PreviewSample = first;
    for (let i = 0; i < this.previewHistory.length; i++) {
      const s = this.previewHistory[i]!;
      if (s.tMs <= targetMs) {
        chosen = s;
      } else {
        break;
      }
    }
    return chosen;
  }

  private say(text: string): void {
    this.speechBubble = text;
    this.speechAge = 0;
  }
}
