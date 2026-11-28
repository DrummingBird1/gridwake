import { describe, expect, it } from 'vitest';
import { migrate, type MigrationTable } from '../src/save/migrations';
import { defaultSave, normalizeSave, SAVE_FORMAT, SAVE_VERSION, type SaveData } from '../src/save/schema';
import {
  BACKUP_PREFIX,
  parseSaveText,
  SAVE_KEY,
  SaveStore,
  serializeSave,
  type KeyValueStorage,
} from '../src/save/store';
import fixtureV1 from './fixtures/save-v1.json?raw';

class MemoryStorage implements KeyValueStorage {
  readonly map = new Map<string, string>();
  failWrites = false;
  failReads = false;
  writes = 0;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error('read blocked');
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota');
    this.writes++;
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const sample = (): SaveData => ({
  ...defaultSave(),
  settings: { ...defaultSave().settings, language: 'en', muted: true },
  stats: { arenaVisits: 3, arenaClears: 1, arenaBestTicks: 1234, jobs: {} },
});

const envelope = (version: number, data: unknown): string => JSON.stringify({ format: SAVE_FORMAT, version, data });

describe('SaveStore', () => {
  it('starts fresh with defaults when nothing is stored', () => {
    const storage = new MemoryStorage();
    const outcome = new SaveStore(storage).load();
    expect(outcome.status).toBe('fresh');
    expect(outcome.data).toEqual(defaultSave());
    expect(storage.writes).toBe(0);
  });

  it('round-trips a save', () => {
    const storage = new MemoryStorage();
    const store = new SaveStore(storage);
    expect(store.save(sample())).toBe('saved');
    const again = new SaveStore(storage).load();
    expect(again.status).toBe('loaded');
    expect(again.data).toEqual(sample());
  });

  it('backs up a corrupt save before anything else is written', () => {
    const storage = new MemoryStorage();
    storage.map.set(SAVE_KEY, '{not json');
    const store = new SaveStore(storage);
    const outcome = store.load();
    expect(outcome.status).toBe('corrupt');
    expect(outcome.backupKey).toBe(`${BACKUP_PREFIX}1`);
    expect(storage.map.get(`${BACKUP_PREFIX}1`)).toBe('{not json');
    expect(outcome.data).toEqual(defaultSave());
  });

  it('never overwrites an existing backup', () => {
    const storage = new MemoryStorage();
    storage.map.set(`${BACKUP_PREFIX}1`, 'older backup');
    storage.map.set(SAVE_KEY, '[]');
    const outcome = new SaveStore(storage).load();
    expect(outcome.backupKey).toBe(`${BACKUP_PREFIX}2`);
    expect(storage.map.get(`${BACKUP_PREFIX}1`)).toBe('older backup');
    expect(storage.map.get(`${BACKUP_PREFIX}2`)).toBe('[]');
  });

  it('keeps a save from a newer version untouched and blocks writes', () => {
    const storage = new MemoryStorage();
    const newer = envelope(SAVE_VERSION + 1, { future: true });
    storage.map.set(SAVE_KEY, newer);
    const store = new SaveStore(storage);
    const outcome = store.load();
    expect(outcome.status).toBe('newer');
    expect(outcome.fileVersion).toBe(SAVE_VERSION + 1);
    expect(store.writable).toBe(false);
    expect(store.save(sample())).toBe('blocked');
    expect(storage.map.get(SAVE_KEY)).toBe(newer);
    expect(outcome.backupKey && storage.map.get(outcome.backupKey)).toBe(newer);
  });

  it('keeps a corrupt save in place when no backup can be written', () => {
    const storage = new MemoryStorage();
    storage.map.set(SAVE_KEY, 'garbage');
    storage.failWrites = true;
    const store = new SaveStore(storage);
    expect(store.load().status).toBe('corrupt');
    storage.failWrites = false;
    expect(store.save(sample())).toBe('blocked');
    expect(storage.map.get(SAVE_KEY)).toBe('garbage');
  });

  it('reports a failed write (for example a full quota)', () => {
    const storage = new MemoryStorage();
    storage.failWrites = true;
    expect(new SaveStore(storage).save(sample())).toBe('failed');
  });

  it('works without storage at all', () => {
    const store = new SaveStore(null);
    expect(store.load().status).toBe('unavailable');
    expect(store.save(sample())).toBe('blocked');
  });

  it('treats unreadable storage as unavailable', () => {
    const storage = new MemoryStorage();
    storage.failReads = true;
    expect(new SaveStore(storage).load().status).toBe('unavailable');
  });

  it('migrates an older save, keeping the original as a backup', () => {
    const storage = new MemoryStorage();
    const old = envelope(1, { settings: { lang: 'en' }, stats: { visits: 5 } });
    storage.map.set(SAVE_KEY, old);
    const table: MigrationTable = {
      1: (d) => ({ ...d, settings: { language: (d.settings as { lang: string }).lang } }),
      2: (d) => ({ ...d, stats: { arenaVisits: (d.stats as { visits: number }).visits } }),
    };
    const store = new SaveStore(storage, 3, table);
    const outcome = store.load();
    expect(outcome.status).toBe('migrated');
    expect(outcome.fileVersion).toBe(1);
    expect(outcome.data.settings.language).toBe('en');
    expect(outcome.data.stats.arenaVisits).toBe(5);
    expect(outcome.backupKey && storage.map.get(outcome.backupKey)).toBe(old);
    expect(JSON.parse(storage.map.get(SAVE_KEY) ?? '{}').version).toBe(3);
  });

  it('treats a gap in the migration chain as corrupt', () => {
    const storage = new MemoryStorage();
    storage.map.set(SAVE_KEY, envelope(1, {}));
    const store = new SaveStore(storage, 3, { 1: (d) => d });
    expect(store.load().status).toBe('corrupt');
  });

  it('exports text that imports back identically', () => {
    const store = new SaveStore(new MemoryStorage());
    const text = store.exportText(sample());
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data).toEqual(sample());
  });

  it('imports a valid file and backs up the save it replaces', () => {
    const storage = new MemoryStorage();
    const store = new SaveStore(storage);
    store.save(defaultSave());
    const previous = storage.map.get(SAVE_KEY);
    const outcome = store.importText(serializeSave(sample()));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.data).toEqual(sample());
    expect(outcome.saved).toBe('saved');
    expect(outcome.backupKey && storage.map.get(outcome.backupKey)).toBe(previous);
  });

