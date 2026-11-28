// The delivery run: drive a repair core through the district's checkpoints,
// in order, before the battery runs out, without wrecking the van.
import { secondsToTicks } from '../../../core/ticks';
import type { District } from '../../../content/district';
import { createHealth, isDown, takeDamage, tickHealth, type Health } from '../../../game/damage';
import { StaticWorld } from '../../../physics/collide';
import { createCar, impactDamage, NO_TUNE, stepCar, type CarInput, type CarState, type CarTune } from './car';

export const RUN = {
  limitSeconds: 150,
  checkpointRadius: 7.5,
  health: 100,
  /** Ticks of invulnerability after a crash, so scraping a wall is not instant death. */
  crashGrace: 20,
} as const;

export interface RunState {
  readonly car: CarState;
  readonly health: Health;
  readonly checkpoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  next: number;
  ticks: number;
  readonly limit: number;
  outcome: 'running' | 'delivered' | 'timeout' | 'wrecked';
}

export type RunEvent = 'checkpoint' | 'crash' | 'delivered' | 'timeout' | 'wrecked' | 'nitro';

export function createRun(district: District, tune: CarTune = NO_TUNE, timeScale = 1): { state: RunState; world: StaticWorld } {
  const route = district.driveRoute;
  const first = route[0];
  if (!first) throw new Error('route is empty');
  const start = district.depot;
  const heading = Math.atan2(first.x - start.x, first.y - start.y);
  return {
    world: new StaticWorld(district.solids),
    state: {
      car: createCar(start.x, start.y, heading, tune),
      health: createHealth(RUN.health),
      checkpoints: route,
      next: 0,
      ticks: 0,
      limit: secondsToTicks(RUN.limitSeconds * timeScale),
      outcome: 'running',
    },
  };
}

export function stepRun(state: RunState, world: StaticWorld, input: CarInput): RunEvent[] {
  if (state.outcome !== 'running') return [];
  const events: RunEvent[] = [];
  state.ticks++;
  tickHealth(state.health);
  const wasNitro = state.car.nitroActive;
  const { impact } = stepCar(state.car, input, world);
  if (state.car.nitroActive && !wasNitro) events.push('nitro');
  if (impact > 0) {
    const damage = impactDamage(impact, state.car.tune);
    if (damage > 0 && takeDamage(state.health, damage, RUN.crashGrace) > 0) events.push('crash');
  }

  const target = state.checkpoints[state.next];
  if (target && Math.hypot(state.car.x - target.x, state.car.y - target.y) <= RUN.checkpointRadius) {
    state.next++;
    if (state.next >= state.checkpoints.length) {
      state.outcome = 'delivered';
      events.push('delivered');
      return events;
    }
    events.push('checkpoint');
  }
  if (isDown(state.health)) {
    state.outcome = 'wrecked';
    events.push('wrecked');
  } else if (state.ticks >= state.limit) {
    state.outcome = 'timeout';
    events.push('timeout');
  }
  return events;
}
