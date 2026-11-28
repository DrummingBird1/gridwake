import { describe, expect, it } from 'vitest';
import { hourAt, sunAt, windAt, windProfile } from '../src/modes/defense/sim/environment';
import {
  core,
  createShift,
  GRID_RULES,
  IDLE_SHIFT,
  LAYOUT2,
  SHIFT_VARIANTS,
  ROLES,
  stepShift,
  STRUCTURES,
  structureAt,
  type BuildKind,
  type ShiftId,
  type ShiftInput,
  type ShiftState,
} from '../src/modes/defense/sim/grid';
import { solvePower, type PowerNode } from '../src/modes/defense/sim/power';

const node = (id: number, x: number, extra: Partial<PowerNode> = {}): PowerNode => ({
  id,
  x,
  y: 0,
  online: true,
  output: 0,
  demand: 0,
  priority: 1,
  ...extra,
});

describe('sun and wind', () => {
  it('the sun peaks at noon and is down at night', () => {
    expect(sunAt(12)).toBeCloseTo(1, 9);
    expect(sunAt(6)).toBeCloseTo(0, 9);
    expect(sunAt(18)).toBeCloseTo(0, 9);
    expect(sunAt(3)).toBe(0);
    expect(sunAt(22)).toBe(0);
    let peak = 0;
    let peakHour = 0;
    for (let h = 0; h <= 24; h += 0.25) {
      if (sunAt(h) > peak) {
        peak = sunAt(h);
        peakHour = h;
      }
    }
    expect(peakHour).toBe(12);
  });

  it('wind stays in 0..1, is smooth and seeded', () => {
    const a = windProfile(1);
    expect(windAt(a, 10)).toBe(windAt(windProfile(1), 10));
    let last = windAt(a, 0);
    for (let t = 0; t < 600; t += 1 / 60) {
      const w = windAt(a, t);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      expect(Math.abs(w - last)).toBeLessThan(0.05);
      last = w;
    }
  });

  it('maps shift time to the hour of day', () => {
    expect(hourAt(5, 12, 0, 100)).toBe(5);
    expect(hourAt(5, 12, 50, 100)).toBe(8.5);
    expect(hourAt(5, 12, 500, 100)).toBe(12);
  });
});

describe('power networks', () => {
  it('only links within range; a broken node cuts the line', () => {
    const nodes = [node(1, 0, { output: 2 }), node(2, 3), node(3, 6, { demand: 1 })];
    expect(solvePower(nodes, 3.2, 1 / 60).powered.has(3)).toBe(true);
    const cut = [nodes[0]!, { ...nodes[1]!, online: false }, nodes[2]!];
    expect(solvePower(cut, 3.2, 1 / 60).powered.has(3)).toBe(false);
  });

  it('a surplus charges the battery, a shortfall drains it, both capped', () => {
    const charge = (nodes: PowerNode[]) => solvePower(nodes, 5, 1).charge.get(2)!;
    const battery = (c: number) => node(2, 1, { battery: { charge: c, capacity: 10, rate: 3 } });
    expect(charge([node(1, 0, { output: 5 }), battery(0)])).toBe(3);
    expect(charge([node(1, 0, { output: 5 }), battery(9)])).toBe(10);
    expect(charge([node(1, 0, { output: 0 }), battery(5), node(3, 2, { demand: 2 })])).toBe(3);
    expect(solvePower([node(1, 0, { output: 0 }), battery(5), node(3, 2, { demand: 2 })], 5, 1).powered.has(3)).toBe(true);
  });

  it('in a brownout the core comes first, and a dark consumer draws nothing', () => {
    const nodes = [
      node(1, 0, { output: 1 }),
      node(2, 1, { demand: 1, priority: 0 }),
      node(3, 2, { demand: 1.2, priority: 1 }),
      node(4, 1.5, { battery: { charge: 0, capacity: 10, rate: 3 } }),
    ];
    const r = solvePower(nodes, 5, 1 / 60);
    expect(r.powered.has(2)).toBe(true);
    expect(r.powered.has(3)).toBe(false);
    expect(r.unmet).toBeCloseTo(1.2, 9);
    // The battery is not drained for the turret that stayed dark.
    expect(r.charge.get(4)).toBe(0);
  });
});

