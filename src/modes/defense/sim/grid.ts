// Grid shifts: hold a substation yard through a shift while the sun moves
// and the wind gusts. Structures come from a data table; power flows only
// through linked, working nodes (see power.ts); things wear out and break,
// and the technician repairs them for scrap. Three machine roles attack:
// runners go for the core, saboteurs cut the grid, tanks soak fire.
// Pure and deterministic, in ticks.
import { STEP_SECONDS } from '../../../core/loop';
import { GridCursor, type CursorInput } from '../../../core/cursor';
import { hashSeed, Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import { hourAt, sunAt, windAt, windProfile, type WindProfile } from './environment';
import { solvePower, type PowerNode } from './power';

export const SHIFT_W = 20;
export const SHIFT_H = 13;

export type StructureKind = 'generator' | 'solar' | 'turbine' | 'battery' | 'pylon' | 'turret' | 'core';
export type BuildKind = Exclude<StructureKind, 'generator' | 'core'>;
export const BUILD_ORDER: readonly BuildKind[] = ['pylon', 'turret', 'solar', 'turbine', 'battery'];

export interface StructureSpec {
  readonly cost: number;
  readonly health: number;
  /** Peak output per second (scaled by sun or wind for those kinds). */
  readonly output: number;
  /** Draw per second when working; turrets draw more while firing. */
  readonly demand: number;
  readonly firingDemand: number;
  /** Condition lost per second while working. */
  readonly wear: number;
}

export const STRUCTURES: Readonly<Record<StructureKind, StructureSpec>> = {
  generator: { cost: 0, health: 30, output: 2.6, demand: 0, firingDemand: 0, wear: 0.006 },
  solar: { cost: 3, health: 10, output: 2.2, demand: 0, firingDemand: 0, wear: 0.0015 },
  turbine: { cost: 3, health: 10, output: 1.8, demand: 0, firingDemand: 0, wear: 0.004 },
  battery: { cost: 4, health: 12, output: 0, demand: 0, firingDemand: 0, wear: 0 },
  pylon: { cost: 1, health: 6, output: 0, demand: 0, firingDemand: 0, wear: 0 },
  turret: { cost: 4, health: 14, output: 0, demand: 0.3, firingDemand: 1.2, wear: 0.0025 },
  core: { cost: 0, health: 40, output: 0, demand: 1, firingDemand: 0, wear: 0 },
};

export const GRID_RULES = {
  linkRange: 3.2,
  battery: { capacity: 30, rate: 3 },
  turretRange: 4.8,
  turretEvery: secondsToTicks(0.45),
  turretDamage: 1,
  /** Below this condition a structure works at half strength. */
  wornAt: 0.35,
  repairTicks: secondsToTicks(1.5),
  repairCost: 1,
  rebuildCost: 2,
  refund: 0.5,
  startScrap: 22,
  scrapPerReset: 1,
  durationSeconds: 240,
  waveTimes: [30, 70, 110, 150, 190] as const,
  spawnEvery: secondsToTicks(0.9),
  /** An unpowered core has no shield and takes double damage. */
  unshieldedMultiplier: 2,
} as const;

export type EnemyRole = 'runner' | 'saboteur' | 'tank';

export const ROLES: Readonly<Record<EnemyRole, { health: number; speed: number; damage: number; every: number; reach: number }>> = {
  runner: { health: 2, speed: 2.2, damage: 2, every: secondsToTicks(1), reach: 1.2 },
  saboteur: { health: 3, speed: 1.6, damage: 2, every: secondsToTicks(0.8), reach: 1.1 },
  tank: { health: 9, speed: 0.9, damage: 4, every: secondsToTicks(1.2), reach: 1.4 },
};

export const WAVES: readonly (readonly EnemyRole[])[] = [
  ['runner', 'runner', 'runner', 'saboteur'],
  ['runner', 'runner', 'saboteur', 'saboteur', 'runner'],
  ['tank', 'runner', 'runner', 'saboteur', 'runner', 'saboteur'],
  ['runner', 'runner', 'runner', 'tank', 'saboteur', 'saboteur', 'runner'],
  ['tank', 'tank', 'runner', 'runner', 'saboteur', 'saboteur', 'runner', 'runner'],
];

import type { GridShiftId } from '../../../game/jobs';

/** Grid shifts, plus the campaign's later holds, which use the same rules. */
export type ShiftId = GridShiftId | 'd2-hold' | 'd3-hold';

interface ShiftVariant {
  readonly hours: readonly [number, number];
  readonly durationSeconds: number;
  /** Seconds into the shift when each wave arrives. */
  readonly waveTimes: readonly number[];
  readonly waves: readonly (readonly EnemyRole[])[];
  readonly startScrap: number;
}

export const SHIFT_VARIANTS: Readonly<Record<ShiftId, ShiftVariant>> = {
  'shift-dawn': { hours: [5, 12], durationSeconds: GRID_RULES.durationSeconds, waveTimes: GRID_RULES.waveTimes, waves: WAVES, startScrap: GRID_RULES.startScrap },
  'shift-dusk': { hours: [13, 20], durationSeconds: GRID_RULES.durationSeconds, waveTimes: GRID_RULES.waveTimes, waves: WAVES, startScrap: GRID_RULES.startScrap },
  // The Exchange at sunset: the dusk waves, a little more scrap.
  'd2-hold': { hours: [14, 21], durationSeconds: GRID_RULES.durationSeconds, waveTimes: GRID_RULES.waveTimes, waves: WAVES, startScrap: GRID_RULES.startScrap + 2 },
  // The finale: into the night, six waves ending with three tanks.
  'd3-hold': {
    hours: [17, 24],
    durationSeconds: 280,
    waveTimes: [30, 70, 110, 150, 190, 230],
    waves: [...WAVES, ['tank', 'tank', 'runner', 'runner', 'saboteur', 'tank', 'runner', 'saboteur', 'runner']],
    startScrap: GRID_RULES.startScrap + 4,
  },
};

export const SHIFT_HOURS: Readonly<Record<ShiftId, readonly [number, number]>> = Object.fromEntries(
  Object.entries(SHIFT_VARIANTS).map(([id, v]) => [id, v.hours]),
) as Record<ShiftId, readonly [number, number]>;

export const LAYOUT2 = {
  core: { x: 6, y: 6 },
  generator: { x: 2, y: 6 },
  crates: [
    { x: 10, y: 2 },
    { x: 10, y: 3 },
    { x: 10, y: 9 },
    { x: 10, y: 10 },
    { x: 15, y: 5 },
    { x: 15, y: 7 },
  ],
} as const;

export interface Structure {
  readonly id: number;
  readonly kind: StructureKind;
  readonly x: number;
  readonly y: number;
  health: number;
  /** Wear 0..1; at 0 the structure stops until repaired. */
  condition: number;
  /** Ticks left of a repair in progress. */
  repairing: number;
  cooldown: number;
  charge: number;
  powered: boolean;
  firing: boolean;
}

export interface Raider {
  readonly id: number;
  readonly role: EnemyRole;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  health: number;
  cooldown: number;
  /** Structure id a saboteur is after. */
  target: number | null;
}

export interface Tracer {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  age: number;
}

export interface ShiftState {
  readonly shift: ShiftId;
  readonly structures: Structure[];
  readonly raiders: Raider[];
  readonly tracers: Tracer[];
  readonly cursor: GridCursor;
  readonly blocked: Uint8Array;
  selected: BuildKind;
  scrap: number;
  ticks: number;
  readonly duration: number;
  wave: number;
  readonly queue: EnemyRole[];
  spawnTimer: number;
  links: ReadonlyArray<readonly [number, number]>;
  supply: number;
  demand: number;
  unmet: number;
  hour: number;
  sun: number;
  wind: number;
  nextId: number;
  resets: number;
  readonly rng: Rng;
  readonly windProfile: WindProfile;
  outcome: 'running' | 'held' | 'lost';
  version: number;
}

export interface ShiftInput extends CursorInput {
  readonly place: boolean;
  readonly remove: boolean;
  readonly repair: boolean;
  readonly cycle: boolean;
  readonly hoverCell?: { readonly x: number; readonly y: number };
  /** Pick a build type directly (tests, number keys later). */
  readonly select?: BuildKind;
}

export const IDLE_SHIFT: ShiftInput = { dx: 0, dy: 0, place: false, remove: false, repair: false, cycle: false };

export type ShiftEvent = 'place' | 'remove' | 'denied' | 'repair' | 'repaired' | 'broken' | 'worn' | 'shot' | 'reset' | 'wave' | 'core-hit' | 'brownout' | 'held' | 'lost';

const cellIndex = (x: number, y: number): number => y * SHIFT_W + x;

export function createShift(shift: ShiftId, seed: number, extraScrap = 0): ShiftState {
  const variant = SHIFT_VARIANTS[shift];
  const blocked = new Uint8Array(SHIFT_W * SHIFT_H);
  for (const c of LAYOUT2.crates) blocked[cellIndex(c.x, c.y)] = 1;
  const state: ShiftState = {
    shift,
    structures: [],
    raiders: [],
    tracers: [],
    cursor: new GridCursor(LAYOUT2.generator.x + 1, LAYOUT2.generator.y, SHIFT_W, SHIFT_H),
    blocked,
    selected: 'pylon',
    scrap: variant.startScrap + extraScrap,
    ticks: 0,
    duration: secondsToTicks(variant.durationSeconds),
    wave: 0,
    queue: [],
    spawnTimer: 0,
    links: [],
    supply: 0,
    demand: 0,
    unmet: 0,
    hour: SHIFT_HOURS[shift][0],
    sun: 0,
    wind: 0,
    nextId: 1,
    resets: 0,
    rng: new Rng(seed ^ hashSeed(shift)),
    windProfile: windProfile(seed ^ 0x5bd1),
    outcome: 'running',
    version: 0,
  };
  addStructure(state, 'core', LAYOUT2.core.x, LAYOUT2.core.y);
  addStructure(state, 'generator', LAYOUT2.generator.x, LAYOUT2.generator.y);
  solve(state);
  return state;
}

function addStructure(state: ShiftState, kind: StructureKind, x: number, y: number): Structure {
  const s: Structure = {
    id: state.nextId++,
    kind,
    x,
    y,
    health: STRUCTURES[kind].health,
    condition: 1,
    repairing: 0,
    cooldown: 0,
    charge: 0,
    powered: false,
    firing: false,
  };
  state.structures.push(s);
  return s;
}

export function structureAt(state: ShiftState, x: number, y: number): Structure | undefined {
  return state.structures.find((s) => s.x === x && s.y === y);
}

export function core(state: ShiftState): Structure {
  return state.structures.find((s) => s.kind === 'core') as Structure;
}

/** Working: not broken, not worn out, not mid-repair. */
export function isWorking(s: Structure): boolean {
  return s.health > 0 && s.condition > 0 && s.repairing === 0;
}

function strength(s: Structure): number {
  return s.condition < GRID_RULES.wornAt ? 0.5 : 1;
}

/** Recompute the power networks from the structures and the weather. */
function solve(state: ShiftState): void {
  const nodes: PowerNode[] = state.structures.map((s) => {
    const spec = STRUCTURES[s.kind];
    const working = isWorking(s);
    let output = 0;
    if (working) {
      if (s.kind === 'generator') output = spec.output * strength(s);
      else if (s.kind === 'solar') output = spec.output * state.sun * strength(s);
      else if (s.kind === 'turbine') output = spec.output * state.wind * strength(s);
    }
    const demand = !working ? 0 : s.kind === 'turret' ? (s.firing ? spec.firingDemand : spec.demand) : spec.demand;
    const corePos = LAYOUT2.core;
    return {
      id: s.id,
      x: s.x,
      y: s.y,
      // The core always links (it is the heart of the yard), even when it is under strain.
      online: working || s.kind === 'core',
      output,
      demand,
      priority: s.kind === 'core' ? 0 : 1 + Math.hypot(s.x - corePos.x, s.y - corePos.y) / 100,
      ...(s.kind === 'battery' ? { battery: { charge: s.charge, capacity: GRID_RULES.battery.capacity, rate: GRID_RULES.battery.rate } } : {}),
    };
  });
  const result = solvePower(nodes, GRID_RULES.linkRange, STEP_SECONDS);
  for (const s of state.structures) {
    s.powered = result.powered.has(s.id);
    const c = result.charge.get(s.id);
    if (c !== undefined) s.charge = c;
  }
  state.links = result.links;
  state.supply = result.supply;
  state.demand = result.demand;
  state.unmet = result.unmet;
}

function buildAt(state: ShiftState, x: number, y: number, events: ShiftEvent[]): void {
  const kind = state.selected;
  const cost = STRUCTURES[kind].cost;
  const free = !state.blocked[cellIndex(x, y)] && !structureAt(state, x, y);
  const occupied = state.raiders.some((r) => Math.abs(r.x - x) < 0.6 && Math.abs(r.y - y) < 0.6);
  if (!free || occupied || state.scrap < cost) {
    events.push('denied');
    return;
  }
  state.scrap -= cost;
  addStructure(state, kind, x, y);
  events.push('place');
}

function removeAt(state: ShiftState, x: number, y: number, events: ShiftEvent[]): void {
  const s = structureAt(state, x, y);
  if (!s || s.kind === 'core' || s.kind === 'generator') {
    events.push('denied');
    return;
  }
  state.structures.splice(state.structures.indexOf(s), 1);
  // Half back for a working structure, nothing for a wreck.
  if (s.health > 0) state.scrap += Math.floor(STRUCTURES[s.kind].cost * GRID_RULES.refund);
  events.push('remove');
}

function repairAt(state: ShiftState, x: number, y: number, events: ShiftEvent[]): void {
  const s = structureAt(state, x, y);
  if (!s || s.repairing > 0 || (s.health >= STRUCTURES[s.kind].health && s.condition >= 1)) {
    events.push('denied');
    return;
  }
  const cost = s.health <= 0 ? GRID_RULES.rebuildCost : GRID_RULES.repairCost;
  if (state.scrap < cost) {
    events.push('denied');
    return;
  }
  state.scrap -= cost;
  s.repairing = GRID_RULES.repairTicks;
  events.push('repair');
}

function damageStructure(state: ShiftState, s: Structure, amount: number, events: ShiftEvent[]): void {
  if (s.health <= 0) return;
  const unshielded = s.kind === 'core' && !s.powered;
  s.health = Math.max(0, s.health - amount * (unshielded ? GRID_RULES.unshieldedMultiplier : 1));
  if (s.kind === 'core') events.push('core-hit');
  else if (s.health === 0) events.push('broken');
}

/** Breadth-first steps toward a goal cell over open ground (structures are walkable). */
function flowToward(state: ShiftState, gx: number, gy: number): Int16Array {
  const next = new Int16Array(SHIFT_W * SHIFT_H).fill(-1);
  const goal = cellIndex(gx, gy);
  next[goal] = goal;
  const queue = [goal];
  while (queue.length > 0) {
    const current = queue.shift() as number;
    const cx = current % SHIFT_W;
    const cy = Math.floor(current / SHIFT_W);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= SHIFT_W || ny >= SHIFT_H) continue;
      const n = cellIndex(nx, ny);
      if (next[n] !== -1 || state.blocked[n]) continue;
      next[n] = current;
      queue.push(n);
    }
  }
  return next;
}

