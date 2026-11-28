// A breach session: a terminal with a list of nodes to crack, each opened by
// a command button and solved as a puzzle (route, decode, recall, crawl).
// Mistakes and failed attempts raise the alarm; a full alarm traces the
// session and ends it. Commands are buttons, so nothing typed can trigger a
// game shortcut. Every puzzle seed derives from the session seed and the
// attempt number, so the same seed replays the same session. Pure.
import { hashSeed } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import { GridCursor } from '../../../core/cursor';
import { createCipher, stepCipher, type CipherState } from './cipher';
import { createMemory, stepMemory, type MemoryState } from './memory';
import { createPipes, DEFAULT_PIPES, stepPipes, type PipesState } from './pipes';
import { createWorm, stepWorm, type WormState } from './worm';

export type PuzzleKind = 'route' | 'decode' | 'recall' | 'crawl';
/** Terminal breaches, plus the campaign's later breaches, which use the same rules. */
export type BreachId = 'breach-relay' | 'breach-vault' | 'd2-breach' | 'd3-breach';

export const SESSIONS: Readonly<Record<BreachId, readonly PuzzleKind[]>> = {
  'breach-relay': ['decode', 'recall', 'route'],
  'breach-vault': ['route', 'decode', 'crawl', 'recall'],
  // The Exchange ledger.
  'd2-breach': ['decode', 'route', 'recall'],
  // Helios's core: five locks.
  'd3-breach': ['route', 'crawl', 'decode', 'recall', 'crawl'],
};

export const SESSION = { alarmMax: 4 } as const;

/** The trace closes in after this long, whatever the alarm. */
export const SESSION_SECONDS: Readonly<Record<BreachId, number>> = {
  'breach-relay': 300,
  'breach-vault': 480,
  'd2-breach': 330,
  'd3-breach': 600,
};

export type Puzzle =
  | { readonly kind: 'route'; readonly state: PipesState }
  | { readonly kind: 'decode'; readonly state: CipherState }
  | { readonly kind: 'recall'; readonly state: MemoryState }
  | { readonly kind: 'crawl'; readonly state: WormState };

export interface LogLine {
  readonly key: 'start' | 'open' | 'cracked' | 'failed' | 'mistake' | 'traced' | 'done';
  readonly node?: number;
}

export interface SessionState {
  readonly id: BreachId;
  readonly seed: number;
  readonly nodes: readonly PuzzleKind[];
  readonly done: boolean[];
  readonly attempts: number[];
  /** Command list cursor (one row per node, plus nothing else). */
  readonly cursor: GridCursor;
  active: { readonly node: number; readonly puzzle: Puzzle } | null;
  alarm: number;
  /** Alarm steps before the trace: the base, plus garage upgrades. */
  readonly alarmMax: number;
  readonly log: LogLine[];
  ticks: number;
  readonly limit: number;
  /** Multiplier on every time limit (assist mode). */
  readonly timeScale: number;
  outcome: 'running' | 'done' | 'traced';
  version: number;
}

export interface HackInput {
  /** Held direction, -1/0/1, y grows downward. */
  readonly hx: number;
  readonly hy: number;
  /** Direction newly pressed this tick (for the worm's turns). */
  readonly px: number;
  readonly py: number;
  readonly confirm: boolean;
  readonly back: boolean;
  /** Clicks from the boards. */
  readonly clickCell?: { readonly x: number; readonly y: number; readonly back: boolean };
  readonly clickNode?: number;
  readonly command?: number;
}

export const IDLE_HACK: HackInput = { hx: 0, hy: 0, px: 0, py: 0, confirm: false, back: false };

export type SessionEvent = 'open' | 'cracked' | 'failed' | 'mistake' | 'traced' | 'done' | 'denied' | 'puzzle';

export function createSession(id: BreachId, seed: number, extraAlarm = 0, timeScale = 1): SessionState {
  const nodes = SESSIONS[id];
  return {
    id,
    seed,
    nodes,
    done: nodes.map(() => false),
    attempts: nodes.map(() => 0),
    cursor: new GridCursor(0, 0, 1, nodes.length),
    active: null,
    alarm: 0,
    alarmMax: SESSION.alarmMax + extraAlarm,
    log: [{ key: 'start' }],
    ticks: 0,
    limit: secondsToTicks(SESSION_SECONDS[id] * timeScale),
    timeScale,
    outcome: 'running',
    version: 0,
  };
}

/** Points for a session: every node, plus a bonus for each of the base alarm steps left. */
export function sessionScore(state: SessionState): number {
  return state.nodes.length * 100 + Math.max(0, SESSION.alarmMax - state.alarm) * 50;
}