  it('rejects broken, foreign and newer files on import without touching the save', () => {
    const storage = new MemoryStorage();
    const store = new SaveStore(storage);
    store.save(sample());
    const before = storage.map.get(SAVE_KEY);
    expect(store.importText('nope')).toEqual({ ok: false, reason: 'json' });
    expect(store.importText(JSON.stringify({ format: 'other', version: 1, data: {} }))).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(store.importText(envelope(0, {}))).toEqual({ ok: false, reason: 'version' });
    expect(store.importText(envelope(SAVE_VERSION + 5, {}))).toEqual({ ok: false, reason: 'newer' });
    expect(storage.map.get(SAVE_KEY)).toBe(before);
  });

  it('re-enables writes after importing over a newer save, which stays in a backup', () => {
    const storage = new MemoryStorage();
    const newer = envelope(SAVE_VERSION + 1, {});
    storage.map.set(SAVE_KEY, newer);
    const store = new SaveStore(storage);
    store.load();
    const outcome = store.importText(serializeSave(sample()));
    expect(outcome.ok && outcome.saved).toBe('saved');
    expect(store.writable).toBe(true);
    expect([...storage.map.values()]).toContain(newer);
  });
});

describe('save fixtures', () => {
  it('loads the version 1 fixture', () => {
    const parsed = parseSaveText(fixtureV1);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.fileVersion).toBe(1);
    expect(parsed.data.settings.language).toBe('he');
    expect(parsed.data.stats.arenaClears).toBe(2);
  });
});

describe('normalizeSave', () => {
  it('fills missing and invalid fields with defaults', () => {
    const data = normalizeSave({ settings: { language: 'xx', volumes: { music: 7, sfx: 'loud' } }, stats: { arenaVisits: -4 } });
    expect(data?.settings.language).toBe(defaultSave().settings.language);
    expect(data?.settings.volumes.music).toBe(1);
    expect(data?.settings.volumes.sfx).toBe(defaultSave().settings.volumes.sfx);
    expect(data?.stats.arenaVisits).toBe(0);
  });

  it('rejects non-objects', () => {
    expect(normalizeSave(null)).toBeNull();
    expect(normalizeSave([1, 2])).toBeNull();
    expect(normalizeSave('save')).toBeNull();
  });
});

describe('migrate', () => {
  it('runs each step in order on a copy', () => {
    const input = { n: 1 };
    const outcome = migrate(input, 1, 3, { 1: (d) => ({ n: (d.n as number) * 10 }), 2: (d) => ({ n: (d.n as number) + 1 }) });
    expect(outcome).toEqual({ ok: true, data: { n: 11 }, steps: 2 });
    expect(input).toEqual({ n: 1 });
  });

  it('reports a throwing step', () => {
    const outcome = migrate({}, 1, 2, {
      1: () => {
        throw new Error('bad');
      },
    });
    expect(outcome).toEqual({ ok: false, reason: 'step-failed', at: 1 });
  });

  it('refuses to go backwards', () => {
    expect(migrate({}, 4, 2, {})).toEqual({ ok: false, reason: 'newer', at: 4 });
  });
});
