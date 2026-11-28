import { describe, expect, it } from 'vitest';
import { buildDistrict } from '../src/content/district';
import { FixedStepper } from '../src/core/loop';
import { COMBAT, createCombat, IDLE_COMBAT, stepCombat, type CombatState } from '../src/modes/combat/sim/combat';
import { createDefense, index, LAYOUT, NO_DEFENSE_INPUT, poweredTurrets, RULES, stepDefense, type DefenseState } from '../src/modes/defense/sim/defense';
import { CAR, createCar, IDLE_CAR, impactDamage, stepCar, type CarInput } from '../src/modes/drive/sim/car';
import { createRun, stepRun, type RunState } from '../src/modes/drive/sim/run';
import { applySolution, createPipes, E, NO_PIPES_INPUT, rotateMask, stepPipes, tileMask, updateFlow, W } from '../src/modes/hack/sim/pipes';
import type { StaticWorld } from '../src/physics/collide';

const district = buildDistrict();

describe('pipes', () => {
  it('rotates side masks clockwise', () => {
    expect(rotateMask(1, 1)).toBe(2);
    expect(rotateMask(8, 1)).toBe(1);
    expect(rotateMask(1 | 4, 1)).toBe(2 | 8);
    expect(rotateMask(1, 4)).toBe(1);
  });

  it('1000 seeds: never solved at the start, always solvable', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const state = createPipes(seed);
      expect(state.solved, `seed ${seed} starts solved`).toBe(false);
      applySolution(state);
      expect(state.solved, `seed ${seed} unsolvable`).toBe(true);
    }
  });

  it('has a source on the left edge and a sink on the right edge of the solved path', () => {
    const state = createPipes(7);
    applySolution(state);
    expect(tileMask(state.tiles[state.sourceRow * state.width]!) & W).toBeTruthy();
    expect(tileMask(state.tiles[state.sinkRow * state.width + state.width - 1]!) & E).toBeTruthy();
  });

  it('is identical from the same seed', () => {
    expect(createPipes(99).tiles).toEqual(createPipes(99).tiles);
  });

  it('times out in ticks, and a click rotates the clicked tile', () => {
    const state = createPipes(3, { width: 5, height: 4, limitSeconds: 1, minPath: 6 });
    const before = state.tiles[0]!.rot;
    stepPipes(state, { ...NO_PIPES_INPUT, clickCell: { x: 0, y: 0, back: false } });
    expect(state.tiles[0]!.rot).toBe((before + 1) % 4);
    let events: string[] = [];
    for (let i = 0; i < 60 && !events.includes('timeout'); i++) events = stepPipes(state, NO_PIPES_INPUT);
    expect(events).toContain('timeout');
    expect(state.ticks).toBe(60);
  });

  it('reports solved when the last rotation completes the path', () => {
    const state = createPipes(11);
    applySolution(state);
    const tile = state.tiles[state.sourceRow * state.width]!;
    tile.rot = (tile.rot + 3) % 4;
    updateFlow(state);
    expect(state.solved).toBe(false);
    // Turn it back with the cursor's rotate input.
    state.cursor.moveTo(0, state.sourceRow);
    let events: string[] = [];
    for (let i = 0; i < 4 && !events.includes('solved'); i++) events = stepPipes(state, { ...NO_PIPES_INPUT, rotate: true });
    expect(events).toContain('solved');
  });
});

