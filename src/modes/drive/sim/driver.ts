// An AI driver on the road graph. It uses the same car physics as the
// player (so it skids and bounces the same way), aims at a point a little
// ahead on its lane, slows for corners and for a car close in front.
// Route choice comes from a seeded generator. Pure and deterministic.
import { Rng } from '../../../core/rng';
import { lanePoint, type RoadGraph } from '../../../content/roads';
import type { StaticWorld } from '../../../physics/collide';
import { createCar, stepCar, type CarInput, type CarState } from './car';

export type DriverStyle = 'traffic' | 'fleeing' | 'pursuer';

export interface Driver {
  readonly id: number;
  readonly car: CarState;
  readonly style: DriverStyle;
  /** Node the driver is heading away from, and toward. */
  from: number;
  to: number;
  cruise: number;
  /** Target to steer toward instead of a random route (pursuer), set each tick by the owner. */
  chase: { x: number; y: number } | null;
  /** Ticks spent held up by another car; past a limit the driver creeps through (no gridlock). */
  waiting: number;
  /** Ticks left of ignoring other cars after waiting too long. */
  pushing: number;
}

export const DRIVER = {
  trafficCruise: [9, 14] as const,
  fleeCruise: 27,
  pursueCruise: 30,
  cornerSpeed: 9,
  cornerDistance: 22,
  followGap: 9,
  lookahead: 9,
  patienceTicks: 120,
  pushTicks: 90,
} as const;

function wrapAngle(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function createDriver(graph: RoadGraph, rng: Rng, id: number, from: number, to: number, style: DriverStyle): Driver {
  const a = graph.nodes[from];
  const b = graph.nodes[to];
  if (!a || !b) throw new Error('bad road nodes');
  const start = lanePoint(a, b, 0.35);
  const heading = Math.atan2(b.x - a.x, b.y - a.y);
  const car = createCar(start.x, start.y, heading);
  car.speed = style === 'traffic' ? 6 : 12;
  car.vx = Math.sin(heading) * car.speed;
  car.vy = Math.cos(heading) * car.speed;
  car.nitro = 0;
  const cruise =
    style === 'traffic' ? rng.range(DRIVER.trafficCruise[0], DRIVER.trafficCruise[1]) : style === 'fleeing' ? DRIVER.fleeCruise : DRIVER.pursueCruise;
  return { id, car, style, from, to, cruise, chase: null, waiting: 0, pushing: 0 };
}

/** Choose the next crossing after reaching `to`: never a U-turn unless it is a dead end. */
function nextNode(graph: RoadGraph, rng: Rng, driver: Driver, avoid: { x: number; y: number } | null): number {
  const here = graph.nodes[driver.to];
  if (!here) return driver.from;
  const options = here.links.filter((n) => n !== driver.from);
  const choices = options.length > 0 ? options : [...here.links];
  if (avoid && driver.style === 'fleeing') {
    // Prefer the exit that leads away from the pursuer.
    let best = choices[0] as number;
    let bestD = -Infinity;
    for (const n of choices) {
      const node = graph.nodes[n];
      if (!node) continue;
      const d = Math.hypot(node.x - avoid.x, node.y - avoid.y) + rng.range(0, 25);
      if (d > bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }
  if (driver.chase && driver.style === 'pursuer') {
    let best = choices[0] as number;
    let bestD = Infinity;
    for (const n of choices) {
      const node = graph.nodes[n];
      if (!node) continue;
      const d = Math.hypot(node.x - driver.chase.x, node.y - driver.chase.y);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }
  return rng.pick(choices);
}

/**
 * One tick of driving. `others` are cars to keep a gap from; `avoid` is a
 * point to flee (for the fleeing style).
 */
export function stepDriver(
  driver: Driver,
  graph: RoadGraph,
  rng: Rng,
  world: StaticWorld | null,
  others: readonly CarState[],
  avoid: { x: number; y: number } | null = null,
): number {
  const car = driver.car;
  const a = graph.nodes[driver.from];
  const b = graph.nodes[driver.to];
  if (!a || !b) return 0;
  const segment = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const along = ((car.x - a.x) * (b.x - a.x) + (car.y - a.y) * (b.y - a.y)) / segment;
  if (along >= segment - 4) {
    const next = nextNode(graph, rng, driver, avoid);
    driver.from = driver.to;
    driver.to = next;
  }
  const from = graph.nodes[driver.from] as typeof a;
  const to = graph.nodes[driver.to] as typeof a;
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const progress = ((car.x - from.x) * (to.x - from.x) + (car.y - from.y) * (to.y - from.y)) / length;
  const aim = lanePoint(from, to, Math.min(1, Math.max(0, (progress + DRIVER.lookahead) / length)));
  const want = Math.atan2(aim.x - car.x, aim.y - car.y);
  const turn = wrapAngle(want - car.heading);

  // Speed: cruise, slow down for the coming corner, keep a gap from the car ahead.
  let target = driver.cruise;
  const remaining = length - progress;
  if (remaining < DRIVER.cornerDistance) {
    const t = Math.max(0, remaining / DRIVER.cornerDistance);
    target = Math.min(target, DRIVER.cornerSpeed + (driver.cruise - DRIVER.cornerSpeed) * t);
  }
  const fx = Math.sin(car.heading);
  const fy = Math.cos(car.heading);
  let heldUp = false;
  if (driver.pushing > 0) driver.pushing--;
  for (const other of others) {
    if (other === car || driver.pushing > 0) continue;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const ahead = dx * fx + dy * fy;
    const side = Math.abs(dx * fy - dy * fx);
    if (ahead > 0 && ahead < DRIVER.followGap + 6 && side < 2.4) {
      target = Math.min(target, Math.max(0, ahead - DRIVER.followGap) * 1.2);
      heldUp = true;
    }
  }
  if (heldUp && Math.abs(car.speed) < 1) {
    if (++driver.waiting >= DRIVER.patienceTicks) {
      driver.waiting = 0;
      driver.pushing = DRIVER.pushTicks;
    }
  } else driver.waiting = 0;

  const input: CarInput = {
    throttle: car.speed < target - 0.5 ? 1 : 0,
    brake: car.speed > target + 1.5 ? 1 : 0,
    steer: Math.max(-1, Math.min(1, turn * 2.2)),
    handbrake: false,
    nitro: false,
  };
  return stepCar(car, input, world).impact;
}
