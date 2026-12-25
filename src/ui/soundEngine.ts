import { CONFIG, type MaterialKind, type ProjectileKind } from '../config.ts';
import type { MemeReactionKind } from '../data/reactionLines.ts';
import type { GameSoundHooks } from '../game/types.ts';

export interface AudioChannelVolumes {
  musicVolume: number;
  voiceVolume: number;
  effectsVolume: number;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export class SoundEngine implements GameSoundHooks {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private musicVolume: number = CONFIG.audio.musicVolumeDefault;
  private voiceVolume: number = CONFIG.audio.voiceVolumeDefault;
  private effectsVolume: number = CONFIG.audio.effectsVolumeDefault;
  private silentUnlocked = false;
  private lastCreakMs = 0;
  private lastImpactMs = 0;
  private lastCrunchMs = 0;
  private lastBellMs = 0;
  private lastReactionMs = 0;
  private musicTimerId: number | null = null;
  private musicStep = 0;
  private onSoundPlayed?: (durationMs: number) => void;
  private readonly voiceBufferCache = new Map<string, AudioBuffer | 'missing' | 'loading'>();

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
    if (muted) {
      this.stopMusicLoop();
    } else if (this.ctx?.state === 'running' && this.musicVolume > 0.01) {
      this.ensureMusicLoop();
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  getVolumes(): AudioChannelVolumes {
    return {
      musicVolume: this.musicVolume,
      voiceVolume: this.voiceVolume,
      effectsVolume: this.effectsVolume,
    };
  }

  setVolumes(vols: Partial<AudioChannelVolumes>): void {
    if (typeof vols.musicVolume === 'number') {
      this.musicVolume = clamp01(vols.musicVolume);
    }
    if (typeof vols.voiceVolume === 'number') {
      this.voiceVolume = clamp01(vols.voiceVolume);
    }
    if (typeof vols.effectsVolume === 'number') {
      this.effectsVolume = clamp01(vols.effectsVolume);
    }
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.musicGain?.gain.setValueAtTime(this.musicVolume * 0.24, t);
      this.voiceGain?.gain.setValueAtTime(this.voiceVolume, t);
      this.effectsGain?.gain.setValueAtTime(this.effectsVolume, t);
    }
    if (this.musicVolume <= 0.01 || this.muted) {
      this.stopMusicLoop();
    } else if (this.ctx?.state === 'running') {
      this.ensureMusicLoop();
    }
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
      void ctx.resume().then(() => {
        if (!this.muted && this.musicVolume > 0.01) {
          this.ensureMusicLoop();
        }
      }).catch(() => {});
    } else if (state === 'running' && !this.muted && this.musicVolume > 0.01) {
      this.ensureMusicLoop();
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

  stopMusicLoop(): void {
    if (this.musicTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimerId);
      this.musicTimerId = null;
    }
  }

  private ensureMusicLoop(): void {
    if (typeof window === 'undefined' || this.musicTimerId !== null) return;
    // Gentle original winter-village bell & pizzicato motif (music bus only)
    const notes = [261.63, 329.63, 392.0, 329.63, 293.66, 349.23, 392.0, 293.66];
    this.musicTimerId = window.setInterval(() => {
      if (
        this.muted ||
        this.musicVolume <= 0.01 ||
        !this.ctx ||
        !this.musicGain ||
        this.ctx.state !== 'running' ||
        (typeof document !== 'undefined' && document.hidden)
      ) {
        return;
      }
      const note = notes[this.musicStep % notes.length]!;
      this.musicStep += 1;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 0.44);
    }, 520);
  }

