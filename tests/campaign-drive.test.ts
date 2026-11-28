// The campaign's later arrivals (a delivery in the Exchange, a chase up to the
// Summit) use the courier job rules in their own districts. Bots win them,
// idling loses, and the garage tune changes the van.
import { describe, expect, it } from 'vitest';
import { buildDistrict, type DistrictKey, type Point } from '../src/content/district';
import { buildRoadGraph, lanePoint, nearestNode, roadPath, type RoadGraph } from '../src/content/roads';
import { CAR, createCar, IDLE_CAR, impactDamage, NO_TUNE, stepCar, type CarInput, type CarState } from '../src/modes/drive/sim/car';
import { createJob, jobKind, stepJob, type JobId, type JobState } from '../src/modes/drive/sim/jobs';

function wrap(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function follow(car: CarState, points: readonly Point[], index: number, stopAtEnd: boolean): CarInput {
  const target = points[index] as Point;
  const diff = wrap(Math.atan2(target.x - car.x, target.y - car.y) - car.heading);
  const dist = Math.hypot(target.x - car.x, target.y - car.y);
  let limit = Math.abs(diff) > 0.5 ? 9 : 26;
  if (index === points.length - 1 && stopAtEnd) limit = Math.min(limit, Math.max(0, dist - 3) * 0.8);
  return { throttle: car.speed < limit ? 1 : 0, brake: car.speed > limit + 2 ? 1 : 0, steer: Math.max(-1, Math.min(1, diff * 2.5)), handbrake: false, nitro: false };
}

function routeTo(graph: RoadGraph, car: CarState, goal: Point): Point[] {
  const from = nearestNode(graph, car.x, car.y);
  const to = nearestNode(graph, goal.x, goal.y);
  const ids = roadPath(graph, from.id, to.id);
  const points: Point[] = [];
  for (let k = 1; k < ids.length; k++) points.push(lanePoint(graph.nodes[ids[k - 1]!]!, graph.nodes[ids[k]!]!, 0.92));
  points.push(goal);
  return points;
}

function play(id: JobId, key: DistrictKey, traffic: number, bot: ((s: JobState, graph: RoadGraph, plan: { points: Point[]; i: number; key?: string }) => CarInput) | null) {
  const district = buildDistrict(key);
  const graph = buildRoadGraph(district);
  const { state, world } = createJob(id, district, { seed: 7, traffic });
  const plan: { points: Point[]; i: number; key?: string } = { points: [], i: 0 };
  while (state.outcome === 'running') stepJob(state, world, bot ? bot(state, graph, plan) : IDLE_CAR);
  return state;
}

function courier(state: JobState, graph: RoadGraph, plan: { points: Point[]; i: number; key?: string }): CarInput {
  const car = state.street.car;
  const goal = state.points[state.stage];
  if (!goal) return IDLE_CAR;
  if (plan.key !== `${state.stage}`) {
    plan.key = `${state.stage}`;
    plan.points = routeTo(graph, car, goal);
    plan.i = 0;
  }
  while (plan.i < plan.points.length - 1 && Math.hypot(plan.points[plan.i]!.x - car.x, plan.points[plan.i]!.y - car.y) < 6) plan.i++;
  return follow(car, plan.points, plan.i, true);
}

function chaser(state: JobState, _graph: RoadGraph, plan: { points: Point[] }): CarInput {
  const car = state.street.car;
  const target = state.target!.car;
  plan.points.push({ x: target.x, y: target.y });
  while (plan.points.length > 1 && Math.hypot(plan.points[0]!.x - car.x, plan.points[0]!.y - car.y) < 5) plan.points.shift();
  const dist = Math.hypot(target.x - car.x, target.y - car.y);
  const aim = dist < 12 ? { x: target.x, y: target.y } : plan.points[0]!;
  const diff = wrap(Math.atan2(aim.x - car.x, aim.y - car.y) - car.heading);
  const sharp = Math.abs(diff) > 0.45;
  return {
    // Hang back a little: close enough to jam, far enough not to ram the courier.
    throttle: dist < 11 ? 0 : sharp && car.speed > 11 ? 0 : 1,
    brake: (sharp && car.speed > 14) || dist < 8 ? 1 : 0,
    steer: Math.max(-1, Math.min(1, diff * 2.5)),
    handbrake: false,
    nitro: !sharp && dist > 30,
  };
}

describe('campaign arrivals', () => {
  it('use the delivery and chase rules', () => {
    expect(jobKind('d2-arrive')).toBe('delivery');
    expect(jobKind('d3-arrive')).toBe('chase');
  });

  it('the Exchange delivery is completed by a bot', () => {
    const state = play('d2-arrive', 'd2', 0, courier);
    expect(state.outcome).toBe('done');
  });

  it('the Summit chase is won by a bot that follows the courier', () => {
    const state = play('d3-arrive', 'd3', 0, chaser);
    expect(state.outcome).toBe('done');
  });

  it('idling loses both', () => {
    expect(play('d2-arrive', 'd2', 4, null).outcome).toBe('timeout');
    expect(play('d3-arrive', 'd3', 4, null).outcome).toBe('escaped');
  });
});

describe('van tuning', () => {
  it('the default tune drives exactly like before', () => {
    const a = createCar(0, 0, 0);
    const b = createCar(0, 0, 0, NO_TUNE);
    const input: CarInput = { throttle: 1, brake: 0, steer: 0.3, handbrake: false, nitro: true };
    for (let i = 0; i < 300; i++) {
      stepCar(a, input, null);
      stepCar(b, input, null);
    }
    expect(a).toEqual(b);
  });

  it('a faster van reaches a higher speed, a tougher one takes less damage', () => {
    const fast = createCar(0, 0, 0, { ...NO_TUNE, speed: 1.1, acceleration: 1.14 });
    const base = createCar(0, 0, 0);
    const input: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false };
    for (let i = 0; i < 600; i++) {
      stepCar(fast, input, null);
      stepCar(base, input, null);
    }
    expect(base.speed).toBeCloseTo(CAR.maxSpeed, 0);
    expect(fast.speed).toBeGreaterThan(base.speed + 2);
    expect(impactDamage(20, { ...NO_TUNE, damage: 0.5 })).toBeLessThan(impactDamage(20));
  });
});
