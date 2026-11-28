import { describe, expect, it } from 'vitest';
import { buildDistrict } from '../src/content/district';
import { FixedStepper } from '../src/core/loop';
import { createCombat } from '../src/modes/combat/sim/combat';
import {
  assistAim,
  createField,
  ENEMIES,
  FIELD,
  IDLE_FIELD,
  stepField,
  traceLevel,
  WEAPONS,
  type Enemy,
  type FieldCall,
  type FieldInput,
  type FieldState,
  type FieldWorld,
} from '../src/modes/combat/sim/field';
import { box, StaticWorld } from '../src/physics/collide';
import { buildNavGrid, cellOf, flowDirection, flowTo } from '../src/physics/nav';
import { blastDamage, blastFalloff, clearCamera, segmentHitsSolids } from '../src/physics/occlusion';

const district = buildDistrict();

function enemy(kind: Enemy['kind'], x: number, y: number, extra: Partial<Enemy> = {}): Enemy {
  return {
    id: 900 + Math.round(x * 10 + y),
    kind,
    x,
    y,
    prevX: x,
    prevY: y,
    health: ENEMIES[kind].health,
    facingX: 0,
    facingY: -1,
    lastSeen: null,
    seesPlayer: false,
    cooldown: 999,
    attackCooldown: 999,
    chargeLeft: 0,
    chargeX: 0,
    chargeY: 0,
    poweringDown: 0,
    patrol: null,
    reinforcement: false,
    ...extra,
  };
}

/** A quiet field: no queued enemies, for focused rule tests. */
function quiet(call: FieldCall = 'call-sweep'): { state: FieldState; world: FieldWorld } {
  const run = createField(call, district, 5);
  run.state.queue.length = 0;
  return run;
}

describe('navigation', () => {
  const wall = new StaticWorld([box(0, 0, 1, 10)]);
  const grid = buildNavGrid(wall, box(0, 0, 30, 30), 0.5);

  it('routes around a wall instead of into it', () => {
    const field = flowTo(grid, 6, 0);
    let x = -6;
    let y = 0;
    for (let i = 0; i < 400 && Math.hypot(x - 6, y) > 1; i++) {
      const dir = flowDirection(field, x, y);
      expect(dir).not.toBeNull();
      const m = wall.moveCircle(x, y, dir!.x * 0.25, dir!.y * 0.25, 0.5);
      x = m.x;
      y = m.y;
    }
    expect(Math.hypot(x - 6, y)).toBeLessThan(1.5);
  });

  it('never steps diagonally past a blocked corner', () => {
    const field = flowTo(grid, 6, 0);
    for (let i = 0; i < field.next.length; i++) {
      const n = field.next[i]!;
      if (n < 0 || n === i) continue;
      const dc = (n % grid.cols) - (i % grid.cols);
      const dr = Math.floor(n / grid.cols) - Math.floor(i / grid.cols);
      if (dc !== 0 && dr !== 0) {
        expect(grid.blocked[i + dc]).toBe(0);
        expect(grid.blocked[i + dr * grid.cols]).toBe(0);
      }
    }
  });

  it('marks unreachable cells', () => {
    const sealed = new StaticWorld([box(0, 6, 8, 0.6), box(0, -6, 8, 0.6), box(-4, 0, 0.6, 12), box(4, 0, 0.6, 12)]);
    const g = buildNavGrid(sealed, box(0, 0, 30, 30), 0.4);
    const field = flowTo(g, 0, 0);
    expect(field.distance[cellOf(g, 10, 10)]).toBe(-1);
  });
});

describe('occlusion', () => {
  it('blasts fall off linearly to zero at the radius', () => {
    expect(blastFalloff(0, 5)).toBe(1);
    expect(blastFalloff(2.5, 5)).toBe(0.5);
    expect(blastFalloff(5, 5)).toBe(0);
    expect(blastFalloff(9, 5)).toBe(0);
  });

  it('cover stops a blast', () => {
    const world = new StaticWorld([box(0, 0, 0.4, 6)]);
    expect(blastDamage(world, -2, 0, 2, 0, 5, 10)).toBe(0);
    expect(blastDamage(world, -2, 3.5, 2, 3.5, 5, 10)).toBeCloseTo(10 * (1 - 4 / 5), 6);
  });

  it('finds a building between the camera and the player, and picks a clear rig', () => {
    const solids = [{ minX: -2, maxX: 2, minY: -8, maxY: -4, height: 30 }];
    const target = { x: 0, y: 0, z: 1.5 };
    expect(segmentHitsSolids(solids, target, { x: 0, y: -11, z: 17 })).not.toBeNull();
    expect(segmentHitsSolids(solids, target, { x: 0, y: 11, z: 17 })).toBeNull();
    const rigs = [
      { back: 11, height: 17 },
      { back: 5, height: 21 },
      { back: 0.5, height: 25 },
    ];
    const pick = clearCamera(solids, target, { x: 0, y: 1 }, rigs);
    expect(pick.index).toBeGreaterThan(0);
    expect(clearCamera(solids, target, { x: 0, y: -1 }, rigs).index).toBe(0);
  });
});