  onBandCreak(pullRatio: number): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastCreakMs < CONFIG.audio.creakCooldownMs) return;
    this.lastCreakMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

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
    gain.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.06);
    this.emitDuck(60);
  }

  onLaunch(kind: ProjectileKind): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain) return;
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
    gain.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.24);
    this.emitDuck(240);
  }

  onImpact(material: MaterialKind | 'gloop' | 'tnt' | 'ground', intensity: number): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastImpactMs < CONFIG.audio.impactCooldownMs) return;
    this.lastImpactMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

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
    gain.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.12);
    this.emitDuck(120);
  }

  onBlockBreak(material: MaterialKind): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    if (material === 'glass') {
      this.playNoiseBurst(ctx, this.effectsGain, 2600, 'highpass', 0.16, 0.28);
      for (const freq of [1950, 2480, 3120]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + 0.14);
        g.gain.setValueAtTime(0.11, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(g);
        g.connect(this.effectsGain);
        osc.start(t);
        osc.stop(t + 0.16);
      }
      this.emitDuck(160);
      return;
    }

    if (material === 'wood') {
      this.playNoiseBurst(ctx, this.effectsGain, 900, 'bandpass', 0.14, 0.34);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.12);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(g);
      g.connect(this.effectsGain);
      osc.start(t);
      osc.stop(t + 0.14);
      this.emitDuck(140);
      return;
    }

    // Stone crumble
    this.playNoiseBurst(ctx, this.effectsGain, 380, 'lowpass', 0.22, 0.42);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.2);
    g.gain.setValueAtTime(0.26, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.22);
    this.emitDuck(220);
  }

  onGloopDestroy(): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(780, t + 0.12);
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.15);
    this.emitDuck(150);
  }

  onTntExplode(): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

    const t = ctx.currentTime;
    this.playNoiseBurst(ctx, this.effectsGain, 620, 'lowpass', 0.36, 0.55);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.32);
    g.gain.setValueAtTime(0.45, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    osc.connect(g);
    g.connect(this.effectsGain);
    osc.start(t);
    osc.stop(t + 0.36);
    this.emitDuck(360);
  }

  onSnowCrunch(intensity = 0.6): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastCrunchMs < CONFIG.audio.crunchCooldownMs) return;
    this.lastCrunchMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

    const peak = Math.max(0.05, Math.min(0.24, intensity * 0.22));
    this.playNoiseBurst(ctx, this.effectsGain, 2600, 'bandpass', 0.085, peak);
    window.setTimeout(() => {
      if (!this.muted && this.effectsGain && this.ctx?.state === 'running') {
        this.playNoiseBurst(this.ctx, this.effectsGain, 3400, 'bandpass', 0.06, peak * 0.7);
      }
    }, 28);
    this.emitDuck(100);
  }

  onWinterBell(pitchScale = 1): void {
    if (this.muted || this.effectsVolume <= 0.001) return;
    const now = performance.now();
    if (now - this.lastBellMs < CONFIG.audio.bellCooldownMs) return;
    this.lastBellMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.effectsGain || ctx.state !== 'running') return;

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
      g.connect(this.effectsGain);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
    this.emitDuck(420);
  }

  playStoryCue(cue: 'chuckle' | 'gasp' | 'fanfare' | 'sigh' | 'bell' | 'boop'): void {
    if (this.muted || this.voiceVolume <= 0.001) return;
    if (cue === 'bell') {
      this.onWinterBell(1.06);
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.voiceGain || ctx.state !== 'running') return;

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
      g.connect(this.voiceGain);
      osc.start(t);
      osc.stop(t + 0.22);
    } else if (cue === 'gasp') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(380, t);
      osc.frequency.exponentialRampToValueAtTime(760, t + 0.12);
      g.gain.setValueAtTime(0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(g);
      g.connect(this.voiceGain);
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
      g.connect(this.voiceGain);
      osc.start(t);
      osc.stop(t + 0.35);
    } else if (cue === 'sigh') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(210, t + 0.24);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(g);
      g.connect(this.voiceGain);
      osc.start(t);
      osc.stop(t + 0.27);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(540, t);
      osc.frequency.exponentialRampToValueAtTime(620, t + 0.07);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(g);
      g.connect(this.voiceGain);
      osc.start(t);
      osc.stop(t + 0.1);
    }
    this.emitDuck(200);
  }

  playMemeReaction(kind: MemeReactionKind, customFileName?: string): 'custom' | 'synth' | 'muted' {
    if (this.muted || this.voiceVolume <= 0.001) return 'muted';
    const now = performance.now();
    if (now - this.lastReactionMs < 380) return 'muted';
    this.lastReactionMs = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.voiceGain) return 'synth';
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

    if (customFileName) {
      const cached = this.voiceBufferCache.get(customFileName);
      if (cached && cached !== 'missing' && cached !== 'loading') {
        if (ctx.state === 'running') {
          const src = ctx.createBufferSource();
          src.buffer = cached;
          src.connect(this.voiceGain);
          src.start(ctx.currentTime);
          this.emitDuck(Math.max(500, Math.round(cached.duration * 1000)));
        }
        return 'custom';
      }
      if (!cached) {
        this.prefetchCustomVoiceFile(customFileName, ctx);
      }
    }

    if (ctx.state !== 'running') {
      return 'synth';
    }

    this.playOriginalReactionSynth(ctx, this.voiceGain, kind);
    return 'synth';
  }

  private prefetchCustomVoiceFile(fileName: string, ctx: AudioContext): void {
    if (typeof fetch !== 'function') {
      this.voiceBufferCache.set(fileName, 'missing');
      return;
    }
    this.voiceBufferCache.set(fileName, 'loading');
    const url = `${CONFIG.audio.voiceBasePath}${fileName}`;
    void fetch(url)
      .then(async (resp) => {
        const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
        if (!resp.ok || !contentType.startsWith('audio/')) {
          this.voiceBufferCache.set(fileName, 'missing');
          return;
        }
        const buf = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        this.voiceBufferCache.set(fileName, decoded);
      })
      .catch(() => {
        this.voiceBufferCache.set(fileName, 'missing');
      });
  }

  private playOriginalReactionSynth(
    ctx: AudioContext,
    dest: AudioNode,
    kind: MemeReactionKind,
  ): void {
    const t = ctx.currentTime;

    if (kind === 'sad_sting') {
      // Original descending minor "moye-style" comedic sadness sting (G4 -> F4 -> Eb4 -> D4 + sigh)
      const notes = [392.0, 349.23, 311.13, 293.66];
      notes.forEach((freq, idx) => {
        const start = t + idx * 0.24;
        const osc = ctx.createOscillator();
        const sub = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        sub.type = 'triangle';
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(920 - idx * 140, start);

        osc.frequency.setValueAtTime(freq, start);
        sub.frequency.setValueAtTime(freq * 0.5, start);
        if (idx === notes.length - 1) {
          osc.frequency.exponentialRampToValueAtTime(freq * 0.86, start + 0.5);
        }

        const dur = idx === notes.length - 1 ? 0.52 : 0.22;
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.16, start + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, start + dur);

        osc.connect(filter);
        sub.connect(filter);
        filter.connect(g);
        g.connect(dest);
        osc.start(start);
        sub.start(start);
        osc.stop(start + dur + 0.02);
        sub.stop(start + dur + 0.02);
      });
      this.emitDuck(1200);
      return;
    }

    if (kind === 'crowd_gasp') {
      // Multi-band breathy crowd inhale gasp + surprised octave blip
      this.playNoiseBurst(ctx, dest, 1850, 'bandpass', 0.34, 0.28);
      for (const freq of [460, 610]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.45, t + 0.14);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.9, t + 0.3);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.34);
      }
      this.emitDuck(380);
      return;
    }

    if (kind === 'slogan_chant') {
      // Original rhythmic 4-beat rally chant cadence ("Gu-lel Zin-da-bad!")
      const beats = [
        { offset: 0.0, freq: 329.63, dur: 0.14 },
        { offset: 0.18, freq: 392.0, dur: 0.14 },
        { offset: 0.36, freq: 523.25, dur: 0.16 },
        { offset: 0.56, freq: 659.25, dur: 0.32 },
      ];
      for (const b of beats) {
        const start = t + b.offset;
        const thump = ctx.createOscillator();
        const tg = ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(145, start);
        thump.frequency.exponentialRampToValueAtTime(55, start + 0.09);
        tg.gain.setValueAtTime(0.18, start);
        tg.gain.exponentialRampToValueAtTime(0.001, start + 0.11);
        thump.connect(tg);
        tg.connect(dest);
        thump.start(start);
        thump.stop(start + 0.12);

        const horn = ctx.createOscillator();
        const hg = ctx.createGain();
        horn.type = 'triangle';
        horn.frequency.setValueAtTime(b.freq, start);
        hg.gain.setValueAtTime(0.001, start);
        hg.gain.linearRampToValueAtTime(0.14, start + 0.02);
        hg.gain.exponentialRampToValueAtTime(0.001, start + b.dur);
        horn.connect(hg);
        hg.connect(dest);
        horn.start(start);
        horn.stop(start + b.dur + 0.02);
      }
      this.emitDuck(920);
      return;
    }

    if (kind === 'villain_laugh') {
      // Comic 5-syllable villainous "Mwa-ha-ha-ha-ha!"
      const pitches = [392, 349, 311, 277, 246];
      pitches.forEach((freq, idx) => {
        const start = t + idx * 0.115;
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.85, start + 0.095);
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(980, start);
        filter.Q.setValueAtTime(2.6, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.15, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.105);
        osc.connect(filter);
        filter.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + 0.115);
      });
      this.emitDuck(640);
      return;
    }

    // freeze_whoosh: vinyl-stop pitch drop + crisp bell ping
    const slide = ctx.createOscillator();
    const sg = ctx.createGain();
    slide.type = 'triangle';
    slide.frequency.setValueAtTime(680, t);
    slide.frequency.exponentialRampToValueAtTime(110, t + 0.22);
    sg.gain.setValueAtTime(0.16, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    slide.connect(sg);
    sg.connect(dest);
    slide.start(t);
    slide.stop(t + 0.25);

    const bell = ctx.createOscillator();
    const bg = ctx.createGain();
    bell.type = 'sine';
    bell.frequency.setValueAtTime(1318.5, t + 0.04);
    bg.gain.setValueAtTime(0.1, t + 0.04);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    bell.connect(bg);
    bg.connect(dest);
    bell.start(t + 0.04);
    bell.stop(t + 0.36);
    this.emitDuck(380);
  }

  private playNoiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    cutoffHz: number,
    filterType: BiquadFilterType,
    durationSec: number,
    peakGain: number,
  ): void {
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
    gain.connect(dest);
    src.start(ctx.currentTime);
    src.stop(ctx.currentTime + durationSec);
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const length = Math.floor(ctx.sampleRate * 0.45);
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
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(
        this.muted ? 0 : CONFIG.audio.masterVolume,
        ctx.currentTime,
      );
      masterGain.connect(ctx.destination);

      const musicGain = ctx.createGain();
      musicGain.gain.setValueAtTime(this.musicVolume * 0.24, ctx.currentTime);
      musicGain.connect(masterGain);

      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(this.voiceVolume, ctx.currentTime);
      voiceGain.connect(masterGain);

      const effectsGain = ctx.createGain();
      effectsGain.gain.setValueAtTime(this.effectsVolume, ctx.currentTime);
      effectsGain.connect(masterGain);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.musicGain = musicGain;
      this.voiceGain = voiceGain;
      this.effectsGain = effectsGain;

      return this.ctx;
    } catch {
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.voiceGain = null;
      this.effectsGain = null;
      return null;
    }
  }
}
