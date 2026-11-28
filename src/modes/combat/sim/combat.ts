// On-foot purge of the market plaza. The disconnector is non-lethal: it cuts
// a corrupted maintenance drone's faulty link and the drone powers down.
// Movement eases in and out (no instant snaps), aim follows the right stick or
// mouse, or the walking direction. Enemies chase when they see the player.
import { secondsToTicks } from '../../../core/ticks';
import { STEP_SECONDS } from '../../../core/loop';
import type { District, Point } from '../../../content/district';
import { createHealth, isDown, takeDamage, tickHealth, type Health } from '../../../game/damage';
import { boxContains, StaticWorld, type Box } from '../../../physics/collide';

export const COMBAT = {
  playerRadius: 0.45,
  walkSpeed: 6.5,
  acceleration: 40,
  dashSpeed: 16,
  dashTicks: secondsToTicks(0.15),
  dashCooldownTicks: secondsToTicks(0.9),
  playerHealth: 100,
  fireEveryTicks: secondsToTicks(0.22),
  beamRange: 15,
  beamWidth: 0.35,
  enemyRadius: 0.5,
  enemySpeed: 3.4,
  enemyHealth: 3,
  sightRange: 22,
  meleeRange: 1.3,
  meleeDamage: 12,
  meleeEveryTicks: secondsToTicks(0.9),
  powerDownTicks: secondsToTicks(0.8),
  waves: [4, 6, 8],
  waveGapTicks: secondsToTicks(3),
  spawnEveryTicks: secondsToTicks(0.6),
} as const;

export interface CombatInput {
  readonly moveX: number;
  readonly moveY: number;
  /** Aim direction; (0, 0) means "aim where I walk". */
  readonly aimX: number;
  readonly aimY: number;
  readonly fire: boolean;
  readonly dash: boolean;
}

export const IDLE_COMBAT: CombatInput = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, dash: false };

export interface Drone {
  readonly id: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  health: number;
  meleeCooldown: number;
  /** Counts down after a reset; the drone is removed at 0. */
  poweringDown: number;
  /** Last place the player was seen, if any. */
  lastSeen: Point | null;
}

export interface Beam {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  age: number;
}

export interface CombatState {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  readonly health: Health;
  dashLeft: number;
  dashCooldown: number;
  fireCooldown: number;
  readonly drones: Drone[];
  readonly beams: Beam[];
  wave: number;
  toSpawn: number;
  spawnTimer: number;
  gapTimer: number;
  resets: number;
  ticks: number;
  nextId: number;
  outcome: 'running' | 'cleared' | 'down';
  readonly bounds: Box;
  readonly spawns: readonly Point[];
}

export type CombatEvent = 'fire' | 'hit' | 'reset' | 'hurt' | 'dash' | 'wave' | 'cleared' | 'down';

export function createCombat(district: District): { state: CombatState; world: StaticWorld } {
  const world = new StaticWorld(district.solids);
  const b = district.combatBounds;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const inset = 2;
  const candidates: Point[] = [
    { x: b.minX + inset, y: b.minY + inset },
    { x: b.maxX - inset, y: b.minY + inset },
    { x: b.minX + inset, y: b.maxY - inset },
    { x: b.maxX - inset, y: b.maxY - inset },
    { x: cx, y: b.maxY - inset },
    { x: cx, y: b.minY + inset },
    { x: b.minX + inset, y: cy },
    { x: b.maxX - inset, y: cy },
  ];
  const spawns = candidates.filter((p) => !world.blocked(p.x, p.y, COMBAT.enemyRadius + 0.2));
  const start = { x: cx, y: cy - 4 };
  return {
    world,
    state: {
      x: start.x,
      y: start.y,
      prevX: start.x,
      prevY: start.y,
      vx: 0,
      vy: 0,
      aimX: 0,
      aimY: 1,
      health: createHealth(COMBAT.playerHealth),
      dashLeft: 0,
      dashCooldown: 0,
      fireCooldown: 0,
      drones: [],
      beams: [],
      wave: 0,
      toSpawn: COMBAT.waves[0],
      spawnTimer: secondsToTicks(1),
      gapTimer: 0,
      resets: 0,
      ticks: 0,
      nextId: 1,
      outcome: 'running',
      bounds: b,
      spawns,
    },
  };
}

