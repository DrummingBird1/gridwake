// Ghost of a best run: the car's position and heading sampled every few
// ticks, replayed by interpolation. Small enough to keep in storage.

export const GHOST_EVERY = 3;
export const GHOST_FORMAT = 1;

export interface Ghost {
  readonly format: number;
  /** Total ticks of the recorded run. */
  readonly ticks: number;
  /** Flattened samples: x, y, heading per sample, rounded. */
  readonly samples: readonly number[];
}

export class GhostRecorder {
  private readonly samples: number[] = [];
  private tick = 0;

  /** Call once per tick, after the car moved. */
  record(x: number, y: number, heading: number): void {
    if (this.tick % GHOST_EVERY === 0) {
      this.samples.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(heading * 100) / 100);
    }
    this.tick++;
  }

  finish(): Ghost {
    return { format: GHOST_FORMAT, ticks: this.tick, samples: [...this.samples] };
  }
}

export interface GhostPose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** Pose at a (possibly fractional) tick, or null past the end. */
export function ghostPose(ghost: Ghost, tick: number): GhostPose | null {
  const count = ghost.samples.length / 3;
  if (count === 0 || tick < 0 || tick > ghost.ticks) return null;
  const f = tick / GHOST_EVERY;
  const i = Math.min(count - 1, Math.floor(f));
  const j = Math.min(count - 1, i + 1);
  const t = Math.min(1, f - i);
  const at = (k: number, o: number): number => ghost.samples[k * 3 + o] ?? 0;
  let dh = at(j, 2) - at(i, 2);
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  return {
    x: at(i, 0) + (at(j, 0) - at(i, 0)) * t,
    y: at(i, 1) + (at(j, 1) - at(i, 1)) * t,
    heading: at(i, 2) + dh * t,
  };
}

/** Accept only well-formed ghosts from storage. */
export function parseGhost(value: unknown): Ghost | null {
  if (typeof value !== 'object' || value === null) return null;
  const g = value as Record<string, unknown>;
  if (g.format !== GHOST_FORMAT || typeof g.ticks !== 'number' || !Array.isArray(g.samples)) return null;
  if (g.samples.length % 3 !== 0 || !g.samples.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return { format: GHOST_FORMAT, ticks: g.ticks, samples: g.samples as number[] };
}
