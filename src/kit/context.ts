// What the app hands every mission mode: the renderer, a DOM layer, the shared
// HUD, sound, text and the campaign facts the mode may read. Modes never see
// the save or the app; they only report a MissionOutcome.
import type { CueName } from '../audio/cues';
import type { MusicMood } from '../audio/music';
import type { District } from '../content/district';
import type { Consequences } from '../game/campaign';
import type { Loadout } from '../game/economy';
import type { Settings } from '../game/settings';
import type { MessageKey, Params } from '../i18n';
import type { ActionFrame } from '../input/resolve';
import type { PlayAction } from '../input/actions';
import type { PointerState } from '../input/dom';
import type { RenderHost } from '../render/host';
import type { MissionHud } from '../ui/mission-hud';

export interface PlayFrame {
  readonly actions: ActionFrame<PlayAction>;
  readonly pointer: PointerState;
}

export interface EngineSound {
  /** 0..1 speed and throttle; null stops the engine. */
  setEngine(level: { speed: number; throttle: number } | null): void;
}

export interface ModeContext {
  readonly host: RenderHost;
  /** DOM layer above the world for mode-specific UI (the puzzle board). */
  readonly overlay: HTMLElement;
  readonly hud: MissionHud;
  readonly district: District;
  readonly consequences: Consequences;
  /** Garage effects: van handling, starting armour, charges, scrap, alarm steps. */
  readonly loadout: Loadout;
  /** The run's title (mission or job name), already translated. */
  readonly title: string;
  /** Fraction of the district's lights back on, 0..1. */
  readonly lights: number;
  /** Seed for anything random in the mission. */
  readonly seed: number;
  sound(cue: CueName): void;
  music(mood: MusicMood): void;
  readonly engine: EngineSound;
  t(key: MessageKey, params?: Params): string;
  settings(): Settings;
  /** Seconds, for cosmetic animation only. */
  now(): number;
}

/** Sign helper for digital directions from an action frame. */
export function axis(frame: ActionFrame<PlayAction>, negative: PlayAction, positive: PlayAction): number {
  return frame.value[positive] - frame.value[negative];
}