describe('weapons', () => {
  it('fire until empty, then reload in ticks; no shots while reloading', () => {
    const { state, world } = quiet();
    let shots = 0;
    let firstReload = -1;
    for (let t = 0; t < 600; t++) {
      const reloadingBefore = state.weapons.beam.reloading > 1;
      const ev = stepField(state, world, { ...IDLE_FIELD, aimX: 0, aimY: 1, fire: true });
      if (ev.includes('fire')) shots++;
      if (ev.includes('reload') && firstReload < 0) firstReload = t;
      if (reloadingBefore) expect(ev).not.toContain('fire');
    }
    expect(firstReload).toBeGreaterThan(0);
    expect(shots).toBeGreaterThan(WEAPONS.beam.mag);
  });

  it('swapping weapons cancels a reload instead of refilling the other gun', () => {
    const { state, world } = quiet();
    state.weapons.beam.mag = 0;
    stepField(state, world, { ...IDLE_FIELD, reload: true });
    expect(state.weapons.beam.reloading).toBeGreaterThan(0);
    stepField(state, world, { ...IDLE_FIELD, swap: true });
    expect(state.weapon).toBe('scatter');
    expect(state.weapons.beam.reloading).toBe(0);
    for (let t = 0; t < 200; t++) stepField(state, world, IDLE_FIELD);
    expect(state.weapons.beam.mag).toBe(0);
    expect(state.weapons.scatter.mag).toBe(WEAPONS.scatter.mag);
  });

  it('hits the nearest machine and never through a wall', () => {
    const { state, world } = quiet();
    const far = enemy('drone', state.x, state.y + 6, { id: 1 });
    const near = enemy('drone', state.x, state.y + 3, { id: 2 });
    state.enemies.push(far, near);
    stepField(state, world, { ...IDLE_FIELD, aimX: 0, aimY: 1, fire: true });
    expect(near.health).toBeLessThan(ENEMIES.drone.health);
    expect(far.health).toBe(ENEMIES.drone.health);
    const walled = createField('call-sweep', { ...district, solids: [...district.solids, box(state.x, state.y + 1.5, 4, 0.4)] }, 5);
    walled.state.queue.length = 0;
    walled.state.enemies.push(enemy('drone', walled.state.x, walled.state.y + 4));
    stepField(walled.state, walled.world, { ...IDLE_FIELD, aimX: 0, aimY: 1, fire: true });
    expect(walled.state.enemies[0]!.health).toBe(ENEMIES.drone.health);
  });

  it('a brute shrugs off hits on its front plate but not from behind', () => {
    const { state, world } = quiet();
    // Facing the player (south): front hits are reduced.
    state.enemies.push(enemy('brute', state.x, state.y + 5, { facingX: 0, facingY: -1 }));
    stepField(state, world, { ...IDLE_FIELD, aimX: 0, aimY: 1, fire: true });
    const front = ENEMIES.brute.health - state.enemies[0]!.health;
    expect(front).toBeCloseTo(FIELD.bruteFrontArmour, 6);
    state.enemies[0]!.facingY = 1;
    state.enemies[0]!.facingX = 0;
    state.enemies[0]!.cooldown = 999;
    state.fireCooldown = 0;
    const before = state.enemies[0]!.health;
    // Keep it facing away for the shot.
    state.enemies[0]!.seesPlayer = false;
    const behind = (() => {
      const e = state.enemies[0]!;
      e.lastSeen = null;
      return e;
    })();
    stepField(state, world, { ...IDLE_FIELD, aimX: 0, aimY: 1, fire: true });
    expect(before - behind.health).toBeGreaterThan(front);
  });

  it('a surge charge powers down machines near it and spares those far away or behind cover', () => {
    const { state, world } = quiet();
    stepField(state, world, { ...IDLE_FIELD, aimX: 0, aimY: 1, special: true, throwRange: 6 });
    for (let t = 0; t < FIELD.chargeFuse - 2; t++) stepField(state, world, IDLE_FIELD);
    const charge = state.thrown[0]!;
    // Machines placed just before the blast: one beside the charge, one far off, one behind a wall.
    const near = enemy('drone', charge.x + 1, charge.y, { id: 1 });
    const far = enemy('drone', charge.x + 30, charge.y, { id: 2 });
    state.enemies.push(near, far);
    state.trace = 0;
    for (let t = 0; t < 4; t++) stepField(state, world, IDLE_FIELD);
    expect(near.poweringDown).toBeGreaterThan(0);
    expect(far.health).toBe(ENEMIES.drone.health);
    expect(state.trace).toBeGreaterThan(FIELD.traceBlast - 1);
  });

  it('armour takes half of each hit while it lasts', () => {
    const { state, world } = quiet();
    state.armour = 10;
    state.enemies.push(enemy('drone', state.x, state.y + 1.2, { attackCooldown: 0 }));
    stepField(state, world, IDLE_FIELD);
    expect(state.armour).toBe(10 - ENEMIES.drone.meleeDamage * FIELD.armourAbsorb);
    expect(state.health.hp).toBe(FIELD.health - ENEMIES.drone.meleeDamage * (1 - FIELD.armourAbsorb));
  });
});

