import { CONFIG, type MaterialKind, type ProjectileKind } from '../config.ts';
import type { GameSoundHooks } from '../game/types.ts';

export class SoundEngine implements GameSoundHooks {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private silentUnlocked = false;
  private lastCreakMs = 0;
  private lastImpactMs = 0;
  private lastCrunchMs = 0;
  private lastBellMs = 0;
  private onSoundPlayed?: (durationMs: number) => void;

  setOnSoundPlayed(cb?: (durationMs: number) => void): void {
    this.onSoundPlayed = cb;
  }

  private emitDuck(durationMs: number): void {
    this.onSoundPlayed?.(durationMs);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(
        muted ? 0 : CONFIG.audio.masterVolume,
        this.ctx.currentTime,
      );
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isAudioReady(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  getContextState(): string {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void ctx.resume().catch(() => {});
    }

    if (!this.silentUnlocked) {
      this.silentUnlocked = true;
      try {
        // Playing a zero-amplitude sample inside a touch/pointer event unlocks WebAudio on iPhone Safari.
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // Ignore silent unlock failures in mocked/headless contexts.
      }
    }
  }

  onBandCreak(pullRatio: number): void {
    if (this.muted) return;
    const now = performance.now();
    if (now - this.lastCreakMs < CONFIG.audio.creakCooldownMs) return;
    this.lastCreakMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    const baseFreq = 135 + pullRatio * 180;
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, t + 0.045);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420 + pullRatio * 480, t);
    filter.Q.setValueAtTime(5.5, t);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.07 * (0.4 + pullRatio * 0.6), t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
    this.emitDuck(60);
  }

  onLaunch(kind: ProjectileKind): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    const startFreq = kind === 'dart' ? 280 : kind === 'bomb' ? 140 : 210;
    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 2.1, t + 0.09);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.75, t + 0.22);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.28, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.23);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.24);
    this.emitDuck(240);
  }

  onImpact(material: MaterialKind | 'gloop' | 'tnt' | 'ground', intensity: number): void {
    if (this.muted) return;
    const now = performance.now();
    if (now - this.lastImpactMs < CONFIG.audio.impactCooldownMs) return;
    this.lastImpactMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const vol = Math.max(0.06, Math.min(0.45, intensity * 0.4));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (material === 'glass') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1650 + intensity * 600, t);
      osc.frequency.exponentialRampToValueAtTime(980, t + 0.09);
    } else if (material === 'wood' || material === 'tnt') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(290 + intensity * 80, t);
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.08);
    } else if (material === 'gloop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(360, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.06);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(135, t);
      osc.frequency.exponentialRampToValueAtTime(58, t + 0.11);
    }

    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
    this.emitDuck(120);
  }

  onBlockBreak(material: MaterialKind): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    if (material === 'glass') {
      this.playNoiseBurst(ctx, 2600, 'highpass', 0.16, 0.28);
      for (const freq of [1950, 2480, 3120]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + 0.14);
        g.gain.setValueAtTime(0.11, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.16);
      }
      this.emitDuck(160);
      return;
    }

    if (material === 'wood') {
      this.playNoiseBurst(ctx, 900, 'bandpass', 0.14, 0.34);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.12);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.14);
      this.emitDuck(140);
      return;
    }

    // Stone crumble
    this.playNoiseBurst(ctx, 380, 'lowpass', 0.22, 0.42);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.2);
    g.gain.setValueAtTime(0.26, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.22);
    this.emitDuck(220);
  }

  onGloopDestroy(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(780, t + 0.12);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.15);
    this.emitDuck(150);
  }

  onTntExplode(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    this.playNoiseBurst(ctx, 620, 'lowpass', 0.36, 0.55);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.32);
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.36);
    this.emitDuck(360);
  }

  onSnowCrunch(intensity = 0.6): void {
    if (this.muted) return;
    const now = performance.now();
    if (now - this.lastCrunchMs < CONFIG.audio.crunchCooldownMs) return;
    this.lastCrunchMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const peak = Math.max(0.05, Math.min(0.24, intensity * 0.22));
    this.playNoiseBurst(ctx, 2600, 'bandpass', 0.085, peak);
    window.setTimeout(() => {
      if (!this.muted && this.ctx?.state === 'running') {
        this.playNoiseBurst(this.ctx, 3400, 'bandpass', 0.06, peak * 0.7);
      }
    }, 28);
    this.emitDuck(100);
  }

  onWinterBell(pitchScale = 1): void {
    if (this.muted) return;
    const now = performance.now();
    if (now - this.lastBellMs < CONFIG.audio.bellCooldownMs) return;
    this.lastBellMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const base = 987.77 * Math.max(0.6, Math.min(1.6, pitchScale)); // B5 soft chime
    const partials: Array<[number, number, number]> = [
      [1, 0.09, 0.42],
      [2, 0.045, 0.28],
      [2.76, 0.025, 0.2],
    ];

    for (const [ratio, amp, dur] of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * ratio, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
    this.emitDuck(420);
  }

  playStoryCue(cue: 'chuckle' | 'gasp' | 'fanfare' | 'sigh' | 'bell' | 'boop'): void {
    if (this.muted) return;
    if (cue === 'bell') {
      this.onWinterBell(1.06);
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    if (cue === 'chuckle') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, t);
      osc.frequency.setValueAtTime(440, t + 0.06);
      osc.frequency.setValueAtTime(360, t + 0.12);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.22);
    } else if (cue === 'gasp') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(380, t);
      osc.frequency.exponentialRampToValueAtTime(760, t + 0.12);
      g.gain.setValueAtTime(0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.17);
    } else if (cue === 'fanfare') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, t);
      osc.frequency.setValueAtTime(659.25, t + 0.08);
      osc.frequency.setValueAtTime(783.99, t + 0.16);
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.35);
    } else if (cue === 'sigh') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(210, t + 0.24);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.27);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(540, t);
      osc.frequency.exponentialRampToValueAtTime(620, t + 0.07);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.1);
    }
    this.emitDuck(200);
  }

  private playNoiseBurst(
    ctx: AudioContext,
    cutoffHz: number,
    filterType: BiquadFilterType,
    durationSec: number,
    peakGain: number,
  ): void {
    if (!this.masterGain) return;
    const buffer = this.ensureNoiseBuffer(ctx);
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(cutoffHz, ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peakGain, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(ctx.currentTime);
    src.stop(ctx.currentTime + durationSec);
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const length = Math.floor(ctx.sampleRate * 0.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(
        this.muted ? 0 : CONFIG.audio.masterVolume,
        this.ctx.currentTime,
      );
      this.masterGain.connect(this.ctx.destination);
      return this.ctx;
    } catch {
      return null;
    }
  }
}
