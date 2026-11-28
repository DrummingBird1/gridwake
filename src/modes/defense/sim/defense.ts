// Grid defense: link the generator to turret pads with a limited number of
// pylons, then hold the substation core through four waves. Power flows only
// along links (breadth-first from the generator); an unlinked turret is dark.
// Enemies follow a flow field to the core. Pure, deterministic, in ticks.
import { GridCursor, type CursorInput } from '../../../core/cursor';
import { Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import { createHealth, isDown, takeDamage, type Health } from '../../../game/damage';

export const YARD_W = 18;
export const YARD_H = 12;

export type CellKind = 'floor' | 'block' | 'generator' | 'core' | 'pad' | 'pylon';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

export const LAYOUT = {
  generator: { x: 2, y: 6 },
  core: { x: 7, y: 6 },
  pads: [
    { x: 11, y: 3 },
    { x: 11, y: 9 },
    { x: 13, y: 6 },
  ],
  blocks: [
    { x: 9, y: 1 },
    { x: 9, y: 2 },
    { x: 9, y: 10 },
    { x: 9, y: 11 },
    { x: 15, y: 4 },
    { x: 15, y: 8 },
    { x: 5, y: 3 },
    { x: 5, y: 9 },
  ],
} as const;

export const RULES = {
  pylonBudget: 7,
  linkRange: 3.2,
  generatorCapacity: 3,
  coreHealth: 20,
  buildSeconds: 25,
  waveGapSeconds: 5,
  spawnEverySeconds: 1.2,
  waves: [
    { count: 4, health: 2 },
    { count: 6, health: 3 },
    { count: 8, health: 3 },
    { count: 9, health: 4 },
  ],
  enemySpeed: 1.35,
  attackRange: 1.25,
  attackEverySeconds: 1,
  turretRange: 4.6,
  turretEverySeconds: 0.5,
  shotTicks: 8,
} as const;

export interface Enemy {
  readonly id: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  health: number;
  attackCooldown: number;
}

export interface Turret extends Cell {
  powered: boolean;
  cooldown: number;
}

export interface Shot {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  age: number;
}

export type Phase = 'build' | 'wave' | 'gap' | 'won' | 'lost';

export interface DefenseState {
  readonly cells: CellKind[];
  readonly turrets: Turret[];
  readonly pylons: Cell[];
  readonly enemies: Enemy[];
  readonly shots: Shot[];
  readonly core: Health;
  readonly cursor: GridCursor;
  /** Steps toward the core: next cell index per cell, -1 where blocked. */
  readonly flow: Int16Array;
  /** Links between powered nodes, as cell index pairs, for drawing. */
  links: Array<readonly [number, number]>;
  phase: Phase;
  wave: number;
  toSpawn: number;
  spawnTimer: number;
  phaseTimer: number;
  ticks: number;
  nextEnemyId: number;
  readonly rng: Rng;
  version: number;
}

export interface DefenseInput extends CursorInput {
  /** Place a pylon on an empty cell, or remove one. */
  readonly toggle: boolean;
  /** Skip the remaining build time. */
  readonly ready: boolean;
  readonly clickCell?: Cell;
  /** Pointer over a cell: move the cursor there (no toggle). */
  readonly hoverCell?: Cell;
}

export const NO_DEFENSE_INPUT: DefenseInput = { dx: 0, dy: 0, toggle: false, ready: false };

export type DefenseEvent = 'place' | 'remove' | 'denied' | 'wave' | 'shot' | 'reset' | 'core-hit' | 'won' | 'lost';

export const index = (x: number, y: number): number => y * YARD_W + x;
const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < YARD_W && y < YARD_H;
const walkable = (kind: CellKind | undefined): boolean => kind === 'floor' || kind === 'pylon';

function computeFlow(cells: readonly CellKind[]): Int16Array {
  const flow = new Int16Array(YARD_W * YARD_H).fill(-1);
  const core = index(LAYOUT.core.x, LAYOUT.core.y);
  const seen = new Uint8Array(YARD_W * YARD_H);
  seen[core] = 1;
  flow[core] = core;
  const queue = [core];
  while (queue.length > 0) {
    const current = queue.shift() as number;
    const cx = current % YARD_W;
    const cy = Math.floor(current / YARD_W);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inside(nx, ny)) continue;
      const next = index(nx, ny);
      if (seen[next] || !walkable(cells[next])) continue;
      seen[next] = 1;
      flow[next] = current;
      queue.push(next);
    }
  }
  return flow;
}