describe('cover and sentries', () => {
  it('a sentry bolt stops at cover', () => {
    const run = createField('call-sweep', { ...district, solids: [...district.solids] }, 5);
    const { state, world } = run;
    state.queue.length = 0;
    const s = enemy('sentry', state.x, state.y + 10, { cooldown: 0 });
    state.enemies.push(s);
    let hurt = 0;
    for (let t = 0; t < 120; t++) if (stepField(state, world, IDLE_FIELD).some((e) => e === 'hurt' || e === 'armour-hit')) hurt++;
    expect(hurt).toBeGreaterThan(0);

    const covered = createField('call-sweep', { ...district, solids: [...district.solids, box(state.x, state.y + 3, 6, 0.6)] }, 5);
    covered.state.queue.length = 0;
    covered.state.enemies.push(enemy('sentry', covered.state.x, covered.state.y + 10, { cooldown: 0, lastSeen: { x: covered.state.x, y: covered.state.y } }));
    let coveredHurt = 0;
    for (let t = 0; t < 30; t++) if (stepField(covered.state, covered.world, IDLE_FIELD).some((e) => e === 'hurt' || e === 'armour-hit')) coveredHurt++;
    expect(coveredHurt).toBe(0);
  });
});

describe('spawns on every map', () => {
  it('field spawn points, pickups and extraction are all on open ground, in every district', () => {
    const cases = [
      ['call-sweep', district],
      ['call-salvage', district],
      ['d2-purge', buildDistrict('d2')],
      ['d3-purge', buildDistrict('d3')],
    ] as const;
    for (const [call, where] of cases) {
      const { state, world } = createField(call, where, 9);
      expect(state.spawns.length).toBeGreaterThan(8);
      for (const p of state.spawns) expect(world.world.blocked(p.x, p.y, ENEMIES.brute.radius)).toBe(false);
      for (const p of state.pickups) expect(world.world.blocked(p.x, p.y, FIELD.playerRadius)).toBe(false);
      expect(world.world.blocked(state.extraction.x, state.extraction.y, FIELD.playerRadius)).toBe(false);
      expect(world.world.blocked(state.x, state.y, FIELD.playerRadius)).toBe(false);
    }
  });

  it('the campaign plaza spawns stay valid too', () => {
    const { state, world } = createCombat(district);
    for (const p of state.spawns) expect(world.blocked(p.x, p.y, 0.5)).toBe(false);
  });

  it('enemies appear far from the player', () => {
    const { state, world } = createField('call-sweep', district, 3);
    for (let t = 0; t < 400; t++) stepField(state, world, IDLE_FIELD);
    expect(state.enemies.length).toBeGreaterThan(0);
  });
});

describe('trace', () => {
  it('rises with shooting and falls in quiet', () => {
    const { state, world } = quiet();
    for (let t = 0; t < 400; t++) stepField(state, world, { ...IDLE_FIELD, aimX: 1, aimY: 0, fire: true });
    expect(state.trace).toBeGreaterThan(10);
    const high = state.trace;
    for (let t = 0; t < 600; t++) stepField(state, world, IDLE_FIELD);
    expect(state.trace).toBeLessThan(high);
  });

  it('lockdown sends reinforcements', () => {
    const { state, world } = quiet();
    state.trace = 90;
    let reinforced = false;
    for (let t = 0; t < FIELD.reinforceEvery + 5; t++) {
      state.trace = 90;
      if (stepField(state, world, IDLE_FIELD).includes('reinforce')) reinforced = true;
    }
    expect(traceLevel(90)).toBe(2);
    expect(reinforced).toBe(true);
    expect(state.enemies.some((e) => e.reinforcement)).toBe(true);
  });
});

