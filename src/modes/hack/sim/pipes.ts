// Pipe-routing puzzle: rotate tiles so data flows from the source on the
// left edge to the sink on the right edge. Boards are generated from a seed
// along a carved path, so every board has a known solution, and a scrambled
// board never starts solved. Pure and deterministic.
import { secondsToTicks } from '../../../core/ticks';
import { GridCursor, type CursorInput } from '../../../core/cursor';
import { Rng } from '../../../core/rng';

/** Side bits. */
export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;
const SIDES = [N, E, S, W] as const;
const DELTA: Readonly<Record<number, readonly [number, number]>> = { [N]: [0, -1], [E]: [1, 0], [S]: [0, 1], [W]: [-1, 0] };
const OPPOSITE: Readonly<Record<number, number>> = { [N]: S, [E]: W, [S]: N, [W]: E };

export type TileKind = 'straight' | 'corner' | 'tee' | 'cross';

const BASE_MASK: Readonly<Record<TileKind, number>> = {
  straight: N | S,
  corner: N | E,
  tee: N | E | S,
  cross: N | E | S | W,
};

export interface Tile {
  readonly kind: TileKind;
  /** Quarter turns clockwise, 0..3. */
  rot: number;
  /** Rotation that solves the board, or -1 for tiles off the path. */
  readonly solution: number;
}

export interface PipesConfig {
  readonly width: number;
  readonly height: number;
  readonly limitSeconds: number;
  /** Shortest acceptable path, in cells. */
  readonly minPath: number;
}

export const DEFAULT_PIPES: PipesConfig = { width: 7, height: 5, limitSeconds: 80, minPath: 11 };

export interface PipesState {
  readonly width: number;
  readonly height: number;
  readonly tiles: Tile[];
  readonly sourceRow: number;
  readonly sinkRow: number;
  readonly cursor: GridCursor;
  readonly limit: number;
  ticks: number;
  rotations: number;
  /** Cells currently carrying flow, as indices. */
  flow: Set<number>;
  solved: boolean;
  /** Bumps on every visible change, so views can skip redraws. */
  version: number;
}

export interface PipesInput extends CursorInput {
  readonly rotate: boolean;
  readonly rotateBack: boolean;
  /** A click on a cell: move there and rotate. */
  readonly clickCell?: { readonly x: number; readonly y: number; readonly back: boolean };
}

export const NO_PIPES_INPUT: PipesInput = { dx: 0, dy: 0, rotate: false, rotateBack: false };

export function rotateMask(mask: number, quarterTurns: number): number {
  let m = mask;
  for (let i = 0; i < ((quarterTurns % 4) + 4) % 4; i++) {
    m = ((m << 1) | (m >> 3)) & 0b1111;
  }
  return m;
}

export function tileMask(tile: Tile): number {
  return rotateMask(BASE_MASK[tile.kind], tile.rot);
}

function kindAndRotation(mask: number): { kind: TileKind; rot: number } {
  for (const kind of ['straight', 'corner', 'tee', 'cross'] as const) {
    for (let rot = 0; rot < 4; rot++) if (rotateMask(BASE_MASK[kind], rot) === mask) return { kind, rot };
  }
  throw new Error(`no tile for mask ${mask}`);
}

/** Random depth-first carve from (0, start) to (width-1, end). */
function carvePath(rng: Rng, width: number, height: number, start: number, end: number): number[] {
  const index = (x: number, y: number): number => y * width + x;
  const target = index(width - 1, end);
  const visited = new Set<number>([index(0, start)]);
  const path = [index(0, start)];
  const options = new Map<number, number[]>();
  while (path.length > 0) {
    const current = path[path.length - 1] as number;
    if (current === target) return path;
    let next = options.get(current);
    if (!next) {
      const x = current % width;
      const y = Math.floor(current / width);
      next = rng.shuffle(
        SIDES.map((side) => {
          const [ddx, ddy] = DELTA[side] as readonly [number, number];
          return [x + ddx, y + ddy] as const;
        })
          .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < width && ny < height)
          .map(([nx, ny]) => index(nx, ny)),
      );
      options.set(current, next);
    }
    const candidate = next.find((n) => !visited.has(n));
    if (candidate === undefined) {
      path.pop();
      continue;
    }
    next.splice(next.indexOf(candidate), 1);
    visited.add(candidate);
    path.push(candidate);
  }
  throw new Error('unreachable: a grid is always connected');
}

function sideBetween(from: number, to: number, width: number): number {
  const dx = (to % width) - (from % width);
  const dy = Math.floor(to / width) - Math.floor(from / width);
  if (dx === 1) return E;
  if (dx === -1) return W;
  if (dy === 1) return S;
  return N;
}

