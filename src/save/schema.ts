// Save format, current version and normalization. Unknown or missing fields
// fall back to defaults; only a wrong overall shape counts as corrupt.
import {
  choose,
  completeMission,
  EMPTY_PROGRESS,
  isDialogueId,
  isMissionId,
  MODE_KINDS,
  type CampaignProgress,
  type ModeKind,
} from '../game/campaign';
import { isQualitySetting } from '../game/quality';
import { EMPTY_GARAGE, isPaintId, isUpgradeId, isVanId, maxLevel, VAN_IDS, type Garage, type UpgradeId, type VanId } from '../game/economy';
import { isJobId, type JobRecord, type JobRecords } from '../game/jobs';
import {
  clampVolume,
  defaultSettings,
  isLanguage,
  isTextScale,
  VOLUME_CHANNELS,
  type Settings,
  type VolumeChannel,
} from '../game/settings';

export const SAVE_FORMAT = 'gridwake-save';
/** Bump together with a migration in migrations.ts and a fixture in tests/fixtures. */
export const SAVE_VERSION = 7;

export interface Stats {
  readonly arenaVisits: number;
  readonly arenaClears: number;
  /** Fastest arena clear in ticks, 0 when never cleared. */
  readonly arenaBestTicks: number;
  /** Courier job bests (added in version 3). */
  readonly jobs: JobRecords;
}

export interface SaveData {
  readonly settings: Settings;
  readonly stats: Stats;
  readonly campaign: CampaignProgress;
  /** Credits, upgrades and vans (added in version 4). */
  readonly garage: Garage;
  /** Mode kinds whose how-to-play card was shown (added in version 4). */
  readonly tutorial: readonly ModeKind[];
}

export interface SaveEnvelope {
  readonly format: typeof SAVE_FORMAT;
  readonly version: number;
  readonly data: SaveData;
}

export function defaultSave(): SaveData {
  return {
    settings: defaultSettings(),
    stats: { arenaVisits: 0, arenaClears: 0, arenaBestTicks: 0, jobs: {} },
    campaign: EMPTY_PROGRESS,
    garage: EMPTY_GARAGE,
    tutorial: [],
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function normalizeSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  const volumesRaw = isRecord(raw.volumes) ? raw.volumes : {};
  const volumes = {} as Record<VolumeChannel, number>;
  for (const channel of VOLUME_CHANNELS) {
    const v = volumesRaw[channel];
    volumes[channel] = typeof v === 'number' ? clampVolume(v) : base.volumes[channel];
  }
  return {
    language: isLanguage(raw.language) ? raw.language : base.language,
    volumes,
    muted: typeof raw.muted === 'boolean' ? raw.muted : base.muted,
    reducedMotion: typeof raw.reducedMotion === 'boolean' ? raw.reducedMotion : base.reducedMotion,
    assist: typeof raw.assist === 'boolean' ? raw.assist : base.assist,
    textScale: isTextScale(raw.textScale) ? raw.textScale : base.textScale,
    highContrast: typeof raw.highContrast === 'boolean' ? raw.highContrast : base.highContrast,
    quality: isQualitySetting(raw.quality) ? raw.quality : base.quality,
  };
}

/** Rebuild progress through the campaign rules, so unknown ids and repeated choices are dropped. */
function normalizeCampaign(raw: unknown): CampaignProgress {
  if (!isRecord(raw)) return EMPTY_PROGRESS;
  let progress = EMPTY_PROGRESS;
  if (Array.isArray(raw.completed)) {
    for (const id of raw.completed) if (isMissionId(id)) progress = completeMission(progress, id);
  }
  if (isRecord(raw.choices)) {
    for (const [id, choice] of Object.entries(raw.choices)) {
      if (isDialogueId(id) && typeof choice === 'string') progress = choose(progress, id, choice);
    }
  }
  return progress;
}

function normalizeJobs(raw: unknown): JobRecords {
  if (!isRecord(raw)) return {};
  const out: Record<string, JobRecord> = {};
  for (const [id, record] of Object.entries(raw)) {
    if (!isJobId(id) || !isRecord(record)) continue;
    out[id] = { bestTicks: count(record.bestTicks), bestScore: count(record.bestScore), finishes: count(record.finishes) };
  }
  return out;
}

function normalizeGarage(raw: unknown): Garage {
  if (!isRecord(raw)) return EMPTY_GARAGE;
  const upgrades: Partial<Record<UpgradeId, number>> = {};
  if (isRecord(raw.upgrades)) {
    for (const [id, level] of Object.entries(raw.upgrades)) {
      if (isUpgradeId(id)) {
        const n = Math.min(count(level), maxLevel(id));
        if (n > 0) upgrades[id] = n;
      }
    }
  }
  const owned = Array.isArray(raw.vans) ? raw.vans.filter(isVanId) : [];
  const vans: VanId[] = VAN_IDS.filter((v) => v === 'courier' || owned.includes(v));
  const van = isVanId(raw.van) && vans.includes(raw.van) ? raw.van : 'courier';
  return { credits: count(raw.credits), upgrades, vans, van, paint: isPaintId(raw.paint) ? raw.paint : 'depot' };
}

function normalizeTutorial(raw: unknown): ModeKind[] {
  if (!Array.isArray(raw)) return [];
  return MODE_KINDS.filter((k) => raw.includes(k));
}

/** Current-version data from anything shaped like an object; null when the shape is wrong. */
export function normalizeSave(raw: unknown): SaveData | null {
  if (!isRecord(raw)) return null;
  const stats = isRecord(raw.stats) ? raw.stats : {};
  return {
    settings: normalizeSettings(raw.settings),
    stats: {
      arenaVisits: count(stats.arenaVisits),
      arenaClears: count(stats.arenaClears),
      arenaBestTicks: count(stats.arenaBestTicks),
      jobs: normalizeJobs(stats.jobs),
    },
    campaign: normalizeCampaign(raw.campaign),
    garage: normalizeGarage(raw.garage),
    tutorial: normalizeTutorial(raw.tutorial),
  };
}
