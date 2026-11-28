// Time of day, sunlight and wind for the grid. The sun peaks at noon and is
// zero before 06:00 and after 18:00; wind is a smooth, seeded mix of gusts.
// Pure.
import { Rng } from '../../../core/rng';

/** Sunlight 0..1 at an hour of the day (0..24). Peaks at 12:00. */
export function sunAt(hour: number): number {
  return Math.max(0, Math.sin((Math.PI * (hour - 6)) / 12));
}

export interface WindProfile {
  readonly phases: readonly [number, number, number];
}

export function windProfile(seed: number): WindProfile {
  const rng = new Rng(seed);
  return { phases: [rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2)] };
}

/** Wind 0..1 at a time in seconds: a slow swell with gusts on top. */
export function windAt(profile: WindProfile, seconds: number): number {
  const [a, b, c] = profile.phases;
  const v = 0.5 + 0.3 * Math.sin(seconds * 0.11 + a) + 0.15 * Math.sin(seconds * 0.37 + b) + 0.08 * Math.sin(seconds * 1.3 + c);
  return Math.min(1, Math.max(0, v));
}

/** Hour of day at a point in a shift that runs from startHour to endHour over durationTicks. */
export function hourAt(startHour: number, endHour: number, tick: number, durationTicks: number): number {
  const t = Math.min(1, Math.max(0, tick / Math.max(1, durationTicks)));
  return startHour + (endHour - startHour) * t;
}
