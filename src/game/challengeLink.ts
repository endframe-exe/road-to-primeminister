import { CONFIG, type ProjectileKind } from '../config.ts';
import { generateDailyChallengeLevel } from './dailyChallenge.ts';
import {
  mirrorLevelForHandedness,
  validateLevelDefinition,
  type Handedness,
  type SlingshotHeight,
} from './levelSchema.ts';
import { BUILTIN_LEVELS } from './levels.ts';
import { GameSimulation } from './physics.ts';
import type {
  ChallengeShotRecord,
  GhostProjectileSample,
  GhostShotTimeline,
  LevelDefinition,
  PlayStatus,
} from './types.ts';

export const CHALLENGE_FORMAT_VERSION = CONFIG.challenge.formatVersion;

const FORBIDDEN_CAMERA_KEYS = new Set([
  'video',
  'camera',
  'landmarks',
  'handLandmarks',
  'image',
  'bitmap',
  'frame',
  'frames',
  'face',
  'segmentation',
  'luma',
  'stream',
]);

export interface ChallengePayload {
  v: number;
  levelId: string;
  seed: number;
  score: number;
  handedness: Handedness;
  slingshotHeight: SlingshotHeight;
  shots: ChallengeShotRecord[];
}

export type ChallengeParseResult =
  | {
      ok: true;
      payload: ChallengePayload;
    }
  | {
      ok: false;
      reason: 'outdated_version' | 'unsupported_version' | 'invalid_format' | 'unknown_level';
      message: string;
    };

export interface ChallengeReplayResult {
  level: LevelDefinition;
  orientedLevel: LevelDefinition;
  score: number;
  stars: number;
  status: PlayStatus;
  ghostShots: GhostShotTimeline[];
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

function fromBase64Url(token: string): string {
  const padded = token.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const b64 = padded + '='.repeat(padLen);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes a challenge run into a `#challenge=...` URL hash.
 * Contains strictly levelId, deterministic seed, score, orientation, and shot launch vectors — never camera data.
 */
export function encodeChallengeHash(input: Omit<ChallengePayload, 'v'>): string {
  const cleanPayload: ChallengePayload = {
    v: CHALLENGE_FORMAT_VERSION,
    levelId: input.levelId,
    seed: input.seed >>> 0,
    score: Math.max(0, Math.round(input.score)),
    handedness: input.handedness === 'left' ? 'left' : 'right',
    slingshotHeight:
      input.slingshotHeight === 'low' || input.slingshotHeight === 'high'
        ? input.slingshotHeight
        : 'middle',
    shots: input.shots.map((s) => ({
      dx: s.dx,
      dy: s.dy,
      abilityTick: s.abilityTick !== null && Number.isFinite(s.abilityTick) ? Math.max(0, Math.round(s.abilityTick)) : null,
      ...(s.waitTicks !== undefined && Number.isFinite(s.waitTicks)
        ? { waitTicks: Math.max(0, Math.min(3600, Math.round(s.waitTicks))) }
        : {}),
      ...(s.kind ? { kind: s.kind } : {}),
    })),
  };
  return `${CONFIG.challenge.hashPrefix}${toBase64Url(JSON.stringify(cleanPayload))}`;
}

export function resolveChallengeLevel(levelId: string): LevelDefinition | null {
  const builtin = BUILTIN_LEVELS.find((l) => l.id === levelId);
  if (builtin) {
    return builtin;
  }
  if (levelId.startsWith('daily-')) {
    const dateKey = levelId.slice('daily-'.length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      return generateDailyChallengeLevel(dateKey);
    }
  }
  return null;
}

function containsForbiddenCameraField(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => containsForbiddenCameraField(item));
  }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_CAMERA_KEYS.has(k)) {
      return true;
    }
    if (containsForbiddenCameraField(v)) {
      return true;
    }
  }
  return false;
}

