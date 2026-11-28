// Courier jobs on the living street: a delivery with fragile cargo, a chase
// after a fleeing van, and a gate run against the clock (and a ghost).
// Pure and deterministic; every rule counts in ticks.
import { secondsToTicks } from '../../../core/ticks';
import type { District, Point } from '../../../content/district';
import { buildRoadGraph, lanePoint } from '../../../content/roads';
import { createHealth, isDown, takeDamage, type Health } from '../../../game/damage';
import { GhostRecorder, type Ghost } from '../../../game/ghost';
import type { FailReason } from '../../../game/mission';
import { CAR, type CarInput, type CarTune } from './car';
import { createDriver, stepDriver, type Driver } from './driver';
import { createStreet, stepStreet, wrecked, type StreetEvent, type StreetState, type StreetWorld } from './street';

import { GATE_MEDALS, type DriveJobId } from '../../../game/jobs';

/** Courier jobs, plus the campaign's later arrivals, which use the same rules. */
export type JobId = DriveJobId | 'd2-arrive' | 'd3-arrive';
export type JobKind = 'delivery' | 'chase' | 'gates';

export const JOB_RULES = {
  delivery: { limitSeconds: 150, stopRadius: 8, stopSpeed: 8, cargoHealth: 60, cargoFactor: 1.5 },
  chase: { limitSeconds: 120, jamRange: 16, jamSeconds: 3, escapeRange: 80, hiddenRange: 40, escapeSeconds: 6 },
  gates: { limitSeconds: 130, gateRadius: 8, medals: GATE_MEDALS },
} as const;

/** Crossings by grid index (column, row), 0..6. */
type Crossing = readonly [number, number];
const START: Crossing = [3, 3];

interface Variant {
  readonly kind: JobKind;
  readonly start: Crossing;
  /** Delivery: pickup and drop-off. */
  readonly stops?: readonly [Crossing, Crossing];
  readonly limitSeconds: number;
  /** Chase: seconds of close contact to jam the target. */
  readonly jamSeconds?: number;
}

export const JOB_VARIANTS: Readonly<Record<JobId, Variant>> = {
  'job-delivery': { kind: 'delivery', start: START, stops: [[1, 5], [5, 1]], limitSeconds: JOB_RULES.delivery.limitSeconds },
  'job-chase': { kind: 'chase', start: START, limitSeconds: JOB_RULES.chase.limitSeconds },
  'job-gates': { kind: 'gates', start: START, limitSeconds: JOB_RULES.gates.limitSeconds },
  // The Exchange: carry a cold-storage relay across the towers.
  // M7 balance: a longer route (the first one took a bot 15 of 170 seconds).
  'd2-arrive': { kind: 'delivery', start: [5, 1], stops: [[1, 2], [5, 5]], limitSeconds: 160 },
  // Summit: stay on the corporate courier until its signal is jammed.
  // M7 balance: a shorter jam (a bot won the 4-second version with 5 health left).
  'd3-arrive': { kind: 'chase', start: [2, 4], limitSeconds: 140, jamSeconds: 3.5 },
};

export function jobKind(id: JobId): JobKind {
  return JOB_VARIANTS[id].kind;
}
const GATE_ROUTE: readonly Crossing[] = [
  [3, 5],
  [1, 5],
  [1, 2],
  [4, 2],
  [4, 4],
  [6, 4],
  [6, 1],
  [2, 1],
  [2, 3],
  [3, 3],
];

export type JobEvent = StreetEvent | 'loaded' | 'delivered' | 'gate' | 'jammed' | 'lost-sight' | 'cargo-hit' | 'nitro';

export interface JobState {
  readonly id: JobId;
  readonly kind: JobKind;
  readonly jamTicks: number;
  readonly street: StreetState;
  readonly limit: number;
  ticks: number;
  /** Delivery: 0 = to pickup, 1 = to drop-off. Gates: next gate index. */
  stage: number;
  readonly points: readonly Point[];
  readonly cargo: Health | null;
  readonly target: Driver | null;
  /** Chase: jam progress in ticks, and ticks spent out of range. */
  jam: number;
  away: number;
  readonly recorder: GhostRecorder | null;
  outcome: 'running' | 'done' | FailReason;
}

function crossing(district: District, [i, j]: Crossing): Point {
  return { x: district.roadLines[i] as number, y: district.roadLines[j] as number };
}

