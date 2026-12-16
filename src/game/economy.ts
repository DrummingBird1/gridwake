// The garage: credits earned from missions and jobs, a small set of upgrades
// with one or two levels each, and three vans. Buying is the only spend; the
// effects are plain numbers the modes read. Pure.

export const UPGRADES = {
  /** Drive: less damage to the van per impact. */
  plating: { costs: [120, 220] },
  /** Drive: the nitro tank drains more slowly. */
  nitro: { costs: [100, 180] },
  /** Field: start with armour. */
  armour: { costs: [110, 200] },
  /** Field: one more surge charge at the start. */
  charges: { costs: [90] },
  /** Grid: more scrap at the start of a shift. */
  scrap: { costs: [100, 190] },
  /** Breach: the alarm takes one more step before the trace. */
  cloak: { costs: [160] },
} as const satisfies Readonly<Record<string, { costs: readonly number[] }>>;

export type UpgradeId = keyof typeof UPGRADES;
export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

/** Vans: the courier is owned from the start. Stats scale the shared car handling. */
export const VANS = {
  courier: { cost: 0, speed: 1, acceleration: 1, grip: 1, toughness: 1 },
  ridgeback: { cost: 260, speed: 0.92, acceleration: 0.9, grip: 1.12, toughness: 1.6 },
  skimmer: { cost: 320, speed: 1.1, acceleration: 1.14, grip: 0.92, toughness: 0.7 },
} as const satisfies Readonly<Record<string, { cost: number; speed: number; acceleration: number; grip: number; toughness: number }>>;

export type VanId = keyof typeof VANS;
export const VAN_IDS = Object.keys(VANS) as VanId[];

/** Van paint jobs: body and stripe colours. Repainting costs a little each time. */
export const PAINTS = {
  depot: { body: 0x2b3350, stripe: 0x35f2ff },
  ember: { body: 0x4a1d12, stripe: 0xffb347 },
  violet: { body: 0x2c1745, stripe: 0xc77dff },
  jade: { body: 0x0f3b31, stripe: 0x4dffb8 },
  ivory: { body: 0x8a8f9c, stripe: 0xffffff },
  midnight: { body: 0x0b0d16, stripe: 0x5b7cff },
} as const satisfies Readonly<Record<string, { body: number; stripe: number }>>;

export type PaintId = keyof typeof PAINTS;
export const PAINT_IDS = Object.keys(PAINTS) as PaintId[];
export const PAINT_COST = 40;

export function isPaintId(value: unknown): value is PaintId {
  return typeof value === 'string' && Object.hasOwn(PAINTS, value);
}

export interface Garage {
  readonly credits: number;
  readonly upgrades: Readonly<Partial<Record<UpgradeId, number>>>;
  readonly vans: readonly VanId[];
  readonly van: VanId;
  /** The van's paint (added in save version 7). */
  readonly paint: PaintId;
}

export const EMPTY_GARAGE: Garage = { credits: 0, upgrades: {}, vans: ['courier'], van: 'courier', paint: 'depot' };

export function isUpgradeId(value: unknown): value is UpgradeId {
  return typeof value === 'string' && Object.hasOwn(UPGRADES, value);
}

export function isVanId(value: unknown): value is VanId {
  return typeof value === 'string' && Object.hasOwn(VANS, value);
}

export function upgradeLevel(garage: Garage, id: UpgradeId): number {
  return garage.upgrades[id] ?? 0;
}

export function maxLevel(id: UpgradeId): number {
  return UPGRADES[id].costs.length;
}

/** Cost of the next level, or null when the upgrade is maxed. */
export function nextCost(garage: Garage, id: UpgradeId): number | null {
  return UPGRADES[id].costs[upgradeLevel(garage, id)] ?? null;
}

export type Purchase = { readonly ok: true; readonly garage: Garage } | { readonly ok: false; readonly reason: 'maxed' | 'owned' | 'credits' | 'same' };

