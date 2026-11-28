// Crawl: steer a data worm through a node grid to collect packets while
// sentinels sweep their lanes and firewalls appear. Moves in whole steps on
// tick timers (pausing freezes everything), turns are buffered, reversing is
// ignored. New walls and packets never land on the worm or right in front
// of it. Seeded: the same seed replays the same run, sentinels included.
// Pure.
import { Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';

export const WORM = {
  cols: 22,
  rows: 14,
  startLength: 4,
  stepTicks: 9,
  minStepTicks: 5,
  goal: 8,
  growth: 2,
  sentinelStepTicks: 14,
  wallEvery: 2,
  wallLength: 3,
  wallSafeDistance: 4,
  powerEvery: secondsToTicks(9),
  powerLife: secondsToTicks(8),
  slowTicks: secondsToTicks(5),
  slowExtra: 5,
  trim: 3,
  limitSeconds: 120,
} as const;

export type PowerKind = 'slow' | 'phase' | 'trim';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

export interface Sentinel {
  x: number;
  y: number;
  readonly dx: number;
  readonly dy: number;
  /** +1 or -1 along its lane. */
  dir: number;
}

export interface WormState {
  readonly body: Cell[];
  dirX: number;
  dirY: number;
  readonly turns: Array<readonly [number, number]>;
  grow: number;
  packet: Cell;
  readonly walls: Cell[];
  readonly sentinels: Sentinel[];
  power: { readonly kind: PowerKind; readonly at: Cell; life: number } | null;
  powerTimer: number;
  slow: number;
  phase: boolean;
  collected: number;
  stepTimer: number;
  sentinelTimer: number;
  ticks: number;
  readonly limit: number;
  readonly rng: Rng;
  outcome: 'running' | 'done' | 'crashed' | 'timeout';
}

const key = (c: Cell): number => c.y * WORM.cols + c.x;

function occupied(state: WormState): Set<number> {
  const set = new Set<number>();
  for (const c of state.body) set.add(key(c));
  for (const c of state.walls) set.add(key(c));
  for (const s of state.sentinels) set.add(key(s));
  return set;
}

/** A free cell away from the worm's head and not in its path. */
function freeCell(state: WormState, safe: number): Cell {
  const taken = occupied(state);
  taken.add(key(state.packet));
  if (state.power) taken.add(key(state.power.at));
  const head = state.body[0] as Cell;
  for (let attempt = 0; attempt < 500; attempt++) {
    const c = { x: state.rng.int(1, WORM.cols - 2), y: state.rng.int(1, WORM.rows - 2) };
    if (taken.has(key(c))) continue;
    if (Math.abs(c.x - head.x) + Math.abs(c.y - head.y) < safe) continue;
    return c;
  }
  // Crowded board: scan every cell in order rather than fall back onto an occupied one.
  for (let y = 1; y < WORM.rows - 1; y++) {
    for (let x = 1; x < WORM.cols - 1; x++) {
      const c = { x, y };
      if (!taken.has(key(c)) && Math.abs(x - head.x) + Math.abs(y - head.y) >= 2) return c;
    }
  }
  return { x: 1, y: 1 };
}

export function createWorm(seed: number, timeScale = 1): WormState {
  const rng = new Rng(seed);
  const y = Math.floor(WORM.rows / 2);
  const body: Cell[] = [];
  for (let i = 0; i < WORM.startLength; i++) body.push({ x: 5 - i, y });
  const state: WormState = {
    body,
    dirX: 1,
    dirY: 0,
    turns: [],
    grow: 0,
    packet: { x: 0, y: 0 },
    walls: [],
    sentinels: [
      { x: 11, y: 2, dx: 0, dy: 1, dir: 1 },
      { x: 16, y: rng.int(9, 11), dx: 1, dy: 0, dir: rng.chance(0.5) ? 1 : -1 },
    ],
    power: null,
    powerTimer: WORM.powerEvery,
    slow: 0,
    phase: false,
    collected: 0,
    stepTimer: WORM.stepTicks,
    sentinelTimer: WORM.sentinelStepTicks,
    ticks: 0,
    limit: secondsToTicks(WORM.limitSeconds * timeScale),
    rng,
    outcome: 'running',
  };
  state.packet = freeCell(state, 5);
  return state;
}

export type WormEvent = 'turn' | 'step' | 'packet' | 'wall' | 'power' | 'phase-used' | 'crash' | 'done' | 'timeout';

export function currentStepTicks(state: WormState): number {
  const base = Math.max(WORM.minStepTicks, WORM.stepTicks - Math.floor(state.collected / 2));
  return base + (state.slow > 0 ? WORM.slowExtra : 0);
}

/** A turn request (dx, dy) is queued; reversing into the body is ignored. */
export function stepWorm(state: WormState, turnX: number, turnY: number): WormEvent[] {
  if (state.outcome !== 'running') return [];
  const events: WormEvent[] = [];
  state.ticks++;
  if (turnX !== 0 || turnY !== 0) {
    const [lx, ly] = state.turns[state.turns.length - 1] ?? [state.dirX, state.dirY];
    const tx = Math.sign(turnX);
    const ty = turnX !== 0 ? 0 : Math.sign(turnY);
    if (state.turns.length < 2 && !(tx === -lx && ty === -ly) && !(tx === lx && ty === ly)) {
      state.turns.push([tx, ty]);
      events.push('turn');
    }
  }
  if (state.slow > 0) state.slow--;

  // Power-ups appear on a timer and fade if not taken.
  if (state.power) {
    if (--state.power.life <= 0) state.power = null;
  } else if (--state.powerTimer <= 0) {
    state.powerTimer = WORM.powerEvery;
    state.power = { kind: state.rng.pick(['slow', 'phase', 'trim'] as const), at: freeCell(state, 3), life: WORM.powerLife };
  }

  // Sentinels sweep their lanes, turning at the edges, walls or the worm.
  if (--state.sentinelTimer <= 0) {
    state.sentinelTimer = WORM.sentinelStepTicks;
    const blocked = new Set([...state.walls.map(key), ...state.body.map(key)]);
    for (const s of state.sentinels) {
      let nx = s.x + s.dx * s.dir;
      let ny = s.y + s.dy * s.dir;
      if (nx < 1 || ny < 1 || nx > WORM.cols - 2 || ny > WORM.rows - 2 || blocked.has(ny * WORM.cols + nx)) {
        s.dir = -s.dir;
        nx = s.x + s.dx * s.dir;
        ny = s.y + s.dy * s.dir;
        if (nx < 1 || ny < 1 || nx > WORM.cols - 2 || ny > WORM.rows - 2 || blocked.has(ny * WORM.cols + nx)) continue;
      }
      s.x = nx;
      s.y = ny;
    }
  }

  if (--state.stepTimer > 0) {
    if (state.ticks >= state.limit) {
      state.outcome = 'timeout';
      events.push('timeout');
    }
    return events;
  }
  state.stepTimer = currentStepTicks(state);
  const next = state.turns.shift();
  if (next) {
    state.dirX = next[0];
    state.dirY = next[1];
  }
  const head = state.body[0] as Cell;
  const nh = { x: head.x + state.dirX, y: head.y + state.dirY };
  const hitsBorder = nh.x < 0 || nh.y < 0 || nh.x >= WORM.cols || nh.y >= WORM.rows;
  const tailMoves = state.grow === 0;
  const bodyHit = state.body.some((c, i) => c.x === nh.x && c.y === nh.y && !(tailMoves && i === state.body.length - 1));
  const wallHit = state.walls.some((c) => c.x === nh.x && c.y === nh.y);
  const sentinelHit = state.sentinels.some((s) => s.x === nh.x && s.y === nh.y);
  if (hitsBorder || sentinelHit || ((bodyHit || wallHit) && !state.phase)) {
    state.outcome = 'crashed';
    events.push('crash');
    return events;
  }
  if ((bodyHit || wallHit) && state.phase) {
    state.phase = false;
    events.push('phase-used');
  }
  state.body.unshift(nh);
  if (state.grow > 0) state.grow--;
  else state.body.pop();
  events.push('step');

  if (nh.x === state.packet.x && nh.y === state.packet.y) {
    state.collected++;
    state.grow += WORM.growth;
    events.push('packet');
    if (state.collected >= WORM.goal) {
      state.outcome = 'done';
      events.push('done');
      return events;
    }
    if (state.collected % WORM.wallEvery === 0) {
      // A short firewall, never on the worm and never near its head.
      const start = freeCell(state, WORM.wallSafeDistance + 2);
      const horizontal = state.rng.chance(0.5);
      const taken = occupied(state);
      for (let i = 0; i < WORM.wallLength; i++) {
        const c = { x: start.x + (horizontal ? i : 0), y: start.y + (horizontal ? 0 : i) };
        const h = state.body[0] as Cell;
        if (c.x < 1 || c.y < 1 || c.x > WORM.cols - 2 || c.y > WORM.rows - 2 || taken.has(key(c))) break;
        if (Math.abs(c.x - h.x) + Math.abs(c.y - h.y) < WORM.wallSafeDistance) break;
        state.walls.push(c);
      }
      events.push('wall');
    }
    state.packet = freeCell(state, 4);
  }
  if (state.power && nh.x === state.power.at.x && nh.y === state.power.at.y) {
    const kind = state.power.kind;
    state.power = null;
    if (kind === 'slow') state.slow = WORM.slowTicks;
    else if (kind === 'phase') state.phase = true;
    else for (let i = 0; i < WORM.trim && state.body.length > 2; i++) state.body.pop();
    events.push('power');
  }
  if (state.ticks >= state.limit) {
    state.outcome = 'timeout';
    events.push('timeout');
  }
  return events;
}