function clampToBounds(state: CombatState, x: number, y: number, r: number): [number, number] {
  const b = state.bounds;
  return [Math.min(b.maxX - r, Math.max(b.minX + r, x)), Math.min(b.maxY - r, Math.max(b.minY + r, y))];
}

/** Closest drone the beam reaches before a wall. */
function beamTarget(state: CombatState, world: StaticWorld): { drone: Drone | null; length: number } {
  const ax = state.aimX;
  const ay = state.aimY;
  const wallT = world.raycast(state.x, state.y, state.x + ax * COMBAT.beamRange, state.y + ay * COMBAT.beamRange);
  let length = wallT === null ? COMBAT.beamRange : wallT * COMBAT.beamRange;
  let drone: Drone | null = null;
  for (const d of state.drones) {
    if (d.poweringDown > 0) continue;
    const rx = d.x - state.x;
    const ry = d.y - state.y;
    const along = rx * ax + ry * ay;
    if (along <= 0 || along > length) continue;
    const across = Math.abs(rx * ay - ry * ax);
    if (across <= COMBAT.enemyRadius + COMBAT.beamWidth) {
      length = along;
      drone = d;
    }
  }
  return { drone, length };
}

export function stepCombat(state: CombatState, world: StaticWorld, input: CombatInput): CombatEvent[] {
  if (state.outcome !== 'running') return [];
  const events: CombatEvent[] = [];
  const dt = STEP_SECONDS;
  state.ticks++;
  tickHealth(state.health);
  state.prevX = state.x;
  state.prevY = state.y;

  let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
  let my = Number.isFinite(input.moveY) ? input.moveY : 0;
  const ml = Math.hypot(mx, my);
  if (ml > 1) {
    mx /= ml;
    my /= ml;
  }
  const al = Math.hypot(input.aimX, input.aimY);
  if (Number.isFinite(al) && al > 0.2) {
    state.aimX = input.aimX / al;
    state.aimY = input.aimY / al;
  } else if (ml > 0.2) {
    state.aimX = mx / Math.hypot(mx, my);
    state.aimY = my / Math.hypot(mx, my);
  }

  if (state.dashCooldown > 0) state.dashCooldown--;
  if (input.dash && state.dashCooldown === 0 && state.dashLeft === 0) {
    state.dashLeft = COMBAT.dashTicks;
    state.dashCooldown = COMBAT.dashCooldownTicks;
    events.push('dash');
  }
  if (state.dashLeft > 0) {
    state.dashLeft--;
    const dirX = ml > 0.2 ? mx / Math.hypot(mx, my) : state.aimX;
    const dirY = ml > 0.2 ? my / Math.hypot(mx, my) : state.aimY;
    state.vx = dirX * COMBAT.dashSpeed;
    state.vy = dirY * COMBAT.dashSpeed;
  } else {
    const maxDelta = COMBAT.acceleration * dt;
    const tx = mx * COMBAT.walkSpeed;
    const ty = my * COMBAT.walkSpeed;
    const dvx = tx - state.vx;
    const dvy = ty - state.vy;
    const dl = Math.hypot(dvx, dvy);
    const k = dl > maxDelta ? maxDelta / dl : 1;
    state.vx += dvx * k;
    state.vy += dvy * k;
  }
  const moved = world.moveCircle(state.x, state.y, state.vx * dt, state.vy * dt, COMBAT.playerRadius);
  [state.x, state.y] = clampToBounds(state, moved.x, moved.y, COMBAT.playerRadius);

  // Fire the disconnector.
  if (state.fireCooldown > 0) state.fireCooldown--;
  if (input.fire && state.fireCooldown === 0) {
    state.fireCooldown = COMBAT.fireEveryTicks;
    const { drone, length } = beamTarget(state, world);
    state.beams.push({ fromX: state.x, fromY: state.y, toX: state.x + state.aimX * length, toY: state.y + state.aimY * length, age: 0 });
    events.push('fire');
    if (drone) {
      drone.health--;
      events.push('hit');
      if (drone.health <= 0) {
        drone.poweringDown = COMBAT.powerDownTicks;
        state.resets++;
        events.push('reset');
      }
    }
  }
  for (let i = state.beams.length - 1; i >= 0; i--) {
    const beam = state.beams[i] as Beam;
    if (++beam.age > 6) state.beams.splice(i, 1);
  }

  // Waves.
  if (state.toSpawn > 0) {
    state.spawnTimer--;
    if (state.spawnTimer <= 0 && state.spawns.length > 0) {
      // Spawn at one of the three points farthest from the player, rotating, so nothing appears on top of them.
      const ranked = [...state.spawns].sort(
        (a, b) => Math.hypot(b.x - state.x, b.y - state.y) - Math.hypot(a.x - state.x, a.y - state.y),
      );
      const best = ranked[state.nextId % Math.min(3, ranked.length)] as Point;
      state.drones.push({
        id: state.nextId++,
        x: best.x,
        y: best.y,
        prevX: best.x,
        prevY: best.y,
        health: COMBAT.enemyHealth,
        meleeCooldown: COMBAT.meleeEveryTicks,
        poweringDown: 0,
        lastSeen: null,
      });
      state.toSpawn--;
      state.spawnTimer = COMBAT.spawnEveryTicks;
    }
  } else if (state.drones.length === 0) {
    if (state.wave + 1 >= COMBAT.waves.length) {
      state.outcome = 'cleared';
      events.push('cleared');
      return events;
    }
    if (state.gapTimer === 0) state.gapTimer = COMBAT.waveGapTicks;
    else if (--state.gapTimer === 0) {
      state.wave++;
      state.toSpawn = COMBAT.waves[state.wave] ?? 0;
      state.spawnTimer = 0;
      events.push('wave');
    }
  }

  // Drones: chase what they see, else head for where they last saw the player, else the plaza centre.
  const centreX = (state.bounds.minX + state.bounds.maxX) / 2;
  const centreY = (state.bounds.minY + state.bounds.maxY) / 2;
  for (const drone of state.drones) {
    drone.prevX = drone.x;
    drone.prevY = drone.y;
    if (drone.poweringDown > 0) continue;
    const dx = state.x - drone.x;
    const dy = state.y - drone.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= COMBAT.sightRange && world.sees(drone.x, drone.y, state.x, state.y)) {
      drone.lastSeen = { x: state.x, y: state.y };
    }
    const goal = drone.lastSeen ?? { x: centreX, y: centreY };
    let gx = goal.x - drone.x;
    let gy = goal.y - drone.y;
    const gl = Math.hypot(gx, gy);
    if (gl < 0.5 && drone.lastSeen) drone.lastSeen = null;
    if (gl > 1e-6) {
      gx /= gl;
      gy /= gl;
    }
    // Keep apart from other drones.
    for (const other of state.drones) {
      if (other === drone || other.poweringDown > 0) continue;
      const ox = drone.x - other.x;
      const oy = drone.y - other.y;
      const od = Math.hypot(ox, oy);
      if (od > 1e-6 && od < COMBAT.enemyRadius * 2.4) {
        gx += (ox / od) * 0.8;
        gy += (oy / od) * 0.8;
      }
    }
    const sl = Math.hypot(gx, gy);
    if (dist > COMBAT.meleeRange * 0.9 && sl > 1e-6) {
      const step = COMBAT.enemySpeed * dt;
      const m = world.moveCircle(drone.x, drone.y, (gx / sl) * step, (gy / sl) * step, COMBAT.enemyRadius);
      [drone.x, drone.y] = clampToBounds(state, m.x, m.y, COMBAT.enemyRadius);
    }
    if (drone.meleeCooldown > 0) drone.meleeCooldown--;
    if (dist <= COMBAT.meleeRange && drone.meleeCooldown === 0) {
      drone.meleeCooldown = COMBAT.meleeEveryTicks;
      if (takeDamage(state.health, COMBAT.meleeDamage) > 0) events.push('hurt');
    }
  }
  for (let i = state.drones.length - 1; i >= 0; i--) {
    const drone = state.drones[i] as Drone;
    if (drone.poweringDown > 0 && --drone.poweringDown === 0) state.drones.splice(i, 1);
  }

  if (isDown(state.health)) {
    state.outcome = 'down';
    events.push('down');
  }
  return events;
}

/** Is a point inside the playable plaza (for spawn checks in tests). */
export function inPlay(state: CombatState, x: number, y: number): boolean {
  return boxContains(state.bounds, x, y);
}
