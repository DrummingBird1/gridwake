// Touch layouts per kind of play, in normalized viewport coordinates (never
// mirrored). Sticks float: they start where the thumb lands inside their
// area. Buttons sit above sticks. Board modes (the hack puzzles) need no
// zones: their DOM boards take taps directly. Pure data.
import type { PlayAction } from './actions';
import type { TouchLayout, TouchStick, TouchZone } from './touch';

export type TouchScheme = 'drive' | 'combat' | 'arena' | 'defense' | 'board';

/** Text key for a button's label (see touch.* in the dictionaries). */
export type TouchLabel = 'boost' | 'drift' | 'radio' | 'dash' | 'charge' | 'reload' | 'swap' | 'pulse' | 'remove' | 'repair' | 'cycle' | 'ready';

export interface TouchButton extends TouchZone<PlayAction> {
  readonly label: TouchLabel;
}

const RADIUS = 0.13;

const moveStick = (x = 0, width = 0.45): TouchStick<PlayAction> => ({
  id: 'move',
  x,
  y: 0.3,
  width,
  height: 0.7,
  left: 'moveLeft',
  right: 'moveRight',
  up: 'moveUp',
  down: 'moveDown',
  radius: RADIUS,
});

const button = (id: string, action: PlayAction, label: TouchLabel, x: number, y: number, size = 0.11): TouchButton => ({
  id,
  action,
  label,
  x,
  y,
  // Square on a 16:9 screen; taller than wide in portrait, which is fine for a thumb.
  width: size,
  height: size * 1.6,
});

export interface SchemeLayout {
  readonly sticks: readonly TouchStick<PlayAction>[];
  readonly buttons: readonly TouchButton[];
}

export const SCHEMES: Readonly<Record<TouchScheme, SchemeLayout>> = {
  // Left thumb steers (up is throttle, down is brake); right thumb boosts and drifts.
  drive: {
    sticks: [moveStick()],
    buttons: [
      button('boost', 'primary', 'boost', 0.86, 0.6),
      button('drift', 'secondary', 'drift', 0.72, 0.74),
      button('radio', 'swap', 'radio', 0.88, 0.32, 0.08),
    ],
  },
  // Twin sticks: move on the left, aim on the right (pushing it far fires).
  combat: {
    sticks: [
      moveStick(0, 0.42),
      {
        id: 'aim',
        x: 0.55,
        y: 0.3,
        width: 0.45,
        height: 0.5,
        left: 'aimLeft',
        right: 'aimRight',
        up: 'aimUp',
        down: 'aimDown',
        radius: RADIUS,
        hold: { action: 'primary', at: 0.6 },
      },
    ],
    buttons: [
      button('dash', 'secondary', 'dash', 0.88, 0.82, 0.1),
      button('charge', 'special', 'charge', 0.77, 0.82, 0.1),
      button('reload', 'reload', 'reload', 0.66, 0.82, 0.1),
      button('swap', 'swap', 'swap', 0.55, 0.82, 0.1),
    ],
  },
  arena: {
    sticks: [moveStick()],
    buttons: [button('pulse', 'primary', 'pulse', 0.86, 0.6), button('dash', 'secondary', 'dash', 0.72, 0.74)],
  },
  // Tap a cell to place (the mode reads world taps); buttons for the rest.
  defense: {
    sticks: [],
    buttons: [
      button('remove', 'secondary', 'remove', 0.88, 0.8, 0.1),
      button('repair', 'reload', 'repair', 0.88, 0.6, 0.1),
      button('cycle', 'swap', 'cycle', 0.88, 0.4, 0.1),
    ],
  },
  board: { sticks: [], buttons: [] },
};

/** Replace whatever is registered with a scheme's sticks and buttons. */
export function applyScheme(layout: TouchLayout<PlayAction>, scheme: TouchScheme): void {
  layout.clear();
  const s = SCHEMES[scheme];
  for (const stick of s.sticks) layout.registerStick(stick);
  for (const b of s.buttons) layout.register(b);
}

/** Every zone stays on screen and no two buttons overlap. */
export function layoutProblems(scheme: TouchScheme): string[] {
  const s = SCHEMES[scheme];
  const out: string[] = [];
  const all = [...s.sticks, ...s.buttons];
  for (const z of all) {
    if (z.x < 0 || z.y < 0 || z.x + z.width > 1.0001 || z.y + z.height > 1.0001) out.push(`${z.id} leaves the screen`);
  }
  for (let i = 0; i < s.buttons.length; i++) {
    for (let j = i + 1; j < s.buttons.length; j++) {
      const a = s.buttons[i] as TouchButton;
      const b = s.buttons[j] as TouchButton;
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) out.push(`${a.id} overlaps ${b.id}`);
    }
  }
  return out;
}
