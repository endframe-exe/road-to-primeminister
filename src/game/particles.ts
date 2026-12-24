import { CONFIG, type MaterialKind } from '../config.ts';

export type ParticleKind = MaterialKind | 'gloop' | 'spark' | 'smoke' | 'snow';

export interface ParticleSlot {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  angularVelocity: number;
  age: number;
  lifetime: number;
  color: string;
  stroke: string;
}

const KIND_STYLES: Record<ParticleKind, { color: string; stroke: string }> = {
  glass: { color: 'rgba(186, 230, 253, 0.85)', stroke: '#e0f2fe' },
  wood: { color: '#d97706', stroke: '#fde68a' },
  stone: { color: '#94a3b8', stroke: '#e2e8f0' },
  gloop: { color: '#a855f7', stroke: '#f3e8ff' },
  spark: { color: '#facc15', stroke: '#fb923c' },
  smoke: { color: 'rgba(100, 116, 139, 0.72)', stroke: 'rgba(203, 213, 225, 0.5)' },
  snow: { color: 'rgba(248, 250, 252, 0.94)', stroke: '#e0f2fe' },
};

/**
 * Fixed-capacity, object-reusing particle pool so bursts never trigger GC spikes.
 */
export class ParticlePool {
  readonly slots: ParticleSlot[];
  private writeCursor = 0;
  private rngState = 0x12345678;

  constructor(capacity: number = CONFIG.effects.maxParticles) {
    this.slots = Array.from({ length: capacity }, () => ({
      active: false,
      kind: 'wood' as ParticleKind,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 6,
      angle: 0,
      angularVelocity: 0,
      age: 0,
      lifetime: 0.5,
      color: '#d97706',
      stroke: '#fde68a',
    }));
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
    }
    this.writeCursor = 0;
  }

  countActive(): number {
    let count = 0;
    for (const slot of this.slots) {
      if (slot.active) count += 1;
    }
    return count;
  }

  spawnBurst(
    kind: ParticleKind,
    x: number,
    y: number,
    count: number,
    speedMin = 90,
    speedMax = 360,
  ): void {
    const cap = this.slots.length;
    if (cap === 0 || count <= 0) return;

    const style = KIND_STYLES[kind];
    for (let i = 0; i < count; i++) {
      const slot = this.allocateSlot();
      const angle = this.nextRandom() * Math.PI * 2;
      const speed = speedMin + this.nextRandom() * (speedMax - speedMin);
      slot.active = true;
      slot.kind = kind;
      slot.x = x + (this.nextRandom() - 0.5) * 14;
      slot.y = y + (this.nextRandom() - 0.5) * 14;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = Math.sin(angle) * speed - 90;
      slot.size =
        kind === 'smoke'
          ? 10 + this.nextRandom() * 10
          : kind === 'snow'
            ? 3.5 + this.nextRandom() * 4.5
            : 5 + this.nextRandom() * 7;
      slot.angle = this.nextRandom() * Math.PI * 2;
      slot.angularVelocity = (this.nextRandom() - 0.5) * 12;
      slot.age = 0;
      slot.lifetime =
        CONFIG.effects.particleMinLife +
        this.nextRandom() * (CONFIG.effects.particleMaxLife - CONFIG.effects.particleMinLife);
      slot.color = style.color;
      slot.stroke = style.stroke;
    }
  }

  step(dtSeconds: number): void {
    const gravity = CONFIG.effects.particleGravity;
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.age += dtSeconds;
      if (slot.age >= slot.lifetime) {
        slot.active = false;
        continue;
      }
      slot.vy +=
        (slot.kind === 'smoke' ? gravity * 0.15 : slot.kind === 'snow' ? gravity * 0.35 : gravity) *
        dtSeconds;
      slot.x += slot.vx * dtSeconds;
      slot.y += slot.vy * dtSeconds;
      if (slot.y >= groundTopY - 1) {
        slot.y = groundTopY - 1;
        slot.vy = -Math.abs(slot.vy) * 0.25;
        slot.vx *= 0.65;
      }
      slot.angle += slot.angularVelocity * dtSeconds;
    }
  }

  private allocateSlot(): ParticleSlot {
    const len = this.slots.length;
    for (let offset = 0; offset < len; offset++) {
      const idx = (this.writeCursor + offset) % len;
      const candidate = this.slots[idx]!;
      if (!candidate.active) {
        this.writeCursor = (idx + 1) % len;
        return candidate;
      }
    }
    // Pool full: overwrite oldest ring slot in place.
    const fallback = this.slots[this.writeCursor]!;
    this.writeCursor = (this.writeCursor + 1) % len;
    return fallback;
  }

  private nextRandom(): number {
    this.rngState = (1664525 * this.rngState + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }
}