export function createPipes(seed: number, config: PipesConfig = DEFAULT_PIPES): PipesState {
  const rng = new Rng(seed);
  const { width, height } = config;
  const sourceRow = rng.int(0, height - 1);
  const sinkRow = rng.int(0, height - 1);
  let path = carvePath(rng, width, height, sourceRow, sinkRow);
  for (let attempt = 0; attempt < 20 && path.length < config.minPath; attempt++) {
    const longer = carvePath(rng, width, height, sourceRow, sinkRow);
    if (longer.length > path.length) path = longer;
  }

  const tiles: Tile[] = [];
  const onPath = new Map<number, number>();
  path.forEach((cell, i) => {
    const inSide = i === 0 ? W : sideBetween(cell, path[i - 1] as number, width);
    const outSide = i === path.length - 1 ? E : sideBetween(cell, path[i + 1] as number, width);
    onPath.set(cell, inSide | outSide);
  });

  for (let cell = 0; cell < width * height; cell++) {
    const mask = onPath.get(cell);
    if (mask !== undefined) {
      const { kind, rot } = kindAndRotation(mask);
      tiles.push({ kind, rot: rng.int(0, 3), solution: rot });
    } else {
      const kind: TileKind = rng.chance(0.15) ? 'tee' : rng.chance(0.5) ? 'corner' : 'straight';
      tiles.push({ kind, rot: rng.int(0, 3), solution: -1 });
    }
  }

  const state: PipesState = {
    width,
    height,
    tiles,
    sourceRow,
    sinkRow,
    cursor: new GridCursor(0, sourceRow, width, height),
    limit: secondsToTicks(config.limitSeconds),
    ticks: 0,
    rotations: 0,
    flow: new Set(),
    solved: false,
    version: 0,
  };
  updateFlow(state);
  // Never hand out a board that is already solved: turn the first path tile until the flow breaks.
  const first = tiles[sourceRow * width] as Tile;
  for (let turns = 0; state.solved && turns < 3; turns++) {
    first.rot = (first.rot + 1) % 4;
    updateFlow(state);
  }
  return state;
}

/** Flood from the source through mutually connected sides. */
export function updateFlow(state: PipesState): void {
  const { width, height, tiles } = state;
  const flow = new Set<number>();
  const start = state.sourceRow * width;
  const startTile = tiles[start] as Tile;
  if (tileMask(startTile) & W) {
    const queue = [start];
    flow.add(start);
    while (queue.length > 0) {
      const cell = queue.shift() as number;
      const mask = tileMask(tiles[cell] as Tile);
      const x = cell % width;
      const y = Math.floor(cell / width);
      for (const side of SIDES) {
        if (!(mask & side)) continue;
        const [ddx, ddy] = DELTA[side] as readonly [number, number];
        const nx = x + ddx;
        const ny = y + ddy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (flow.has(next)) continue;
        if (!(tileMask(tiles[next] as Tile) & (OPPOSITE[side] as number))) continue;
        flow.add(next);
        queue.push(next);
      }
    }
  }
  const sink = state.sinkRow * width + (width - 1);
  state.flow = flow;
  state.solved = flow.has(sink) && (tileMask(tiles[sink] as Tile) & E) !== 0;
  state.version++;
}

export function rotateTile(state: PipesState, x: number, y: number, direction: 1 | -1): void {
  const tile = state.tiles[y * state.width + x];
  if (!tile || tile.kind === 'cross') return;
  tile.rot = (tile.rot + direction + 4) % 4;
  state.rotations++;
  updateFlow(state);
}

export type PipesEvent = 'rotate' | 'move' | 'solved' | 'timeout';

export function stepPipes(state: PipesState, input: PipesInput): PipesEvent[] {
  if (state.solved || state.ticks >= state.limit) return [];
  const events: PipesEvent[] = [];
  state.ticks++;
  if (input.clickCell) {
    state.cursor.moveTo(input.clickCell.x, input.clickCell.y);
    rotateTile(state, state.cursor.x, state.cursor.y, input.clickCell.back ? -1 : 1);
    events.push('rotate');
  } else {
    if (state.cursor.step(input)) {
      state.version++;
      events.push('move');
    }
    if (input.rotate || input.rotateBack) {
      rotateTile(state, state.cursor.x, state.cursor.y, input.rotate ? 1 : -1);
      events.push('rotate');
    }
  }
  if (state.solved) events.push('solved');
  else if (state.ticks >= state.limit) events.push('timeout');
  return events;
}

/** Put every path tile on its solution (for tests and hints). */
export function applySolution(state: PipesState): void {
  for (const tile of state.tiles) if (tile.solution >= 0) tile.rot = tile.solution;
  updateFlow(state);
}
