import { CONFIG, type ProjectileKind } from '../config.ts';
import type { LevelDefinition } from '../game/types.ts';

function toDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

export interface GalleryCardSpec {
  id: string;
  name: string;
  role: string;
  ability: string;
  badgeColor: string;
  imageSrc: string;
}

export interface RecapChapterCardSpec {
  id: string;
  chapterLabel: string;
  title: string;
  summary: string;
  notice: string;
  levelId: string;
  imageSrc: string;
}

export const WINTER_GALLERY_CARDS: readonly GalleryCardSpec[] = [
  {
    id: 'plain',
    name: 'Barnaby Frost',
    role: 'Heavy Striker',
    ability: 'Dense granite impact smashes timber and thick ice blocks cleanly.',
    badgeColor: '#38bdf8',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <defs>
          <linearGradient id="bg1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0f172a"/>
            <stop offset="100%" stop-color="#1e3a5f"/>
          </linearGradient>
        </defs>
        <rect width="320" height="220" fill="url(#bg1)"/>
        <circle cx="48" cy="40" r="3" fill="#e0f2fe" opacity="0.7"/>
        <circle cx="272" cy="54" r="4" fill="#bae6fd" opacity="0.6"/>
        <circle cx="230" cy="28" r="2.5" fill="#f8fafc" opacity="0.8"/>
        <path d="M0 176 Q90 162 180 178 T320 170 L320 220 L0 220 Z" fill="#e0f2fe" opacity="0.9"/>
        <circle cx="160" cy="112" r="52" fill="#dc2626" stroke="#fee2e2" stroke-width="5"/>
        <path d="M114 96 Q160 66 206 96" fill="#0284c7" stroke="#bae6fd" stroke-width="4"/>
        <circle cx="144" cy="112" r="8" fill="#ffffff"/>
        <circle cx="176" cy="112" r="8" fill="#ffffff"/>
        <circle cx="146" cy="112" r="4" fill="#0f172a"/>
        <circle cx="178" cy="112" r="4" fill="#0f172a"/>
        <rect x="148" y="128" width="24" height="8" rx="4" fill="#fef08a"/>
      </svg>
    `),
  },
  {
    id: 'splitter',
    name: 'Triplet Flurry',
    role: 'Sky Scatter',
    ability: 'Pinch again in flight to split into three frost shards.',
    badgeColor: '#60a5fa',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <defs>
          <linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0c192f"/>
            <stop offset="100%" stop-color="#1d4ed8"/>
          </linearGradient>
        </defs>
        <rect width="320" height="220" fill="url(#bg2)"/>
        <path d="M0 178 Q120 164 320 176 L320 220 L0 220 Z" fill="#bae6fd" opacity="0.88"/>
        <circle cx="100" cy="116" r="24" fill="#38bdf8" stroke="#e0f2fe" stroke-width="4"/>
        <circle cx="160" cy="84" r="30" fill="#60a5fa" stroke="#ffffff" stroke-width="4"/>
        <circle cx="220" cy="118" r="24" fill="#38bdf8" stroke="#e0f2fe" stroke-width="4"/>
        <circle cx="152" cy="82" r="5" fill="#fff"/>
        <circle cx="168" cy="82" r="5" fill="#fff"/>
        <circle cx="153" cy="82" r="2.5" fill="#0f172a"/>
        <circle cx="169" cy="82" r="2.5" fill="#0f172a"/>
      </svg>
    `),
  },
  {
    id: 'dart',
    name: 'Jetstream Pine',
    role: 'Glacier Dash',
    ability: 'Pinch in flight for a straight-line turbo surge through fortified glass.',
    badgeColor: '#facc15',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <rect width="320" height="220" fill="#0f172a"/>
        <path d="M24 140 L260 66 L186 154 Z" fill="#38bdf8" opacity="0.18"/>
        <polygon points="104,138 228,104 128,74" fill="#eab308" stroke="#fef9c3" stroke-width="5"/>
        <circle cx="160" cy="105" r="7" fill="#fff"/>
        <circle cx="162" cy="105" r="3.5" fill="#0f172a"/>
        <path d="M0 176 L320 176 L320 220 L0 220 Z" fill="#cbd5e1"/>
      </svg>
    `),
  },
  {
    id: 'bomb',
    name: 'Powderkeg Cocoa',
    role: 'Frost Detonator',
    ability: 'Pinch (or shout when enabled) to blast snow, crates, and shields.',
    badgeColor: '#a855f7',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <rect width="320" height="220" fill="#13162b"/>
        <circle cx="160" cy="116" r="56" fill="#f97316" opacity="0.16"/>
        <circle cx="160" cy="116" r="42" fill="#1f2937" stroke="#f8fafc" stroke-width="4"/>
        <path d="M160 72 Q170 48 188 46" fill="none" stroke="#fde047" stroke-width="4" stroke-linecap="round"/>
        <circle cx="192" cy="46" r="8" fill="#fb923c"/>
        <circle cx="148" cy="112" r="7" fill="#fff"/>
        <circle cx="172" cy="112" r="7" fill="#fff"/>
        <circle cx="150" cy="112" r="3.5" fill="#0f172a"/>
        <circle cx="174" cy="112" r="3.5" fill="#0f172a"/>
      </svg>
    `),
  },
  {
    id: 'boomer',
    name: 'Gale Crescent',
    role: 'Return Arc',
    ability: 'Pinch mid-air to reverse horizontally and hit towers from behind.',
    badgeColor: '#22c55e',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <rect width="320" height="220" fill="#0b1f24"/>
        <path d="M108 68 C178 46 218 112 142 158 C174 114 156 84 108 68 Z" fill="#22c55e" stroke="#dcfce7" stroke-width="4"/>
        <circle cx="156" cy="96" r="6" fill="#fff"/>
        <circle cx="157" cy="96" r="3" fill="#0f172a"/>
        <path d="M0 178 Q160 164 320 178 L320 220 L0 220 Z" fill="#e2e8f0" opacity="0.9"/>
      </svg>
    `),
  },
  {
    id: 'king-gloop',
    name: 'King Gloop',
    role: 'Sovereign Jelly',
    ability: 'Rules the Snowflake Citadel with an ice crown, scarf, and dodge timing.',
    badgeColor: '#c084fc',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">
        <rect width="320" height="220" fill="#170f2e"/>
        <path d="M102 156 C96 102 126 78 160 78 C194 78 224 102 218 156 Z" fill="#9333ea" stroke="#f3e8ff" stroke-width="5"/>
        <polygon points="128,82 138,52 160,72 182,52 192,82" fill="#facc15" stroke="#fef9c3" stroke-width="3"/>
        <rect x="116" y="138" width="88" height="14" rx="7" fill="#ef4444" stroke="#fee2e2" stroke-width="2"/>
        <circle cx="144" cy="112" r="9" fill="#fff"/>
        <circle cx="176" cy="112" r="9" fill="#fff"/>
        <circle cx="146" cy="113" r="4" fill="#0f172a"/>
        <circle cx="178" cy="113" r="4" fill="#0f172a"/>
      </svg>
    `),
  },
];

