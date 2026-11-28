// Player settings shared by save, audio, i18n and UI. Pure data.
import type { QualitySetting } from './quality';

export const LANGUAGES = ['he', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

export const VOLUME_CHANNELS = ['master', 'music', 'sfx', 'ui', 'voice'] as const;
export type VolumeChannel = (typeof VOLUME_CHANNELS)[number];

export type Volumes = Readonly<Record<VolumeChannel, number>>;

export interface Settings {
  readonly language: Language;
  readonly volumes: Volumes;
  readonly muted: boolean;
  /** Fewer flashes, no camera shake, gentler transitions. */
  readonly reducedMotion: boolean;
  /** Assist mode: more time, less damage, more scrap, a longer alarm (added in version 5). */
  readonly assist: boolean;
  /** Menu and HUD text size (added in version 5). */
  readonly textScale: TextScale;
  /** Opaque panels, brighter secondary text, stronger outlines (added in version 5). */
  readonly highContrast: boolean;
  /** Image quality: auto picks low on touch-first or small screens (added in version 6). */
  readonly quality: QualitySetting;
}

export const TEXT_SCALES = [1, 1.15, 1.3] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

export function isTextScale(value: unknown): value is TextScale {
  return typeof value === 'number' && (TEXT_SCALES as readonly number[]).includes(value);
}

export function nextTextScale(value: TextScale): TextScale {
  return TEXT_SCALES[(TEXT_SCALES.indexOf(value) + 1) % TEXT_SCALES.length] as TextScale;
}

export const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.6, sfx: 0.8, ui: 0.7, voice: 0.9 };

export function defaultSettings(): Settings {
  return { language: 'he', volumes: { ...DEFAULT_VOLUMES }, muted: false, reducedMotion: false, assist: false, textScale: 1, highContrast: false, quality: 'auto' };
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/** Round to a 5% grid so repeated nudges never drift. */
export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(1, Math.max(0, value)) * 20) / 20;
}

export function withVolume(settings: Settings, channel: VolumeChannel, value: number): Settings {
  return { ...settings, volumes: { ...settings.volumes, [channel]: clampVolume(value) } };
}