function spawnRaider(state: ShiftState, role: EnemyRole): void {
  const rows = [1, 3, 5, 7, 9, 11].filter((row) => !state.blocked[cellIndex(SHIFT_W - 1, row)]);
  const row = state.rng.pick(rows);
  const x = SHIFT_W - 1;
  state.raiders.push({ id: state.nextId++, role, x, y: row, prevX: x, prevY: row, health: ROLES[role].health, cooldown: 0, target: null });
}

/** What a saboteur goes for: the nearest pylon or battery, else any outlying structure. */
function sabotageTarget(state: ShiftState, r: Raider): Structure | null {
  const candidates = state.structures.filter((s) => s.health > 0 && s.kind !== 'core' && s.kind !== 'generator');
  const preferred = candidates.filter((s) => s.kind === 'pylon' || s.kind === 'battery');
  const pool = preferred.length > 0 ? preferred : candidates;
  let best: Structure | null = null;
  let bestD = Infinity;
  for (const s of pool) {
    const d = Math.hypot(s.x - r.x, s.y - r.y);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

export function stepShift(state: ShiftState, input: ShiftInput): ShiftEvent[] {
  if (state.outcome !== 'running') return [];
  const events: ShiftEvent[] = [];
  const dt = STEP_SECONDS;
  state.ticks++;

  // --- Weather and clock ---
  const [start, end] = SHIFT_HOURS[state.shift];
  state.hour = hourAt(start, end, state.ticks, state.duration);
  state.sun = sunAt(state.hour);
  state.wind = windAt(state.windProfile, state.ticks * dt);

  // --- Building ---
  if (input.select) state.selected = input.select;
  if (input.cycle) state.selected = BUILD_ORDER[(BUILD_ORDER.indexOf(state.selected) + 1) % BUILD_ORDER.length] as BuildKind;
  if (input.hoverCell) state.cursor.moveTo(input.hoverCell.x, input.hoverCell.y);
  state.cursor.step(input);
  const { x: cx, y: cy } = state.cursor;
  if (input.place) buildAt(state, cx, cy, events);
  if (input.remove) removeAt(state, cx, cy, events);
  if (input.repair) repairAt(state, cx, cy, events);

  // --- Repairs and wear ---
  for (const s of state.structures) {
    if (s.repairing > 0) {
      if (--s.repairing === 0) {
        s.health = STRUCTURES[s.kind].health;
        s.condition = 1;
        events.push('repaired');
      }
      continue;
    }
    const spec = STRUCTURES[s.kind];
    const working = isWorking(s) && (s.kind === 'turret' ? s.firing : spec.output > 0);
    if (working && spec.wear > 0) {
      const before = s.condition;
      s.condition = Math.max(0, s.condition - spec.wear * dt);
      if (before >= GRID_RULES.wornAt && s.condition < GRID_RULES.wornAt) events.push('worn');
    }
  }

  const hadUnmet = state.unmet > 0;
  solve(state);
  if (!hadUnmet && state.unmet > 0) events.push('brownout');

  // --- Waves ---
  const variant = SHIFT_VARIANTS[state.shift];
  const waveTime = variant.waveTimes[state.wave];
  if (waveTime !== undefined && state.ticks >= secondsToTicks(waveTime)) {
    state.queue.push(...(variant.waves[state.wave] ?? []));
    state.wave++;
    events.push('wave');
  }
  if (state.queue.length > 0 && --state.spawnTimer <= 0) {
    spawnRaider(state, state.queue.shift() as EnemyRole);
    state.spawnTimer = GRID_RULES.spawnEvery;
  }

  // --- Raiders ---
  const coreS = core(state);
  const coreFlow = flowToward(state, coreS.x, coreS.y);
  const targetFlows = new Map<number, Int16Array>();
  for (const r of state.raiders) {
    r.prevX = r.x;
    r.prevY = r.y;
    const role = ROLES[r.role];
    if (r.cooldown > 0) r.cooldown--;
    let goal: Structure = coreS;
    if (r.role === 'saboteur') {
      const current = state.structures.find((s) => s.id === r.target && s.health > 0);
      const target = current ?? sabotageTarget(state, r);
      r.target = target?.id ?? null;
      if (target) goal = target;
    }
    const dist = Math.hypot(goal.x - r.x, goal.y - r.y);
    if (dist <= role.reach) {
      if (r.cooldown === 0) {
        r.cooldown = role.every;
        damageStructure(state, goal, role.damage, events);
      }
      continue;
    }
    let flow = coreFlow;
    if (goal !== coreS) {
      flow = targetFlows.get(goal.id) ?? flowToward(state, goal.x, goal.y);
      targetFlows.set(goal.id, flow);
    }
    const here = cellIndex(Math.max(0, Math.min(SHIFT_W - 1, Math.round(r.x))), Math.max(0, Math.min(SHIFT_H - 1, Math.round(r.y))));
    const step = flow[here] ?? -1;
    const tx = step >= 0 ? step % SHIFT_W : goal.x;
    const ty = step >= 0 ? Math.floor(step / SHIFT_W) : goal.y;
    const dx = tx - r.x;
    const dy = ty - r.y;
    const d = Math.hypot(dx, dy);
    if (d > 1e-6) {
      const move = Math.min(role.speed * dt, d);
      r.x += (dx / d) * move;
      r.y += (dy / d) * move;
    }
  }

  // --- Turrets: fire only when powered and working ---
  for (const s of state.structures) {
    if (s.kind !== 'turret') continue;
    if (s.cooldown > 0) s.cooldown--;
    s.firing = false;
    if (!s.powered || !isWorking(s)) continue;
    let target: Raider | null = null;
    let best: number = GRID_RULES.turretRange;
    for (const r of state.raiders) {
      const d = Math.hypot(r.x - s.x, r.y - s.y);
      if (r.health > 0 && d <= best) {
        best = d;
        target = r;
      }
    }
    if (!target) continue;
    s.firing = true;
    if (s.cooldown > 0) continue;
    s.cooldown = Math.round(GRID_RULES.turretEvery / strength(s));
    target.health -= GRID_RULES.turretDamage;
    state.tracers.push({ fromX: s.x, fromY: s.y, toX: target.x, toY: target.y, age: 0 });
    events.push('shot');
    if (target.health <= 0) {
      state.resets++;
      state.scrap += GRID_RULES.scrapPerReset;
      events.push('reset');
    }
  }
  for (let i = state.raiders.length - 1; i >= 0; i--) if ((state.raiders[i] as Raider).health <= 0) state.raiders.splice(i, 1);
  for (let i = state.tracers.length - 1; i >= 0; i--) {
    const t = state.tracers[i] as Tracer;
    if (++t.age > 8) state.tracers.splice(i, 1);
  }

  // --- Outcome ---
  if (coreS.health <= 0) {
    state.outcome = 'lost';
    events.push('lost');
  } else if (state.ticks >= state.duration && state.raiders.length === 0 && state.queue.length === 0) {
    state.outcome = 'held';
    events.push('held');
  }
  if (events.length > 0 || state.ticks % 6 === 0) state.version++;
  return events;
}