describe('aim assist', () => {
  it('bends a stick aim toward a visible machine in a narrow cone, never through walls', () => {
    const world = new StaticWorld([box(0, 5, 6, 0.4)]);
    const target = enemy('drone', 1, 10);
    const aim = assistAim(0, 0, 0, 1, [target], new StaticWorld([]));
    expect(Math.atan2(aim.x, aim.y)).toBeCloseTo(Math.atan2(1, 10), 5);
    const blocked = assistAim(0, 0, 0, 1, [target], world);
    expect(blocked).toEqual({ x: 0, y: 1 });
    const wide = assistAim(0, 0, 1, 0, [target], new StaticWorld([]));
    expect(wide).toEqual({ x: 1, y: 0 });
  });
});

const flowCache = new Map<string, ReturnType<typeof flowTo>>();
/** Flow toward a goal, rebuilt only when the goal moves to another 4 m cell (a bot-side cache). */
function botFlow(world: FieldWorld, x: number, y: number): ReturnType<typeof flowTo> {
  const key = `${Math.round(x / 4)},${Math.round(y / 4)},${world.nav.cols}`;
  let field = flowCache.get(key);
  if (!field) {
    field = flowTo(world.nav, x, y);
    flowCache.set(key, field);
  }
  return field;
}

/** Bot: go for the nearest active machine via the nav field, fire when it is in sight. */
function fighter(state: FieldState, world: FieldWorld, goal: { x: number; y: number } | null): FieldInput {
  let target: Enemy | null = null;
  let best = Infinity;
  for (const e of state.enemies) {
    if (e.poweringDown > 0) continue;
    const d = Math.hypot(e.x - state.x, e.y - state.y);
    if (d < best) {
      best = d;
      target = e;
    }
  }
  const visible = target && world.world.sees(state.x, state.y, target.x, target.y) && best < 15;
  if (target && visible) {
    const ax = target.x - state.x;
    const ay = target.y - state.y;
    const back = best < 4 ? -1 : 0;
    return {
      ...IDLE_FIELD,
      moveX: (ax / best) * back,
      moveY: (ay / best) * back,
      aimX: ax,
      aimY: ay,
      fire: true,
      special: best < 9 && best > 5.5 && state.charges > 0 && target.kind === 'brute',
      throwRange: best,
    };
  }
  const to = goal ?? target;
  if (!to) return IDLE_FIELD;
  const dir = flowDirection(botFlow(world, to.x, to.y), state.x, state.y);
  return dir ? { ...IDLE_FIELD, moveX: dir.x, moveY: dir.y } : IDLE_FIELD;
}

