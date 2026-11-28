// Recall: nine nodes, each with its own glyph and position, light up in a
// sequence; the player repeats it. Rounds grow longer. A wrong pick counts a
// mistake and replays the same round; too many mistakes fail. Every node is
// identified by glyph and place, never by colour alone. Pure, in ticks.
import { GridCursor } from '../../../core/cursor';
import { Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';

export const MEMORY = {
  size: 3,
  rounds: [3, 4, 5] as const,
  showTicks: secondsToTicks(0.55),
  gapTicks: secondsToTicks(0.2),
  leadTicks: secondsToTicks(0.6),
  maxMistakes: 3,
  limitSeconds: 90,
} as const;

export interface MemoryState {
  /** The full sequence for the last round; earlier rounds use its prefix. */
  readonly sequence: readonly number[];
  round: number;
  /** 'show' plays the sequence; 'input' waits for the player. */
  phase: 'show' | 'input';
  showTick: number;
  entered: number;
  mistakes: number;
  readonly cursor: GridCursor;
  ticks: number;
  readonly limit: number;
  solved: boolean;
  failed: boolean;
  /** Node lit right now (shown or just picked), -1 for none. */
  lit: number;
  litTicks: number;
}

export function createMemory(seed: number, timeScale = 1): MemoryState {
  const rng = new Rng(seed);
  const length = MEMORY.rounds[MEMORY.rounds.length - 1] as number;
  const sequence: number[] = [];
  for (let i = 0; i < length; i++) {
    // No node twice in a row, so every step is visible as a change.
    let n = rng.int(0, 8);
    while (n === sequence[i - 1]) n = rng.int(0, 8);
    sequence.push(n);
  }
  return {
    sequence,
    round: 0,
    phase: 'show',
    showTick: 0,
    entered: 0,
    mistakes: 0,
    cursor: new GridCursor(1, 1, MEMORY.size, MEMORY.size),
    ticks: 0,
    limit: secondsToTicks(MEMORY.limitSeconds * timeScale),
    solved: false,
    failed: false,
    lit: -1,
    litTicks: 0,
  };
}

export function roundLength(state: MemoryState): number {
  return MEMORY.rounds[state.round] as number;
}

/** The node shown at a point in the show phase, or -1 between steps. */
export function shownAt(state: MemoryState, tick: number): number {
  const t = tick - MEMORY.leadTicks;
  if (t < 0) return -1;
  const period = MEMORY.showTicks + MEMORY.gapTicks;
  const step = Math.floor(t / period);
  if (step >= roundLength(state)) return -1;
  return t % period < MEMORY.showTicks ? (state.sequence[step] as number) : -1;
}

export type MemoryEvent = 'show' | 'pick' | 'wrong' | 'round' | 'solved' | 'failed' | 'timeout' | 'move';

export interface MemoryInput {
  readonly dx: number;
  readonly dy: number;
  readonly pick: boolean;
  /** A click on a node, by index. */
  readonly clickNode?: number;
}

export function stepMemory(state: MemoryState, input: MemoryInput): MemoryEvent[] {
  if (state.solved || state.failed || state.ticks >= state.limit) return [];
  const events: MemoryEvent[] = [];
  state.ticks++;
  if (state.litTicks > 0 && --state.litTicks === 0 && state.phase === 'input') state.lit = -1;

  if (state.phase === 'show') {
    const before = state.lit;
    state.lit = shownAt(state, state.showTick);
    if (state.lit >= 0 && state.lit !== before) events.push('show');
    state.showTick++;
    const total = MEMORY.leadTicks + roundLength(state) * (MEMORY.showTicks + MEMORY.gapTicks);
    if (state.showTick >= total) {
      state.phase = 'input';
      state.entered = 0;
      state.lit = -1;
    }
  } else {
    if (state.cursor.step(input)) events.push('move');
    let pick = -1;
    if (input.clickNode !== undefined) {
      pick = input.clickNode;
      state.cursor.moveTo(pick % MEMORY.size, Math.floor(pick / MEMORY.size));
    } else if (input.pick) pick = state.cursor.y * MEMORY.size + state.cursor.x;
    if (pick >= 0) {
      state.lit = pick;
      state.litTicks = secondsToTicks(0.2);
      if (pick === state.sequence[state.entered]) {
        state.entered++;
        events.push('pick');
        if (state.entered >= roundLength(state)) {
          if (state.round + 1 >= MEMORY.rounds.length) {
            state.solved = true;
            events.push('solved');
            return events;
          }
          state.round++;
          state.phase = 'show';
          state.showTick = 0;
          events.push('round');
        }
      } else {
        state.mistakes++;
        events.push('wrong');
        if (state.mistakes >= MEMORY.maxMistakes) {
          state.failed = true;
          events.push('failed');
          return events;
        }
        // Replay the same round.
        state.phase = 'show';
        state.showTick = 0;
      }
    }
  }
  if (state.ticks >= state.limit) events.push('timeout');
  return events;
}
