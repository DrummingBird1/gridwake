// Timers counted in simulation ticks, never in wall-clock time, so pausing
// freezes them for free and replays stay identical.
import { STEP_HZ } from './loop';

export function secondsToTicks(seconds: number): number {
  return Math.max(0, Math.round(seconds * STEP_HZ));
}

export function ticksToSeconds(ticks: number): number {
  return ticks / STEP_HZ;
}

/** Countdown that expires after a whole number of ticks. */
export class TickTimer {
  private remainingTicks = 0;

  get active(): boolean {
    return this.remainingTicks > 0;
  }

  get remaining(): number {
    return this.remainingTicks;
  }

  start(ticks: number): void {
    this.remainingTicks = Math.max(0, Math.floor(ticks));
  }

  stop(): void {
    this.remainingTicks = 0;
  }

  /** Advance one tick. Returns true on the tick the timer reaches zero. */
  tick(): boolean {
    if (this.remainingTicks <= 0) return false;
    this.remainingTicks--;
    return this.remainingTicks === 0;
  }
}
