// Actions grouped by context, and their default bindings. Keyboard bindings
// use KeyboardEvent.code (the physical key), so they work the same on a
// Hebrew layout. Gamepad indices follow the browser "standard" mapping.

export type InputContext = 'menu' | 'play';

export const MENU_ACTIONS = ['up', 'down', 'left', 'right', 'confirm', 'back'] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

export const PLAY_ACTIONS = [
  'moveUp',
  'moveDown',
  'moveLeft',
  'moveRight',
  'aimUp',
  'aimDown',
  'aimLeft',
  'aimRight',
  'primary',
  'secondary',
  'throttle',
  'brake',
  'special',
  'reload',
  'swap',
  'pause',
] as const;
export type PlayAction = (typeof PLAY_ACTIONS)[number];

/** Pseudo key codes for mouse buttons over the game world (fed by the DOM adapter). */
export const MOUSE_PRIMARY = 'Mouse0';
export const MOUSE_SECONDARY = 'Mouse2';

export interface AxisBinding {
  readonly axis: number;
  readonly sign: 1 | -1;
}

export interface Binding {
  readonly keys: readonly string[];
  readonly buttons: readonly number[];
  readonly axes: readonly AxisBinding[];
}

export type BindingMap<A extends string> = { readonly [K in A]: Binding };

/** Standard-mapping gamepad button indices. */
export const PAD = {
  south: 0,
  east: 1,
  west: 2,
  north: 3,
  leftBumper: 4,
  rightBumper: 5,
  leftTrigger: 6,
  rightTrigger: 7,
  select: 8,
  start: 9,
  dpadUp: 12,
  dpadDown: 13,
  dpadLeft: 14,
  dpadRight: 15,
} as const;

const bind = (keys: readonly string[], buttons: readonly number[] = [], axes: readonly AxisBinding[] = []): Binding => ({
  keys,
  buttons,
  axes,
});

export const MENU_BINDINGS: BindingMap<MenuAction> = {
  up: bind(['ArrowUp', 'KeyW'], [PAD.dpadUp], [{ axis: 1, sign: -1 }]),
  down: bind(['ArrowDown', 'KeyS'], [PAD.dpadDown], [{ axis: 1, sign: 1 }]),
  left: bind(['ArrowLeft', 'KeyA'], [PAD.dpadLeft], [{ axis: 0, sign: -1 }]),
  right: bind(['ArrowRight', 'KeyD'], [PAD.dpadRight], [{ axis: 0, sign: 1 }]),
  confirm: bind(['Enter', 'NumpadEnter', 'Space'], [PAD.south]),
  back: bind(['Escape', 'Backspace'], [PAD.east, PAD.start]),
};

export const PLAY_BINDINGS: BindingMap<PlayAction> = {
  moveUp: bind(['KeyW', 'ArrowUp'], [PAD.dpadUp], [{ axis: 1, sign: -1 }]),
  moveDown: bind(['KeyS', 'ArrowDown'], [PAD.dpadDown], [{ axis: 1, sign: 1 }]),
  moveLeft: bind(['KeyA', 'ArrowLeft'], [PAD.dpadLeft], [{ axis: 0, sign: -1 }]),
  moveRight: bind(['KeyD', 'ArrowRight'], [PAD.dpadRight], [{ axis: 0, sign: 1 }]),
  // Aim: right stick, or the mouse (handled as a pointer, not a binding).
  aimUp: bind([], [], [{ axis: 3, sign: -1 }]),
  aimDown: bind([], [], [{ axis: 3, sign: 1 }]),
  aimLeft: bind([], [], [{ axis: 2, sign: -1 }]),
  aimRight: bind([], [], [{ axis: 2, sign: 1 }]),
  primary: bind(['Space', 'KeyJ', MOUSE_PRIMARY], [PAD.south]),
  secondary: bind(['ShiftLeft', 'ShiftRight', 'KeyK', MOUSE_SECONDARY], [PAD.west, PAD.leftBumper]),
  throttle: bind([], [PAD.rightTrigger]),
  brake: bind([], [PAD.leftTrigger]),
  // Combat: throw a charge, reload, change weapon.
  special: bind(['KeyQ', 'KeyG'], [PAD.north]),
  reload: bind(['KeyR'], [PAD.east]),
  swap: bind(['KeyE'], [PAD.rightBumper]),
  pause: bind(['Escape', 'KeyP'], [PAD.start]),
};

/** Every key code bound in a context. Used to stop the browser acting on them (scrolling, clicking a focused button). */
export function boundKeys<A extends string>(bindings: BindingMap<A>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const name of Object.keys(bindings) as A[]) {
    for (const code of bindings[name].keys) keys.add(code);
  }
  return keys;
}
