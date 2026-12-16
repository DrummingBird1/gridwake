// The living street the driving jobs share: traffic, near-misses, a combo
// multiplier, energy-cell chains, power-ups, oil and ramps. Everything is
// placed from a seed and stepped in ticks. Pure and deterministic.
import { Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import type { District, Point } from '../../../content/district';
import { buildRoadGraph, lanePoint, type RoadGraph } from '../../../content/roads';
import { createHealth, isDown, takeDamage, tickHealth, type Health } from '../../../game/damage';
import { StaticWorld } from '../../../physics/collide';
import { CAR, createCar, impactDamage, isAirborne, launch, stepCar, type CarInput, type CarState, type CarTune } from './car';
import { createDriver, stepDriver, type Driver } from './driver';

export const STREET = {
  health: 100,
  crashGrace: 20,
  nearGap: 1.1,
  nearRearm: 6,
  nearMinSpeed: 14,
  nearMinRelative: 9,
  nearPoints: 60,
  driftPointsPerSecond: 40,
  comboWindow: secondsToTicks(3),
  comboMax: 5,
  cellPoints: 15,
  cellNitro: 12,
  chainLength: 5,
  chainBonus: 150,
  cellRadius: 2.6,
  magnetRadius: 10,
  cellRespawn: secondsToTicks(25),
  powerDuration: secondsToTicks(10),
  powerRespawn: secondsToTicks(35),
  powerRadius: 2.8,
  oilRadius: 3.6,
  oilGrip: 0.22,
  oilLinger: secondsToTicks(0.6),
  rampMinSpeed: 12,
  rampLaunch: 6.5,
  rampHalfLength: 2.5,
  rampHalfWidth: 4,
  trafficHit: 1.6,
} as const;

export type PowerKind = 'shield' | 'double' | 'magnet';

export interface Cell {
  readonly x: number;
  readonly y: number;
  readonly chain: number;
  taken: boolean;
  respawn: number;
}

export interface PowerUp {
  readonly x: number;
  readonly y: number;
  readonly kind: PowerKind;
  taken: boolean;
  respawn: number;
}

export interface Ramp {
  readonly x: number;
  readonly y: number;
  /** Direction of travel that launches, radians (0 = north). */
  readonly heading: number;
}

export interface Score {
  points: number;
  combo: number;
  comboTimer: number;
  nearMisses: number;
  chains: number;
  bestCombo: number;
}

export interface StreetState {
  readonly car: CarState;
  readonly health: Health;
  readonly traffic: Driver[];
  readonly cells: Cell[];
  readonly powers: PowerUp[];
  readonly oil: readonly Point[];
  readonly ramps: readonly Ramp[];
  readonly score: Score;
  /** Ticks left on each active power. Shield counts charges via shieldUp. */
  readonly active: Record<PowerKind, number>;
  oilTimer: number;
  /** Per traffic car: armed for a near-miss (re-armed after pulling away). */
  readonly nearArmed: Map<number, boolean>;
  /** Cells taken so far in each chain since it was last complete. */
  readonly chainTaken: Map<number, number>;
  ticks: number;
}

export interface StreetWorld {
  readonly world: StaticWorld;
  readonly graph: RoadGraph;
  readonly rng: Rng;
}

export type StreetEvent =
  | 'near-miss'
  | 'combo-up'
  | 'combo-lost'
  | 'cell'
  | 'chain'
  | 'power'
  | 'shield-block'
  | 'crash'
  | 'traffic-crash'
  | 'oil'
  | 'jump'
  | 'land';

export interface StreetOptions {
  readonly seed: number;
  readonly start: Point;
  readonly heading: number;
  /** Traffic count; the city fills up as its lights come back. */
  readonly traffic: number;
  readonly hazards: boolean;
  readonly pickups: boolean;
  /** The player's van handling; the shared car when omitted. */
  readonly tune?: CarTune;
}

/** Road segments (pairs of linked crossings), each listed once, inner roads first. */
function segments(graph: RoadGraph): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const node of graph.nodes) for (const link of node.links) if (link > node.id) out.push([node.id, link]);
  return out;
}

