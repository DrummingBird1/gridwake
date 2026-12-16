// Courier jobs: optional driving work on the hub's job board. They open once
// the first delivery is done, and traffic grows as the district's lights
// come back. Best results are kept per job. Pure.
import type { CampaignProgress } from './campaign';

export const DRIVE_JOBS = ['job-delivery', 'job-chase', 'job-gates'] as const;
export type DriveJobId = (typeof DRIVE_JOBS)[number];
/** On-foot field calls, opened by the market purge. */
export const FIELD_CALLS = ['call-sweep', 'call-salvage', 'call-runner'] as const;
export type FieldCallId = (typeof FIELD_CALLS)[number];
/** Grid shifts at the substation yard, opened by holding the yard. */
export const GRID_SHIFTS = ['shift-dawn', 'shift-dusk'] as const;
export type GridShiftId = (typeof GRID_SHIFTS)[number];
/** Terminal breaches, opened by the first clean line. */
export const BREACHES = ['breach-relay', 'breach-vault'] as const;
export type BreachJobId = (typeof BREACHES)[number];
/** Gate run medal times in seconds: gold, silver, bronze. */
export const GATE_MEDALS = [62, 72, 85] as const;
/** A breach finished with the alarm untouched scores at least this. */
export const BREACH_CLEAN_SCORE: Readonly<Record<BreachJobId, number>> = { 'breach-relay': 500, 'breach-vault': 600 };
export const JOBS = [...DRIVE_JOBS, ...FIELD_CALLS, ...GRID_SHIFTS, ...BREACHES] as const;
export type JobId = (typeof JOBS)[number];

export interface JobRecord {
  /** Fastest finish in ticks, 0 = never finished. */
  readonly bestTicks: number;
  readonly bestScore: number;
  readonly finishes: number;
}

export type JobRecords = Readonly<Partial<Record<JobId, JobRecord>>>;

export const EMPTY_RECORD: JobRecord = { bestTicks: 0, bestScore: 0, finishes: 0 };

export function isJobId(value: unknown): value is JobId {
  return typeof value === 'string' && (JOBS as readonly string[]).includes(value);
}

export function jobsOpen(progress: CampaignProgress): boolean {
  return progress.completed.includes('d1-arrive');
}

export function callsOpen(progress: CampaignProgress): boolean {
  return progress.completed.includes('d1-purge');
}

export function shiftsOpen(progress: CampaignProgress): boolean {
  return progress.completed.includes('d1-hold');
}

export function breachesOpen(progress: CampaignProgress): boolean {
  return progress.completed.includes('d1-breach');
}

export function isBreach(id: JobId): id is BreachJobId {
  return (BREACHES as readonly string[]).includes(id);
}

export function isGridShift(id: JobId): id is GridShiftId {
  return (GRID_SHIFTS as readonly string[]).includes(id);
}

export function isFieldCall(id: JobId): id is FieldCallId {
  return (FIELD_CALLS as readonly string[]).includes(id);
}

/** Traffic count for the street: a few cars in the dark, a busy street when lit, capped for the roads. */
export const TRAFFIC_MAX = 20;
export function trafficFor(progress: CampaignProgress): number {
  return Math.min(TRAFFIC_MAX, 4 + progress.completed.length * 3);
}

export interface JobResult {
  readonly records: JobRecords;
  readonly fasterTime: boolean;
  readonly higherScore: boolean;
}

export function recordJob(records: JobRecords, id: JobId, ticks: number, score: number): JobResult {
  const before = records[id] ?? EMPTY_RECORD;
  const fasterTime = ticks > 0 && (before.bestTicks === 0 || ticks < before.bestTicks);
  const higherScore = score > before.bestScore;
  return {
    fasterTime,
    higherScore,
    records: {
      ...records,
      [id]: {
        bestTicks: fasterTime ? ticks : before.bestTicks,
        bestScore: Math.max(before.bestScore, score),
        finishes: before.finishes + 1,
      },
    },
  };
}
