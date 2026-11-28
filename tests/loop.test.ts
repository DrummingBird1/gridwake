import { describe, expect, it } from 'vitest';
import { FixedStepper, MAX_CATCH_UP_STEPS, STEP_SECONDS } from '../src/core/loop';
import { secondsToTicks, TickTimer, ticksToSeconds } from '../src/core/ticks';

function runFor(stepper: FixedStepper, fps: number, seconds: number): number {
  let total = 0;
  const frames = Math.round(fps * seconds);
  for (let i = 0; i < frames; i++) total += stepper.advance(1 / fps).steps;
  return total;
}

describe('FixedStepper', () => {
  it.each([30, 60, 144, 165, 240])('runs 60 ticks per second at %i fps', (fps) => {
    expect(runFor(new FixedStepper(), fps, 10)).toBe(600);
  });

  it('caps catch-up at 5 ticks and drops the rest', () => {
    const stepper = new FixedStepper();
    const result = stepper.advance(1);
    expect(result.steps).toBe(MAX_CATCH_UP_STEPS);
    expect(result.dropped).toBe(55);
    expect(result.alpha).toBeGreaterThanOrEqual(0);
    expect(result.alpha).toBeLessThan(1);
  });

  it('reports interpolation alpha between ticks', () => {
    const stepper = new FixedStepper();
    const result = stepper.advance(STEP_SECONDS * 1.5);
    expect(result.steps).toBe(1);
    expect(result.alpha).toBeCloseTo(0.5, 6);
  });

  it('runs nothing while paused and does not burst on resume', () => {
    const stepper = new FixedStepper();
    stepper.advance(STEP_SECONDS * 0.9);
    stepper.setPaused(true);
    expect(stepper.advance(5).steps).toBe(0);
    stepper.setPaused(false);
    expect(stepper.advance(STEP_SECONDS * 0.5).steps).toBe(0);
    expect(stepper.advance(STEP_SECONDS * 0.6).steps).toBe(1);
  });

  it('ignores zero, negative and non-finite frame times', () => {
    const stepper = new FixedStepper();
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(stepper.advance(dt).steps).toBe(0);
  });

  it('rejects invalid configuration', () => {
    expect(() => new FixedStepper(0)).toThrow(RangeError);
    expect(() => new FixedStepper(STEP_SECONDS, 0)).toThrow(RangeError);
  });
});

describe('tick timers', () => {
  it('converts seconds and ticks', () => {
    expect(secondsToTicks(1)).toBe(60);
    expect(secondsToTicks(0.25)).toBe(15);
    expect(secondsToTicks(-2)).toBe(0);
    expect(ticksToSeconds(90)).toBe(1.5);
  });

  it('expires on exactly the right tick', () => {
    const timer = new TickTimer();
    timer.start(3);
    expect([timer.tick(), timer.tick(), timer.tick(), timer.tick()]).toEqual([false, false, true, false]);
    expect(timer.active).toBe(false);
  });
});
