// Arcade car on the district's roads: throttle, brake, reverse, steering
// that fades in with speed, a handbrake drift with low grip, and a nitro tank.
// Every rate is per second and scaled by the fixed tick, so the car handles
// the same at any frame rate. Heading 0 faces north (+y); positive turns clockwise.
import { STEP_SECONDS } from '../../../core/loop';
import type { StaticWorld } from '../../../physics/collide';

export const CAR = {
  radius: 1.4,
  maxSpeed: 31,
  nitroMaxSpeed: 39,
  reverseMax: 9,
  acceleration: 15,
  nitroAcceleration: 26,
  brake: 28,
  drag: 0.22,
  rollingResistance: 1.2,
  maxTurnRate: 2.3,
  /** Speed at which steering reaches full authority. */
  fullSteerSpeed: 7,
  driftTurnBoost: 1.55,
  grip: 9,
  driftGrip: 1.8,
  driftSlowdown: 0.45,
  nitroDrain: 32,
  nitroRefill: 7,
  nitroMin: 8,
  bounce: 0.35,
  /** Impacts below this speed (m/s into the wall) do no damage. */
  safeImpact: 7,
  damagePerImpact: 2.2,
} as const;

export interface CarInput {
  readonly throttle: number;
  readonly brake: number;
  /** -1 left .. 1 right. */
  readonly steer: number;
  readonly handbrake: boolean;
  readonly nitro: boolean;
  /** Grip multiplier from the surface (oil), 1 when omitted. */
  readonly gripScale?: number;
}

export const GRAVITY = 24;

/** The van's handling relative to the shared car (garage vans and upgrades). All 1 by default. */
export interface CarTune {
  readonly speed: number;
  readonly acceleration: number;
  readonly grip: number;
  /** Multiplier on impact damage. */
  readonly damage: number;
  readonly nitroDrain: number;
}

export const NO_TUNE: CarTune = { speed: 1, acceleration: 1, grip: 1, damage: 1, nitroDrain: 1 };

export const IDLE_CAR: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };

export interface CarState {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  heading: number;
  prevHeading: number;
  /** Signed speed along the heading, m/s. */
  speed: number;
  vx: number;
  vy: number;
  nitro: number;
  nitroActive: boolean;
  drifting: boolean;
  /** Angle between heading and travel, for skid visuals. */
  slip: number;
  /** Height above the road (ramps), metres, and its vertical speed. */
  z: number;
  vz: number;
  readonly tune: CarTune;
}

export interface CarStepResult {
  /** Speed into the wall on a collision this tick, 0 when none. */
  readonly impact: number;
}

export function createCar(x: number, y: number, heading: number, tune: CarTune = NO_TUNE): CarState {
  return {
    x,
    y,
    prevX: x,
    prevY: y,
    heading,
    prevHeading: heading,
    speed: 0,
    vx: 0,
    vy: 0,
    nitro: 100,
    nitroActive: false,
    drifting: false,
    slip: 0,
    z: 0,
    vz: 0,
    tune,
  };
}

export function isAirborne(car: CarState): boolean {
  return car.z > 0;
}

