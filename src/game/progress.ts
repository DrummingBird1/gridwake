// Campaign-side rules for applying mode results to the save. Modes never
// touch the save themselves; the app calls these, then saves.
import type { SaveData } from '../save/schema';

export function recordArenaVisit(save: SaveData): SaveData {
  return { ...save, stats: { ...save.stats, arenaVisits: save.stats.arenaVisits + 1 } };
}

export interface ArenaClearOutcome {
  readonly save: SaveData;
  readonly record: boolean;
}

export function applyArenaClear(save: SaveData, ticks: number): ArenaClearOutcome {
  const best = save.stats.arenaBestTicks;
  const record = ticks > 0 && (best === 0 || ticks < best);
  return {
    record,
    save: {
      ...save,
      stats: {
        ...save.stats,
        arenaClears: save.stats.arenaClears + 1,
        arenaBestTicks: record ? ticks : best,
      },
    },
  };
}