export function createDefense(seed: number): DefenseState {
  const cells: CellKind[] = new Array<CellKind>(YARD_W * YARD_H).fill('floor');
  cells[index(LAYOUT.generator.x, LAYOUT.generator.y)] = 'generator';
  cells[index(LAYOUT.core.x, LAYOUT.core.y)] = 'core';
  for (const pad of LAYOUT.pads) cells[index(pad.x, pad.y)] = 'pad';
  for (const b of LAYOUT.blocks) cells[index(b.x, b.y)] = 'block';
  const state: DefenseState = {
    cells,
    turrets: LAYOUT.pads.map((p) => ({ x: p.x, y: p.y, powered: false, cooldown: 0 })),
    pylons: [],
    enemies: [],
    shots: [],
    core: createHealth(RULES.coreHealth),
    cursor: new GridCursor(LAYOUT.generator.x + 1, LAYOUT.generator.y, YARD_W, YARD_H),
    flow: computeFlow(cells),
    links: [],
    phase: 'build',
    wave: 0,
    toSpawn: 0,
    spawnTimer: 0,
    phaseTimer: secondsToTicks(RULES.buildSeconds),
    ticks: 0,
    nextEnemyId: 1,
    rng: new Rng(seed),
    version: 0,
  };
  updatePower(state);
  return state;
}

/** Breadth-first from the generator over nodes within link range. Turrets conduct onward. */
export function updatePower(state: DefenseState): void {
  const gen = LAYOUT.generator;
  const nodes: Cell[] = [gen, ...state.pylons, ...state.turrets];
  const reached = new Set<number>([0]);
  const queue = [0];
  const links: Array<readonly [number, number]> = [];
  let load = 0;
  while (queue.length > 0) {
    const current = queue.shift() as number;
    const a = nodes[current] as Cell;
    for (let i = 0; i < nodes.length; i++) {
      if (reached.has(i)) continue;
      const b = nodes[i] as Cell;
      if (Math.hypot(a.x - b.x, a.y - b.y) > RULES.linkRange) continue;
      const isTurret = i > state.pylons.length;
      if (isTurret && load >= RULES.generatorCapacity) continue;
      if (isTurret) load++;
      reached.add(i);
      queue.push(i);
      links.push([index(a.x, a.y), index(b.x, b.y)]);
    }
  }
  state.turrets.forEach((turret, i) => {
    turret.powered = reached.has(1 + state.pylons.length + i);
  });
  state.links = links;
  state.version++;
}

export function poweredTurrets(state: DefenseState): number {
  return state.turrets.filter((t) => t.powered).length;
}

function togglePylon(state: DefenseState, x: number, y: number, events: DefenseEvent[]): void {
  const i = index(x, y);
  const kind = state.cells[i];
  if (kind === 'pylon') {
    state.cells[i] = 'floor';
    state.pylons.splice(
      state.pylons.findIndex((p) => p.x === x && p.y === y),
      1,
    );
    events.push('remove');
  } else if (kind === 'floor' && state.pylons.length < RULES.pylonBudget && !enemyOn(state, x, y)) {
    state.cells[i] = 'pylon';
    state.pylons.push({ x, y });
    events.push('place');
  } else {
    events.push('denied');
    return;
  }
  updatePower(state);
}

function enemyOn(state: DefenseState, x: number, y: number): boolean {
  return state.enemies.some((e) => Math.abs(e.x - x) < 0.6 && Math.abs(e.y - y) < 0.6);
}

function spawnEnemy(state: DefenseState, health: number): void {
  const rows = [1, 3, 5, 7, 9, 11].filter((row) => walkable(state.cells[index(YARD_W - 1, row)]));
  const row = state.rng.pick(rows);
  const x = YARD_W - 1;
  state.enemies.push({ id: state.nextEnemyId++, x, y: row, prevX: x, prevY: row, health, attackCooldown: 0 });
}

function startWave(state: DefenseState, events: DefenseEvent[]): void {
  const wave = RULES.waves[state.wave];
  if (!wave) return;
  state.phase = 'wave';
  state.toSpawn = wave.count;
  state.spawnTimer = 0;
  events.push('wave');
}

