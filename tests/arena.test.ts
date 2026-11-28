import { describe, expect, it } from 'vitest';
import { FixedStepper } from '../src/core/loop';
import { applyArenaClear, recordArenaVisit } from '../src/game/progress';
import {
  ARENA,
  createArena,
  IDLE_INPUT,
  isCleared,
  litCount,
  stepArena,
  type ArenaInput,
  type ArenaState,
} from '../src/modes/arena/sim/arena-sim';
import { defaultSave } from '../src/save/schema';

/** Scripted input by tick: a fixed path that touches the simulation's features. */
function scripted(tick: number): ArenaInput {
  const angle = tick * 0.02;
  return {
    moveX: Math.cos(angle),
    moveY: Math.sin(angle * 0.7),
    pulse: tick % 45 === 0,
    dash: tick % 120 === 60,
  };
}

function runAtFps(fps: number, seconds: number): ArenaState {
  const state = createArena();
  const stepper = new FixedStepper();
  const frames = Math.round(fps * seconds);
  for (let f = 0; f < frames; f++) {
    const { steps } = stepper.advance(1 / fps);
    for (let s = 0; s < steps; s++) stepArena(state, scripted(state.tick));
  }
  return state;
}

/** Walk to a beacon and pulse next to it. */
function lightBeacon(state: ArenaState, index: number): void {
  const beacon = state.beacons[index];
  if (!beacon) throw new Error('no beacon');
  for (let i = 0; i < 600; i++) {
    const dx = beacon.x - state.x;
    const dy = beacon.y - state.y;
    const d = Math.hypot(dx, dy);
    if (d < ARENA.pulseRadius - 0.5) break;
    stepArena(state, { moveX: dx / d, moveY: dy / d, pulse: false, dash: false });
  }
  for (let i = 0; i < ARENA.pulseCooldownTicks + 1; i++) stepArena(state, IDLE_INPUT);
  stepArena(state, { ...IDLE_INPUT, pulse: true });
}

describe('arena simulation', () => {
  it('is deterministic for the same inputs', () => {
    const a = createArena();
    const b = createArena();
    for (let t = 0; t < 900; t++) {
      stepArena(a, scripted(t));
      stepArena(b, scripted(t));
    }
    expect(a).toEqual(b);
  });

  it('gives the same result at 30, 60 and 144 fps', () => {
    const at60 = runAtFps(60, 8);
    expect(runAtFps(30, 8)).toEqual(at60);
    expect(runAtFps(144, 8)).toEqual(at60);
  });

  it('keeps the player inside the arena and out of the beacons', () => {
    const state = createArena();
    for (let t = 0; t < 2000; t++) {
      stepArena(state, scripted(t));
      expect(Math.hypot(state.x, state.y)).toBeLessThanOrEqual(ARENA.radius - ARENA.playerRadius + 1e-9);
      for (const beacon of state.beacons) {
        expect(Math.hypot(state.x - beacon.x, state.y - beacon.y)).toBeGreaterThanOrEqual(
          ARENA.beaconRadius + ARENA.playerRadius - 1e-9,
        );
      }
    }
  });

  it('does not spawn inside a beacon or outside the arena', () => {
    const state = createArena();
    expect(Math.hypot(state.x, state.y)).toBeLessThan(ARENA.radius);
    for (const beacon of state.beacons) {
      expect(Math.hypot(state.x - beacon.x, state.y - beacon.y)).toBeGreaterThan(ARENA.pulseRadius);
    }
  });

  it('respects the pulse cooldown in ticks', () => {
    const state = createArena();
    let pulses = 0;
    for (let t = 0; t < 60; t++) if (stepArena(state, { ...IDLE_INPUT, pulse: true }).includes('pulse')) pulses++;
    expect(pulses).toBe(Math.ceil(60 / (ARENA.pulseCooldownTicks + 1)));
  });

  it('lights only beacons in range and clears exactly once', () => {
    const state = createArena();
    stepArena(state, { ...IDLE_INPUT, pulse: true });
    expect(litCount(state)).toBe(0);
    for (let i = 0; i < state.beacons.length - 1; i++) lightBeacon(state, i);
    expect(litCount(state)).toBe(state.beacons.length - 1);
    expect(isCleared(state)).toBe(false);
    const last = state.beacons.length - 1;
    const beacon = state.beacons[last];
    if (!beacon) throw new Error('no beacon');
    let events: string[] = [];
    for (let i = 0; i < 800 && !isCleared(state); i++) {
      const dx = beacon.x - state.x;
      const dy = beacon.y - state.y;
      const d = Math.hypot(dx, dy);
      const near = d < ARENA.pulseRadius - 0.5;
      events = stepArena(state, { moveX: near ? 0 : dx / d, moveY: near ? 0 : dy / d, pulse: near, dash: false });
    }
    expect(events).toContain('cleared');
    for (let i = 0; i < 100; i++) expect(stepArena(state, { ...IDLE_INPUT, pulse: true })).not.toContain('cleared');
  });

  it('dashes in the facing direction', () => {
    const state = createArena();
    stepArena(state, { ...IDLE_INPUT, moveX: 1 });
    const events = stepArena(state, { ...IDLE_INPUT, moveX: 1, dash: true });
    expect(events).toContain('dash');
    expect(state.vx).toBe(ARENA.dashSpeed);
    expect(stepArena(state, { ...IDLE_INPUT, dash: true })).not.toContain('dash');
  });

  it('ignores non-finite input', () => {
    const state = createArena();
    stepArena(state, { moveX: Number.NaN, moveY: Number.POSITIVE_INFINITY, pulse: false, dash: false });
    expect(Number.isFinite(state.x) && Number.isFinite(state.y)).toBe(true);
  });
});

describe('progress rules', () => {
  it('counts visits and keeps the best clear time', () => {
    let save = recordArenaVisit(defaultSave());
    expect(save.stats.arenaVisits).toBe(1);
    const first = applyArenaClear(save, 900);
    expect(first.record).toBe(true);
    save = first.save;
    const slower = applyArenaClear(save, 1200);
    expect(slower.record).toBe(false);
    expect(slower.save.stats.arenaBestTicks).toBe(900);
    expect(slower.save.stats.arenaClears).toBe(2);
    expect(applyArenaClear(save, 600).record).toBe(true);
  });
});
