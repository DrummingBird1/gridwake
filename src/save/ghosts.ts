// Best-run ghosts live under their own keys, apart from the main save, so a
// large ghost can never make the save itself fail to write. A broken ghost
// is simply ignored.
import { parseGhost, type Ghost } from '../game/ghost';
import type { KeyValueStorage } from './store';

export const GHOST_PREFIX = 'gridwake.ghost.';

export function loadGhost(storage: KeyValueStorage | null, id: string): Ghost | null {
  if (!storage) return null;
  try {
    const text = storage.getItem(GHOST_PREFIX + id);
    return text === null ? null : parseGhost(JSON.parse(text));
  } catch {
    return null;
  }
}

export function storeGhost(storage: KeyValueStorage | null, id: string, ghost: Ghost): boolean {
  if (!storage) return false;
  try {
    storage.setItem(GHOST_PREFIX + id, JSON.stringify(ghost));
    return true;
  } catch {
    return false;
  }
}