export function stepDefense(state: DefenseState, input: DefenseInput): DefenseEvent[] {
  if (state.phase === 'won' || state.phase === 'lost') return [];
  const events: DefenseEvent[] = [];
  const dt = 1 / 60;
  state.ticks++;

  // Building is allowed in every phase.
  if (input.clickCell) {
    state.cursor.moveTo(input.clickCell.x, input.clickCell.y);
    togglePylon(state, state.cursor.x, state.cursor.y, events);
  } else {
    if (input.hoverCell && state.cursor.moveTo(input.hoverCell.x, input.hoverCell.y)) state.version++;
    if (state.cursor.step(input)) state.version++;
    if (input.toggle) togglePylon(state, state.cursor.x, state.cursor.y, events);
  }

  if (state.phase === 'build') {
    state.phaseTimer--;
    if (state.phaseTimer <= 0 || input.ready) startWave(state, events);
  } else if (state.phase === 'gap') {
    state.phaseTimer--;
    if (state.phaseTimer <= 0) startWave(state, events);
  }

  if (state.phase === 'wave' && state.toSpawn > 0) {
    state.spawnTimer--;
    if (state.spawnTimer <= 0) {
      spawnEnemy(state, RULES.waves[state.wave]?.health ?? 3);
      state.toSpawn--;
      state.spawnTimer = secondsToTicks(RULES.spawnEverySeconds);
    }
  }

  // Enemies walk the flow field toward the core and hit it when close.
  const core = LAYOUT.core;
  for (const enemy of state.enemies) {
    enemy.prevX = enemy.x;
    enemy.prevY = enemy.y;
    if (Math.hypot(enemy.x - core.x, enemy.y - core.y) <= RULES.attackRange) {
      if (enemy.attackCooldown > 0) enemy.attackCooldown--;
      else {
        takeDamage(state.core, 1, 0);
        enemy.attackCooldown = secondsToTicks(RULES.attackEverySeconds);
        events.push('core-hit');
      }
      continue;
    }
    const cx = Math.round(enemy.x);
    const cy = Math.round(enemy.y);
    const here = inside(cx, cy) ? index(cx, cy) : -1;
    const nextCell = here >= 0 ? (state.flow[here] ?? -1) : -1;
    const tx = nextCell >= 0 ? nextCell % YARD_W : core.x;
    const ty = nextCell >= 0 ? Math.floor(nextCell / YARD_W) : core.y;
    const dx = tx - enemy.x;
    const dy = ty - enemy.y;
    const d = Math.hypot(dx, dy);
    const stepLength = RULES.enemySpeed * dt;
    if (d > 1e-6) {
      const move = Math.min(stepLength, d);
      enemy.x += (dx / d) * move;
      enemy.y += (dy / d) * move;
    }
  }

  // Powered turrets fire at the nearest enemy in range.
  for (const turret of state.turrets) {
    if (turret.cooldown > 0) turret.cooldown--;
    if (!turret.powered || turret.cooldown > 0) continue;
    let target: Enemy | null = null;
    let best: number = RULES.turretRange;
    for (const enemy of state.enemies) {
      const d = Math.hypot(enemy.x - turret.x, enemy.y - turret.y);
      if (enemy.health > 0 && d <= best) {
        best = d;
        target = enemy;
      }
    }
    if (!target) continue;
    target.health--;
    turret.cooldown = secondsToTicks(RULES.turretEverySeconds);
    state.shots.push({ fromX: turret.x, fromY: turret.y, toX: target.x, toY: target.y, age: 0 });
    events.push('shot');
    if (target.health <= 0) events.push('reset');
  }
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    if ((state.enemies[i] as Enemy).health <= 0) state.enemies.splice(i, 1);
  }
  for (let i = state.shots.length - 1; i >= 0; i--) {
    const shot = state.shots[i] as Shot;
    shot.age++;
    if (shot.age > RULES.shotTicks) state.shots.splice(i, 1);
  }

  if (isDown(state.core)) {
    state.phase = 'lost';
    events.push('lost');
  } else if (state.phase === 'wave' && state.toSpawn === 0 && state.enemies.length === 0) {
    state.wave++;
    if (state.wave >= RULES.waves.length) {
      state.phase = 'won';
      events.push('won');
    } else {
      state.phase = 'gap';
      state.phaseTimer = secondsToTicks(RULES.waveGapSeconds);
    }
  }
  if (events.length > 0) state.version++;
  return events;
}
