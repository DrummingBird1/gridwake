// Step-by-step save migrations. Each entry upgrades data from version N to
// N + 1 and must stay forever, so any older save can still be loaded.

export type MigrationData = Record<string, unknown>;
export type Migration = (data: MigrationData) => MigrationData;
/** Keyed by the version the step upgrades from. */
export type MigrationTable = Readonly<Record<number, Migration>>;

export const MIGRATIONS: MigrationTable = {
  /** v1 -> v2 (M1): campaign progress arrives, starting empty. */
  1: (data) => ({ ...data, campaign: { completed: [], choices: {} } }),
  /** v2 -> v3 (M2): courier job records arrive, starting empty. */
  2: (data) => {
    const stats = typeof data.stats === 'object' && data.stats !== null ? (data.stats as Record<string, unknown>) : {};
    return { ...data, stats: { ...stats, jobs: {} } };
  },
  /** v3 -> v4 (M6): the garage and the tutorial arrive, empty. Players who already
   * finished missions keep their place; the cards are only shown for new mode kinds. */
  3: (data) => ({ ...data, garage: { credits: 0, upgrades: {}, vans: ['courier'], van: 'courier' }, tutorial: [] }),
  /** v4 -> v5 (M7): accessibility settings arrive, all off and at normal size. */
  4: (data) => {
    const settings = typeof data.settings === 'object' && data.settings !== null ? (data.settings as Record<string, unknown>) : {};
    return { ...data, settings: { ...settings, assist: false, textScale: 1, highContrast: false } };
  },
  /** v5 -> v6 (M8): the quality setting arrives, on auto. */
  5: (data) => {
    const settings = typeof data.settings === 'object' && data.settings !== null ? (data.settings as Record<string, unknown>) : {};
    return { ...data, settings: { ...settings, quality: 'auto' } };
  },
  /** v6 -> v7 (M9): the van gets a paint, the depot's own. */
  6: (data) => {
    const garage = typeof data.garage === 'object' && data.garage !== null ? (data.garage as Record<string, unknown>) : {};
    return { ...data, garage: { ...garage, paint: 'depot' } };
  },
};

export type MigrationOutcome =
  | { readonly ok: true; readonly data: MigrationData; readonly steps: number }
  | { readonly ok: false; readonly reason: 'newer' | 'missing-step' | 'step-failed'; readonly at: number };

export function migrate(data: MigrationData, from: number, to: number, table: MigrationTable): MigrationOutcome {
  if (from > to) return { ok: false, reason: 'newer', at: from };
  let current = data;
  let steps = 0;
  for (let version = from; version < to; version++) {
    const step = table[version];
    if (!step) return { ok: false, reason: 'missing-step', at: version };
    try {
      current = step(structuredClone(current));
    } catch {
      return { ok: false, reason: 'step-failed', at: version };
    }
    steps++;
  }
  return { ok: true, data: current, steps };
}
