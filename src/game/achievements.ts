// Achievements, derived from progress and records rather than stored, so they
// can never fall out of step with the save. The app compares the set before
// and after a change to announce new ones. Pure.
import { campaignFinished, districtRestored, isCompleted, type CampaignProgress } from './campaign';
import { UPGRADE_IDS, upgradeLevel, maxLevel, VAN_IDS, type Garage } from './economy';
import { BREACH_CLEAN_SCORE, BREACHES, DRIVE_JOBS, FIELD_CALLS, GATE_MEDALS, GRID_SHIFTS, type JobId, type JobRecords } from './jobs';

export interface AchievementInput {
  readonly campaign: CampaignProgress;
  readonly jobs: JobRecords;
  readonly arenaClears: number;
  readonly garage: Garage;
}

export const ACHIEVEMENTS = [
  'first-light',
  'dockside',
  'exchange',
  'summit',
  'courier',
  'gold',
  'field',
  'shifts',
  'clean',
  'garage',
  'tuned',
  'trainer',
] as const;
export type AchievementId = (typeof ACHIEVEMENTS)[number];

const finished = (jobs: JobRecords, ids: readonly JobId[]): boolean => ids.every((id) => (jobs[id]?.finishes ?? 0) > 0);

const RULES: Readonly<Record<AchievementId, (input: AchievementInput) => boolean>> = {
  'first-light': (i) => isCompleted(i.campaign, 'd1-arrive'),
  dockside: (i) => districtRestored(i.campaign, 'd1'),
  exchange: (i) => districtRestored(i.campaign, 'd2'),
  summit: (i) => campaignFinished(i.campaign),
  courier: (i) => finished(i.jobs, DRIVE_JOBS),
  gold: (i) => {
    const best = i.jobs['job-gates']?.bestTicks ?? 0;
    return best > 0 && best <= GATE_MEDALS[0] * 60;
  },
  field: (i) => finished(i.jobs, FIELD_CALLS),
  shifts: (i) => finished(i.jobs, GRID_SHIFTS),
  clean: (i) => BREACHES.some((id) => (i.jobs[id]?.bestScore ?? 0) >= BREACH_CLEAN_SCORE[id]),
  garage: (i) => VAN_IDS.every((v) => i.garage.vans.includes(v)),
  tuned: (i) => UPGRADE_IDS.every((u) => upgradeLevel(i.garage, u) >= maxLevel(u)),
  trainer: (i) => i.arenaClears > 0,
};

export function earned(input: AchievementInput): AchievementId[] {
  return ACHIEVEMENTS.filter((id) => RULES[id](input));
}

/** Achievements in `after` that were not in `before`, in list order. */
export function newlyEarned(before: AchievementInput, after: AchievementInput): AchievementId[] {
  const had = new Set(earned(before));
  return earned(after).filter((id) => !had.has(id));
}
