// The runner job: chase someone with a corrupted implant until they stop,
// then stay beside them to reset it. Nobody is hurt.
import { describe, expect, it } from 'vitest';
import { buildDistrict } from '../src/content/district';
import { createField, IDLE_FIELD, stepField, type FieldInput, type FieldState, type FieldWorld } from '../src/modes/combat/sim/field';
import { RUNNER } from '../src/modes/combat/sim/runner';
import { flowDirection, flowTo } from '../src/physics/nav';

const district = buildDistrict();

/** Chase bot: follow the nav field to the runner, dash when close, then stand beside them. */
function chaser(state: FieldState, world: FieldWorld, cache: Map<string, ReturnType<typeof flowTo>>): FieldInput {
  const r = state.runner!;
  const d = Math.hypot(r.x - state.x, r.y - state.y);
  if (d < 1.2) return IDLE_FIELD;
  const key = `${Math.round(r.x / 2)},${Math.round(r.y / 2)}`;
  let field = cache.get(key);
  if (!field) {
    field = flowTo(world.nav, r.x, r.y);
    cache.set(key, field);
  }
  const dir = d < 5 ? { x: (r.x - state.x) / d, y: (r.y - state.y) / d } : flowDirection(field, state.x, state.y);
  if (!dir) return IDLE_FIELD;
  return { ...IDLE_FIELD, moveX: dir.x, moveY: dir.y, dash: d > 4 && d < 10 && r.status === 'fleeing' };
}

function play(seed: number, bot: boolean): FieldState {
  const { state, world } = createField('call-runner', district, seed);
  const cache = new Map<string, ReturnType<typeof flowTo>>();
  while (state.outcome === 'running') {
    // The bot is not here to fight: keep it standing so the chase is what is tested.
    state.health.hp = state.health.max;
    stepField(state, world, bot ? chaser(state, world, cache) : IDLE_FIELD);
  }
  return state;
}

describe('runner', () => {
  it('starts away from Noga, fleeing with full breath', () => {
    const { state } = createField('call-runner', district, 3);
    const r = state.runner!;
    expect(r.status).toBe('fleeing');
    expect(Math.hypot(r.x - state.x, r.y - state.y)).toBeGreaterThanOrEqual(RUNNER.startGap - 0.01);
  });

  it('a bot that keeps close wears the runner out and resets the implant', { timeout: 60000 }, () => {
    for (const seed of [1, 7, 21]) {
      const s = play(seed, true);
      expect(s.outcome, `seed ${seed}`).toBe('done');
      expect(s.runner?.status).toBe('reset');
    }
  });

  it('standing still runs out the clock, and the runner keeps their breath', { timeout: 60000 }, () => {
    const s = play(5, false);
    expect(s.outcome).toBe('timeout');
    expect(s.runner?.status).toBe('fleeing');
  });

  it('replays the same chase from the same seed', { timeout: 60000 }, () => {
    const a = play(9, true);
    const b = play(9, true);
    expect(a.ticks).toBe(b.ticks);
    expect([a.runner?.x, a.runner?.y]).toEqual([b.runner?.x, b.runner?.y]);
  });

  it('the runner never ends up inside a building', { timeout: 60000 }, () => {
    const { state, world } = createField('call-runner', district, 4);
    for (let t = 0; t < 60 * 40; t++) {
      state.health.hp = state.health.max;
      stepField(state, world, IDLE_FIELD);
      expect(world.world.blocked(state.runner!.x, state.runner!.y, RUNNER.radius * 0.9)).toBe(false);
    }
  });
});
