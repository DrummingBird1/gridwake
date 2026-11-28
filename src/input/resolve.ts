// Turns raw device state into per-action values for one context.
import type { BindingMap } from './actions';
import type { RawInputView } from './raw';

export const STICK_DEADZONE = 0.2;
export const HELD_THRESHOLD = 0.5;

export interface ActionFrame<A extends string> {
  /** Analog strength in [0, 1]. Keys and digital buttons give 0 or 1. */
  readonly value: Readonly<Record<A, number>>;
  readonly held: Readonly<Record<A, boolean>>;
  /** Went down since the last consumeEdges(). Keys and buttons only; sticks use RepeatGate. */
  readonly pressed: Readonly<Record<A, boolean>>;
}

export interface ExtraSource<A extends string> {
  isHeld(action: A): boolean;
  wasPressed(action: A): boolean;
  /** Analog strength 0..1 (touch sticks); goes through the same dead zone as a pad stick. */
  value?(action: A): number;
}

export function applyDeadzone(raw: number, deadzone = STICK_DEADZONE): number {
  const v = Math.min(1, Math.max(0, raw));
  return v <= deadzone ? 0 : (v - deadzone) / (1 - deadzone);
}

export function resolveActions<A extends string>(
  actions: readonly A[],
  bindings: BindingMap<A>,
  raw: RawInputView,
  extra?: ExtraSource<A>,
): ActionFrame<A> {
  const value = {} as Record<A, number>;
  const held = {} as Record<A, boolean>;
  const pressed = {} as Record<A, boolean>;
  for (const action of actions) {
    const binding = bindings[action];
    let v = 0;
    let p = false;
    for (const code of binding.keys) {
      if (raw.isKeyDown(code)) v = 1;
      if (raw.wasKeyPressed(code)) p = true;
    }
    for (const index of binding.buttons) {
      v = Math.max(v, raw.buttonValue(index));
      if (raw.wasButtonPressed(index)) p = true;
    }
    for (const { axis, sign } of binding.axes) {
      v = Math.max(v, applyDeadzone(raw.axis(axis) * sign));
    }
    if (extra) {
      if (extra.value) v = Math.max(v, applyDeadzone(extra.value(action), 0.12));
      if (extra.isHeld(action)) v = 1;
      if (extra.wasPressed(action)) p = true;
    }
    value[action] = v;
    held[action] = v >= HELD_THRESHOLD || p;
    pressed[action] = p;
  }
  return { value, held, pressed };
}

/** Combine two opposing actions into a [-1, 1] axis. */
export function axisFrom<A extends string>(frame: ActionFrame<A>, negative: A, positive: A): number {
  return frame.value[positive] - frame.value[negative];
}

/** Clamp a 2D vector to unit length, keeping analog strength below 1. */
export function clampToUnit(x: number, y: number): { x: number; y: number } {
  const length = Math.hypot(x, y);
  return length > 1 ? { x: x / length, y: y / length } : { x, y };
}
