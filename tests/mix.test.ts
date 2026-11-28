// Mix check: an estimated loudness for every cue (overlapping layer gains,
// weighted by the waveform's RMS, times its bus headroom), kept within bands
// by how often the cue plays. Frequent sounds stay quiet, events stand out.
// This is arithmetic on the cue table, not a listening test.
import { describe, expect, it } from 'vitest';
import { CUES, type CueName } from '../src/audio/cues';
import { BUS_HEADROOM } from '../src/audio/mixer';

const RMS: Record<string, number> = { sine: 0.707, triangle: 0.577, square: 1, sawtooth: 0.577 };

export function loudness(name: CueName): number {
  const cue = CUES[name];
  let peak = 0;
  for (const a of cue.layers) {
    let sum = 0;
    for (const b of cue.layers) if (b.delay < a.delay + a.duration && a.delay < b.delay + b.duration) sum += b.gain * (RMS[b.wave] ?? 0.7);
    peak = Math.max(peak, sum);
  }
  return peak * BUS_HEADROOM[cue.bus];
}

const FREQUENT: readonly CueName[] = ['fire', 'rotate', 'navigate', 'cell', 'combo', 'skid', 'toggle', 'swap', 'pulse', 'hit', 'bolt', 'plate'];
const BIG: readonly CueName[] = ['success', 'fail', 'cleared', 'boom', 'crash'];

describe('mix', () => {
  it('frequent sounds stay quiet', () => {
    for (const name of FREQUENT) expect(loudness(name), name).toBeLessThanOrEqual(0.16);
  });

  it('big events stand out, without clipping', () => {
    for (const name of BIG) expect(loudness(name), name).toBeGreaterThanOrEqual(0.2);
    for (const name of Object.keys(CUES) as CueName[]) expect(loudness(name), name).toBeLessThanOrEqual(0.33);
  });

  it('warnings are louder than shots', () => {
    for (const name of ['alarm', 'wave', 'coreHit'] as const) expect(loudness(name), name).toBeGreaterThan(loudness('fire') * 3);
  });

  it('nothing is inaudible', () => {
    for (const name of Object.keys(CUES) as CueName[]) expect(loudness(name), name).toBeGreaterThanOrEqual(0.025);
  });
});
