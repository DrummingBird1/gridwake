// Quality profile: how sharp the image is and whether glow is drawn. "Auto"
// picks low on touch-first or small devices and high elsewhere. Pure.

export const QUALITIES = ['auto', 'low', 'high'] as const;
export type QualitySetting = (typeof QUALITIES)[number];
export type Quality = 'low' | 'high';

export interface DeviceHints {
  /** The primary pointer is coarse (a finger). */
  readonly coarsePointer: boolean;
  /** Shorter screen side, in CSS pixels. */
  readonly shortSide: number;
  readonly devicePixelRatio: number;
}

export interface QualityProfile {
  readonly pixelRatio: number;
  readonly bloom: boolean;
}

export function isQualitySetting(value: unknown): value is QualitySetting {
  return typeof value === 'string' && (QUALITIES as readonly string[]).includes(value);
}

export function nextQuality(value: QualitySetting): QualitySetting {
  return QUALITIES[(QUALITIES.indexOf(value) + 1) % QUALITIES.length] as QualitySetting;
}

export function resolveQuality(setting: QualitySetting, hints: DeviceHints): Quality {
  if (setting !== 'auto') return setting;
  return hints.coarsePointer || hints.shortSide < 600 ? 'low' : 'high';
}

export function qualityProfile(quality: Quality, devicePixelRatio: number): QualityProfile {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return quality === 'low' ? { pixelRatio: Math.min(dpr, 1), bloom: false } : { pixelRatio: Math.min(dpr, 2), bloom: true };
}
