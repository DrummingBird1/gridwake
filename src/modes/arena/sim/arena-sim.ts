// Test arena simulation: move, dash, and pulse to light six beacons.
// Pure and deterministic: fixed ticks, no randomness, no DOM, no Three.
import { STEP_SECONDS } from '../../../core/loop';
import { secondsToTicks } from '../../../core/ticks';

export interface ArenaInput {
  /** Desired movement in [-1, 1]; +y points away from the camera. */
  readonly moveX: number;
  readonly moveY: number;
  readonly pulse: boolean;
  readonly dash: boolean;
}

export const IDLE_INPUT: ArenaInput = { moveX: 0, moveY: 0, pulse: false, dash: false };

export const ARENA = {
  radius: 14,
  playerRadius: 0.5,
  speed: 7,
  acceleration: 45,
  dashSpeed: 19,
  dashTicks: secondsToTicks(0.16),
  dashCooldownTicks: secondsToTicks(0.7),
  pulseCooldownTicks: secondsToTicks(0.4),
  pulseRadius: 3.2,
  beaconRadius: 0.6,
  beaconRing: 8.5,
  beaconCount: 6,
} as const;

export interface Beacon {
  readonly x: number;
  readonly y: number;
  lit: boolean;
}

export interface ArenaState {
  tick: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  dashLeft: number;
  dashCooldown: number;
  pulseCooldown: number;
  /** Ticks since the last pulse, or -1 before the first. */
  pulseAge: number;
  pulses: number;
  readonly beacons: Beacon[];
}

export type ArenaEvent = 'pulse' | 'dash' | 'beacon' | 'cleared';

export function createArena(): ArenaState {
  const beacons: Beacon[] = [];
  for (let i = 0; i < ARENA.beaconCount; i++) {
    const angle = (i / ARENA.beaconCount) * Math.PI * 2 + Math.PI / 6;
    beacons.push({ x: Math.cos(angle) * ARENA.beaconRing, y: Math.sin(angle) * ARENA.beaconRing, lit: false });
  }
  return {
    tick: 0,
    x: 0,
    y: -2,
    prevX: 0,
    prevY: -2,
    vx: 0,
    vy: 0,
    facingX: 0,
    facingY: 1,
    dashLeft: 0,
    dashCooldown: 0,
    pulseCooldown: 0,
    pulseAge: -1,
    pulses: 0,
    beacons,
  };
}

export function litCount(state: ArenaState): number {
  return state.beacons.reduce((n, b) => n + (b.lit ? 1 : 0), 0);
}

export function isCleared(state: ArenaState): boolean {
  return litCount(state) === state.beacons.length;
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(target, current + maxDelta);
  return Math.max(target, current - maxDelta);
}

/** Advance one tick. Returns the events that happened on it. */
export function stepArena(state: ArenaState, input: ArenaInput): ArenaEvent[] {
  const events: ArenaEvent[] = [];
  const dt = STEP_SECONDS;
  state.tick++;
  state.prevX = state.x;
  state.prevY = state.y;

  let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
  let my = Number.isFinite(input.moveY) ? input.moveY : 0;
  const length = Math.hypot(mx, my);
  if (length > 1) {
    mx /= length;
    my /= length;
  }
  if (length > 0.05) {
    const inv = 1 / Math.hypot(mx, my);
    state.facingX = mx * inv;
    state.facingY = my * inv;
  }

  if (state.dashCooldown > 0) state.dashCooldown--;
  if (state.pulseCooldown > 0) state.pulseCooldown--;
  if (state.pulseAge >= 0) state.pulseAge++;

  if (input.dash && state.dashCooldown === 0 && state.dashLeft === 0) {
    state.dashLeft = ARENA.dashTicks;
    state.dashCooldown = ARENA.dashCooldownTicks;
    events.push('dash');
  }

  if (state.dashLeft > 0) {
    state.dashLeft--;
    state.vx = state.facingX * ARENA.dashSpeed;
    state.vy = state.facingY * ARENA.dashSpeed;
  } else {
    const step = ARENA.acceleration * dt;
    state.vx = approach(state.vx, mx * ARENA.speed, step);
    state.vy = approach(state.vy, my * ARENA.speed, step);
  }

  state.x += state.vx * dt;
  state.y += state.vy * dt;

  // Beacons are solid pillars.
  const minDistance = ARENA.beaconRadius + ARENA.playerRadius;
  for (const beacon of state.beacons) {
    const dx = state.x - beacon.x;
    const dy = state.y - beacon.y;
    const d = Math.hypot(dx, dy);
    if (d < minDistance) {
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      state.x = beacon.x + nx * minDistance;
      state.y = beacon.y + ny * minDistance;
    }
  }

  // Circular boundary.
  const limit = ARENA.radius - ARENA.playerRadius;
  const fromCenter = Math.hypot(state.x, state.y);
  if (fromCenter > limit) {
    state.x = (state.x / fromCenter) * limit;
    state.y = (state.y / fromCenter) * limit;
  }

  if (input.pulse && state.pulseCooldown === 0) {
    state.pulseCooldown = ARENA.pulseCooldownTicks;
    state.pulseAge = 0;
    state.pulses++;
    events.push('pulse');
    const wasCleared = isCleared(state);
    for (const beacon of state.beacons) {
      if (!beacon.lit && Math.hypot(state.x - beacon.x, state.y - beacon.y) <= ARENA.pulseRadius) {
        beacon.lit = true;
        events.push('beacon');
      }
    }
    if (!wasCleared && isCleared(state)) events.push('cleared');
  }

  return events;
}