export function buyUpgrade(garage: Garage, id: UpgradeId): Purchase {
  const cost = nextCost(garage, id);
  if (cost === null) return { ok: false, reason: 'maxed' };
  if (garage.credits < cost) return { ok: false, reason: 'credits' };
  return { ok: true, garage: { ...garage, credits: garage.credits - cost, upgrades: { ...garage.upgrades, [id]: upgradeLevel(garage, id) + 1 } } };
}

export function buyVan(garage: Garage, id: VanId): Purchase {
  if (garage.vans.includes(id)) return { ok: false, reason: 'owned' };
  const cost = VANS[id].cost;
  if (garage.credits < cost) return { ok: false, reason: 'credits' };
  // Keep the canonical order of vans.
  const vans = VAN_IDS.filter((v) => v === id || garage.vans.includes(v));
  return { ok: true, garage: { ...garage, credits: garage.credits - cost, vans, van: id } };
}

/** Repaint the van: costs credits each time, and the current paint cannot be bought again. */
export function buyPaint(garage: Garage, id: PaintId): Purchase {
  if (garage.paint === id) return { ok: false, reason: 'same' };
  if (garage.credits < PAINT_COST) return { ok: false, reason: 'credits' };
  return { ok: true, garage: { ...garage, credits: garage.credits - PAINT_COST, paint: id } };
}

export function selectVan(garage: Garage, id: VanId): Garage {
  return garage.vans.includes(id) ? { ...garage, van: id } : garage;
}

export function earn(garage: Garage, credits: number): Garage {
  return { ...garage, credits: garage.credits + Math.max(0, Math.floor(credits)) };
}

export const REWARDS = { missionFirst: 150, missionReplay: 30, jobBase: 20, jobScoreDivisor: 20, jobMax: 80 } as const;

/** Credits for a won mission: a full reward the first time, a little for replays. */
export function missionReward(firstTime: boolean): number {
  return firstTime ? REWARDS.missionFirst : REWARDS.missionReplay;
}

/** Credits for a finished job, growing with the score up to a cap. */
export function jobReward(score: number): number {
  return Math.min(REWARDS.jobMax, REWARDS.jobBase + Math.floor(Math.max(0, score) / REWARDS.jobScoreDivisor));
}

/** What the modes read: plain multipliers and bonuses from the garage. */
export interface Loadout {
  readonly van: { readonly speed: number; readonly acceleration: number; readonly grip: number; readonly damage: number; readonly nitroDrain: number };
  readonly startArmour: number;
  readonly extraCharges: number;
  readonly extraScrap: number;
  readonly extraAlarm: number;
  /** Multiplier on time limits (assist mode). */
  readonly timeScale: number;
  /** The van's colours. */
  readonly paint: { readonly body: number; readonly stripe: number };
}

export function loadout(garage: Garage): Loadout {
  const van = VANS[garage.van];
  const level = (id: UpgradeId): number => upgradeLevel(garage, id);
  return {
    van: {
      speed: van.speed,
      acceleration: van.acceleration,
      grip: van.grip,
      damage: (1 - 0.2 * level('plating')) / van.toughness,
      nitroDrain: 1 - 0.15 * level('nitro'),
    },
    startArmour: 20 * level('armour'),
    extraCharges: level('charges'),
    extraScrap: 4 * level('scrap'),
    extraAlarm: level('cloak'),
    timeScale: 1,
    paint: PAINTS[garage.paint],
  };
}

export const ASSIST = { damage: 0.6, armour: 50, scrap: 6, alarm: 1, time: 1.4 } as const;

/** Assist mode on top of the garage: more time, less damage, more scrap, one more alarm step. */
export function withAssist(base: Loadout, on: boolean): Loadout {
  if (!on) return base;
  return {
    van: { ...base.van, damage: base.van.damage * ASSIST.damage },
    startArmour: Math.max(base.startArmour, ASSIST.armour),
    extraCharges: base.extraCharges,
    extraScrap: base.extraScrap + ASSIST.scrap,
    extraAlarm: base.extraAlarm + ASSIST.alarm,
    timeScale: ASSIST.time,
    paint: base.paint,
  };
}

export const BASE_LOADOUT: Loadout = loadout(EMPTY_GARAGE);