/** Throw the car upward (a ramp). No effect while already in the air. */
export function launch(car: CarState, upSpeed: number): void {
  if (car.z > 0) return;
  car.vz = upSpeed;
  car.z = 0.001;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function stepCar(car: CarState, input: CarInput, world: StaticWorld | null): CarStepResult {
  const dt = STEP_SECONDS;
  car.prevX = car.x;
  car.prevY = car.y;
  car.prevHeading = car.heading;
  if (car.z > 0) {
    // In the air: no grip and no steering; the car keeps its velocity and falls.
    car.vz -= GRAVITY * dt;
    car.z = Math.max(0, car.z + car.vz * dt);
    if (car.z === 0) car.vz = 0;
    car.drifting = false;
    car.nitroActive = false;
    return moveCar(car, world, Math.sin(car.heading), Math.cos(car.heading));
  }
  const throttle = clamp(Number.isFinite(input.throttle) ? input.throttle : 0, 0, 1);
  const brake = clamp(Number.isFinite(input.brake) ? input.brake : 0, 0, 1);
  const steer = clamp(Number.isFinite(input.steer) ? input.steer : 0, -1, 1);

  // Nitro: one tank, drained while used, refilled otherwise. Needs a minimum to start.
  const wantsNitro = input.nitro && throttle > 0 && car.speed >= 0;
  car.nitroActive = wantsNitro && (car.nitroActive ? car.nitro > 0 : car.nitro >= CAR.nitroMin);
  car.nitro = clamp(car.nitro + (car.nitroActive ? -CAR.nitroDrain * car.tune.nitroDrain : CAR.nitroRefill) * dt, 0, 100);

  // Longitudinal: accelerate, brake (then reverse), drag and rolling resistance.
  const tune = car.tune;
  const maxSpeed = CAR.maxSpeed * tune.speed;
  const topSpeed = car.nitroActive ? CAR.nitroMaxSpeed * tune.speed : maxSpeed;
  if (throttle > 0) {
    const accel = (car.nitroActive ? CAR.nitroAcceleration : CAR.acceleration) * tune.acceleration;
    if (car.speed < topSpeed) car.speed = Math.min(topSpeed, car.speed + accel * throttle * dt);
  }
  if (brake > 0) {
    if (car.speed > 0.5) car.speed = Math.max(0, car.speed - CAR.brake * brake * dt);
    else car.speed = Math.max(-CAR.reverseMax, car.speed - CAR.acceleration * 0.6 * brake * dt);
  }
  const resistance = CAR.drag * car.speed * Math.abs(car.speed) * 0.02 + Math.sign(car.speed) * CAR.rollingResistance;
  if (throttle === 0 && brake === 0) {
    const slowed = car.speed - resistance * dt;
    car.speed = Math.sign(slowed) !== Math.sign(car.speed) ? 0 : slowed;
  } else {
    car.speed -= CAR.drag * car.speed * Math.abs(car.speed) * 0.02 * dt;
  }
  // Leaving nitro above the normal top speed eases back down.
  if (!car.nitroActive && car.speed > maxSpeed) car.speed = Math.max(maxSpeed, car.speed - CAR.brake * 0.4 * dt);

  // Steering authority grows with speed; reversing steers the natural way.
  const authority = Math.min(1, Math.abs(car.speed) / CAR.fullSteerSpeed) * Math.sign(car.speed || 1);
  const drifting = input.handbrake && Math.abs(car.speed) > 6;
  const turnRate = steer * CAR.maxTurnRate * authority * (drifting ? CAR.driftTurnBoost : 1);
  car.heading += turnRate * dt;
  if (drifting) car.speed -= Math.sign(car.speed) * CAR.driftSlowdown * Math.abs(car.speed) * dt;

  // Velocity eases toward the heading: tight grip normally, loose while drifting.
  const fx = Math.sin(car.heading);
  const fy = Math.cos(car.heading);
  const surface = clamp(input.gripScale ?? 1, 0.05, 1);
  const grip = 1 - Math.exp(-(drifting ? CAR.driftGrip : CAR.grip * tune.grip) * surface * dt);
  car.vx += (fx * car.speed - car.vx) * grip;
  car.vy += (fy * car.speed - car.vy) * grip;

  const moving = Math.hypot(car.vx, car.vy);
  car.slip = moving > 2 ? Math.abs(Math.atan2(fx * car.vy - fy * car.vx, fx * car.vx + fy * car.vy)) : 0;
  car.drifting = moving > 8 && car.slip > 0.22;

  return moveCar(car, world, fx, fy);
}

function moveCar(car: CarState, world: StaticWorld | null, fx: number, fy: number): CarStepResult {
  const dt = STEP_SECONDS;
  let impact = 0;
  if (world) {
    const moved = world.moveCircle(car.x, car.y, car.vx * dt, car.vy * dt, CAR.radius);
    car.x = moved.x;
    car.y = moved.y;
    if (moved.hit) {
      const into = -(car.vx * moved.nx + car.vy * moved.ny);
      if (into > 0) {
        impact = into;
        car.vx += (1 + CAR.bounce) * into * moved.nx;
        car.vy += (1 + CAR.bounce) * into * moved.ny;
        // Keep the speed that is still along the heading after the bounce.
        car.speed = clamp(car.vx * fx + car.vy * fy, -CAR.reverseMax, CAR.maxSpeed * car.tune.speed);
      }
    }
  } else {
    car.x += car.vx * dt;
    car.y += car.vy * dt;
  }
  return { impact };
}

/** Damage for an impact speed, shared health units. */
export function impactDamage(impact: number, tune: CarTune = NO_TUNE): number {
  return impact <= CAR.safeImpact ? 0 : Math.round((impact - CAR.safeImpact) * CAR.damagePerImpact * tune.damage);
}
