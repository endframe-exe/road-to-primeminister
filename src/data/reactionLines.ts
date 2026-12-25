import type { StoryLanguage } from './storyEngine.ts';
import type { StoryEventType } from '../game/types.ts';

export type MemeReactionKind =
  | 'sad_sting'
  | 'crowd_gasp'
  | 'slogan_chant'
  | 'villain_laugh'
  | 'freeze_whoosh';

export interface VoiceRecordingLineSpec {
  id: string;
  fileName: string;
  reactionKind?: MemeReactionKind;
  speaker: string;
  cueTitle: string;
  hinglish: string;
  english: string;
  stamp: string;
  accent: string;
  placeholderSynth: string;
  deliveryNotes: string;
}

export const VOICE_RECORDING_LINES: readonly VoiceRecordingLineSpec[] = [
  {
    id: 'sad_sting',
    fileName: 'sad-sting.mp3',
    reactionKind: 'sad_sting',
    speaker: 'Sad Chorus',
    cueTitle: 'Original "Moye-Style" Sad Sting',
    hinglish: 'Arey re re... na road bani, na goli lagi!',
    english: 'Oh no no... neither the road got fixed nor the shot landed!',
    stamp: 'MOYE-STYLE SADNESS!',
    accent: '#94a3b8',
    placeholderSynth: 'Original 4-note descending minor chord + sad nasal formant sigh',
    deliveryNotes: 'Dramatic soap-opera sigh stretching out the last word (~2.0 s).',
  },
  {
    id: 'crowd_gasp',
    fileName: 'crowd-gasp.mp3',
    reactionKind: 'crowd_gasp',
    speaker: 'Chaupal Crowd',
    cueTitle: 'Crowd Shocked Gasp',
    hinglish: 'Hain?! Itni door se chook gaya?!',
    english: 'Whoa?! Missed from this close?!',
    stamp: 'AREH BAAP RE!',
    accent: '#38bdf8',
    placeholderSynth: 'Multi-voice filtered breathy inhale swell + high pitch drop',
    deliveryNotes: 'Quick sharp collective inhale + surprised "Hain?!" (~1.2 s).',
  },
  {
    id: 'slogan_chant',
    fileName: 'slogan-chant.mp3',
    reactionKind: 'slogan_chant',
    speaker: 'Village Supporters',
    cueTitle: 'Rally Slogan Chant',
    hinglish: 'Bolo bhaai sab milke: Gulel Zindabad! Sadak Zindabad!',
    english: 'Everybody chant together: Long live the Slingshot! Fix the Road!',
    stamp: 'GULEL ZINDABAD!',
    accent: '#4ade80',
    placeholderSynth: 'Original 4-beat dhol-thump cadence + cheerful rally triad chord',
    deliveryNotes: 'Upbeat stadium call-and-response rhythm (~2.2 s).',
  },
  {
    id: 'villain_laugh',
    fileName: 'villain-laugh.mp3',
    reactionKind: 'villain_laugh',
    speaker: 'Rival Leader',
    cueTitle: 'Comic Villain Laugh',
    hinglish: 'Mwa-ha-ha-ha! Pehle stamp lagwao phir gulel chalaao!',
    english: 'Mwa-ha-ha-ha! Get your permit stamped before aiming!',
    stamp: 'MWA-HA-HA!',
    accent: '#e879f9',
    placeholderSynth: 'Staccato descending 5-burst cartoon cackle (formant triangle/saw)',
    deliveryNotes: 'Over-the-top cartoon mustache-twirling laugh (~1.8 s).',
  },
  {
    id: 'freeze_whoosh',
    fileName: 'freeze-whoosh.mp3',
    reactionKind: 'freeze_whoosh',
    speaker: 'Narrator',
    cueTitle: 'Freeze-Frame Zoom Snap',
    hinglish: 'Ruko zara! Camera zoom... ab dekho asli tamasha!',
    english: 'Hold it right there! Camera zoom... watch this chaos!',
    stamp: 'FREEZE FRAME!',
    accent: '#facc15',
    placeholderSynth: 'Record-stop pitch drop + crisp camera shutter bell',
    deliveryNotes: 'Fast comic record-scratch interruption tone (~1.3 s).',
  },
  {
    id: 'hero-launch-1',
    fileName: 'hero-launch-1.mp3',
    speaker: 'Chhotu Pothole',
    cueTitle: 'Slingshot Express Launch',
    hinglish: 'Express petition seedha podium pe—chalo bhai!',
    english: 'Express road petition straight to the podium—let us go!',
    stamp: 'EXPRESS FILING!',
    accent: '#38bdf8',
    placeholderSynth: 'Bright rising whoosh chime (Voice bus)',
    deliveryNotes: 'Energetic heroic yell while releasing the band (~1.5 s).',
  },
  {
    id: 'hero-combo-1',
    fileName: 'hero-combo-1.mp3',
    speaker: 'Chhotu Pothole',
    cueTitle: 'Double Dhamaka Combo',
    hinglish: 'Double dhamaka! Ek hi shot mein aadha daftar saaf!',
    english: 'Double boom! Cleared half the stage in one throw!',
    stamp: 'DOUBLE DHAMAKA!',
    accent: '#fb923c',
    placeholderSynth: 'Original celebratory bell + rally drum hit',
    deliveryNotes: 'Cheeky hyped celebration (~1.6 s).',
  },
  {
    id: 'wobble-intro-1',
    fileName: 'wobble-intro-1.mp3',
    speaker: 'Chacha Vaada',
    cueTitle: 'Swimming Pool Promise Intro',
    hinglish: 'Oye! Sadak bhoolo beta, gaon mein dry swimming pool aa raha hai!',
    english: 'Hey! Forget the road—we are bringing a dry swimming pool!',
    stamp: 'VAADA TIME!',
    accent: '#a855f7',
    placeholderSynth: 'Playful bouncy trombone chuckle',
    deliveryNotes: 'Fast-talking sweet uncle cadence (~2.2 s).',
  },
  {
    id: 'wobble-scared-1',
    fileName: 'wobble-scared-1.mp3',
    speaker: 'Chacha Vaada',
    cueTitle: 'Wobbling Chair Panic',
    hinglish: 'Bachao! Meri kursi aur snorkeling tube dono hil rahi hain!',
    english: 'Help! My podium chair and plastic snorkel are both wobbling!',
    stamp: 'KURSI HIL GAYI!',
    accent: '#f87171',
    placeholderSynth: 'High tremolo panic gasp',
    deliveryNotes: 'Comic squeaky panic (~1.8 s).',
  },
  {
    id: 'wobble-defeated-1',
    fileName: 'wobble-defeated-1.mp3',
    speaker: 'Chacha Vaada',
    cueTitle: 'Defeated Surrender',
    hinglish: 'Thik hai bhai! Tu hi Sarpanch ban ja, sadak tu hi bhar le!',
    english: 'Fine pal! You take the Sarpanch chair and patch the road yourself!',
    stamp: 'KURSI GAYI!',
    accent: '#4ade80',
    placeholderSynth: 'Descending comedy slide + celebratory ding',
    deliveryNotes: 'Dramatic mock surrender (~2.0 s).',
  },
];