export function createJob(
  id: JobId,
  district: District,
  options: { seed: number; traffic: number; tune?: CarTune; timeScale?: number },
): { state: JobState; world: StreetWorld } {
  const variant = JOB_VARIANTS[id];
  const kind = variant.kind;
  const start = crossing(district, variant.start);
  const points =
    kind === 'delivery' && variant.stops
      ? variant.stops.map((c) => crossing(district, c))
      : kind === 'gates'
        ? GATE_ROUTE.map((c) => crossing(district, c))
        : [];
  const first = points[0] ?? { x: start.x, y: start.y + 10 };
  const heading = kind === 'chase' ? 0 : Math.atan2(first.x - start.x, first.y - start.y);
  const { state: street, world } = createStreet(district, {
    seed: options.seed,
    start: lanePoint(start, { x: start.x + Math.sin(heading), y: start.y + Math.cos(heading) }, 0, 2.8),
    heading,
    traffic: kind === 'gates' ? Math.round(options.traffic / 2) : options.traffic,
    hazards: kind !== 'chase',
    pickups: true,
    ...(options.tune ? { tune: options.tune } : {}),
  });
  let target: Driver | null = null;
  if (kind === 'chase') {
    const graph = buildRoadGraph(district);
    const from = variant.start[1] * graph.size + variant.start[0];
    const to = (variant.start[1] + 1) * graph.size + variant.start[0];
    target = createDriver(graph, world.rng, 999, from, to, 'fleeing');
    // A head start up the road.
    target.car.y += 26;
  }
  return {
    world,
    state: {
      id,
      kind,
      jamTicks: secondsToTicks(variant.jamSeconds ?? JOB_RULES.chase.jamSeconds),
      street,
      limit: secondsToTicks(variant.limitSeconds * (options.timeScale ?? 1)),
      ticks: 0,
      stage: 0,
      points,
      cargo: kind === 'delivery' ? createHealth(JOB_RULES.delivery.cargoHealth) : null,
      target,
      jam: 0,
      away: 0,
      recorder: kind === 'gates' ? new GhostRecorder() : null,
      outcome: 'running',
    },
  };
}

export function stepJob(state: JobState, w: StreetWorld, input: CarInput): JobEvent[] {
  if (state.outcome !== 'running') return [];
  state.ticks++;
  const car = state.street.car;
  const wasNitro = car.nitroActive;
  const hpBefore = state.street.health.hp;
  const events: JobEvent[] = stepStreet(state.street, w, input, state.target ? [state.target] : []);
  if (car.nitroActive && !wasNitro) events.push('nitro');
  state.recorder?.record(car.x, car.y, car.heading);

  // Fragile cargo takes a share of every hit the van takes.
  const taken = hpBefore - state.street.health.hp;
  if (state.cargo && taken > 0 && state.stage === 1) {
    takeDamage(state.cargo, Math.round(taken * JOB_RULES.delivery.cargoFactor), 0);
    events.push('cargo-hit');
  }

  if (state.kind === 'delivery') {
    const point = state.points[state.stage];
    const r = JOB_RULES.delivery;
    if (point && Math.hypot(car.x - point.x, car.y - point.y) < r.stopRadius && Math.abs(car.speed) < r.stopSpeed) {
      if (state.stage === 0) {
        state.stage = 1;
        events.push('loaded');
      } else {
        state.outcome = 'done';
        events.push('delivered');
        return events;
      }
    }
    if (state.cargo && isDown(state.cargo)) state.outcome = 'cargo';
  } else if (state.kind === 'chase' && state.target) {
    const target = state.target;
    stepDriver(target, w.graph, w.rng, w.world, [car, ...state.street.traffic.map((d) => d.car)], { x: car.x, y: car.y });
    const r = JOB_RULES.chase;
    const d = Math.hypot(target.car.x - car.x, target.car.y - car.y);
    if (d < r.jamRange && w.world.sees(car.x, car.y, target.car.x, target.car.y)) {
      state.jam++;
      state.away = 0;
      if (state.jam >= state.jamTicks) {
        state.outcome = 'done';
        events.push('jammed');
        return events;
      }
    } else {
      // The jam leaks away slowly out of range, so a brief loss of contact is forgiven.
      if (state.jam > 0 && state.ticks % 3 === 0) state.jam--;
      const seen = w.world.sees(car.x, car.y, target.car.x, target.car.y);
      if (d > r.escapeRange || (!seen && d > r.hiddenRange)) {
        if (state.away === 0) events.push('lost-sight');
        state.away++;
        if (state.away >= secondsToTicks(r.escapeSeconds)) state.outcome = 'escaped';
      } else state.away = 0;
    }
  } else if (state.kind === 'gates') {
    const gate = state.points[state.stage];
    if (gate && Math.hypot(car.x - gate.x, car.y - gate.y) < JOB_RULES.gates.gateRadius) {
      state.stage++;
      if (state.stage >= state.points.length) {
        state.outcome = 'done';
        events.push('gate');
        return events;
      }
      events.push('gate');
    }
  }

  if (state.outcome === 'running') {
    if (wrecked(state.street)) state.outcome = 'wrecked';
    else if (state.ticks >= state.limit) state.outcome = 'timeout';
  }
  return events;
}

/** The run as a ghost (gate runs only). */
export function finishGhost(state: JobState): Ghost | undefined {
  return state.recorder?.finish();
}

/** Medal for a gate time: 3 gold, 2 silver, 1 bronze, 0 none. */
export function medalFor(seconds: number): number {
  const [gold, silver, bronze] = JOB_RULES.gates.medals;
  return seconds <= gold ? 3 : seconds <= silver ? 2 : seconds <= bronze ? 1 : 0;
}

export const JOB_TOP_SPEED = CAR.maxSpeed;
