import { describe, expect, it } from 'vitest';
import { CUES } from '../src/audio/cues';
import { BUS_CHANNELS, busGain, DuckTracker, masterGain, sliderToGain, VoiceLimiter } from '../src/audio/mixer';
import { defaultSettings } from '../src/game/settings';

describe('mixer gains', () => {
  it('maps sliders to a perceptual curve', () => {
    expect(sliderToGain(0)).toBe(0);
    expect(sliderToGain(0.5)).toBe(0.25);
    expect(sliderToGain(1)).toBe(1);
    expect(sliderToGain(3)).toBe(1);
  });

  it('mute silences the master only, keeping bus levels for unmute', () => {
    const settings = { ...defaultSettings(), muted: true };
    expect(masterGain(settings)).toBe(0);
    for (const bus of BUS_CHANNELS) expect(busGain(settings, bus)).toBeGreaterThan(0);
  });

  it('every bus follows its own slider, including voice', () => {
    const base = defaultSettings();
    for (const bus of BUS_CHANNELS) {
      const louder = { ...base, volumes: { ...base.volumes, [bus]: 1 } };
      const quieter = { ...base, volumes: { ...base.volumes, [bus]: 0.2 } };
      expect(busGain(louder, bus)).toBeGreaterThan(busGain(quieter, bus));
    }
  });
});

describe('DuckTracker', () => {
  it('lets the deepest overlapping duck win, then falls back', () => {
    const ducks = new DuckTracker();
    expect(ducks.multiplier).toBe(1);
    ducks.hold('pulse', 0.5);
    ducks.hold('dialog', 0.2);
    expect(ducks.multiplier).toBe(0.2);
    ducks.release('dialog');
    expect(ducks.multiplier).toBe(0.5);
    ducks.release('pulse');
    expect(ducks.multiplier).toBe(1);
    expect(ducks.active).toBe(false);
  });

  it('re-holding the same id updates rather than stacks', () => {
    const ducks = new DuckTracker();
    ducks.hold('pulse', 0.3);
    ducks.hold('pulse', 0.6);
    expect(ducks.multiplier).toBe(0.6);
    ducks.release('pulse');
    expect(ducks.multiplier).toBe(1);
  });
});

describe('VoiceLimiter', () => {
  it('evicts the oldest voice past the limit', () => {
    const evicted: number[] = [];
    const voices = new VoiceLimiter<number>(3, (v) => evicted.push(v));
    for (let i = 1; i <= 5; i++) voices.add(i);
    expect(evicted).toEqual([1, 2]);
    expect(voices.size).toBe(3);
    voices.remove(4);
    voices.clear();
    expect(evicted).toEqual([1, 2, 3, 5]);
  });
});

describe('cues', () => {
  it('are well-formed', () => {
    for (const [name, cue] of Object.entries(CUES)) {
      expect(cue.layers.length, name).toBeGreaterThan(0);
      for (const layer of cue.layers) {
        expect(layer.duration, name).toBeGreaterThan(0);
        expect(layer.from, name).toBeGreaterThan(0);
        expect(layer.to, name).toBeGreaterThan(0);
        expect(layer.gain, name).toBeGreaterThan(0);
        expect(layer.gain, name).toBeLessThanOrEqual(0.5);
      }
    }
  });
});
