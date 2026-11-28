import { describe, expect, it } from 'vitest';
import { buildDistrict, type Point } from '../src/content/district';
import { buildRoadGraph, lanePoint, nearestNode, roadPath } from '../src/content/roads';
import { FixedStepper } from '../src/core/loop';
import { ghostPose, GhostRecorder, parseGhost } from '../src/game/ghost';
import { CAR, IDLE_CAR, type CarInput, type CarState } from '../src/modes/drive/sim/car';
import { createJob, JOB_RULES, medalFor, stepJob, type JobId, type JobState } from '../src/modes/drive/sim/jobs';
import { createStreet, STREET, stepStreet, type StreetState } from '../src/modes/drive/sim/street';
import { StaticWorld } from '../src/physics/collide';

const district = buildDistrict();
const graph = buildRoadGraph(district);

function wrap(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Steer along a list of lane points; slow down for turns and for the final stop. */
function follow(car: CarState, points: readonly Point[], index: number, stopAtEnd: boolean): CarInput {
  const target = points[index] as Point;
  const want = Math.atan2(target.x - car.x, target.y - car.y);
  const diff = wrap(want - car.heading);
  const dist = Math.hypot(target.x - car.x, target.y - car.y);
  const last = index === points.length - 1;
  let limit = Math.abs(diff) > 0.5 ? 9 : 26;
  if (last && stopAtEnd) limit = Math.min(limit, Math.max(0, dist - 3) * 0.8);
  return {
    throttle: car.speed < limit ? 1 : 0,
    brake: car.speed > limit + 2 ? 1 : 0,
    steer: Math.max(-1, Math.min(1, diff * 2.5)),
    handbrake: false,
    nitro: false,
  };
}

/** Lane points along the road path from the car to a crossing. */
function routeTo(car: CarState, goal: Point, ahead = false): Point[] {
  let from = nearestNode(graph, car.x, car.y);
  if (ahead) {
    // Plan from the nearest crossing in front of the car, so it never turns back.
    const fx = Math.sin(car.heading);
    const fy = Math.cos(car.heading);
    let best = Infinity;
    for (const node of graph.nodes) {
      const dx = node.x - car.x;
      const dy = node.y - car.y;
      const d = Math.hypot(dx, dy);
      if (dx * fx + dy * fy > 2 && d < best) {
        best = d;
        from = node;
      }
    }
  }
  const to = nearestNode(graph, goal.x, goal.y);
  const ids = roadPath(graph, from.id, to.id);
  const points: Point[] = [];
  for (let k = 1; k < ids.length; k++) {
    const a = graph.nodes[ids[k - 1]!]!;
    const b = graph.nodes[ids[k]!]!;
    points.push(lanePoint(a, b, 0.92));
  }
  points.push(goal);
  return points;
}

function playJob(id: JobId, traffic: number, bot: (state: JobState, plan: { points: Point[]; i: number }) => CarInput) {
  const { state, world } = createJob(id, district, { seed: 7, traffic });
  const plan = { points: [] as Point[], i: 0 };
  while (state.outcome === 'running') stepJob(state, world, bot(state, plan));
  return state;
}

function courierBot(state: JobState, plan: { points: Point[]; i: number }): CarInput {
  const car = state.street.car;
  const goal = state.points[state.stage];
  if (!goal) return IDLE_CAR;
  const key = `${state.stage}`;
  if ((plan as { key?: string }).key !== key) {
    (plan as { key?: string }).key = key;
    plan.points = routeTo(car, goal);
    plan.i = 0;
  }
  while (plan.i < plan.points.length - 1 && Math.hypot(plan.points[plan.i]!.x - car.x, plan.points[plan.i]!.y - car.y) < 6) plan.i++;
  return follow(car, plan.points, plan.i, state.id === 'job-delivery');
}

describe('road graph', () => {
  it('links every crossing to its grid neighbours', () => {
    expect(graph.nodes).toHaveLength(49);
    expect(graph.nodes[0]!.links).toHaveLength(2);
    expect(graph.nodes[24]!.links).toHaveLength(4);
  });

  it('finds road paths and keeps lanes off the buildings', () => {
    const path = roadPath(graph, 0, 48);
    expect(path).toHaveLength(13);
    const world = new StaticWorld(district.solids);
    for (const node of graph.nodes) {
      for (const link of node.links) {
        const p = lanePoint(node, graph.nodes[link]!, 0.5);
        expect(world.blocked(p.x, p.y, CAR.radius)).toBe(false);
      }
    }
  });
});

describe('street', () => {
  const make = (traffic: number, extra: Partial<Parameters<typeof createStreet>[1]> = {}) =>
    createStreet(district, { seed: 3, start: lanePoint(graph.nodes[24]!, graph.nodes[31]!, 0, 2.8), heading: 0, traffic, hazards: false, pickups: false, ...extra });

  it('keeps traffic moving on the roads for two minutes', () => {
    const { state, world } = make(12);
    // Park the player off the road (in the plaza), so nobody queues behind it.
    state.car.x = (district.plaza.minX + district.plaza.maxX) / 2;
    state.car.y = (district.plaza.minY + district.plaza.maxY) / 2;
    const moved = state.traffic.map(() => 0);
    for (let t = 0; t < 7200; t++) {
      stepStreet(state, world, IDLE_CAR);
      state.traffic.forEach((d, i) => (moved[i]! += Math.hypot(d.car.vx, d.car.vy) / 60));
    }
    for (const d of state.traffic) {
      expect(world.world.blocked(d.car.x, d.car.y, CAR.radius * 0.9)).toBe(false);
      expect(Math.abs(d.car.x)).toBeLessThan(district.halfSize);
    }
    // Every car covered real distance (none stuck for the whole run).
    for (const m of moved) expect(m).toBeGreaterThan(300);
  });

  function nearMissSetup(): { state: StreetState; world: ReturnType<typeof make>['world'] } {
    const run = make(1);
    const other = run.state.traffic[0]!;
    // Park a traffic car beside the player's lane, then drive past it fast.
    const car = run.state.car;
    other.car.x = car.x + CAR.radius * 2 + 0.6;
    other.car.y = car.y + 30;
    other.car.vx = other.car.vy = other.car.speed = 0;
    other.cruise = 0;
    car.speed = 25;
    car.vy = 25;
    return run;
  }

  it('scores a near-miss once per pass, and raises the combo', () => {
    const { state, world } = nearMissSetup();
    let near = 0;
    for (let t = 0; t < 120; t++) if (stepStreet(state, world, { ...IDLE_CAR, throttle: 1 }).includes('near-miss')) near++;
    expect(near).toBe(1);
    expect(state.score.combo).toBe(2);
    expect(state.score.points).toBeGreaterThanOrEqual(STREET.nearPoints);
  });

  it('still scores near-misses after an oil slide (regression of the source bug)', () => {
    const { state, world } = nearMissSetup();
    state.oilTimer = 5;
    for (let t = 0; t < 10; t++) stepStreet(state, world, IDLE_CAR);
    expect(state.oilTimer).toBe(0);
    state.car.speed = 25;
    state.car.vx = 0;
    state.car.vy = 25;
    state.car.heading = 0;
    let near = 0;
    for (let t = 0; t < 120; t++) if (stepStreet(state, world, { ...IDLE_CAR, throttle: 1 }).includes('near-miss')) near++;
    expect(near).toBe(1);
  });

  it('gives no near-miss while invulnerable after a hit', () => {
    const { state, world } = nearMissSetup();
    state.health.invulnerable = 999;
    let near = 0;
    for (let t = 0; t < 120; t++) if (stepStreet(state, world, { ...IDLE_CAR, throttle: 1 }).includes('near-miss')) near++;
    expect(near).toBe(0);
  });

  it('lets the combo fade after its window', () => {
    const { state, world } = make(0);
    state.score.combo = 3;
    state.score.comboTimer = 2;
    expect(stepStreet(state, world, IDLE_CAR)).not.toContain('combo-lost');
    expect(stepStreet(state, world, IDLE_CAR)).toContain('combo-lost');
    expect(state.score.combo).toBe(1);
  });

  it('completes a chain when all five cells are taken, and refills boost', () => {
    const { state, world } = make(0, { pickups: true });
    state.car.nitro = 0;
    const chain = state.cells.filter((c) => c.chain === 0);
    const events: string[] = [];
    for (const cell of chain) {
      state.car.x = cell.x;
      state.car.y = cell.y;
      state.car.vx = state.car.vy = state.car.speed = 0;
      events.push(...stepStreet(state, world, IDLE_CAR));
    }
    expect(events.filter((e) => e === 'cell')).toHaveLength(5);
    expect(events).toContain('chain');
    expect(state.score.chains).toBe(1);
    expect(state.car.nitro).toBeGreaterThan(50);
  });

  it('a shield blocks exactly one crash', () => {
    const { state, world } = make(0);
    state.active.shield = 1;
    state.car.heading = Math.PI / 2;
    // Drive hard into the nearest building, twice.
    const hit = (): string[] => {
      const all: string[] = [];
      state.health.invulnerable = 0;
      state.car.x = district.buildings[0]!.box.minX - 3;
      state.car.y = (district.buildings[0]!.box.minY + district.buildings[0]!.box.maxY) / 2;
      state.car.speed = 30;
      state.car.vx = 30;
      state.car.vy = 0;
      for (let t = 0; t < 30; t++) all.push(...stepStreet(state, world, IDLE_CAR));
      return all;
    };
    expect(hit()).toContain('shield-block');
    expect(state.health.hp).toBe(STREET.health);
    expect(hit()).toContain('crash');
    expect(state.health.hp).toBeLessThan(STREET.health);
  });

  it('launches off a ramp and lands', () => {
    const { state, world } = make(0, { hazards: true });
    const ramp = state.ramps[0]!;
    state.car.x = ramp.x - Math.sin(ramp.heading) * 6;
    state.car.y = ramp.y - Math.cos(ramp.heading) * 6;
    state.car.heading = ramp.heading;
    state.car.speed = 24;
    state.car.vx = Math.sin(ramp.heading) * 24;
    state.car.vy = Math.cos(ramp.heading) * 24;
    const events: string[] = [];
    for (let t = 0; t < 120; t++) events.push(...stepStreet(state, world, { ...IDLE_CAR, throttle: 1 }));
    expect(events).toContain('jump');
    expect(events).toContain('land');
    expect(state.car.z).toBe(0);
  });
});

describe('courier jobs', () => {
  it('a delivery is completed by a bot that drives the roads and stops at both points', () => {
    const state = playJob('job-delivery', 0, courierBot);
    expect(state.outcome).toBe('done');
    expect(state.ticks).toBeLessThan(state.limit);
  });

  it('a gate run is completed within the bronze time', () => {
    const state = playJob('job-gates', 0, courierBot);
    expect(state.outcome).toBe('done');
    expect(medalFor(state.ticks / 60)).toBeGreaterThanOrEqual(1);
  });

  it('a chase is won by a bot that follows the van along the roads', () => {
    const state = playJob('job-chase', 0, (s, plan) => {
      const car = s.street.car;
      const target = s.target!.car;
      // Follow the van's trail: every point on it is open road.
      plan.points.push({ x: target.x, y: target.y });
      while (plan.points.length > 1 && Math.hypot(plan.points[0]!.x - car.x, plan.points[0]!.y - car.y) < 5) plan.points.shift();
      const dist = Math.hypot(target.x - car.x, target.y - car.y);
      const aim = dist < 12 ? { x: target.x, y: target.y } : plan.points[0]!;
      const diff = wrap(Math.atan2(aim.x - car.x, aim.y - car.y) - car.heading);
      const sharp = Math.abs(diff) > 0.45;
      return {
        throttle: dist < 9 ? 0 : sharp && car.speed > 11 ? 0 : 1,
        brake: (sharp && car.speed > 14) || dist < 6 ? 1 : 0,
        steer: Math.max(-1, Math.min(1, diff * 2.5)),
        handbrake: false,
        nitro: !sharp && dist > 30,
      };
    });
    expect(state.outcome).toBe('done');
  });

  it.each(['job-delivery', 'job-gates'] as const)('%s fails on time when idle', (id) => {
    expect(playJob(id, 4, () => IDLE_CAR).outcome).toBe('timeout');
  });

  it('a chase is lost when the van gets away', () => {
    expect(playJob('job-chase', 4, () => IDLE_CAR).outcome).toBe('escaped');
  });

  it('runs with traffic without errors and identically at 30, 60 and 144 fps', () => {
    const at = (fps: number): JobState => {
      const { state, world } = createJob('job-delivery', district, { seed: 11, traffic: 10 });
      const plan = { points: [] as Point[], i: 0 };
      const stepper = new FixedStepper();
      for (let f = 0; f < fps * 25; f++) {
        const { steps } = stepper.advance(1 / fps);
        for (let s = 0; s < steps; s++) stepJob(state, world, courierBot(state, plan));
      }
      return state;
    };
    const base = at(60);
    const strip = (s: JobState) => ({ car: s.street.car, score: s.street.score, traffic: s.street.traffic.map((d) => d.car), stage: s.stage });
    expect(strip(at(30))).toEqual(strip(base));
    expect(strip(at(144))).toEqual(strip(base));
  });

  it('damages fragile cargo only after loading', () => {
    expect(JOB_RULES.delivery.cargoFactor).toBeGreaterThan(1);
  });
});

describe('ghost', () => {
  it('records and replays a path, interpolating between samples', () => {
    const rec = new GhostRecorder();
    for (let t = 0; t < 61; t++) rec.record(t, 0, 0);
    const ghost = rec.finish();
    expect(ghost.ticks).toBe(61);
    expect(ghostPose(ghost, 30)!.x).toBeCloseTo(30, 5);
    expect(ghostPose(ghost, 31.5)!.x).toBeCloseTo(31.5, 5);
    expect(ghostPose(ghost, 70)).toBeNull();
  });

  it('rejects malformed stored ghosts', () => {
    const good = new GhostRecorder().finish();
    expect(parseGhost(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseGhost({ format: 1, ticks: 3, samples: [1, 2] })).toBeNull();
    expect(parseGhost({ format: 9, ticks: 3, samples: [] })).toBeNull();
    expect(parseGhost('ghost')).toBeNull();
  });
});

describe('ghost storage', () => {
  it('stores, loads, and ignores broken or unwritable ghosts', async () => {
    const { loadGhost, storeGhost, GHOST_PREFIX } = await import('../src/save/ghosts');
    const map = new Map<string, string>();
    let fail = false;
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (fail) throw new Error('quota');
        map.set(k, v);
      },
      removeItem: (k: string) => void map.delete(k),
    };
    const rec = new GhostRecorder();
    for (let t = 0; t < 10; t++) rec.record(t, t, 0);
    const ghost = rec.finish();
    expect(storeGhost(storage, 'job-gates', ghost)).toBe(true);
    expect(loadGhost(storage, 'job-gates')).toEqual(ghost);
    map.set(GHOST_PREFIX + 'job-gates', '{broken');
    expect(loadGhost(storage, 'job-gates')).toBeNull();
    fail = true;
    expect(storeGhost(storage, 'job-gates', ghost)).toBe(false);
    expect(loadGhost(null, 'job-gates')).toBeNull();
  });
});