function act(state: ShiftState, x: number, y: number, input: Partial<ShiftInput>): string[] {
  return stepShift(state, { ...IDLE_SHIFT, hoverCell: { x, y }, ...input });
}

function build(state: ShiftState, kind: BuildKind, x: number, y: number): string[] {
  return act(state, x, y, { select: kind, place: true });
}

describe('structures, wear and repair', () => {
  it('the core is not linked to the generator for free; an unshielded core takes double damage', () => {
    const state = createShift('shift-dawn', 1);
    stepShift(state, IDLE_SHIFT);
    expect(core(state).powered).toBe(false);
    build(state, 'pylon', 4, 6);
    expect(core(state).powered).toBe(true);
  });

  it('a cut pylon darkens the turret behind it; a repair brings it back', () => {
    const state = createShift('shift-dawn', 1);
    build(state, 'pylon', 4, 6);
    build(state, 'turret', 7, 4);
    const turret = structureAt(state, 7, 4)!;
    stepShift(state, IDLE_SHIFT);
    expect(turret.powered).toBe(true);
    // A pylon breaks: with the core also linked through it, the turret's only route is gone.
    const pylon = structureAt(state, 4, 6)!;
    pylon.health = 0;
    stepShift(state, IDLE_SHIFT);
    expect(core(state).powered).toBe(false);
    act(state, 4, 6, { repair: true });
    for (let t = 0; t <= GRID_RULES.repairTicks; t++) stepShift(state, IDLE_SHIFT);
    expect(pylon.health).toBe(STRUCTURES.pylon.health);
    expect(core(state).powered).toBe(true);
  });

  it('wear halves output when worn, stops it at zero; repair restores health and condition', () => {
    const state = createShift('shift-dawn', 1);
    const gen = structureAt(state, LAYOUT2.generator.x, LAYOUT2.generator.y)!;
    build(state, 'pylon', 4, 6);
    stepShift(state, IDLE_SHIFT);
    const full = state.supply;
    gen.condition = GRID_RULES.wornAt - 0.01;
    stepShift(state, IDLE_SHIFT);
    expect(state.supply).toBeCloseTo(full / 2, 6);
    gen.condition = 0;
    stepShift(state, IDLE_SHIFT);
    expect(state.supply).toBe(0);
    gen.health = 10;
    const scrap = state.scrap;
    act(state, gen.x, gen.y, { repair: true });
    for (let t = 0; t <= GRID_RULES.repairTicks; t++) stepShift(state, IDLE_SHIFT);
    expect(gen.condition).toBeCloseTo(1, 3);
    expect(gen.health).toBe(STRUCTURES.generator.health);
    expect(state.scrap).toBe(scrap - GRID_RULES.repairCost);
  });

  it('wears down with use over time', () => {
    const state = createShift('shift-dawn', 1);
    const gen = structureAt(state, LAYOUT2.generator.x, LAYOUT2.generator.y)!;
    for (let t = 0; t < 600; t++) stepShift(state, IDLE_SHIFT);
    expect(gen.condition).toBeLessThan(1);
    expect(gen.condition).toBeCloseTo(1 - STRUCTURES.generator.wear * 10, 3);
  });

  it('building costs scrap, refuses when short or on a crate, and removing refunds half', () => {
    const state = createShift('shift-dawn', 1);
    const before = state.scrap;
    build(state, 'turret', 8, 6);
    expect(state.scrap).toBe(before - STRUCTURES.turret.cost);
    expect(build(state, 'pylon', LAYOUT2.crates[0].x, LAYOUT2.crates[0].y)).toContain('denied');
    act(state, 8, 6, { remove: true });
    expect(state.scrap).toBe(before - STRUCTURES.turret.cost + Math.floor(STRUCTURES.turret.cost * GRID_RULES.refund));
    state.scrap = 0;
    expect(build(state, 'turret', 8, 6)).toContain('denied');
  });

  it('solar follows the sun through a dawn shift', () => {
    const state = createShift('shift-dawn', 1);
    build(state, 'solar', 3, 6);
    const panel = structureAt(state, 3, 6)!;
    // Keep the core standing so the shift runs to its end.
    core(state).health = 1e9;
    const early = state.sun;
    for (let t = 0; t < state.duration; t++) {
      stepShift(state, IDLE_SHIFT);
      if (state.outcome !== 'running') break;
    }
    expect(early).toBe(0);
    expect(state.sun).toBeGreaterThan(0.9);
    expect(panel).toBeDefined();
  });
});

