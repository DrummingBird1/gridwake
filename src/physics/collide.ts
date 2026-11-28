// 2.5D collision on the ground plane: static axis-aligned boxes in a spatial
// hash, circles for movers, ray casts for line of sight, and sub-stepped
// movement so fast movers cannot tunnel through thin walls. Coordinates:
// x to the east, y to the north (the 3D view maps y to -z).

export interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface CircleHit {
  readonly x: number;
  readonly y: number;
  readonly hit: boolean;
  /** Push-out normal of the deepest contact (0,0 when no hit). */
  readonly nx: number;
  readonly ny: number;
}

export function box(x: number, y: number, width: number, depth: number): Box {
  return { minX: x - width / 2, minY: y - depth / 2, maxX: x + width / 2, maxY: y + depth / 2 };
}

export function boxContains(b: Box, x: number, y: number, margin = 0): boolean {
  return x > b.minX - margin && x < b.maxX + margin && y > b.minY - margin && y < b.maxY + margin;
}

export class StaticWorld {
  private readonly cells = new Map<number, number[]>();

  constructor(
    readonly boxes: readonly Box[],
    private readonly cellSize = 16,
  ) {
    boxes.forEach((b, index) => {
      for (let cx = this.cell(b.minX); cx <= this.cell(b.maxX); cx++) {
        for (let cy = this.cell(b.minY); cy <= this.cell(b.maxY); cy++) {
          const key = this.key(cx, cy);
          const list = this.cells.get(key);
          if (list) list.push(index);
          else this.cells.set(key, [index]);
        }
      }
    });
  }

  private cell(v: number): number {
    return Math.floor(v / this.cellSize);
  }

  private key(cx: number, cy: number): number {
    // Cantor-free packing; the city stays well inside +-32k cells.
    return (cx + 32768) * 65536 + (cy + 32768);
  }

  /** Indices of boxes whose cells overlap the query rectangle (no duplicates). */
  query(minX: number, minY: number, maxX: number, maxY: number): Box[] {
    const seen = new Set<number>();
    const out: Box[] = [];
    for (let cx = this.cell(minX); cx <= this.cell(maxX); cx++) {
      for (let cy = this.cell(minY); cy <= this.cell(maxY); cy++) {
        for (const index of this.cells.get(this.key(cx, cy)) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const b = this.boxes[index];
          if (b) out.push(b);
        }
      }
    }
    return out;
  }

  /** True when a circle at (x, y) overlaps any box. */
  blocked(x: number, y: number, radius: number): boolean {
    for (const b of this.query(x - radius, y - radius, x + radius, y + radius)) {
      const cx = Math.min(Math.max(x, b.minX), b.maxX);
      const cy = Math.min(Math.max(y, b.minY), b.maxY);
      if ((x - cx) ** 2 + (y - cy) ** 2 < radius * radius) return true;
    }
    return false;
  }

  /** Push a circle out of every box it overlaps. */
  resolveCircle(x: number, y: number, radius: number): CircleHit {
    let px = x;
    let py = y;
    let hit = false;
    let nx = 0;
    let ny = 0;
    let deepest = 0;
    for (let iteration = 0; iteration < 4; iteration++) {
      let moved = false;
      for (const b of this.query(px - radius, py - radius, px + radius, py + radius)) {
        const inside = px > b.minX && px < b.maxX && py > b.minY && py < b.maxY;
        let ox: number;
        let oy: number;
        let depth: number;
        if (inside) {
          // Leave along the shortest axis.
          const left = px - b.minX;
          const right = b.maxX - px;
          const down = py - b.minY;
          const up = b.maxY - py;
          const m = Math.min(left, right, down, up);
          if (m === left) [ox, oy] = [-1, 0];
          else if (m === right) [ox, oy] = [1, 0];
          else if (m === down) [ox, oy] = [0, -1];
          else [ox, oy] = [0, 1];
          depth = m + radius;
        } else {
          const cx = Math.min(Math.max(px, b.minX), b.maxX);
          const cy = Math.min(Math.max(py, b.minY), b.maxY);
          const dx = px - cx;
          const dy = py - cy;
          const d2 = dx * dx + dy * dy;
          if (d2 >= radius * radius) continue;
          const d = Math.sqrt(d2);
          ox = d > 1e-9 ? dx / d : 1;
          oy = d > 1e-9 ? dy / d : 0;
          depth = radius - d;
        }
        px += ox * depth;
        py += oy * depth;
        hit = true;
        moved = true;
        if (depth > deepest) {
          deepest = depth;
          nx = ox;
          ny = oy;
        }
      }
      if (!moved) break;
    }
    return { x: px, y: py, hit, nx, ny };
  }

  /**
   * Move a circle by (dx, dy) in sub-steps no longer than half its radius,
   * resolving after each, so a fast mover cannot pass through a wall.
   */
  moveCircle(x: number, y: number, dx: number, dy: number, radius: number): CircleHit {
    const distance = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(distance / (radius * 0.5)));
    let px = x;
    let py = y;
    let hit = false;
    let nx = 0;
    let ny = 0;
    for (let i = 0; i < steps; i++) {
      const r = this.resolveCircle(px + dx / steps, py + dy / steps, radius);
      px = r.x;
      py = r.y;
      if (r.hit) {
        hit = true;
        nx = r.nx;
        ny = r.ny;
      }
    }
    return { x: px, y: py, hit, nx, ny };
  }

  /** Fraction in [0, 1] along the segment where it first enters a box, or null if clear. */
  raycast(x0: number, y0: number, x1: number, y1: number): number | null {
    const dx = x1 - x0;
    const dy = y1 - y0;
    let best: number | null = null;
    for (const b of this.query(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1))) {
      let t0 = 0;
      let t1 = 1;
      let clear = false;
      for (const [p, d, lo, hi] of [
        [x0, dx, b.minX, b.maxX],
        [y0, dy, b.minY, b.maxY],
      ] as const) {
        if (Math.abs(d) < 1e-12) {
          if (p <= lo || p >= hi) {
            clear = true;
            break;
          }
          continue;
        }
        let ta = (lo - p) / d;
        let tb = (hi - p) / d;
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

  /** Clear line of sight between two points. */
  sees(x0: number, y0: number, x1: number, y1: number): boolean {
    return this.raycast(x0, y0, x1, y1) === null;
  }
}
