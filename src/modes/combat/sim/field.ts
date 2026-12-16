// Field calls: on-foot combat across several blocks around the market plaza.
// Two disconnector weapons with magazines and reloads, a thrown surge charge
// whose blast falls off with distance and is stopped by cover, three kinds
// of corrupted machine (drone, sentry, armoured brute) that navigate around
// buildings, armour, pickups, and the Trace meter: the corporation noticing
// the fight and sending more. Nothing is lethal: machines power down.
// Pure and deterministic, in ticks.
import { STEP_SECONDS } from '../../../core/loop';
import { hashSeed, Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import { PITCH, ROAD_WIDTH, type District, type Point } from '../../../content/district';
import { createHealth, isDown, tickHealth, type Health } from '../../../game/damage';
import { box, StaticWorld, type Box } from '../../../physics/collide';
import { buildNavGrid, cellCentre, flowDirection, flowTo, isFree, type FlowField, type NavGrid } from '../../../physics/nav';
import { blastDamage } from '../../../physics/occlusion';
import { createRunner, RUNNER, stepRunner, type RunnerState } from './runner';

export type WeaponId = 'beam' | 'scatter';
export type EnemyKind = 'drone' | 'sentry' | 'brute';
/** Field calls, plus the campaign's later purges, which use the same rules. */
export type FieldCall = 'call-sweep' | 'call-salvage' | 'call-runner' | 'd2-purge' | 'd3-purge';
export type FieldObjective = 'sweep' | 'salvage' | 'runner';

export const WEAPONS: Readonly<
  Record<WeaponId, { mag: number; reloadTicks: number; fireEvery: number; range: number; pellets: number; spread: number; damage: number }>
> = {
  beam: { mag: 14, reloadTicks: secondsToTicks(1.1), fireEvery: secondsToTicks(0.2), range: 16, pellets: 1, spread: 0, damage: 1 },
  scatter: { mag: 5, reloadTicks: secondsToTicks(1.7), fireEvery: secondsToTicks(0.6), range: 8, pellets: 5, spread: 0.32, damage: 1 },
};

export const ENEMIES: Readonly<
  Record<EnemyKind, { health: number; speed: number; radius: number; sight: number; meleeDamage: number; meleeEvery: number }>
> = {
  drone: { health: 3, speed: 3.4, radius: 0.5, sight: 20, meleeDamage: 12, meleeEvery: secondsToTicks(0.9) },
  sentry: { health: 4, speed: 1.9, radius: 0.55, sight: 22, meleeDamage: 6, meleeEvery: secondsToTicks(1.2) },
  brute: { health: 10, speed: 2.3, radius: 0.9, sight: 18, meleeDamage: 14, meleeEvery: secondsToTicks(1.2) },
};

export const FIELD = {
  playerRadius: 0.45,
  walkSpeed: 6.5,
  acceleration: 40,
  dashSpeed: 16,
  dashTicks: secondsToTicks(0.15),
  dashCooldownTicks: secondsToTicks(0.9),
  health: 100,
  armourMax: 50,
  /** Armour takes this share of every hit while it lasts. */
  armourAbsorb: 0.5,
  beamWidth: 0.35,
  chargeSpeed: 15,
  chargeMaxThrow: 14,
  chargeFuse: secondsToTicks(0.9),
  chargeRadius: 5,
  chargeDamage: 7,
  chargeSelfDamage: 30,
  chargesMax: 4,
  sentryRangeMin: 8,
  sentryRangeMax: 13,
  sentryFireEvery: secondsToTicks(1.6),
  boltSpeed: 14,
  boltDamage: 10,
  boltLife: secondsToTicks(2),
  bruteChargeSpeed: 9,
  bruteChargeTicks: secondsToTicks(0.8),
  bruteChargeCooldown: secondsToTicks(4),
  bruteChargeDamage: 20,
  /** A brute's front plate takes this share of damage. */
  bruteFrontArmour: 0.34,
  powerDownTicks: secondsToTicks(0.8),
  flowEvery: 15,
  pickupRadius: 1.6,
  traceShot: 0.6,
  traceBlast: 12,
  traceSeenPerTick: 0.05,
  traceDecayPerSecond: 6,
  traceQuietTicks: secondsToTicks(3),
  traceHunt: 34,
  traceLockdown: 67,
  reinforceEvery: secondsToTicks(12),
  reinforceCap: 6,
  salvageLimitSeconds: 180,
  shards: 6,
  extractRadius: 3,
} as const;

export const SWEEP_WAVES: readonly (readonly EnemyKind[])[] = [
  ['drone', 'drone', 'drone', 'sentry'],
  ['drone', 'drone', 'sentry', 'sentry', 'brute'],
  ['drone', 'drone', 'drone', 'drone', 'sentry', 'sentry', 'brute'],
];
export const SALVAGE_GUARDS: readonly EnemyKind[] = ['drone', 'drone', 'sentry', 'sentry', 'brute'];

interface FieldVariant {
  readonly objective: FieldObjective;
  /** Sweep: waves in order. Salvage: one wave of guards. */
  readonly waves: readonly (readonly EnemyKind[])[];
  readonly shards: number;
  readonly limitSeconds: number;
}

export const FIELD_VARIANTS: Readonly<Record<FieldCall, FieldVariant>> = {
  'call-sweep': { objective: 'sweep', waves: SWEEP_WAVES, shards: 0, limitSeconds: 0 },
  'call-salvage': { objective: 'salvage', waves: [SALVAGE_GUARDS], shards: FIELD.shards, limitSeconds: FIELD.salvageLimitSeconds },
  // Chase a runner with a corrupted implant until they stop, then reset it. A few machines get in the way.
  'call-runner': { objective: 'runner', waves: [['drone', 'drone', 'sentry']], shards: 0, limitSeconds: RUNNER.limitSeconds },
  // The Exchange: memory shards across the trading floor, more guards.
  // M7 balance: one more shard (a bot finished five in 40 of 200 seconds at full health).
  'd2-purge': { objective: 'salvage', waves: [['drone', 'drone', 'drone', 'sentry', 'sentry', 'brute']], shards: 6, limitSeconds: 190 },
  // Summit: the glass gardens, four waves ending with two brutes.
  'd3-purge': {
    objective: 'sweep',
    waves: [...SWEEP_WAVES, ['brute', 'drone', 'drone', 'sentry', 'brute', 'drone']],
    shards: 0,
    limitSeconds: 0,
  },
};

/** Garage bonuses for the field. */
export interface FieldLoadout {
  readonly startArmour: number;
  readonly extraCharges: number;
  /** Multiplier on the time limit (assist mode); 1 when omitted. */
  readonly timeScale?: number;
}

export interface Enemy {
  readonly id: number;
  readonly kind: EnemyKind;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  health: number;
  facingX: number;
  facingY: number;
  lastSeen: Point | null;
  seesPlayer: boolean;
  cooldown: number;
  attackCooldown: number;
  chargeLeft: number;
  chargeX: number;
  chargeY: number;
  poweringDown: number;
  patrol: Point | null;
  /** Spawned by Trace, not part of a wave. */
  readonly reinforcement: boolean;
}

export interface Bolt {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  readonly vx: number;
  readonly vy: number;
  life: number;
}

export interface Charge {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  travel: number;
  fuse: number;
}

export interface Flash {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  age: number;
}

export interface Blast {
  readonly x: number;
  readonly y: number;
  age: number;
}

export type PickupKind = 'armour' | 'charges' | 'repair' | 'shard';

export interface Pickup {
  readonly x: number;
  readonly y: number;
  readonly kind: PickupKind;
  taken: boolean;
}

export interface WeaponState {
  mag: number;
  reloading: number;
}

export interface FieldState {
  readonly call: FieldCall;
  readonly objective: FieldObjective;
  readonly waves: readonly (readonly EnemyKind[])[];
  readonly shardGoal: number;
  /** Runner calls: the person being chased; null otherwise. */
  readonly runner: RunnerState | null;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  readonly health: Health;
  armour: number;
  weapon: WeaponId;
  readonly weapons: Record<WeaponId, WeaponState>;
  fireCooldown: number;
  charges: number;
  dashLeft: number;
  dashCooldown: number;
  readonly enemies: Enemy[];
  readonly bolts: Bolt[];
  readonly thrown: Charge[];
  readonly flashes: Flash[];
  readonly blasts: Blast[];
  readonly pickups: Pickup[];
  trace: number;
  quiet: number;
  reinforceTimer: number;
  wave: number;
  readonly queue: EnemyKind[];
  spawnTimer: number;
  shards: number;
  readonly extraction: Point;
  readonly spawns: readonly Point[];
  readonly bounds: Box;
  resets: number;
  ticks: number;
  readonly limit: number;
  nextId: number;
  outcome: 'running' | 'done' | 'down' | 'timeout';
}

export interface FieldWorld {
  readonly world: StaticWorld;
  readonly nav: NavGrid;
  readonly bruteNav: NavGrid;
  readonly rng: Rng;
  flow: FlowField | null;
  bruteFlow: FlowField | null;
  flowAge: number;
}

export interface FieldInput {
  readonly moveX: number;
  readonly moveY: number;
  /** Aim direction; (0, 0) = aim where walking. */
  readonly aimX: number;
  readonly aimY: number;
  /** True when aiming with a stick: a little aim assistance is applied. */
  readonly assist: boolean;
  readonly fire: boolean;
  readonly dash: boolean;
  readonly special: boolean;
  readonly reload: boolean;
  readonly swap: boolean;
  /** How far to throw a charge (metres); the maximum when omitted. */
  readonly throwRange?: number;
}

export const IDLE_FIELD: FieldInput = {
  moveX: 0,
  moveY: 0,
  aimX: 0,
  aimY: 0,
  assist: false,
  fire: false,
  dash: false,
  special: false,
  reload: false,
  swap: false,
};

export type FieldEvent =
  | 'fire'
  | 'scatter'
  | 'hit'
  | 'plate'
  | 'reset'
  | 'reload'
  | 'reloaded'
  | 'swap'
  | 'empty'
  | 'throw'
  | 'boom'
  | 'hurt'
  | 'armour-hit'
  | 'dash'
  | 'bolt'
  | 'brute-charge'
  | 'pickup'
  | 'shard'
  | 'wave'
  | 'trace-up'
  | 'reinforce'
  | 'extract-open'
  | 'runner-spent'
  | 'runner-reset'
  | 'done'
  | 'down';

/** The play area: the plaza and the blocks around it. */
export function fieldBounds(district: District): Box {
  const cx = (district.plaza.minX + district.plaza.maxX) / 2;
  const cy = (district.plaza.minY + district.plaza.maxY) / 2;
  const half = PITCH * 1.5 + ROAD_WIDTH / 2 - 1;
  return box(cx, cy, half * 2, half * 2);
}

function spawnPoints(nav: NavGrid, bounds: Box): Point[] {
  const out: Point[] = [];
  const inset = 3;
  for (let t = bounds.minX + inset; t <= bounds.maxX - inset; t += 4) {
    out.push({ x: t, y: bounds.minY + inset }, { x: t, y: bounds.maxY - inset });
  }
  for (let t = bounds.minY + inset + 4; t <= bounds.maxY - inset - 4; t += 4) {
    out.push({ x: bounds.minX + inset, y: t }, { x: bounds.maxX - inset, y: t });
  }
  return out.filter((p) => {
    const c = Math.floor((p.x - nav.bounds.minX) / nav.cell) + Math.floor((p.y - nav.bounds.minY) / nav.cell) * nav.cols;
    return isFree(nav, c);
  });
}

/** Free cells, spread out, for pickups and shards. */
function scatterPoints(rng: Rng, nav: NavGrid, count: number, avoid: readonly Point[], minGap: number): Point[] {
  const out: Point[] = [];
  for (let attempt = 0; attempt < 4000 && out.length < count; attempt++) {
    const index = rng.int(0, nav.blocked.length - 1);
    if (!isFree(nav, index)) continue;
    const p = cellCentre(nav, index);
    if ([...avoid, ...out].some((q) => Math.hypot(q.x - p.x, q.y - p.y) < minGap)) continue;
    out.push(p);
  }
  return out;
}

export function createField(
  call: FieldCall,
  district: District,
  seed: number,
  loadout: FieldLoadout = { startArmour: 0, extraCharges: 0 },
): { state: FieldState; world: FieldWorld } {
  const variant = FIELD_VARIANTS[call];
  const rng = new Rng(seed ^ hashSeed(call));
  const bounds = fieldBounds(district);
  const world = new StaticWorld(district.solids);
  const nav = buildNavGrid(world, bounds, ENEMIES.drone.radius);
  const bruteNav = buildNavGrid(world, bounds, ENEMIES.brute.radius);
  const start = { x: (district.plaza.minX + district.plaza.maxX) / 2, y: (district.plaza.minY + district.plaza.maxY) / 2 - 3 };
  const spawns = spawnPoints(bruteNav, bounds);
  const pickups: Pickup[] = [];
  const kinds: PickupKind[] = ['armour', 'charges', 'repair', 'armour', 'charges'];
  scatterPoints(rng, nav, kinds.length, [start], 14).forEach((p, i) => pickups.push({ ...p, kind: kinds[i] as PickupKind, taken: false }));
  if (variant.objective === 'salvage') {
    scatterPoints(rng, nav, variant.shards, [start, ...pickups], 16).forEach((p) => pickups.push({ ...p, kind: 'shard', taken: false }));
  }
  // Extraction: the spawn point farthest from the start.
  let extraction = spawns[0] ?? start;
  for (const p of spawns) if (Math.hypot(p.x - start.x, p.y - start.y) > Math.hypot(extraction.x - start.x, extraction.y - start.y)) extraction = p;

  const state: FieldState = {
    call,
    objective: variant.objective,
    waves: variant.waves,
    shardGoal: variant.shards,
    runner: variant.objective === 'runner' ? createRunner(scatterPoints(rng, nav, 1, [start, ...pickups], RUNNER.startGap)[0] ?? spawns[0] ?? start) : null,
    x: start.x,
    y: start.y,
    prevX: start.x,
    prevY: start.y,
    vx: 0,
    vy: 0,
    aimX: 0,
    aimY: 1,
    health: createHealth(FIELD.health),
    armour: Math.min(FIELD.armourMax, loadout.startArmour),
    weapon: 'beam',
    weapons: { beam: { mag: WEAPONS.beam.mag, reloading: 0 }, scatter: { mag: WEAPONS.scatter.mag, reloading: 0 } },
    fireCooldown: 0,
    charges: Math.min(FIELD.chargesMax, 2 + loadout.extraCharges),
    dashLeft: 0,
    dashCooldown: 0,
    enemies: [],
    bolts: [],
    thrown: [],
    flashes: [],
    blasts: [],
    pickups,
    trace: 0,
    quiet: 0,
    reinforceTimer: FIELD.reinforceEvery,
    wave: 0,
    queue: [...(variant.waves[0] ?? [])],
    spawnTimer: secondsToTicks(1),
    shards: 0,
    extraction,
    spawns,
    bounds,
    resets: 0,
    ticks: 0,
    limit: variant.limitSeconds > 0 ? secondsToTicks(variant.limitSeconds * (loadout.timeScale ?? 1)) : Number.POSITIVE_INFINITY,
    nextId: 1,
    outcome: 'running',
  };
  return { state, world: { world, nav, bruteNav, rng, flow: null, bruteFlow: null, flowAge: 0 } };
}

function clampToBounds(state: FieldState, x: number, y: number, r: number): [number, number] {
  const b = state.bounds;
  return [Math.min(b.maxX - r, Math.max(b.minX + r, x)), Math.min(b.maxY - r, Math.max(b.minY + r, y))];
}

/**
 * Stick aim assistance: bend the aim toward the nearest visible machine within
 * a narrow cone, so a thumbstick can hit what a mouse would. Pure.
 */
export function assistAim(
  px: number,
  py: number,
  aimX: number,
  aimY: number,
  enemies: readonly Enemy[],
  world: StaticWorld,
  cone = 0.18,
  range = 18,
): { x: number; y: number } {
  const al = Math.hypot(aimX, aimY);
  if (al < 1e-6) return { x: aimX, y: aimY };
  const ax = aimX / al;
  const ay = aimY / al;
  let best: { x: number; y: number } | null = null;
  let bestAngle = cone;
  for (const e of enemies) {
    if (e.poweringDown > 0) continue;
    const dx = e.x - px;
    const dy = e.y - py;
    const d = Math.hypot(dx, dy);
    if (d > range || d < 1e-6) continue;
    const angle = Math.acos(Math.max(-1, Math.min(1, (dx * ax + dy * ay) / d)));
    if (angle < bestAngle && world.sees(px, py, e.x, e.y)) {
      bestAngle = angle;
      best = { x: dx / d, y: dy / d };
    }
  }
  return best ?? { x: ax, y: ay };
}

function spawnEnemy(state: FieldState, w: FieldWorld, kind: EnemyKind, reinforcement: boolean): boolean {
  // Far from the player, and preferably out of sight.
  const far = state.spawns.filter((p) => Math.hypot(p.x - state.x, p.y - state.y) >= 18);
  if (far.length === 0) return false;
  const hidden = far.filter((p) => !w.world.sees(p.x, p.y, state.x, state.y));
  const pool = hidden.length > 0 ? hidden : far;
  const at = w.rng.pick(pool);
  state.enemies.push({
    id: state.nextId++,
    kind,
    x: at.x,
    y: at.y,
    prevX: at.x,
    prevY: at.y,
    health: ENEMIES[kind].health,
    facingX: 0,
    facingY: 1,
    // Sweeps and reinforcements come for the technician; salvage guards patrol.
    lastSeen: reinforcement || state.objective === 'sweep' ? { x: state.x, y: state.y } : null,
    seesPlayer: false,
    cooldown: kind === 'sentry' ? FIELD.sentryFireEvery : 0,
    attackCooldown: ENEMIES[kind].meleeEvery,
    chargeLeft: 0,
    chargeX: 0,
    chargeY: 0,
    poweringDown: 0,
    patrol: null,
    reinforcement,
  });
  return true;
}

/** Damage to the player: armour takes its share first. */
function hurtPlayer(state: FieldState, amount: number, events: FieldEvent[]): void {
  if (amount <= 0 || isDown(state.health) || state.health.invulnerable > 0) return;
  const absorbed = Math.min(state.armour, amount * FIELD.armourAbsorb);
  state.armour -= absorbed;
  const rest = amount - absorbed;
  state.health.hp = Math.max(0, state.health.hp - rest);
  state.health.invulnerable = 12;
  events.push(absorbed > 0 ? 'armour-hit' : 'hurt');
}

function damageEnemy(state: FieldState, enemy: Enemy, amount: number, fromX: number, fromY: number, events: FieldEvent[]): void {
  if (enemy.poweringDown > 0) return;
  let dealt = amount;
  if (enemy.kind === 'brute') {
    // The front plate: a hit arriving against the brute's facing is mostly stopped.
    const dx = fromX - enemy.x;
    const dy = fromY - enemy.y;
    const d = Math.hypot(dx, dy) || 1;
    if ((dx * enemy.facingX + dy * enemy.facingY) / d > 0.5) {
      dealt *= FIELD.bruteFrontArmour;
      events.push('plate');
    }
  }
  enemy.health -= dealt;
  enemy.lastSeen = { x: state.x, y: state.y };
  events.push('hit');
  if (enemy.health <= 1e-9) {
    enemy.poweringDown = FIELD.powerDownTicks;
    state.resets++;
    events.push('reset');
  }
}

/** Nearest machine along a ray, stopping at the first wall. */
function rayTarget(state: FieldState, w: FieldWorld, ax: number, ay: number, range: number): { enemy: Enemy | null; length: number } {
  const wall = w.world.raycast(state.x, state.y, state.x + ax * range, state.y + ay * range);
  let length = wall === null ? range : wall * range;
  let enemy: Enemy | null = null;
  for (const e of state.enemies) {
    if (e.poweringDown > 0) continue;
    const rx = e.x - state.x;
    const ry = e.y - state.y;
    const along = rx * ax + ry * ay;
    if (along <= 0 || along > length) continue;
    if (Math.abs(rx * ay - ry * ax) <= ENEMIES[e.kind].radius + FIELD.beamWidth) {
      length = along;
      enemy = e;
    }
  }
  return { enemy, length };
}

function raiseTrace(state: FieldState, amount: number, events: FieldEvent[]): void {
  const before = state.trace;
  state.trace = Math.min(100, state.trace + amount);
  for (const level of [FIELD.traceHunt, FIELD.traceLockdown]) {
    if (before < level && state.trace >= level) events.push('trace-up');
  }
}

export function traceLevel(trace: number): 0 | 1 | 2 {
  return trace >= FIELD.traceLockdown ? 2 : trace >= FIELD.traceHunt ? 1 : 0;
}

export function stepField(state: FieldState, w: FieldWorld, input: FieldInput): FieldEvent[] {
  if (state.outcome !== 'running') return [];
  const events: FieldEvent[] = [];
  const dt = STEP_SECONDS;
  state.ticks++;
  tickHealth(state.health);
  state.prevX = state.x;
  state.prevY = state.y;

  // --- Movement and aim ---
  let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
  let my = Number.isFinite(input.moveY) ? input.moveY : 0;
  const ml = Math.hypot(mx, my);
  if (ml > 1) {
    mx /= ml;
    my /= ml;
  }
  const al = Math.hypot(input.aimX, input.aimY);
  if (Number.isFinite(al) && al > 0.2) {
    const aim = input.assist ? assistAim(state.x, state.y, input.aimX, input.aimY, state.enemies, w.world) : { x: input.aimX / al, y: input.aimY / al };
    state.aimX = aim.x;
    state.aimY = aim.y;
  } else if (ml > 0.2) {
    const n = Math.hypot(mx, my);
    state.aimX = mx / n;
    state.aimY = my / n;
  }
  if (state.dashCooldown > 0) state.dashCooldown--;
  if (input.dash && state.dashCooldown === 0 && state.dashLeft === 0) {
    state.dashLeft = FIELD.dashTicks;
    state.dashCooldown = FIELD.dashCooldownTicks;
    events.push('dash');
  }
  if (state.dashLeft > 0) {
    state.dashLeft--;
    const n = ml > 0.2 ? Math.hypot(mx, my) : 1;
    state.vx = (ml > 0.2 ? mx / n : state.aimX) * FIELD.dashSpeed;
    state.vy = (ml > 0.2 ? my / n : state.aimY) * FIELD.dashSpeed;
  } else {
    const maxDelta = FIELD.acceleration * dt;
    const dvx = mx * FIELD.walkSpeed - state.vx;
    const dvy = my * FIELD.walkSpeed - state.vy;
    const dl = Math.hypot(dvx, dvy);
    const k = dl > maxDelta ? maxDelta / dl : 1;
    state.vx += dvx * k;
    state.vy += dvy * k;
  }
  const moved = w.world.moveCircle(state.x, state.y, state.vx * dt, state.vy * dt, FIELD.playerRadius);
  [state.x, state.y] = clampToBounds(state, moved.x, moved.y, FIELD.playerRadius);

  // --- Weapons ---
  if (input.swap) {
    // Swapping cancels a reload in progress: it never refills the other weapon.
    state.weapons[state.weapon].reloading = 0;
    state.weapon = state.weapon === 'beam' ? 'scatter' : 'beam';
    state.fireCooldown = Math.max(state.fireCooldown, 10);
    events.push('swap');
  }
  const spec = WEAPONS[state.weapon];
  const gun = state.weapons[state.weapon];
  if (gun.reloading > 0 && --gun.reloading === 0) {
    gun.mag = spec.mag;
    events.push('reloaded');
  }
  if (input.reload && gun.reloading === 0 && gun.mag < spec.mag) {
    gun.reloading = spec.reloadTicks;
    events.push('reload');
  }
  if (state.fireCooldown > 0) state.fireCooldown--;
  if (input.fire && state.fireCooldown === 0 && gun.reloading === 0) {
    if (gun.mag === 0) {
      gun.reloading = spec.reloadTicks;
      events.push('empty', 'reload');
    } else {
      gun.mag--;
      state.fireCooldown = spec.fireEvery;
      events.push(state.weapon === 'beam' ? 'fire' : 'scatter');
      raiseTrace(state, FIELD.traceShot, events);
      state.quiet = 0;
      for (let p = 0; p < spec.pellets; p++) {
        const offset = spec.pellets === 1 ? 0 : (p / (spec.pellets - 1) - 0.5) * spec.spread;
        const c = Math.cos(offset);
        const s = Math.sin(offset);
        const ax = state.aimX * c - state.aimY * s;
        const ay = state.aimX * s + state.aimY * c;
        const { enemy, length } = rayTarget(state, w, ax, ay, spec.range);
        state.flashes.push({ fromX: state.x, fromY: state.y, toX: state.x + ax * length, toY: state.y + ay * length, age: 0 });
        if (enemy) damageEnemy(state, enemy, spec.damage, state.x, state.y, events);
      }
      if (gun.mag === 0) {
        gun.reloading = spec.reloadTicks;
        events.push('reload');
      }
    }
  }
  if (input.special && state.charges > 0) {
    state.charges--;
    state.thrown.push({
      x: state.x,
      y: state.y,
      prevX: state.x,
      prevY: state.y,
      vx: state.aimX * FIELD.chargeSpeed,
      vy: state.aimY * FIELD.chargeSpeed,
      travel: Math.min(FIELD.chargeMaxThrow, Math.max(1, input.throwRange ?? FIELD.chargeMaxThrow)),
      fuse: FIELD.chargeFuse,
    });
    events.push('throw');
  }

  // Thrown charges slide until they hit a wall or run out of throw, then go off.
  for (let i = state.thrown.length - 1; i >= 0; i--) {
    const c = state.thrown[i] as Charge;
    c.prevX = c.x;
    c.prevY = c.y;
    if (c.travel > 0) {
      const step = Math.min(c.travel, Math.hypot(c.vx, c.vy) * dt);
      const n = Math.hypot(c.vx, c.vy) || 1;
      const m = w.world.moveCircle(c.x, c.y, (c.vx / n) * step, (c.vy / n) * step, 0.2);
      c.x = m.x;
      c.y = m.y;
      c.travel = m.hit ? 0 : c.travel - step;
    }
    if (--c.fuse > 0) continue;
    state.thrown.splice(i, 1);
    state.blasts.push({ x: c.x, y: c.y, age: 0 });
    events.push('boom');
    raiseTrace(state, FIELD.traceBlast, events);
    state.quiet = 0;
    for (const e of state.enemies) {
      const amount = blastDamage(w.world, c.x, c.y, e.x, e.y, FIELD.chargeRadius, FIELD.chargeDamage);
      if (amount > 0) damageEnemy(state, e, amount, c.x, c.y, events);
    }
    hurtPlayer(state, blastDamage(w.world, c.x, c.y, state.x, state.y, FIELD.chargeRadius, FIELD.chargeSelfDamage), events);
  }

  // --- Spawning: waves, salvage guards, and Trace reinforcements ---
  if (state.queue.length > 0) {
    if (--state.spawnTimer <= 0) {
      const kind = state.queue.shift() as EnemyKind;
      if (!spawnEnemy(state, w, kind, false)) state.queue.unshift(kind);
      state.spawnTimer = secondsToTicks(0.7);
    }
  }
  if (traceLevel(state.trace) === 2) {
    if (--state.reinforceTimer <= 0) {
      state.reinforceTimer = FIELD.reinforceEvery;
      const extra = state.enemies.filter((e) => e.reinforcement && e.poweringDown === 0).length;
      if (extra < FIELD.reinforceCap) {
        spawnEnemy(state, w, 'drone', true);
        spawnEnemy(state, w, 'sentry', true);
        events.push('reinforce');
      }
    }
  } else state.reinforceTimer = FIELD.reinforceEvery;

  // --- Navigation fields toward the player ---
  if (w.flowAge <= 0 || !w.flow || !w.bruteFlow) {
    w.flow = flowTo(w.nav, state.x, state.y);
    w.bruteFlow = flowTo(w.bruteNav, state.x, state.y);
    w.flowAge = FIELD.flowEvery;
  } else w.flowAge--;

  // --- Machines ---
  let seen = false;
  const hunting = traceLevel(state.trace) >= 1;
  for (const e of state.enemies) {
    e.prevX = e.x;
    e.prevY = e.y;
    if (e.poweringDown > 0) continue;
    const spec2 = ENEMIES[e.kind];
    const dx = state.x - e.x;
    const dy = state.y - e.y;
    const dist = Math.hypot(dx, dy);
    e.seesPlayer = dist <= spec2.sight && w.world.sees(e.x, e.y, state.x, state.y);
    if (e.seesPlayer) {
      e.lastSeen = { x: state.x, y: state.y };
      seen = true;
    } else if (hunting && !e.lastSeen) {
      // Trace is up: the network shares where the technician was last noticed.
      e.lastSeen = { x: state.x, y: state.y };
    }
    if (dist > 1e-6 && e.seesPlayer) {
      e.facingX = dx / dist;
      e.facingY = dy / dist;
    }
    if (e.cooldown > 0) e.cooldown--;
    if (e.attackCooldown > 0) e.attackCooldown--;

    let vx = 0;
    let vy = 0;
    let speed = spec2.speed;
    if (e.chargeLeft > 0) {
      e.chargeLeft--;
      vx = e.chargeX;
      vy = e.chargeY;
      speed = FIELD.bruteChargeSpeed;
      if (dist < spec2.radius + FIELD.playerRadius + 0.3 && e.attackCooldown === 0) {
        hurtPlayer(state, FIELD.bruteChargeDamage, events);
        e.attackCooldown = spec2.meleeEvery;
        e.chargeLeft = 0;
        // Knock the technician back along the charge.
        const k = w.world.moveCircle(state.x, state.y, e.chargeX * 2.5, e.chargeY * 2.5, FIELD.playerRadius);
        [state.x, state.y] = clampToBounds(state, k.x, k.y, FIELD.playerRadius);
      }
    } else if (e.lastSeen) {
      const field = e.kind === 'brute' ? w.bruteFlow : w.flow;
      const route = e.seesPlayer ? { x: dx / (dist || 1), y: dy / (dist || 1) } : field ? flowDirection(field, e.x, e.y) : null;
      if (route) {
        vx = route.x;
        vy = route.y;
      }
      if (e.kind === 'sentry' && e.seesPlayer) {
        // Sentries hold their distance and shoot.
        if (dist < FIELD.sentryRangeMin) {
          vx = -dx / dist;
          vy = -dy / dist;
        } else if (dist <= FIELD.sentryRangeMax) {
          vx = 0;
          vy = 0;
        }
        if (e.cooldown === 0) {
          e.cooldown = FIELD.sentryFireEvery;
          state.bolts.push({
            x: e.x,
            y: e.y,
            prevX: e.x,
            prevY: e.y,
            vx: (dx / dist) * FIELD.boltSpeed,
            vy: (dy / dist) * FIELD.boltSpeed,
            life: FIELD.boltLife,
          });
          events.push('bolt');
        }
      }
      if (e.kind === 'brute' && e.seesPlayer && dist > 3.5 && dist < 11 && e.cooldown === 0) {
        e.chargeLeft = FIELD.bruteChargeTicks;
        e.chargeX = dx / dist;
        e.chargeY = dy / dist;
        e.cooldown = FIELD.bruteChargeCooldown;
        events.push('brute-charge');
      }
      if (!e.seesPlayer && e.lastSeen && Math.hypot(e.lastSeen.x - e.x, e.lastSeen.y - e.y) < 1.5 && !hunting) e.lastSeen = null;
    } else {
      // Patrol between free cells.
      if (!e.patrol || Math.hypot(e.patrol.x - e.x, e.patrol.y - e.y) < 1.5) {
        for (let attempt = 0; attempt < 20; attempt++) {
          const p = { x: e.x + w.rng.range(-12, 12), y: e.y + w.rng.range(-12, 12) };
          if (!w.world.blocked(p.x, p.y, spec2.radius) && w.world.sees(e.x, e.y, p.x, p.y)) {
            e.patrol = p;
            break;
          }
        }
      }
      if (e.patrol) {
        const px = e.patrol.x - e.x;
        const py = e.patrol.y - e.y;
        const pl = Math.hypot(px, py) || 1;
        vx = px / pl;
        vy = py / pl;
        speed = spec2.speed * 0.5;
      }
    }
    // Keep apart from other machines.
    for (const o of state.enemies) {
      if (o === e || o.poweringDown > 0) continue;
      const ox = e.x - o.x;
      const oy = e.y - o.y;
      const od = Math.hypot(ox, oy);
      const gap = ENEMIES[e.kind].radius + ENEMIES[o.kind].radius + 0.4;
      if (od > 1e-6 && od < gap) {
        vx += (ox / od) * 0.8;
        vy += (oy / od) * 0.8;
      }
    }
    const vl = Math.hypot(vx, vy);
    const close = dist <= spec2.radius + FIELD.playerRadius + 0.5;
    if (vl > 1e-6 && !(close && e.chargeLeft === 0)) {
      const m = w.world.moveCircle(e.x, e.y, (vx / vl) * speed * dt, (vy / vl) * speed * dt, spec2.radius);
      [e.x, e.y] = clampToBounds(state, m.x, m.y, spec2.radius);
      if (!e.seesPlayer) {
        e.facingX = vx / vl;
        e.facingY = vy / vl;
      }
    }
    if (close && e.chargeLeft === 0 && e.attackCooldown === 0) {
      e.attackCooldown = spec2.meleeEvery;
      hurtPlayer(state, spec2.meleeDamage, events);
    }
  }
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    const e = state.enemies[i] as Enemy;
    if (e.poweringDown > 0 && --e.poweringDown === 0) state.enemies.splice(i, 1);
  }

  // Sentry bolts fly straight and stop at the first solid: cover works.
  for (let i = state.bolts.length - 1; i >= 0; i--) {
    const b = state.bolts[i] as Bolt;
    b.prevX = b.x;
    b.prevY = b.y;
    const nx = b.x + b.vx * dt;
    const ny = b.y + b.vy * dt;
    const wall = w.world.raycast(b.x, b.y, nx, ny);
    // Swept test against the player so a fast bolt cannot skip past.
    const sx = nx - b.x;
    const sy = ny - b.y;
    const sl = Math.hypot(sx, sy) || 1;
    const t = Math.max(0, Math.min(1, ((state.x - b.x) * sx + (state.y - b.y) * sy) / (sl * sl)));
    const hitPlayer = Math.hypot(b.x + sx * t - state.x, b.y + sy * t - state.y) < FIELD.playerRadius + 0.15;
    if (hitPlayer && (wall === null || wall >= t)) {
      hurtPlayer(state, FIELD.boltDamage, events);
      state.bolts.splice(i, 1);
      continue;
    }
    if (wall !== null || --b.life <= 0) {
      state.bolts.splice(i, 1);
      continue;
    }
    b.x = nx;
    b.y = ny;
  }

  // --- Trace ---
  if (seen) raiseTrace(state, FIELD.traceSeenPerTick * state.enemies.filter((e) => e.seesPlayer).length, events);
  if (seen) state.quiet = 0;
  else if (++state.quiet >= FIELD.traceQuietTicks) state.trace = Math.max(0, state.trace - FIELD.traceDecayPerSecond * dt);

  // --- The runner ---
  if (state.runner) {
    for (const e of stepRunner(state.runner, w.nav, w.world, { x: state.x, y: state.y }, state.spawns)) events.push(e);
  }

  // --- Pickups ---
  for (const p of state.pickups) {
    if (p.taken || Math.hypot(p.x - state.x, p.y - state.y) > FIELD.pickupRadius) continue;
    if (p.kind === 'armour') {
      if (state.armour >= FIELD.armourMax) continue;
      state.armour = Math.min(FIELD.armourMax, state.armour + 25);
    } else if (p.kind === 'charges') {
      if (state.charges >= FIELD.chargesMax) continue;
      state.charges = Math.min(FIELD.chargesMax, state.charges + 2);
    } else if (p.kind === 'repair') {
      if (state.health.hp >= state.health.max) continue;
      state.health.hp = Math.min(state.health.max, state.health.hp + 35);
    } else {
      state.shards++;
      events.push('shard');
      if (state.shards === state.shardGoal) events.push('extract-open');
    }
    p.taken = true;
    if (p.kind !== 'shard') events.push('pickup');
  }

  // --- Effects age ---
  for (const list of [state.flashes, state.blasts] as const) {
    for (let i = list.length - 1; i >= 0; i--) {
      const fx = list[i] as { age: number };
      if (++fx.age > (list === state.blasts ? 24 : 6)) list.splice(i, 1);
    }
  }

  // --- Objectives ---
  const active = state.enemies.filter((e) => e.poweringDown === 0).length;
  if (state.objective === 'runner') {
    if (state.runner?.status === 'reset') {
      state.outcome = 'done';
      events.push('done');
      return events;
    }
  } else if (state.objective === 'sweep') {
    // Waves count; Trace reinforcements do not hold the sweep open.
    const waveLeft = state.enemies.filter((e) => !e.reinforcement).length;
    if (state.queue.length === 0 && waveLeft === 0) {
      if (state.wave + 1 >= state.waves.length) {
        state.outcome = 'done';
        events.push('done');
        return events;
      }
      state.wave++;
      state.queue.push(...(state.waves[state.wave] ?? []));
      state.spawnTimer = secondsToTicks(3);
      events.push('wave');
    }
  } else if (state.shards >= state.shardGoal && Math.hypot(state.extraction.x - state.x, state.extraction.y - state.y) < FIELD.extractRadius) {
    state.outcome = 'done';
    events.push('done');
    return events;
  }
  if (isDown(state.health)) {
    state.outcome = 'down';
    events.push('down');
  } else if (state.ticks >= state.limit) state.outcome = 'timeout';
  return events;
}