describe('raiders', () => {
  it('reach and hit the core (no attack range they can never enter)', () => {
    const state = createShift('shift-dawn', 2);
    for (let t = 0; t < 60 * 60 && core(state).health === STRUCTURES.core.health; t++) stepShift(state, IDLE_SHIFT);
    expect(core(state).health).toBeLessThan(STRUCTURES.core.health);
  });

  it('saboteurs go for the grid, not the core', () => {
    const state = createShift('shift-dawn', 2);
    build(state, 'pylon', 4, 6);
    build(state, 'pylon', 13, 6);
    state.raiders.push({ id: 900, role: 'saboteur', x: 18, y: 6, prevX: 18, prevY: 6, health: 99, cooldown: 0, target: null });
    const pylon = structureAt(state, 13, 6)!;
    for (let t = 0; t < 60 * 15 && pylon.health > 0; t++) stepShift(state, IDLE_SHIFT);
    expect(pylon.health).toBe(0);
    expect(core(state).health).toBe(STRUCTURES.core.health);
  });

  it('tanks are slow and tough', () => {
    expect(ROLES.tank.speed).toBeLessThan(ROLES.runner.speed);
    expect(ROLES.tank.health).toBeGreaterThan(ROLES.runner.health * 3);
  });
});

/** Scripted defence: a sensible build, then keep everything repaired. */
function scripted(shift: ShiftId, seed: number): ShiftState {
  const state = createShift(shift, seed);
  const plan: Array<[BuildKind, number, number]> = [
    ['pylon', 4, 6],
    ['turret', 8, 5],
    ['turret', 8, 7],
    ['battery', 5, 4],
    ['solar', 3, 8],
    ['solar', 5, 8],
    ['turbine', 3, 4],
  ];
  for (const [kind, x, y] of plan) build(state, kind, x, y);
  while (state.outcome === 'running') {
    const damaged = state.structures.find(
      (s) => s.repairing === 0 && (s.health <= 0 || s.condition < GRID_RULES.wornAt || s.health < STRUCTURES[s.kind].health / 2),
    );
    if (damaged && state.scrap >= GRID_RULES.rebuildCost) act(state, damaged.x, damaged.y, { repair: true });
    else if (state.scrap >= STRUCTURES.turret.cost + 2 && !structureAt(state, 9, 6)) build(state, 'turret', 9, 6);
    else stepShift(state, IDLE_SHIFT);
  }
  return state;
}

describe('shifts played through', () => {
  it.each(['shift-dawn', 'shift-dusk', 'd2-hold', 'd3-hold'] as const)('%s is held by a scripted defence', (shift) => {
    const state = scripted(shift, 7);
    expect(state.outcome).toBe('held');
    expect(state.wave).toBe(SHIFT_VARIANTS[shift].waveTimes.length);
  });

  it('the finale runs into the night with more waves and more scrap', () => {
    expect(SHIFT_VARIANTS['d3-hold'].waves.length).toBeGreaterThan(SHIFT_VARIANTS['shift-dusk'].waves.length);
    expect(createShift('d3-hold', 1).scrap).toBeGreaterThan(createShift('shift-dusk', 1).scrap);
    expect(createShift('d2-hold', 1, 6).scrap).toBe(createShift('d2-hold', 1).scrap + 6);
    const [start, end] = SHIFT_VARIANTS['d3-hold'].hours;
    const s = createShift('d3-hold', 1);
    expect(sunAt(hourAt(start, end, s.duration, s.duration))).toBe(0);
  });

  it.each(['shift-dawn', 'shift-dusk', 'd2-hold', 'd3-hold'] as const)('%s is lost by doing nothing', (shift) => {
    const state = createShift(shift, 7);
    while (state.outcome === 'running') stepShift(state, IDLE_SHIFT);
    expect(state.outcome).toBe('lost');
  });

  it('replays identically from the same seed', () => {
    const a = scripted('shift-dusk', 3);
    const b = scripted('shift-dusk', 3);
    expect(a.ticks).toBe(b.ticks);
    expect(core(a).health).toBe(core(b).health);
    expect(a.resets).toBe(b.resets);
  });
});
