import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config.ts';
import {
  VOICE_RECORDING_LINES,
  getReactionSpec,
  resolveReactionForEvent,
} from '../../src/data/reactionLines.ts';
import { FreezeFrameController } from '../../src/ui/reactions.ts';
import { SoundEngine } from '../../src/ui/soundEngine.ts';

describe('Meme Reactions, Recording Manifest, Freeze-Frame Zoom & 3-Bus Audio', () => {
  it('defines original satirical voice recording manifest with unique files and both languages', () => {
    const ids = new Set<string>();
    const files = new Set<string>();

    for (const line of VOICE_RECORDING_LINES) {
      expect(ids.has(line.id)).toBe(false);
      expect(files.has(line.fileName)).toBe(false);
      ids.add(line.id);
      files.add(line.fileName);

      expect(line.fileName.endsWith('.mp3')).toBe(true);
      expect(line.speaker.trim().length).toBeGreaterThan(0);
      expect(line.hinglish.trim().length).toBeGreaterThan(5);
      expect(line.english.trim().length).toBeGreaterThan(5);
      expect(line.stamp.trim().length).toBeGreaterThan(2);
      expect(line.placeholderSynth.trim().length).toBeGreaterThan(5);
    }

    for (const kind of [
      'sad_sting',
      'crowd_gasp',
      'slogan_chant',
      'villain_laugh',
      'freeze_whoosh',
    ] as const) {
      const spec = getReactionSpec(kind);
      expect(spec.reactionKind).toBe(kind);
    }
  });

  it('resolves gameplay events to appropriate original meme reactions in Hinglish and English', () => {
    const loseHi = resolveReactionForEvent('lose', 'hinglish', 1);
    const loseEn = resolveReactionForEvent('lose', 'english', 1);
    expect(loseHi?.kind).toBe('sad_sting');
    expect(loseHi?.freezeFrame).toBe(true);
    expect(loseHi?.subtitleText).not.toBe(loseEn?.subtitleText);

    expect(resolveReactionForEvent('near_miss', 'hinglish', 0)?.kind).toBe('crowd_gasp');
    expect(resolveReactionForEvent('combo', 'hinglish', 0)?.kind).toBe('slogan_chant');
    expect(resolveReactionForEvent('win', 'english', 0)?.kind).toBe('slogan_chant');
    expect(resolveReactionForEvent('miss', 'hinglish', 2)?.kind).toBe('sad_sting');
    expect(resolveReactionForEvent('miss', 'hinglish', 3)?.kind).toBe('villain_laugh');
    expect(resolveReactionForEvent('level_start', 'hinglish', 0)).toBeNull();
  });

  it('runs FreezeFrameController presentation zoom cleanly, yields on input, and respects reduced motion', () => {
    const fx = new FreezeFrameController();

    expect(
      fx.trigger({
        focusX: 1100,
        focusY: 420,
        stamp: 'MOYE-STYLE SADNESS!',
        subline: 'Arey re re!',
        accent: '#94a3b8',
        nowMs: 1000,
        enabled: true,
        reducedMotion: true,
      }),
    ).toBe(false);

    expect(
      fx.trigger({
        focusX: 1100,
        focusY: 420,
        stamp: 'MOYE-STYLE SADNESS!',
        subline: 'Arey re re!',
        accent: '#94a3b8',
        nowMs: 2000,
        enabled: true,
        reducedMotion: false,
      }),
    ).toBe(true);

    // Cooldown prevents instant double-trigger spam
    expect(
      fx.trigger({
        focusX: 1100,
        focusY: 420,
        stamp: 'AGAIN!',
        subline: 'Nope',
        accent: '#38bdf8',
        nowMs: 2100,
        enabled: true,
        reducedMotion: false,
      }),
    ).toBe(false);

    const mid = fx.update(0.16, false);
    expect(mid?.active).toBe(true);
    expect(mid?.zoomScale).toBeCloseTo(CONFIG.effects.freezeFrameZoomScale, 2);

    // Completing duration clears cleanly
    const done = fx.update(CONFIG.effects.freezeFrameDurationSeconds, false);
    expect(done).toBeNull();

    // Yielding on input immediately cancels freeze-frame
    expect(
      fx.trigger({
        focusX: 900,
        focusY: 400,
        stamp: 'CROWD GASP!',
        subline: 'Whoa!',
        accent: '#38bdf8',
        nowMs: 5000,
        enabled: true,
        reducedMotion: false,
      }),
    ).toBe(true);
    expect(fx.update(0.05, true)).toBeNull();
  });

  it('tracks separate music, voice, and effects volumes and mute safely', () => {
    const sound = new SoundEngine();
    expect(sound.getVolumes()).toEqual({
      musicVolume: CONFIG.audio.musicVolumeDefault,
      voiceVolume: CONFIG.audio.voiceVolumeDefault,
      effectsVolume: CONFIG.audio.effectsVolumeDefault,
    });

    sound.setVolumes({ musicVolume: 1.4, voiceVolume: -0.2, effectsVolume: 0.55 });
    expect(sound.getVolumes()).toEqual({
      musicVolume: 1,
      voiceVolume: 0,
      effectsVolume: 0.55,
    });

    // When voiceVolume is 0 or muted, meme reactions do not emit audio
    expect(sound.playMemeReaction('sad_sting', 'sad-sting.mp3')).toBe('muted');
    sound.setVolumes({ voiceVolume: 0.9 });
    expect(sound.playMemeReaction('crowd_gasp', 'crowd-gasp.mp3')).toBe('synth');

    sound.setMuted(true);
    expect(sound.playMemeReaction('slogan_chant', 'slogan-chant.mp3')).toBe('muted');
  });
});
