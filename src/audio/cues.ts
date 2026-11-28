// Sound cues synthesized in code. No recorded audio ships with the game.
import type { BusChannel } from './mixer';

export interface ToneLayer {
  readonly wave: OscillatorType;
  readonly from: number;
  readonly to: number;
  readonly gain: number;
  /** Seconds from cue start. */
  readonly delay: number;
  readonly duration: number;
}

export interface Cue {
  readonly bus: BusChannel;
  readonly layers: readonly ToneLayer[];
  /** Duck the music while this cue plays: [depth, hold seconds]. */
  readonly duck?: readonly [number, number];
}

const tone = (wave: OscillatorType, from: number, to: number, gain: number, duration: number, delay = 0): ToneLayer => ({
  wave,
  from,
  to,
  gain,
  delay,
  duration,
});

export const CUES = {
  navigate: { bus: 'ui', layers: [tone('triangle', 660, 700, 0.18, 0.05)] },
  confirm: { bus: 'ui', layers: [tone('triangle', 520, 780, 0.22, 0.08), tone('sine', 1040, 1040, 0.08, 0.1, 0.03)] },
  back: { bus: 'ui', layers: [tone('triangle', 600, 380, 0.2, 0.09)] },
  toggle: { bus: 'ui', layers: [tone('square', 880, 880, 0.06, 0.04)] },
  pulse: {
    bus: 'sfx',
    // M7 mix: quieter, since the recall puzzle plays it for every node it shows.
    layers: [tone('sine', 180, 520, 0.19, 0.28), tone('triangle', 900, 300, 0.07, 0.22, 0.02)],
    duck: [0.35, 0.4],
  },
  dash: { bus: 'sfx', layers: [tone('sawtooth', 240, 90, 0.12, 0.18)] },
  beacon: {
    bus: 'sfx',
    layers: [tone('sine', 523.25, 523.25, 0.2, 0.35), tone('sine', 783.99, 783.99, 0.16, 0.45, 0.08)],
    duck: [0.5, 0.5],
  },
  cleared: {
    bus: 'sfx',
    layers: [
      tone('triangle', 392, 392, 0.2, 0.25),
      tone('triangle', 523.25, 523.25, 0.2, 0.25, 0.14),
      tone('triangle', 659.25, 659.25, 0.22, 0.5, 0.28),
    ],
    duck: [0.2, 1],
  },
  checkpoint: { bus: 'sfx', layers: [tone('sine', 880, 880, 0.18, 0.12), tone('sine', 1320, 1320, 0.14, 0.18, 0.08)] },
  crash: { bus: 'sfx', layers: [tone('sawtooth', 160, 45, 0.3, 0.35), tone('square', 90, 60, 0.12, 0.2)], duck: [0.5, 0.3] },
  nitro: { bus: 'sfx', layers: [tone('sawtooth', 200, 900, 0.12, 0.4)] },
  hurt: { bus: 'sfx', layers: [tone('square', 220, 110, 0.16, 0.18)], duck: [0.6, 0.25] },
  fire: { bus: 'sfx', layers: [tone('triangle', 1400, 500, 0.07, 0.07)] },
  hit: { bus: 'sfx', layers: [tone('square', 660, 520, 0.06, 0.05)] },
  reset: { bus: 'sfx', layers: [tone('sine', 700, 140, 0.2, 0.45)] },
  rotate: { bus: 'ui', layers: [tone('triangle', 500, 620, 0.12, 0.05)] },
  place: { bus: 'sfx', layers: [tone('square', 330, 440, 0.1, 0.08), tone('sine', 880, 880, 0.08, 0.1, 0.05)] },
  remove: { bus: 'sfx', layers: [tone('square', 440, 300, 0.1, 0.08)] },
  denied: { bus: 'ui', layers: [tone('square', 180, 160, 0.1, 0.12)] },
  // M7 mix: a wave arriving is an event, so it is louder than a shot.
  wave: { bus: 'sfx', layers: [tone('sawtooth', 300, 300, 0.23, 0.25), tone('sawtooth', 240, 240, 0.23, 0.3, 0.25)], duck: [0.5, 0.6] },
  coreHit: { bus: 'sfx', layers: [tone('sine', 120, 70, 0.25, 0.25)] },
  success: {
    bus: 'sfx',
    layers: [
      tone('triangle', 523.25, 523.25, 0.2, 0.3),
      tone('triangle', 659.25, 659.25, 0.2, 0.3, 0.15),
      tone('triangle', 783.99, 783.99, 0.22, 0.6, 0.3),
    ],
    duck: [0.15, 1.2],
  },
  fail: { bus: 'sfx', layers: [tone('triangle', 392, 370, 0.2, 0.35), tone('triangle', 311.13, 290, 0.2, 0.6, 0.3)], duck: [0.2, 1.1] },
  nearMiss: { bus: 'sfx', layers: [tone('sine', 1250, 1250, 0.12, 0.09), tone('sine', 1650, 1650, 0.08, 0.08, 0.05)] },
  combo: { bus: 'ui', layers: [tone('triangle', 740, 980, 0.08, 0.07)] },
  cell: { bus: 'sfx', layers: [tone('sine', 980, 1180, 0.1, 0.08)] },
  chain: {
    bus: 'sfx',
    layers: [tone('sine', 880, 880, 0.09, 0.1), tone('sine', 1108.73, 1108.73, 0.09, 0.1, 0.07), tone('sine', 1318.51, 1318.51, 0.1, 0.2, 0.14)],
    duck: [0.6, 0.4],
  },
  power: { bus: 'sfx', layers: [tone('triangle', 400, 1200, 0.14, 0.3)], duck: [0.6, 0.4] },
  shield: { bus: 'sfx', layers: [tone('square', 300, 600, 0.12, 0.2)] },
  skid: { bus: 'sfx', layers: [tone('sawtooth', 420, 260, 0.06, 0.4)] },
  jump: { bus: 'sfx', layers: [tone('triangle', 220, 520, 0.12, 0.25)] },
  land: { bus: 'sfx', layers: [tone('sine', 110, 60, 0.22, 0.18)] },
  scatter: { bus: 'sfx', layers: [tone('square', 900, 300, 0.09, 0.09), tone('triangle', 1600, 500, 0.06, 0.07)] },
  plate: { bus: 'sfx', layers: [tone('square', 1800, 1700, 0.05, 0.04)] },
  reload: { bus: 'sfx', layers: [tone('square', 260, 240, 0.07, 0.05), tone('square', 320, 300, 0.07, 0.05, 0.12)] },
  reloaded: { bus: 'sfx', layers: [tone('triangle', 520, 700, 0.08, 0.06)] },
  swap: { bus: 'ui', layers: [tone('triangle', 420, 560, 0.08, 0.06)] },
  throw: { bus: 'sfx', layers: [tone('sine', 300, 520, 0.08, 0.15)] },
  boom: {
    bus: 'sfx',
    layers: [tone('sawtooth', 140, 35, 0.29, 0.6), tone('square', 70, 40, 0.16, 0.5, 0.02)],
    duck: [0.35, 0.6],
  },
  bolt: { bus: 'sfx', layers: [tone('sine', 700, 420, 0.07, 0.12)] },
  bruteCharge: { bus: 'sfx', layers: [tone('sawtooth', 80, 160, 0.18, 0.5)], duck: [0.6, 0.5] },
  // M7 mix: an alarm has to cut through combat and music.
  alarm: { bus: 'sfx', layers: [tone('square', 660, 660, 0.16, 0.18), tone('square', 520, 520, 0.16, 0.18, 0.22)], duck: [0.5, 0.6] },
} as const satisfies Readonly<Record<string, Cue>>;

export type CueName = keyof typeof CUES;