/** Nodes open in order: the first one not yet cracked. */
export function nextNode(state: SessionState): number {
  return state.done.findIndex((d) => !d);
}

export function puzzleSeed(state: SessionState, node: number): number {
  return (hashSeed(`${state.id}:${node}`) ^ state.seed) + (state.attempts[node] ?? 0) * 7919;
}

function openPuzzle(state: SessionState, node: number): Puzzle {
  const seed = puzzleSeed(state, node);
  switch (state.nodes[node]) {
    case 'route':
      return { kind: 'route', state: createPipes(seed, { ...DEFAULT_PIPES, limitSeconds: 75 * state.timeScale }) };
    case 'decode':
      return { kind: 'decode', state: createCipher(seed, 60 * state.timeScale) };
    case 'recall':
      return { kind: 'recall', state: createMemory(seed, state.timeScale) };
    default:
      return { kind: 'crawl', state: createWorm(seed, state.timeScale) };
  }
}

function trace(state: SessionState, events: SessionEvent[]): void {
  state.outcome = 'traced';
  state.active = null;
  state.log.push({ key: 'traced' });
  events.push('traced');
  state.version++;
}

function raise(state: SessionState, events: SessionEvent[]): void {
  state.alarm++;
  if (state.alarm >= state.alarmMax) {
    state.outcome = 'traced';
    state.active = null;
    state.log.push({ key: 'traced' });
    events.push('traced');
  }
}

/** Mistakes the puzzle counted this tick (cipher and recall). */
function mistakesOf(p: Puzzle): number {
  return p.kind === 'decode' || p.kind === 'recall' ? p.state.mistakes : 0;
}

export function stepSession(state: SessionState, input: HackInput): SessionEvent[] {
  if (state.outcome !== 'running') return [];
  const events: SessionEvent[] = [];
  state.ticks++;
  if (state.ticks >= state.limit) {
    trace(state, events);
    return events;
  }

  if (!state.active) {
    if (state.cursor.step({ dx: 0, dy: input.hy })) state.version++;
    const chosen = input.command ?? (input.confirm ? state.cursor.y : -1);
    if (chosen >= 0) {
      if (chosen !== nextNode(state)) {
        events.push('denied');
      } else {
        state.active = { node: chosen, puzzle: openPuzzle(state, chosen) };
        state.log.push({ key: 'open', node: chosen });
        events.push('open');
      }
      state.version++;
    }
    return events;
  }

  const { node, puzzle } = state.active;
  const before = mistakesOf(puzzle);
  let solved = false;
  let failed = false;
  if (puzzle.kind === 'route') {
    const ev = stepPipes(puzzle.state, {
      dx: input.hx,
      dy: input.hy,
      rotate: input.confirm,
      rotateBack: input.back,
      ...(input.clickCell ? { clickCell: input.clickCell } : {}),
    });
    if (ev.length > 0) events.push('puzzle');
    solved = ev.includes('solved');
    failed = ev.includes('timeout');
  } else if (puzzle.kind === 'decode') {
    const ev = stepCipher(puzzle.state, input.px !== 0 ? input.px : input.hx, input.confirm);
    if (ev.length > 0) events.push('puzzle');
    solved = ev.includes('solved');
    failed = ev.includes('timeout');
  } else if (puzzle.kind === 'recall') {
    const ev = stepMemory(puzzle.state, {
      dx: input.hx,
      dy: input.hy,
      pick: input.confirm,
      ...(input.clickNode !== undefined ? { clickNode: input.clickNode } : {}),
    });
    if (ev.length > 0) events.push('puzzle');
    solved = ev.includes('solved');
    failed = ev.includes('failed') || ev.includes('timeout');
  } else {
    const ev = stepWorm(puzzle.state, input.px, input.py);
    if (ev.includes('packet') || ev.includes('turn')) events.push('puzzle');
    solved = ev.includes('done');
    failed = ev.includes('crash') || ev.includes('timeout');
  }
  for (let i = before; i < mistakesOf(puzzle); i++) {
    state.log.push({ key: 'mistake', node });
    events.push('mistake');
    raise(state, events);
    if (state.outcome !== 'running') return events;
  }
  if (solved) {
    state.done[node] = true;
    state.active = null;
    state.log.push({ key: 'cracked', node });
    events.push('cracked');
    state.cursor.moveTo(0, Math.max(0, nextNode(state)));
    if (nextNode(state) < 0) {
      state.outcome = 'done';
      state.log.push({ key: 'done' });
      events.push('done');
    }
  } else if (failed) {
    state.attempts[node] = (state.attempts[node] ?? 0) + 1;
    state.active = null;
    state.log.push({ key: 'failed', node });
    events.push('failed');
    raise(state, events);
  }
  if (events.length > 0) state.version++;
  return events;
}
