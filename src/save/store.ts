// localStorage persistence with versioning, migrations, export and import.
// A save that is corrupt or from a newer version is copied to a backup key
// before anything else happens; a newer save also blocks writes for the
// session, so this build never overwrites it.
import { migrate, MIGRATIONS, type MigrationTable } from './migrations';
import { defaultSave, isRecord, normalizeSave, SAVE_FORMAT, SAVE_VERSION, type SaveData, type SaveEnvelope } from './schema';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SAVE_KEY = 'gridwake.save';
export const BACKUP_PREFIX = 'gridwake.save.backup.';
const MAX_BACKUP_SLOTS = 1000;

export type LoadStatus = 'fresh' | 'loaded' | 'migrated' | 'corrupt' | 'newer' | 'unavailable';

export interface LoadOutcome {
  readonly status: LoadStatus;
  readonly data: SaveData;
  readonly backupKey?: string;
  readonly fileVersion?: number;
}

export type SaveResult = 'saved' | 'blocked' | 'failed';

export type ParseOutcome =
  | { readonly kind: 'ok'; readonly data: SaveData; readonly fileVersion: number }
  | { readonly kind: 'newer'; readonly fileVersion: number }
  | { readonly kind: 'corrupt'; readonly reason: 'json' | 'format' | 'version' | 'migration' };

export type ImportOutcome =
  | { readonly ok: true; readonly data: SaveData; readonly backupKey?: string; readonly saved: SaveResult }
  | { readonly ok: false; readonly reason: 'json' | 'format' | 'version' | 'migration' | 'newer' };

export function parseSaveText(text: string, version = SAVE_VERSION, table: MigrationTable = MIGRATIONS): ParseOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'corrupt', reason: 'json' };
  }
  if (!isRecord(parsed) || parsed.format !== SAVE_FORMAT || !isRecord(parsed.data)) {
    return { kind: 'corrupt', reason: 'format' };
  }
  const fileVersion = parsed.version;
  if (typeof fileVersion !== 'number' || !Number.isInteger(fileVersion) || fileVersion < 1) {
    return { kind: 'corrupt', reason: 'version' };
  }
  if (fileVersion > version) return { kind: 'newer', fileVersion };
  const migrated = migrate(parsed.data, fileVersion, version, table);
  if (!migrated.ok) return { kind: 'corrupt', reason: 'migration' };
  const data = normalizeSave(migrated.data);
  if (!data) return { kind: 'corrupt', reason: 'format' };
  return { kind: 'ok', data, fileVersion };
}

export function serializeSave(data: SaveData, version = SAVE_VERSION): string {
  const envelope: SaveEnvelope = { format: SAVE_FORMAT, version, data };
  return JSON.stringify(envelope, null, 2);
}

export class SaveStore {
  private writesBlocked = false;

  constructor(
    private readonly storage: KeyValueStorage | null,
    private readonly version = SAVE_VERSION,
    private readonly migrations: MigrationTable = MIGRATIONS,
  ) {}

  get writable(): boolean {
    return this.storage !== null && !this.writesBlocked;
  }

  load(): LoadOutcome {
    const fallback = defaultSave();
    if (!this.storage) return { status: 'unavailable', data: fallback };
    let text: string | null;
    try {
      text = this.storage.getItem(SAVE_KEY);
    } catch {
      return { status: 'unavailable', data: fallback };
    }
    if (text === null) return { status: 'fresh', data: fallback };

    const parsed = parseSaveText(text, this.version, this.migrations);
    if (parsed.kind === 'newer') {
      this.writesBlocked = true;
      const backupKey = this.backup(text);
      return { status: 'newer', data: fallback, fileVersion: parsed.fileVersion, ...(backupKey ? { backupKey } : {}) };
    }
    if (parsed.kind === 'corrupt') {
      const backupKey = this.backup(text);
      // Without a backup the original stays the only copy: keep it and do not write over it.
      if (!backupKey) this.writesBlocked = true;
      return { status: 'corrupt', data: fallback, ...(backupKey ? { backupKey } : {}) };
    }
    if (parsed.fileVersion < this.version) {
      const backupKey = this.backup(text);
      if (!backupKey) {
        this.writesBlocked = true;
        return { status: 'migrated', data: parsed.data, fileVersion: parsed.fileVersion };
      }
      this.save(parsed.data);
      return { status: 'migrated', data: parsed.data, fileVersion: parsed.fileVersion, backupKey };
    }
    return { status: 'loaded', data: parsed.data, fileVersion: parsed.fileVersion };
  }

  save(data: SaveData): SaveResult {
    if (!this.storage || this.writesBlocked) return 'blocked';
    try {
      this.storage.setItem(SAVE_KEY, serializeSave(data, this.version));
      return 'saved';
    } catch {
      return 'failed';
    }
  }

  exportText(data: SaveData): string {
    return serializeSave(data, this.version);
  }

  /** Validate a file's text; on success back up the current save, then store the imported one. */
  importText(text: string): ImportOutcome {
    const parsed = parseSaveText(text, this.version, this.migrations);
    if (parsed.kind === 'newer') return { ok: false, reason: 'newer' };
    if (parsed.kind === 'corrupt') return { ok: false, reason: parsed.reason };
    let backupKey: string | undefined;
    if (this.storage) {
      let current: string | null = null;
      try {
        current = this.storage.getItem(SAVE_KEY);
      } catch {
        current = null;
      }
      if (current !== null) {
        backupKey = this.backup(current);
        if (!backupKey) return { ok: true, data: parsed.data, saved: 'blocked' };
      }
    }
    // The previous save (even a newer one) is now in a backup, so writing is safe again.
    this.writesBlocked = false;
    const saved = this.save(parsed.data);
    return { ok: true, data: parsed.data, saved, ...(backupKey ? { backupKey } : {}) };
  }

  /** Copy text to the first free backup slot. Never overwrites an existing backup. */
  private backup(text: string): string | undefined {
    if (!this.storage) return undefined;
    try {
      for (let slot = 1; slot <= MAX_BACKUP_SLOTS; slot++) {
        const key = `${BACKUP_PREFIX}${slot}`;
        if (this.storage.getItem(key) === null) {
          this.storage.setItem(key, text);
          return key;
        }
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
}

/** localStorage when the browser allows it (it can throw in private modes or when disabled). */
export function browserStorage(): KeyValueStorage | null {
  try {
    const storage = globalThis.localStorage;
    const probe = `${SAVE_KEY}.probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}
