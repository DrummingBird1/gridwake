// Navigation for walkers: a grid over a play area where blocked cells are
// those a walker of a given radius cannot stand in, and a flow field that
// points every free cell one step closer to a goal (breadth-first, with
// diagonals only when both side cells are free, so nobody cuts a corner).
// Pure.
import type { Box, StaticWorld } from './collide';

export interface NavGrid {
  readonly bounds: Box;
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  /** 1 = blocked. */
  readonly blocked: Uint8Array;
}

export interface FlowField {
  readonly grid: NavGrid;
  readonly goal: number;
  /** Next cell index toward the goal, -1 where unreachable. */
  readonly next: Int32Array;
  /** Steps to the goal, -1 where unreachable. */
  readonly distance: Int32Array;
}

export function buildNavGrid(world: StaticWorld, bounds: Box, radius: number, cell = 1): NavGrid {
  const cols = Math.ceil((bounds.maxX - bounds.minX) / cell);
  const rows = Math.ceil((bounds.maxY - bounds.minY) / cell);
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = bounds.minX + (c + 0.5) * cell;
      const y = bounds.minY + (r + 0.5) * cell;
      if (world.blocked(x, y, radius)) blocked[r * cols + c] = 1;
    }
  }
  return { bounds, cell, cols, rows, blocked };
}

export function cellOf(grid: NavGrid, x: number, y: number): number {
  const c = Math.floor((x - grid.bounds.minX) / grid.cell);
  const r = Math.floor((y - grid.bounds.minY) / grid.cell);
  if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return -1;
  return r * grid.cols + c;
}

export function cellCentre(grid: NavGrid, index: number): { x: number; y: number } {
  const c = index % grid.cols;
  const r = Math.floor(index / grid.cols);
  return { x: grid.bounds.minX + (c + 0.5) * grid.cell, y: grid.bounds.minY + (r + 0.5) * grid.cell };
}

export function isFree(grid: NavGrid, index: number): boolean {
  return index >= 0 && index < grid.blocked.length && grid.blocked[index] === 0;
}

/** The free cell nearest to a point (the point's own cell when it is free). */
export function nearestFree(grid: NavGrid, x: number, y: number): number {
  const own = cellOf(grid, x, y);
  if (isFree(grid, own)) return own;
  let best = -1;
  let bestD = Infinity;
  const c0 = Math.floor((x - grid.bounds.minX) / grid.cell);
  const r0 = Math.floor((y - grid.bounds.minY) / grid.cell);
  for (let radius = 1; radius < 12 && best < 0; radius++) {
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
        const i = r * grid.cols + c;
        if (!isFree(grid, i)) continue;
        const d = dc * dc + dr * dr;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
  }
  return best;
}

const STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function flowTo(grid: NavGrid, gx: number, gy: number): FlowField {
  const size = grid.cols * grid.rows;
  const next = new Int32Array(size).fill(-1);
  const distance = new Int32Array(size).fill(-1);
  const goal = nearestFree(grid, gx, gy);
  if (goal < 0) return { grid, goal, next, distance };
  next[goal] = goal;
  distance[goal] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = goal;
  while (head < tail) {
    const current = queue[head++] as number;
    const c = current % grid.cols;
    const r = Math.floor(current / grid.cols);
    for (const [dc, dr] of STEPS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= grid.cols || nr >= grid.rows) continue;
      const n = nr * grid.cols + nc;
      if (distance[n] !== -1 || grid.blocked[n]) continue;
      // Diagonal steps need both side cells free, so paths never clip a corner.
      if (dc !== 0 && dr !== 0 && (grid.blocked[r * grid.cols + nc] || grid.blocked[nr * grid.cols + c])) continue;
      distance[n] = (distance[current] as number) + 1;
      next[n] = current;
      queue[tail++] = n;
    }
  }
  return { grid, goal, next, distance };
}

/** Unit direction to walk from (x, y) along the field, or null when there is no route. */
export function flowDirection(field: FlowField, x: number, y: number): { x: number; y: number } | null {
  const here = nearestFree(field.grid, x, y);
  if (here < 0) return null;
  const step = field.next[here] ?? -1;
  if (step < 0) return null;
  const target = cellCentre(field.grid, step === here ? field.goal : step);
  const dx = target.x - x;
  const dy = target.y - y;
  const d = Math.hypot(dx, dy);
  return d < 1e-6 ? { x: 0, y: 0 } : { x: dx / d, y: dy / d };
}