describe('defense', () => {
  function run(state: DefenseState, maxSeconds: number): void {
    for (let t = 0; t < maxSeconds * 60 && state.phase !== 'won' && state.phase !== 'lost'; t++) {
      stepDefense(state, t === 0 ? { ...NO_DEFENSE_INPUT, ready: true } : NO_DEFENSE_INPUT);
    }
  }

  it('starts with every turret dark', () => {
    expect(poweredTurrets(createDefense(1))).toBe(0);
  });

  it('powers a turret only through a chain of links', () => {
    const state = createDefense(1);
    for (const [x, y] of [
      [5, 6],
      [8, 5],
    ] as const) {
      stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: { x, y } });
    }
    // Generator (2,6) -> (5,6) -> (8,5) -> pad (11,3)? too far; then add one more.
    const before = poweredTurrets(state);
    stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: { x: 10, y: 5 } });
    expect(poweredTurrets(state)).toBeGreaterThan(before);
    // Removing the middle pylon cuts everything after it.
    stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: { x: 8, y: 5 } });
    expect(poweredTurrets(state)).toBe(0);
  });

  it('refuses pylons beyond the budget and on blocked cells', () => {
    const state = createDefense(1);
    const blocked = stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: LAYOUT.blocks[0] });
    expect(blocked).toContain('denied');
    const free = [];
    for (let x = 0; x < 18 && free.length < RULES.pylonBudget + 1; x++) if (state.cells[index(x, 0)] === 'floor') free.push(x);
    const results = free.map((x) => stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: { x, y: 0 } }));
    expect(results.at(-1)).toContain('denied');
    expect(state.pylons.length).toBe(RULES.pylonBudget);
  });

  it('is lost by doing nothing', () => {
    const state = createDefense(5);
    run(state, 400);
    expect(state.phase).toBe('lost');
  });

  it('is won by a sensible build', () => {
    const state = createDefense(5);
    for (const [x, y] of [
      [5, 6],
      [8, 5],
      [10, 5],
      [10, 7],
    ] as const) {
      stepDefense(state, { ...NO_DEFENSE_INPUT, clickCell: { x, y } });
    }
    expect(poweredTurrets(state)).toBe(3);
    run(state, 600);
    expect(state.phase).toBe('won');
    expect(state.core.hp).toBeGreaterThan(0);
  });

  it('replays identically from the same seed', () => {
    const a = createDefense(9);
    const b = createDefense(9);
    run(a, 120);
    run(b, 120);
    expect(a.enemies.map((e) => [e.x, e.y])).toEqual(b.enemies.map((e) => [e.x, e.y]));
    expect(a.core.hp).toBe(b.core.hp);
  });
});

/** Simple autopilot: steer toward the next checkpoint, ease off for sharp turns. */
function autopilot(state: RunState): CarInput {
  const target = state.checkpoints[state.next]!;
  const car = state.car;
  const want = Math.atan2(target.x - car.x, target.y - car.y);
  let diff = want - car.heading;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const sharp = Math.abs(diff) > 0.5;
  return {
    throttle: sharp && car.speed > 12 ? 0 : 1,
    brake: sharp && car.speed > 16 ? 1 : 0,
    steer: Math.max(-1, Math.min(1, diff * 2.5)),
    handbrake: false,
    nitro: !sharp && Math.hypot(target.x - car.x, target.y - car.y) > 60,
  };
}

describe('drive', () => {
  it('has a route an autopilot can deliver within the time limit', () => {
    const { state, world } = createRun(district);
    while (state.outcome === 'running') stepRun(state, world, autopilot(state));
    expect(state.outcome).toBe('delivered');
    expect(state.ticks).toBeLessThan(state.limit * 0.8);
  });

  it('handles the same at 30, 60 and 144 fps', () => {
    const at = (fps: number): RunState => {
      const { state, world } = createRun(district);
      const stepper = new FixedStepper();
      for (let f = 0; f < fps * 20; f++) {
        const { steps } = stepper.advance(1 / fps);
        for (let s = 0; s < steps; s++) stepRun(state, world, autopilot(state));
      }
      return state;
    };
    const base = at(60);
    expect(at(30)).toEqual(base);
    expect(at(144)).toEqual(base);
  });

  it('accelerates to top speed, and nitro goes above it then eases back', () => {
    const car = createCar(0, 0, 0);
    for (let t = 0; t < 600; t++) stepCar(car, { ...IDLE_CAR, throttle: 1 }, null);
    expect(car.speed).toBeCloseTo(CAR.maxSpeed, 0);
    for (let t = 0; t < 120; t++) stepCar(car, { ...IDLE_CAR, throttle: 1, nitro: true }, null);
    expect(car.speed).toBeGreaterThan(CAR.maxSpeed + 1);
    for (let t = 0; t < 600; t++) stepCar(car, { ...IDLE_CAR, throttle: 1 }, null);
    expect(car.speed).toBeLessThanOrEqual(CAR.maxSpeed + 1e-9);
  });

  it('stops when coasting, reverses when braking from rest, and steers the natural way in reverse', () => {
    const car = createCar(0, 0, 0);
    car.speed = 10;
    for (let t = 0; t < 900; t++) stepCar(car, IDLE_CAR, null);
    expect(car.speed).toBe(0);
    for (let t = 0; t < 120; t++) stepCar(car, { ...IDLE_CAR, brake: 1 }, null);
    expect(car.speed).toBeLessThan(0);
    const before = car.heading;
    for (let t = 0; t < 30; t++) stepCar(car, { ...IDLE_CAR, brake: 1, steer: 1 }, null);
    expect(car.heading).toBeLessThan(before);
  });

  it('drifts with the handbrake: travel lags the heading', () => {
    const car = createCar(0, 0, 0);
    car.speed = 25;
    car.vy = 25;
    for (let t = 0; t < 30; t++) stepCar(car, { ...IDLE_CAR, steer: 1, handbrake: true }, null);
    expect(car.drifting).toBe(true);
  });

  it('damages only real impacts', () => {
    expect(impactDamage(CAR.safeImpact)).toBe(0);
    expect(impactDamage(CAR.safeImpact + 10)).toBeGreaterThan(0);
  });

  it('runs out of time when idle', () => {
    const { state, world } = createRun(district);
    while (state.outcome === 'running') stepRun(state, world, IDLE_CAR);
    expect(state.outcome).toBe('timeout');
  });
});

