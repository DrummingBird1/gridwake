// What a mission reports when it ends. The campaign side applies it.
import type { Ghost } from './ghost';

export type FailReason = 'timeout' | 'wrecked' | 'down' | 'overrun' | 'cargo' | 'escaped' | 'traced';

export type MissionOutcome =
  | {
      readonly success: true;
      readonly ticks: number;
      /** Driving jobs: points scored. */
      readonly score?: number;
      /** Gate runs: the run, for a ghost if it is a new best. */
      readonly ghost?: Ghost;
    }
  | { readonly success: false; readonly reason: FailReason; readonly ticks: number };
