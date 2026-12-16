// Traffic lights at the four-way crossings. Each crossing alternates between
// north-south and east-west green, with a short amber and an all-red gap, on
// its own seeded offset so the city does not switch in step. Traffic stops
// at red; the fleeing van and pursuers ignore the lights, and so does the
// player (no fines). Pure, in ticks.
import { hashSeed } from '../../../core/rng';
import { secondsToTicks } from '../../../core/ticks';
import type { RoadGraph, RoadNode } from '../../../content/roads';

export const LIGHTS = {
  green: secondsToTicks(7),
  amber: secondsToTicks(1.5),
  allRed: secondsToTicks(1),
  /** Distance before the crossing centre where a driver waits at red. */
  stopLine: 9,
  /** A driver closer than this to the stop line on amber goes through. */
  amberCommit: 4,
} as const;

export type Axis = 'ns' | 'ew';
export type Signal = 'green' | 'amber' | 'red';

export const LIGHT_PERIOD = 2 * (LIGHTS.green + LIGHTS.amber + LIGHTS.allRed);

/** Crossings with four roads get lights; edges and corners do not. */
export function hasLights(node: RoadNode): boolean {
  return node.links.length === 4;
}

export function lightOffset(node: RoadNode): number {
  return hashSeed(`light:${node.i}:${node.j}`) % LIGHT_PERIOD;
}

/** The signal a driver travelling along `axis` sees at `node` at `tick`. Green where there is no light. */
export function signalAt(node: RoadNode, axis: Axis, tick: number): Signal {
  if (!hasLights(node)) return 'green';
  const t = (((tick + lightOffset(node)) % LIGHT_PERIOD) + LIGHT_PERIOD) % LIGHT_PERIOD;
  const half = LIGHTS.green + LIGHTS.amber + LIGHTS.allRed;
  const mine = axis === 'ns' ? t : (t + half) % LIGHT_PERIOD;
  if (mine < LIGHTS.green) return 'green';
  if (mine < LIGHTS.green + LIGHTS.amber) return 'amber';
  return 'red';
}

export function axisOf(from: RoadNode, to: RoadNode): Axis {
  return from.x === to.x ? 'ns' : 'ew';
}

/** What a driver needs to obey lights: the graph and the current tick. */
export interface Signals {
  readonly graph: RoadGraph;
  readonly tick: number;
}
