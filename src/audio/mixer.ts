// Mixing rules, separate from Web Audio so they can be tested: channel gains
// from settings, overlapping ducks, and a cap on simultaneous voices.
import type { Settings, VolumeChannel } from '../game/settings';

export type BusChannel = Exclude<VolumeChannel, 'master'>;
export const BUS_CHANNELS: readonly BusChannel[] = ['music', 'sfx', 'ui', 'voice'];

/** Fixed headroom per bus so full sliders still leave room for the mix. */
export const BUS_HEADROOM: Readonly<Record<BusChannel, number>> = { music: 0.45, sfx: 0.9, ui: 0.6, voice: 1 };

/** Sliders are linear for the player; loudness is closer to the square. */
export function sliderToGain(value: number): number {
  const v = Math.min(1, Math.max(0, value));
  return v * v;
}

export function masterGain(settings: Settings): number {
  return settings.muted ? 0 : sliderToGain(settings.volumes.master);
}

export function busGain(settings: Settings, bus: BusChannel): number {
  return sliderToGain(settings.volumes[bus]) * BUS_HEADROOM[bus];
}

/**
 * Ducks held by id. Overlapping ducks do not fight: the deepest one wins
 * until it is released, then the next deepest applies.
 */
export class DuckTracker {
  private readonly holds = new Map<string, number>();

  /** depth is the gain multiplier while held, in [0, 1] (0.3 = down to 30%). */
  hold(id: string, depth: number): void {
    this.holds.set(id, Math.min(1, Math.max(0, depth)));
  }

  release(id: string): void {
    this.holds.delete(id);
  }

  clear(): void {
    this.holds.clear();
  }

  get multiplier(): number {
    let m = 1;
    for (const depth of this.holds.values()) m = Math.min(m, depth);
    return m;
  }

  get active(): boolean {
    return this.holds.size > 0;
  }
}

/** Keeps at most `limit` voices; adding one more evicts the oldest. */
export class VoiceLimiter<T> {
  private readonly voices: T[] = [];

  constructor(
    readonly limit: number,
    private readonly evict: (voice: T) => void,
  ) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  }

  add(voice: T): void {
    while (this.voices.length >= this.limit) {
      const oldest = this.voices.shift();
      if (oldest !== undefined) this.evict(oldest);
    }
    this.voices.push(voice);
  }

  remove(voice: T): void {
    const index = this.voices.indexOf(voice);
    if (index >= 0) this.voices.splice(index, 1);
  }

  get size(): number {
    return this.voices.length;
  }

  clear(): void {
    for (const voice of this.voices.splice(0)) this.evict(voice);
  }
}