export function createStreet(district: District, options: StreetOptions): { state: StreetState; world: StreetWorld } {
  const rng = new Rng(options.seed);
  const graph = buildRoadGraph(district);
  const world = new StaticWorld(district.solids);
  const all = segments(graph);
  const startNear = (a: number): boolean => {
    const node = graph.nodes[a];
    return node !== undefined && Math.hypot(node.x - options.start.x, node.y - options.start.y) < 45;
  };
  const pool = rng.shuffle(all.filter(([a, b]) => !startNear(a) && !startNear(b)));

  const traffic: Driver[] = [];
  for (let i = 0; i < options.traffic && i < pool.length; i++) {
    const [a, b] = pool[i] as [number, number];
    const forward = rng.chance(0.5);
    traffic.push(createDriver(graph, rng, i + 1, forward ? a : b, forward ? b : a, 'traffic'));
  }

  const cells: Cell[] = [];
  const powers: PowerUp[] = [];
  const oil: Point[] = [];
  const ramps: Ramp[] = [];
  if (options.pickups) {
    const chainSegments = rng.shuffle([...pool]).slice(0, 8);
    chainSegments.forEach(([a, b], chain) => {
      const na = graph.nodes[a] as Point;
      const nb = graph.nodes[b] as Point;
      for (let k = 0; k < STREET.chainLength; k++) {
        const p = lanePoint(na, nb, 0.3 + (0.4 * k) / (STREET.chainLength - 1), rng.chance(0.5) ? 2.8 : -2.8);
        cells.push({ x: p.x, y: p.y, chain, taken: false, respawn: 0 });
      }
    });
    const kinds: PowerKind[] = ['shield', 'double', 'magnet'];
    rng.shuffle([...pool]).slice(0, 6).forEach(([a, b], i) => {
      const p = lanePoint(graph.nodes[a] as Point, graph.nodes[b] as Point, 0.5, 0);
      powers.push({ x: p.x, y: p.y, kind: kinds[i % kinds.length] as PowerKind, taken: false, respawn: 0 });
    });
  }
  if (options.hazards) {
    rng.shuffle([...pool]).slice(0, 7).forEach(([a, b]) => {
      oil.push(lanePoint(graph.nodes[a] as Point, graph.nodes[b] as Point, rng.range(0.3, 0.7), rng.chance(0.5) ? 2.8 : -2.8));
    });
    rng.shuffle([...pool]).slice(0, 4).forEach(([a, b]) => {
      const na = graph.nodes[a] as Point;
      const nb = graph.nodes[b] as Point;
      const p = lanePoint(na, nb, 0.5, 0);
      ramps.push({ x: p.x, y: p.y, heading: Math.atan2(nb.x - na.x, nb.y - na.y) });
    });
  }

  const car = createCar(options.start.x, options.start.y, options.heading, options.tune);
  return {
    world: { world, graph, rng },
    state: {
      car,
      health: createHealth(STREET.health),
      traffic,
      cells,
      powers,
      oil,
      ramps,
      score: { points: 0, combo: 1, comboTimer: 0, nearMisses: 0, chains: 0, bestCombo: 1 },
      active: { shield: 0, double: 0, magnet: 0 },
      oilTimer: 0,
      nearArmed: new Map(traffic.map((d) => [d.id, true])),
      chainTaken: new Map(),
      ticks: 0,
    },
  };
}

function award(state: StreetState, base: number, events: StreetEvent[]): void {
  const s = state.score;
  const double = state.active.double > 0 ? 2 : 1;
  s.points += Math.round(base * s.combo * double);
  s.comboTimer = STREET.comboWindow;
  if (s.combo < STREET.comboMax) {
    s.combo++;
    s.bestCombo = Math.max(s.bestCombo, s.combo);
    events.push('combo-up');
  }
}

