// Line-of-effect rules: blasts lose strength with distance and are stopped
// by solid cover; a camera is blocked when a building stands between it and
// the player (full 3D, using building heights). Pure.
import type { StaticWorld } from './collide';

export interface Solid3 {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly height: number;
}

export interface Vec3 {
  readonly x: number;
  /** Ground-plane y (north). */
  readonly y: number;
  /** Height above the ground. */
  readonly z: number;
}

/** Linear falloff: full at the centre, nothing at the radius. */
export function blastFalloff(distance: number, radius: number): number {
  if (!(radius > 0) || distance >= radius) return 0;
  return 1 - Math.max(0, distance) / radius;
}

/** Damage a blast deals at a point: falloff times line of effect (cover blocks it). */
export function blastDamage(world: StaticWorld, cx: number, cy: number, x: number, y: number, radius: number, max: number): number {
  const d = Math.hypot(x - cx, y - cy);
  const f = blastFalloff(d, radius);
  if (f <= 0) return 0;
  return world.sees(cx, cy, x, y) ? max * f : 0;
}

/** First fraction along the 3D segment a->b where it enters a solid, or null if clear. */
export function segmentHitsSolids(solids: readonly Solid3[], a: Vec3, b: Vec3): number | null {
  let best: number | null = null;
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  for (const s of solids) {
    let t0 = 0;
    let t1 = 1;
    let clear = false;
    for (const [p, dir, lo, hi] of [
      [a.x, d.x, s.minX, s.maxX],
      [a.y, d.y, s.minY, s.maxY],
      [a.z, d.z, 0, s.height],
    ] as const) {
      if (Math.abs(dir) < 1e-12) {
        if (p <= lo || p >= hi) {
          clear = true;
          break;
        }
        continue;
      }
      let ta = (lo - p) / dir;
      let tb = (hi - p) / dir;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) {
        clear = true;
        break;
      }
    }
    if (!clear && (best === null || t0 < best)) best = t0;
  }
  return best;
}

export interface CameraRig {
  /** Horizontal distance behind the look target. */
  readonly back: number;
  readonly height: number;
}

/**
 * Pick the first camera placement whose view of the target is clear,
 * stepping from the normal follow position toward a steep overhead one.
 * `forward` is the unit direction the camera looks along on the ground.
 */
export function clearCamera(
  solids: readonly Solid3[],
  target: Vec3,
  forward: { x: number; y: number },
  rigs: readonly CameraRig[],
): { rig: CameraRig; index: number } {
  for (let i = 0; i < rigs.length; i++) {
    const rig = rigs[i] as CameraRig;
    const camera = { x: target.x - forward.x * rig.back, y: target.y - forward.y * rig.back, z: rig.height };
    if (segmentHitsSolids(solids, target, camera) === null) return { rig, index: i };
  }
  const last = rigs.length - 1;
  return { rig: rigs[last] as CameraRig, index: last };
}