export function parseChallengeHash(hashOrUrl: string): ChallengeParseResult | null {
  const idx = hashOrUrl.indexOf(CONFIG.challenge.hashPrefix);
  if (idx < 0) {
    return null;
  }
  const token = hashOrUrl.slice(idx + CONFIG.challenge.hashPrefix.length).split('&')[0]?.trim() ?? '';
  if (!token) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'This challenge link is incomplete or corrupted.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'Could not read challenge link data. Ask your friend to copy the link again.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'Challenge link payload is malformed.',
    };
  }

  if (containsForbiddenCameraField(parsed)) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'Challenge link rejected because it contained disallowed media fields.',
    };
  }

  const raw = parsed as Record<string, unknown>;
  const version = raw.v;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'Challenge link is missing a valid format version.',
    };
  }
  if (version < CHALLENGE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: 'outdated_version',
      message: `Old challenge link rejected: link uses format v${version}, but this game requires v${CHALLENGE_FORMAT_VERSION}. Ask your friend to generate a new challenge link.`,
    };
  }
  if (version > CHALLENGE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: 'unsupported_version',
      message: `Unsupported challenge link version (v${version}). Update Pinch Siege to play this challenge (current v${CHALLENGE_FORMAT_VERSION}).`,
    };
  }

  if (
    typeof raw.levelId !== 'string' ||
    typeof raw.seed !== 'number' ||
    !Number.isFinite(raw.seed) ||
    typeof raw.score !== 'number' ||
    !Number.isFinite(raw.score) ||
    !Array.isArray(raw.shots)
  ) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'Challenge link is missing required level, seed, score, or shot data.',
    };
  }

  if (!resolveChallengeLevel(raw.levelId)) {
    return {
      ok: false,
      reason: 'unknown_level',
      message: `Unknown level "${raw.levelId}" in challenge link.`,
    };
  }

  const validKinds = new Set<ProjectileKind>(['plain', 'splitter', 'dart', 'bomb', 'boomer']);
  const shots: ChallengeShotRecord[] = [];
  for (const s of raw.shots) {
    if (!s || typeof s !== 'object') {
      return { ok: false, reason: 'invalid_format', message: 'Invalid shot record in challenge link.' };
    }
    const sr = s as Record<string, unknown>;
    if (typeof sr.dx !== 'number' || !Number.isFinite(sr.dx) || typeof sr.dy !== 'number' || !Number.isFinite(sr.dy)) {
      return { ok: false, reason: 'invalid_format', message: 'Invalid launch vector in challenge link.' };
    }
    const abilityTick =
      sr.abilityTick === null || sr.abilityTick === undefined
        ? null
        : typeof sr.abilityTick === 'number' && Number.isInteger(sr.abilityTick) && sr.abilityTick >= 0
          ? sr.abilityTick
          : NaN;
    if (Number.isNaN(abilityTick)) {
      return { ok: false, reason: 'invalid_format', message: 'Invalid ability timing in challenge link.' };
    }
    const waitTicks =
      sr.waitTicks === undefined || sr.waitTicks === null
        ? undefined
        : typeof sr.waitTicks === 'number' && Number.isInteger(sr.waitTicks) && sr.waitTicks >= 0 && sr.waitTicks <= 3600
          ? sr.waitTicks
          : NaN;
    if (waitTicks !== undefined && Number.isNaN(waitTicks)) {
      return { ok: false, reason: 'invalid_format', message: 'Invalid shot wait timing in challenge link.' };
    }
    const kind =
      typeof sr.kind === 'string' && validKinds.has(sr.kind as ProjectileKind)
        ? (sr.kind as ProjectileKind)
        : undefined;
    shots.push({
      dx: sr.dx,
      dy: sr.dy,
      abilityTick,
      ...(waitTicks !== undefined ? { waitTicks } : {}),
      kind,
    });
  }

  const handedness: Handedness = raw.handedness === 'left' ? 'left' : 'right';
  const slingshotHeight: SlingshotHeight =
    raw.slingshotHeight === 'low' || raw.slingshotHeight === 'high' ? raw.slingshotHeight : 'middle';

  return {
    ok: true,
    payload: {
      v: CHALLENGE_FORMAT_VERSION,
      levelId: raw.levelId,
      seed: raw.seed >>> 0,
      score: Math.max(0, Math.round(raw.score)),
      handedness,
      slingshotHeight,
      shots,
    },
  };
}

/**
 * Deterministically replays a ChallengePayload on a fresh seeded GameSimulation
 * and captures each shot's per-tick ghost projectile positions for live visualization.
 */