function loseCombo(state: StreetState, events: StreetEvent[]): void {
  if (state.score.combo > 1) events.push('combo-lost');
  state.score.combo = 1;
  state.score.comboTimer = 0;
}

/** Damage from any crash, unless a shield takes it. Returns true if damage landed. */
function crash(state: StreetState, impact: number, events: StreetEvent[]): void {
  const damage = impactDamage(impact, state.car.tune);
  if (damage <= 0) return;
  if (state.active.shield > 0) {
    state.active.shield = 0;
    events.push('shield-block');
    return;
  }
  if (takeDamage(state.health, damage, STREET.crashGrace) > 0) {
    events.push('crash');
    loseCombo(state, events);
  }
}

/** One tick of the street. Extra cars (a chase target) can be passed in to collide with. */
export function stepStreet(state: StreetState, w: StreetWorld, input: CarInput, extra: readonly Driver[] = []): StreetEvent[] {
  const events: StreetEvent[] = [];
  const car = state.car;
  state.ticks++;
  tickHealth(state.health);
  for (const kind of ['double', 'magnet'] as const) if (state.active[kind] > 0) state.active[kind]--;

  // Surface under the car.
  const onOil = !isAirborne(car) && state.oil.some((p) => Math.hypot(p.x - car.x, p.y - car.y) < STREET.oilRadius);
  if (onOil) {
    if (state.oilTimer === 0) events.push('oil');
    state.oilTimer = STREET.oilLinger;
  } else if (state.oilTimer > 0) state.oilTimer--;
  const wasAirborne = isAirborne(car);
  const { impact } = stepCar(car, { ...input, gripScale: state.oilTimer > 0 ? STREET.oilGrip : 1 }, w.world);
  if (impact > 0) crash(state, impact, events);
  if (wasAirborne && !isAirborne(car)) events.push('land');

  // Ramps launch the car when driven over in their direction at speed.
  if (!isAirborne(car) && car.speed > STREET.rampMinSpeed) {
    for (const ramp of state.ramps) {
      const fx = Math.sin(ramp.heading);
      const fy = Math.cos(ramp.heading);
      const dx = car.x - ramp.x;
      const dy = car.y - ramp.y;
      const along = dx * fx + dy * fy;
      const across = Math.abs(dx * fy - dy * fx);
      const aligned = Math.sin(car.heading) * fx + Math.cos(car.heading) * fy > 0.7;
      if (Math.abs(along) < STREET.rampHalfLength && across < STREET.rampHalfWidth && aligned) {
        launch(car, STREET.rampLaunch + car.speed * 0.08);
        award(state, 80, events);
        events.push('jump');
        break;
      }
    }
  }

  // Traffic drives; the player's car is one of the cars they keep a gap from.
  const cars = [car, ...state.traffic.map((d) => d.car), ...extra.map((d) => d.car)];
  const signals = { graph: w.graph, tick: state.ticks };
  const queued = new Set(state.traffic.filter((d) => d.queued).map((d) => d.car));
  for (const driver of state.traffic) stepDriver(driver, w.graph, w.rng, w.world, cars, null, signals, queued);

  // Contact and near-misses with traffic (skipped while flying over it).
  for (const driver of [...state.traffic, ...extra]) {
    const other = driver.car;
    const dx = car.x - other.x;
    const dy = car.y - other.y;
    const dist = Math.hypot(dx, dy);
    const gap = dist - CAR.radius * 2;
    if (gap < 0 && !isAirborne(car)) {
      const nx = dist > 1e-6 ? dx / dist : 1;
      const ny = dist > 1e-6 ? dy / dist : 0;
      const push = -gap / 2;
      car.x += nx * push;
      car.y += ny * push;
      other.x -= nx * push;
      other.y -= ny * push;
      const closing = (other.vx - car.vx) * nx + (other.vy - car.vy) * ny;
      if (closing > 0) {
        car.vx += nx * closing * 0.6;
        car.vy += ny * closing * 0.6;
        other.vx -= nx * closing * 0.6;
        other.vy -= ny * closing * 0.6;
        car.speed = car.vx * Math.sin(car.heading) + car.vy * Math.cos(car.heading);
        other.speed = other.vx * Math.sin(other.heading) + other.vy * Math.cos(other.heading);
        crash(state, closing * STREET.trafficHit, events);
        events.push('traffic-crash');
      }
      state.nearArmed.set(driver.id, false);
      continue;
    }
    if (gap > STREET.nearRearm) {
      state.nearArmed.set(driver.id, true);
      continue;
    }
    const relative = Math.hypot(car.vx - other.vx, car.vy - other.vy);
    if (
      gap < STREET.nearGap &&
      state.nearArmed.get(driver.id) !== false &&
      Math.abs(car.speed) > STREET.nearMinSpeed &&
      relative > STREET.nearMinRelative &&
      !isAirborne(car) &&
      // No risk, no reward: not while invulnerable after a hit, and not while sliding on oil.
      state.health.invulnerable <= 0 &&
      state.oilTimer <= 0
    ) {
      state.nearArmed.set(driver.id, false);
      state.score.nearMisses++;
      award(state, STREET.nearPoints, events);
      events.push('near-miss');
    }
  }

  // Drifting scores continuously and keeps the combo alive.
  if (car.drifting) {
    const double = state.active.double > 0 ? 2 : 1;
    state.score.points += (STREET.driftPointsPerSecond / 60) * state.score.combo * double;
    state.score.comboTimer = Math.max(state.score.comboTimer, secondsToTicks(0.5));
  }

  // Energy cells and chains.
  const reach = state.active.magnet > 0 ? STREET.magnetRadius : STREET.cellRadius;
  for (const cell of state.cells) {
    if (cell.taken) {
      if (cell.respawn > 0 && --cell.respawn === 0) cell.taken = false;
      continue;
    }
    if (Math.hypot(cell.x - car.x, cell.y - car.y) > reach) continue;
    cell.taken = true;
    cell.respawn = STREET.cellRespawn;
    car.nitro = Math.min(100, car.nitro + STREET.cellNitro);
    const taken = (state.chainTaken.get(cell.chain) ?? 0) + 1;
    events.push('cell');
    if (taken >= STREET.chainLength) {
      state.chainTaken.set(cell.chain, 0);
      state.score.chains++;
      award(state, STREET.chainBonus, events);
      events.push('chain');
    } else {
      state.chainTaken.set(cell.chain, taken);
      award(state, STREET.cellPoints, events);
    }
  }
  // A chain only counts when its cells are taken in one pass: a respawned cell restarts it.
  for (const [chain, taken] of state.chainTaken) {
    if (taken > 0 && state.cells.filter((c) => c.chain === chain && !c.taken).length === STREET.chainLength) {
      state.chainTaken.set(chain, 0);
    }
  }

  // Power-ups.
  for (const power of state.powers) {
    if (power.taken) {
      if (power.respawn > 0 && --power.respawn === 0) power.taken = false;
      continue;
    }
    if (Math.hypot(power.x - car.x, power.y - car.y) > STREET.powerRadius) continue;
    power.taken = true;
    power.respawn = STREET.powerRespawn;
    // The shield lasts until it blocks a crash; the others run on a timer.
    state.active[power.kind] = power.kind === 'shield' ? 1 : STREET.powerDuration;
    events.push('power');
  }

  // The combo fades when nothing feeds it.
  if (state.score.comboTimer > 0 && --state.score.comboTimer === 0) loseCombo(state, events);
  return events;
}

export function wrecked(state: StreetState): boolean {
  return isDown(state.health);
}
