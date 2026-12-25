# Voice Recording & Meme Reaction Guide

All sound effects and meme reactions ship with **100% original WebAudio synthesized placeholders** (zero film dialogues, zero ripped meme clips, zero copyrighted songs).

Whenever you record your own voice lines, save each file under `public/audio/voice/` using the exact file name below. The game automatically checks `/audio/voice/<filename>` on playback and plays your recording on the **Voice** bus—or falls back seamlessly to the WebAudio synth placeholder if the file does not exist yet!

## Self-Record Line List (`public/audio/voice/`)

| Cue ID | File Name | Speaker | Hinglish Line (Roman) | English Line | Placeholder Synth Until Recorded | Delivery Tip |
|---|---|---|---|---|---|---|
| `sad_sting` | `sad-sting.mp3` | Sad Chorus | *"Arey re re... na road bani, na goli lagi!"* | *"Oh no no... neither the road got fixed nor the shot landed!"* | Original 4-note descending minor chord + sad nasal formant sigh | Dramatic soap-opera sigh (~2.0s) |
| `crowd_gasp` | `crowd-gasp.mp3` | Chaupal Crowd | *"Hain?! Itni door se chook gaya?!"* | *"Whoa?! Missed from this close?!"* | Multi-voice filtered breathy inhale swell + high pitch drop | Sharp collective inhale + "Hain?!" (~1.2s) |
| `slogan_chant` | `slogan-chant.mp3` | Village Supporters | *"Bolo bhaai sab milke: Gulel Zindabad! Sadak Zindabad!"* | *"Everybody chant together: Long live the Slingshot! Fix the Road!"* | Original 4-beat dhol-thump cadence + cheerful rally triad | Upbeat stadium rally rhythm (~2.2s) |
| `villain_laugh` | `villain-laugh.mp3` | Rival Leader | *"Mwa-ha-ha-ha! Pehle stamp lagwao phir gulel chalaao!"* | *"Mwa-ha-ha-ha! Get your permit stamped before aiming!"* | Staccato descending 5-burst cartoon cackle | Over-the-top cartoon laugh (~1.8s) |
| `freeze_whoosh` | `freeze-whoosh.mp3` | Narrator | *"Ruko zara! Camera zoom... ab dekho asli tamasha!"* | *"Hold it right there! Camera zoom... watch this chaos!"* | Record-stop pitch drop + crisp camera bell | Fast comic record-stop cue (~1.3s) |
| `hero-launch-1` | `hero-launch-1.mp3` | Chhotu Pothole | *"Express petition seedha podium pe—chalo bhai!"* | *"Express road petition straight to the podium—let us go!"* | Bright rising chime | Energetic launch shout (~1.5s) |
| `hero-combo-1` | `hero-combo-1.mp3` | Chhotu Pothole | *"Double dhamaka! Ek hi shot mein aadha daftar saaf!"* | *"Double boom! Cleared half the stage in one throw!"* | Bell + rally drum hit | Hyped combo yell (~1.6s) |
| `wobble-intro-1` | `wobble-intro-1.mp3` | Chacha Vaada | *"Oye! Sadak bhoolo beta, gaon mein dry swimming pool aa raha hai!"* | *"Hey! Forget the road—we are bringing a dry swimming pool!"* | Playful bouncy chuckle | Fast sweet-talking cadence (~2.2s) |
| `wobble-scared-1` | `wobble-scared-1.mp3` | Chacha Vaada | *"Bachao! Meri kursi aur snorkeling tube dono hil rahi hain!"* | *"Help! My podium chair and plastic snorkel are both wobbling!"* | High tremolo panic gasp | Squeaky panic (~1.8s) |
| `wobble-defeated-1` | `wobble-defeated-1.mp3` | Chacha Vaada | *"Thik hai bhai! Tu hi Sarpanch ban ja, sadak tu hi bhar le!"* | *"Fine pal! You take the Sarpanch chair and patch the road yourself!"* | Descending comedy slide + celebratory ding | Dramatic mock surrender (~2.0s) |

## Formats & Volume Tips
- Export normalized mono or stereo **`.mp3`** files (`-1 dBFS` peak, `44.1 kHz` or `48 kHz`) and trim leading silence under `40 ms` so reactions land crisply with the freeze-frame zoom.
- Separate volume sliders in **Settings** control **Music**, **Voice**, and **Effects**, plus a **Subtitles** toggle (`ON` by default).