export function replayChallengeRun(payload: ChallengePayload): ChallengeReplayResult | null {
  const level = resolveChallengeLevel(payload.levelId);
  if (!level) {
    return null;
  }

  const orientedLevel = mirrorLevelForHandedness(
    level,
    payload.handedness,
    payload.slingshotHeight,
  );
  const sim = new GameSimulation();
  sim.setReducedMotion(true); // Deterministic timing independent of slow-mo real-time decay
  sim.loadLevel(orientedLevel, { seed: payload.seed });

  const ghostShots: GhostShotTimeline[] = [];
  const fixedDt = CONFIG.loop.fixedDt;
  const maxShotTicks = Math.ceil((CONFIG.scoring.maxShotDurationSeconds + 1.5) / fixedDt);

  for (const shot of payload.shots) {
    const preWait = shot.waitTicks ?? 0;
    for (let w = 0; w < preWait; w++) {
      sim.advance(fixedDt);
    }

    const preState = sim.getRenderState();
    if (preState.status !== 'playing' || preState.shotPhase !== 'ready') {
      break;
    }

    const launched = sim.launchWithVector(shot.dx, shot.dy);
    if (!launched) {
      break;
    }

    const frames: GhostProjectileSample[][] = [];
    for (let t = 0; t < maxShotTicks; t++) {
      if (shot.abilityTick !== null && sim.getCurrentShotTicks() === shot.abilityTick) {
        sim.triggerActiveAbility();
      }
      sim.advance(fixedDt);
      const samples = sim.sampleActiveProjectiles();
      if (samples.length > 0) {
        frames.push(samples);
      }
      const st = sim.getRenderState();
      if (st.shotPhase === 'ready' || st.status !== 'playing') {
        break;
      }
    }
    ghostShots.push({ frames });
  }

  const finalState = sim.getRenderState();
  return {
    level,
    orientedLevel,
    score: finalState.score,
    stars: finalState.stars,
    status: finalState.status,
    ghostShots,
  };
}

export type BuildLinkParseResult =
  | {
      ok: true;
      level: LevelDefinition;
    }
  | {
      ok: false;
      reason: 'outdated_version' | 'unsupported_version' | 'invalid_format';
      message: string;
    };

/**
 * Encodes a validated player-built fortress level into `#fortress=...` URL hash.
 * Reuses `validateLevelDefinition` and excludes all camera/user data.
 */
export function encodeBuildLevelHash(level: LevelDefinition): { ok: true; hash: string } | { ok: false; errors: string[] } {
  const check = validateLevelDefinition(level);
  if (!check.valid || !check.level) {
    return { ok: false, errors: check.errors };
  }
  const payload = {
    v: CHALLENGE_FORMAT_VERSION,
    level: check.level,
  };
  return {
    ok: true,
    hash: `${CONFIG.challenge.buildHashPrefix}${toBase64Url(JSON.stringify(payload))}`,
  };
}

/**
 * Parses and validates a `#fortress=...` URL hash using the standard `validateLevelDefinition`.
 */
export function parseBuildLevelHash(hashOrUrl: string): BuildLinkParseResult | null {
  const idx = hashOrUrl.indexOf(CONFIG.challenge.buildHashPrefix);
  if (idx < 0) {
    return null;
  }
  const token = hashOrUrl.slice(idx + CONFIG.challenge.buildHashPrefix.length).split('&')[0]?.trim() ?? '';
  if (!token) {
    return { ok: false, reason: 'invalid_format', message: 'Shared fortress link is empty or truncated.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return { ok: false, reason: 'invalid_format', message: 'Could not decode shared fortress link.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || containsForbiddenCameraField(parsed)) {
    return { ok: false, reason: 'invalid_format', message: 'Shared fortress link is malformed or contains disallowed fields.' };
  }

  const raw = parsed as Record<string, unknown>;
  const version = raw.v;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return { ok: false, reason: 'invalid_format', message: 'Shared fortress link is missing a valid format version.' };
  }
  if (version < CHALLENGE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: 'outdated_version',
      message: `Old fortress link rejected (v${version}); requires v${CHALLENGE_FORMAT_VERSION}.`,
    };
  }
  if (version > CHALLENGE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: 'unsupported_version',
      message: `Unsupported fortress link version (v${version}). Update Pinch Siege.`,
    };
  }

  const check = validateLevelDefinition(raw.level);
  if (!check.valid || !check.level) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: `Shared fortress failed level validation: ${check.errors.join(' ')}`,
    };
  }

  return { ok: true, level: check.level };
}