export interface ResolvedReactionCue {
  kind: MemeReactionKind;
  spec: VoiceRecordingLineSpec;
  subtitleText: string;
  freezeFrame: boolean;
}

const BY_KIND = new Map<MemeReactionKind, VoiceRecordingLineSpec>(
  VOICE_RECORDING_LINES.filter((x) => x.reactionKind).map((x) => [x.reactionKind!, x]),
);

export function getReactionSpec(kind: MemeReactionKind): VoiceRecordingLineSpec {
  return BY_KIND.get(kind) ?? VOICE_RECORDING_LINES[0]!;
}

export function resolveReactionForEvent(
  eventType: StoryEventType,
  language: StoryLanguage,
  seedHint = 0,
): ResolvedReactionCue | null {
  let kind: MemeReactionKind | null = null;
  let freezeFrame = false;

  switch (eventType) {
    case 'lose':
      kind = 'sad_sting';
      freezeFrame = true;
      break;
    case 'miss':
      kind = seedHint % 2 === 0 ? 'sad_sting' : 'villain_laugh';
      freezeFrame = true;
      break;
    case 'near_miss':
      kind = 'crowd_gasp';
      freezeFrame = true;
      break;
    case 'combo':
      kind = 'slogan_chant';
      freezeFrame = true;
      break;
    case 'win':
      kind = 'slogan_chant';
      freezeFrame = true;
      break;
    case 'last_shot':
      kind = seedHint % 2 === 0 ? 'freeze_whoosh' : 'crowd_gasp';
      freezeFrame = false;
      break;
    case 'level_start':
      return null;
  }

  const spec = getReactionSpec(kind);
  return {
    kind,
    spec,
    subtitleText: language === 'english' ? spec.english : spec.hinglish,
    freezeFrame,
  };
}
