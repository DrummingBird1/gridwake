// Fixed-step simulation clock. The renderer runs at the display rate; the
// simulation always advances in whole 1/60 s ticks, so results do not depend
// on the frame rate. Pure: no DOM, no wall clock.

export const STEP_HZ = 60;
export const STEP_SECONDS = 1 / STEP_HZ;
export const MAX_CATCH_UP_STEPS = 5;

// Guards against 59.999... ticks being counted as 59.
const EPSILON = 1e-9;

export interface AdvanceResult {
  /** Simulation ticks to run this frame (0..maxSteps). */
  readonly steps: number;
  /** Interpolation factor between the previous and current tick, in [0, 1). */
  readonly alpha: number;
  /** Ticks skipped because the frame was too long (spiral-of-death guard). */
  readonly dropped: number;
}

export class FixedStepper {
  private accumulator = 0;
  private paused = false;

  constructor(
    readonly step: number = STEP_SECONDS,
    readonly maxSteps: number = MAX_CATCH_UP_STEPS,
  ) {
    if (!(step > 0)) throw new RangeError('step must be positive');
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new RangeError('maxSteps must be a positive integer');
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get alpha(): number {
    const a = this.accumulator / this.step;
    return a < 0 ? 0 : a >= 1 ? 1 - EPSILON : a;
  }

  /** Feed real elapsed time (seconds) since the last frame. */
  advance(elapsedSeconds: number): AdvanceResult {
    if (this.paused || !(elapsedSeconds > 0) || !Number.isFinite(elapsedSeconds)) {
      return { steps: 0, alpha: this.alpha, dropped: 0 };
    }
    this.accumulator += elapsedSeconds;
    let steps = 0;
    while (this.accumulator + EPSILON >= this.step && steps < this.maxSteps) {
      this.accumulator -= this.step;
      steps++;
    }
    let dropped = 0;
    if (this.accumulator + EPSILON >= this.step) {
      dropped = Math.floor((this.accumulator + EPSILON) / this.step);
      this.accumulator -= dropped * this.step;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    return { steps, alpha: this.alpha, dropped };
  }

  /** Pausing freezes the clock; resuming starts from an empty accumulator so no burst of ticks follows. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.accumulator = 0;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
