// Decode: a short system phrase shifted along the alphabet. The player turns
// a dial to the shift that makes the phrase read, then commits. One letter
// is given from the start; a wrong commit counts as a mistake. Pure.
import { Rng } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const CIPHER_WORDS = ['RELAY', 'GRID', 'SIGNAL', 'CIRCUIT', 'BEACON', 'HARBOR', 'CURRENT', 'VECTOR', 'PYLON', 'LANTERN', 'MERIDIAN', 'SUBSTATION'] as const;

export interface CipherState {
  readonly plain: string;
  readonly cipher: string;
  readonly shift: number;
  /** The dial: the shift the player is trying. */
  guess: number;
  /** Index of the letter shown as a hint. */
  readonly hintIndex: number;
  mistakes: number;
  ticks: number;
  readonly limit: number;
  solved: boolean;
  /** Ticks a held direction has been held, for dial repeat. */
  held: number;
}

export function rotate(text: string, shift: number): string {
  let out = '';
  for (const ch of text) {
    const i = ALPHABET.indexOf(ch);
    out += i < 0 ? ch : ALPHABET[(((i + shift) % 26) + 26) % 26];
  }
  return out;
}

export function createCipher(seed: number, limitSeconds = 60): CipherState {
  const rng = new Rng(seed);
  const words = rng.shuffle([...CIPHER_WORDS]).slice(0, 2);
  const plain = words.join(' ');
  const shift = rng.int(3, 23);
  return {
    plain,
    cipher: rotate(plain, shift),
    shift,
    guess: 0,
    hintIndex: 0,
    mistakes: 0,
    ticks: 0,
    limit: secondsToTicks(limitSeconds),
    solved: false,
    held: 0,
  };
}

/** What the phrase reads as with the current dial. */
export function decoded(state: CipherState): string {
  return rotate(state.cipher, -state.guess);
}

export type CipherEvent = 'turn' | 'wrong' | 'solved' | 'timeout';

const FIRST_REPEAT = secondsToTicks(0.35);
const REPEAT_EVERY = secondsToTicks(0.08);

export function stepCipher(state: CipherState, turn: number, commit: boolean): CipherEvent[] {
  if (state.solved || state.ticks >= state.limit) return [];
  const events: CipherEvent[] = [];
  state.ticks++;
  const dir = Math.sign(turn);
  if (dir === 0) state.held = 0;
  else {
    const fire = state.held === 0 || (state.held >= FIRST_REPEAT && (state.held - FIRST_REPEAT) % REPEAT_EVERY === 0);
    state.held++;
    if (fire) {
      state.guess = (state.guess + dir + 26) % 26;
      events.push('turn');
    }
  }
  if (commit) {
    if (state.guess === state.shift) {
      state.solved = true;
      events.push('solved');
      return events;
    }
    state.mistakes++;
    events.push('wrong');
  }
  if (state.ticks >= state.limit) events.push('timeout');
  return events;
}