export const CHAPTER_RECAP_CARDS: readonly RecapChapterCardSpec[] = [
  {
    id: 'ch-1',
    chapterLabel: 'Chapter I • Fictional Satire',
    title: 'The Great Scarf Accord',
    summary: 'King Gloop taxed every snowball in Frostville to fund his wobbly ice podium. Time to lob back.',
    notice: 'Fictional satire: invented characters & slapstick physics only.',
    levelId: 'level-01',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 220">
        <rect width="420" height="220" fill="#0f172a"/>
        <path d="M0 170 Q150 150 420 168 L420 220 L0 220 Z" fill="#e0f2fe"/>
        <rect x="260" y="96" width="82" height="72" rx="8" fill="#38bdf8" opacity="0.45" stroke="#bae6fd" stroke-width="3"/>
        <circle cx="301" cy="136" r="24" fill="#a855f7" stroke="#f3e8ff" stroke-width="4"/>
        <polygon points="282,116 290,98 301,110 312,98 320,116" fill="#facc15"/>
        <path d="M76 168 L76 112" stroke="#b91c1c" stroke-width="10" stroke-linecap="round"/>
      </svg>
    `),
  },
  {
    id: 'ch-2',
    chapterLabel: 'Chapter II • Fictional Satire',
    title: 'Mirror Timber & Crate Press',
    summary: 'Gift-wrapped TNT crates arrived at the plaza. One well-placed Triplet Flurry shakes the whole ballot box.',
    notice: 'Tap card or button to advance to the next recap.',
    levelId: 'level-06',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 220">
        <rect width="420" height="220" fill="#131c31"/>
        <path d="M0 174 L420 174 L420 220 L0 220 Z" fill="#cbd5e1"/>
        <rect x="150" y="114" width="44" height="44" rx="6" fill="#ef4444" stroke="#fee2e2" stroke-width="3"/>
        <line x1="172" y1="114" x2="172" y2="158" stroke="#facc15" stroke-width="6"/>
        <line x1="150" y1="136" x2="194" y2="136" stroke="#facc15" stroke-width="6"/>
        <circle cx="274" cy="144" r="22" fill="#a855f7" stroke="#f3e8ff" stroke-width="4"/>
        <circle cx="318" cy="144" r="22" fill="#9333ea" stroke="#f3e8ff" stroke-width="4"/>
      </svg>
    `),
  },
  {
    id: 'ch-3',
    chapterLabel: 'Chapter III • Fictional Satire',
    title: 'The Fortress Under Aurora Skies',
    summary: 'Stone arches guard the final chamber before King Gloop takes the stage himself.',
    notice: 'Fictional satire: no real people, parties, or analytics.',
    levelId: 'level-11',
    imageSrc: toDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 220">
        <rect width="420" height="220" fill="#0b1324"/>
        <path d="M40 50 Q210 10 380 56" fill="none" stroke="#38bdf8" stroke-width="18" opacity="0.22" stroke-linecap="round"/>
        <rect x="120" y="92" width="180" height="82" fill="#475569" stroke="#cbd5e1" stroke-width="4"/>
        <rect x="176" y="122" width="68" height="52" fill="#0f172a"/>
        <circle cx="210" cy="150" r="18" fill="#a855f7" stroke="#f3e8ff" stroke-width="3"/>
        <path d="M0 174 L420 174 L420 220 L0 220 Z" fill="#e0f2fe"/>
      </svg>
    `),
  },
];

export function buildLevelPreviewSvg(level: LevelDefinition): string {
  const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
  const blocksSvg = level.blocks
    .map((b) => {
      const fill =
        b.material === 'glass' ? '#7dd3fc' : b.material === 'wood' ? '#d97706' : '#94a3b8';
      return `<rect x="${b.x - b.width / 2}" y="${b.y - b.height / 2}" width="${b.width}" height="${b.height}" fill="${fill}" opacity="0.9"/>`;
    })
    .join('');

  const tntsSvg = level.tnts
    .map((t) => {
      const s = t.size ?? CONFIG.tnt.size;
      return `<rect x="${t.x - s / 2}" y="${t.y - s / 2}" width="${s}" height="${s}" fill="#ef4444"/>`;
    })
    .join('');

  const gloopsSvg = level.gloops
    .map(
      (g) =>
        `<circle cx="${g.x}" cy="${g.y}" r="${(g.radius ?? CONFIG.gloop.radius) * 1.15}" fill="#a855f7" stroke="#f3e8ff" stroke-width="6"/>`,
    )
    .join('');

  const sx = level.slingshot?.x ?? CONFIG.slingshot.anchorX;
  const sy = level.slingshot?.y ?? CONFIG.slingshot.anchorY;

  return `
    <svg class="ps-preview-svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect x="0" y="${groundTopY}" width="1600" height="${900 - groundTopY}" fill="#1e293b"/>
      <rect x="0" y="${groundTopY}" width="1600" height="16" fill="#e2e8f0"/>
      <line x1="${sx}" y1="${groundTopY}" x2="${sx}" y2="${sy}" stroke="#b45309" stroke-width="24" stroke-linecap="round"/>
      ${blocksSvg}
      ${tntsSvg}
      ${gloopsSvg}
    </svg>
  `;
}

export const DOCK_ICONS = {
  levels: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  modes: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1"/></svg>`,
  create: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  gallery: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
  recaps: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="2"/><path d="M17 8h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-2"/></svg>`,
  settings: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 0 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z"/></svg>`,
  hand: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4L3.3 16a2 2 0 0 1 2.8-2.8L8 15"/></svg>`,
} as const;

export function getProjectileAccent(kind: ProjectileKind): string {
  return CONFIG.projectiles[kind].color;
}