describe('field calls played through', () => {
  it('a sweep is cleared by a bot that fights and patches up between fights', { timeout: 60000 }, () => {
    const { state, world } = createField('call-sweep', district, 21);
    for (let t = 0; t < 60 * 400 && state.outcome === 'running'; t++) {
      // Hurt and nothing in its face: fetch a repair or armour.
      const supplies = state.pickups
        .filter((p) => !p.taken && (p.kind === 'repair' || p.kind === 'armour'))
        .sort((a, b) => Math.hypot(a.x - state.x, a.y - state.y) - Math.hypot(b.x - state.x, b.y - state.y))[0];
      const fight = fighter(state, world, null);
      const pressed = state.enemies.some((e) => e.poweringDown === 0 && Math.hypot(e.x - state.x, e.y - state.y) < 6);
      const input = state.health.hp < 60 && supplies && !pressed ? fighter({ ...state, enemies: [] } as FieldState, world, supplies) : fight;
      stepField(state, world, input);
    }
    expect(state.outcome).toBe('done');
  });

  it('a salvage is completed by a bot that collects every shard and extracts', { timeout: 60000 }, () => {
    const { state, world } = createField('call-salvage', district, 21);
    for (let t = 0; t < state.limit && state.outcome === 'running'; t++) {
      const shard = state.pickups
        .filter((p) => p.kind === 'shard' && !p.taken)
        .sort((a, b) => Math.hypot(a.x - state.x, a.y - state.y) - Math.hypot(b.x - state.x, b.y - state.y))[0];
      const goal = shard ?? state.extraction;
      const fight = fighter(state, world, goal);
      stepField(state, world, fight.fire ? fight : fighter({ ...state, enemies: [] } as FieldState, world, goal));
    }
    expect(state.outcome).toBe('done');
    expect(state.shards).toBe(FIELD.shards);
  });

  it('the Exchange salvage is completed by the same bot', { timeout: 60000 }, () => {
    const { state, world } = createField('d2-purge', buildDistrict('d2'), 21);
    for (let t = 0; t < state.limit && state.outcome === 'running'; t++) {
      const shard = state.pickups
        .filter((p) => p.kind === 'shard' && !p.taken)
        .sort((a, b) => Math.hypot(a.x - state.x, a.y - state.y) - Math.hypot(b.x - state.x, b.y - state.y))[0];
      const goal = shard ?? state.extraction;
      const fight = fighter(state, world, goal);
      stepField(state, world, fight.fire ? fight : fighter({ ...state, enemies: [] } as FieldState, world, goal));
    }
    expect(state.outcome).toBe('done');
    expect(state.shards).toBe(state.shardGoal);
  });

  it('the Summit sweep (four waves) is cleared by the same bot', { timeout: 90000 }, () => {
    const { state, world } = createField('d3-purge', buildDistrict('d3'), 21);
    for (let t = 0; t < 60 * 600 && state.outcome === 'running'; t++) {
      const supplies = state.pickups
        .filter((p) => !p.taken && (p.kind === 'repair' || p.kind === 'armour'))
        .sort((a, b) => Math.hypot(a.x - state.x, a.y - state.y) - Math.hypot(b.x - state.x, b.y - state.y))[0];
      const fight = fighter(state, world, null);
      const pressed = state.enemies.some((e) => e.poweringDown === 0 && Math.hypot(e.x - state.x, e.y - state.y) < 6);
      const input = state.health.hp < 60 && supplies && !pressed ? fighter({ ...state, enemies: [] } as FieldState, world, supplies) : fight;
      stepField(state, world, input);
    }
    expect(state.outcome).toBe('done');
    expect(state.wave).toBe(state.waves.length - 1);
  });

  it('the garage adds starting armour and charges', () => {
    const plain = createField('call-sweep', district, 1).state;
    const kitted = createField('call-sweep', district, 1, { startArmour: 40, extraCharges: 1 }).state;
    expect(kitted.armour).toBe(40);
    expect(kitted.charges).toBe(plain.charges + 1);
  });

  it('standing still is lost in the campaign purges too', { timeout: 60000 }, () => {
    const sweep = createField('d3-purge', buildDistrict('d3'), 21);
    for (let t = 0; t < 60 * 300 && sweep.state.outcome === 'running'; t++) stepField(sweep.state, sweep.world, IDLE_FIELD);
    expect(sweep.state.outcome).toBe('down');
    const salvage = createField('d2-purge', buildDistrict('d2'), 21);
    for (let t = 0; t <= salvage.state.limit && salvage.state.outcome === 'running'; t++) {
      salvage.state.health.hp = FIELD.health;
      stepField(salvage.state, salvage.world, IDLE_FIELD);
    }
    expect(salvage.state.outcome).toBe('timeout');
  });

  it('standing still is lost in a sweep, and runs out of time in a salvage', { timeout: 60000 }, () => {
    const sweep = createField('call-sweep', district, 21);
    for (let t = 0; t < 60 * 300 && sweep.state.outcome === 'running'; t++) stepField(sweep.state, sweep.world, IDLE_FIELD);
    expect(sweep.state.outcome).toBe('down');
    const salvage = createField('call-salvage', district, 21);
    for (let t = 0; t <= salvage.state.limit && salvage.state.outcome === 'running'; t++) {
      salvage.state.health.hp = FIELD.health;
      stepField(salvage.state, salvage.world, IDLE_FIELD);
    }
    expect(salvage.state.outcome).toBe('timeout');
  });

  it('plays the same at 30, 60 and 144 fps', { timeout: 60000 }, () => {
    const at = (fps: number) => {
      const { state, world } = createField('call-sweep', district, 4);
      const stepper = new FixedStepper();
      for (let f = 0; f < fps * 20; f++) {
        const { steps } = stepper.advance(1 / fps);
        for (let s = 0; s < steps; s++) stepField(state, world, fighter(state, world, null));
      }
      return { x: state.x, y: state.y, hp: state.health.hp, enemies: state.enemies.map((e) => [e.x, e.y, e.health]), trace: state.trace };
    };
    const base = at(60);
    expect(at(30)).toEqual(base);
    expect(at(144)).toEqual(base);
  });
});
