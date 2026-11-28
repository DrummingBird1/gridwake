// Shared health and damage rules: the same bar, the same brief invulnerability
// after a hit, and the same "down" state in every mode.

export interface Health {
  hp: number;
  readonly max: number;
  /** Ticks of invulnerability left after the last hit. */
  invulnerable: number;
}

export const HIT_INVULNERABLE_TICKS = 30;

export function createHealth(max: number): Health {
  return { hp: max, max, invulnerable: 0 };
}

/** Apply damage unless invulnerable. Returns the damage actually taken. */
export function takeDamage(health: Health, amount: number, invulnerableTicks = HIT_INVULNERABLE_TICKS): number {
  if (amount <= 0 || health.hp <= 0 || health.invulnerable > 0) return 0;
  const taken = Math.min(health.hp, amount);
  health.hp -= taken;
  health.invulnerable = invulnerableTicks;
  return taken;
}

export function heal(health: Health, amount: number): void {
  if (health.hp <= 0) return;
  health.hp = Math.min(health.max, health.hp + Math.max(0, amount));
}

export function tickHealth(health: Health): void {
  if (health.invulnerable > 0) health.invulnerable--;
}

export function isDown(health: Health): boolean {
  return health.hp <= 0;
}

export function healthFraction(health: Health): number {
  return health.max > 0 ? Math.max(0, health.hp) / health.max : 0;
}