/** Fighter bot: back away from the nearest drone and fire at it. */
function fighter(state: CombatState): typeof IDLE_COMBAT {
  let nearest = null;
  let best = Infinity;
  for (const d of state.drones) {
    if (d.poweringDown > 0) continue;
    const dist = Math.hypot(d.x - state.x, d.y - state.y);
    if (dist < best) {
      best = dist;
      nearest = d;
    }
  }
  if (!nearest) return IDLE_COMBAT;
  const ax = nearest.x - state.x;
  const ay = nearest.y - state.y;
  const back = best < 4 ? -1 : 0;
  return { moveX: (ax / best) * back, moveY: (ay / best) * back, aimX: ax, aimY: ay, fire: true, dash: false };
}

describe('combat', () => {
  function play(bot: (s: CombatState) => typeof IDLE_COMBAT, seconds: number): { state: CombatState; world: StaticWorld } {
    const run = createCombat(district);
    for (let t = 0; t < seconds * 60 && run.state.outcome === 'running'; t++) stepCombat(run.state, run.world, bot(run.state));
    return run;
  }

  it('spawns drones only on open ground inside the plaza', () => {
    const { state, world } = createCombat(district);
    expect(state.spawns.length).toBeGreaterThanOrEqual(4);
    for (const p of state.spawns) expect(world.blocked(p.x, p.y, COMBAT.enemyRadius)).toBe(false);
    expect(world.blocked(state.x, state.y, COMBAT.playerRadius)).toBe(false);
  });

  it('is cleared by a bot that aims and fires', () => {
    const { state } = play(fighter, 300);
    expect(state.outcome).toBe('cleared');
    expect(state.resets).toBe(COMBAT.waves.reduce((a, b) => a + b, 0));
  });

  it('is lost by standing still', () => {
    const { state } = play(() => IDLE_COMBAT, 300);
    expect(state.outcome).toBe('down');
  });

  it('cannot shoot through walls', () => {
    const { state, world } = createCombat(district);
    state.drones.push({ id: 99, x: state.x, y: state.y + 3, prevX: 0, prevY: 0, health: 1, meleeCooldown: 999, poweringDown: 0, lastSeen: null });
    // A wall between them.
    const walled = createCombat({ ...district, solids: [...district.solids, { minX: state.x - 2, maxX: state.x + 2, minY: state.y + 1, maxY: state.y + 1.5 }] });
    walled.state.drones.push({ ...state.drones[0]! });
    stepCombat(walled.state, walled.world, { ...IDLE_COMBAT, aimX: 0, aimY: 1, fire: true });
    expect(walled.state.resets).toBe(0);
    stepCombat(state, world, { ...IDLE_COMBAT, aimX: 0, aimY: 1, fire: true });
    expect(state.resets).toBe(1);
  });
});
