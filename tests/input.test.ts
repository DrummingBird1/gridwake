import { describe, expect, it } from 'vitest';
import {
  boundKeys,
  MENU_ACTIONS,
  MENU_BINDINGS,
  PAD,
  PLAY_ACTIONS,
  PLAY_BINDINGS,
} from '../src/input/actions';
import { keyLabel } from '../src/input/labels';
import { RawInput, type PadSnapshot } from '../src/input/raw';
import { RepeatGate } from '../src/input/repeat';
import { applyDeadzone, axisFrom, clampToUnit, resolveActions } from '../src/input/resolve';
import { TouchLayout } from '../src/input/touch';

function pad(buttons: Record<number, number> = {}, axes: number[] = [0, 0, 0, 0]): PadSnapshot {
  const list = Array.from({ length: 17 }, (_, i) => buttons[i] ?? 0);
  return { id: 'test pad', buttons: list, axes };
}

describe('RawInput', () => {
  it('latches a press until edges are consumed', () => {
    const raw = new RawInput();
    raw.keyDown('KeyW', false);
    raw.keyUp('KeyW');
    expect(raw.isKeyDown('KeyW')).toBe(false);
    expect(raw.wasKeyPressed('KeyW')).toBe(true);
    raw.consumeEdges();
    expect(raw.wasKeyPressed('KeyW')).toBe(false);
  });

  it('can keep some presses latched while consuming the rest', () => {
    const raw = new RawInput();
    raw.keyDown('Escape', false);
    raw.keyDown('Enter', false);
    raw.setPad({ id: 'p', buttons: [0, 0], axes: [] });
    raw.setPad({ id: 'p', buttons: [1, 1], axes: [] });
    raw.consumeEdgesExcept(['Enter'], [0]);
    expect(raw.wasKeyPressed('Escape')).toBe(false);
    expect(raw.wasKeyPressed('Enter')).toBe(true);
    expect(raw.wasButtonPressed(0)).toBe(true);
    expect(raw.wasButtonPressed(1)).toBe(false);
  });

  it('ignores OS key repeat', () => {
    const raw = new RawInput();
    raw.keyDown('Space', false);
    raw.consumeEdges();
    raw.keyDown('Space', true);
    expect(raw.wasKeyPressed('Space')).toBe(false);
  });

  it('releases held keys when focus is lost', () => {
    const raw = new RawInput();
    raw.keyDown('KeyD', false);
    raw.releaseKeys();
    expect(raw.isKeyDown('KeyD')).toBe(false);
    expect(raw.wasKeyPressed('KeyD')).toBe(false);
  });

  it('detects gamepad button edges, with analog triggers', () => {
    const raw = new RawInput();
    raw.setPad(pad());
    raw.setPad(pad({ [PAD.south]: 1, [PAD.rightTrigger]: 0.3 }));
    expect(raw.wasButtonPressed(PAD.south)).toBe(true);
    expect(raw.wasButtonPressed(PAD.rightTrigger)).toBe(false);
    raw.consumeEdges();
    raw.setPad(pad({ [PAD.south]: 1, [PAD.rightTrigger]: 0.8 }));
    expect(raw.wasButtonPressed(PAD.south)).toBe(false);
    expect(raw.wasButtonPressed(PAD.rightTrigger)).toBe(true);
  });

  it('does not count buttons held while a pad connects as presses', () => {
    const raw = new RawInput();
    raw.setPad(pad({ [PAD.start]: 1 }), true);
    expect(raw.wasButtonPressed(PAD.start)).toBe(false);
    raw.setPad(pad({ [PAD.start]: 1 }));
    expect(raw.wasButtonPressed(PAD.start)).toBe(false);
  });

  it('forgets the pad when it disconnects', () => {
    const raw = new RawInput();
    raw.setPad(pad({ [PAD.south]: 1 }, [0.9, 0, 0, 0]));
    raw.setPad(null);
    expect(raw.padId).toBeNull();
    expect(raw.axis(0)).toBe(0);
    expect(raw.buttonValue(PAD.south)).toBe(0);
  });
});

describe('resolveActions', () => {
  it('uses physical key codes, so a Hebrew layout moves the same way', () => {
    // On a Hebrew layout KeyD types a different letter; the code is unchanged.
    const raw = new RawInput();
    raw.keyDown('KeyD', false);
    raw.keyDown('KeyW', false);
    const frame = resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, raw);
    expect(axisFrom(frame, 'moveLeft', 'moveRight')).toBe(1);
    expect(axisFrom(frame, 'moveDown', 'moveUp')).toBe(1);
  });

  it('applies a stick deadzone and keeps analog strength', () => {
    expect(applyDeadzone(0.1)).toBe(0);
    expect(applyDeadzone(1)).toBe(1);
    expect(applyDeadzone(0.6)).toBeCloseTo(0.5, 6);
    const raw = new RawInput();
    raw.setPad(pad({}, [0.6, -1, 0, 0]));
    const frame = resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, raw);
    expect(frame.value.moveRight).toBeCloseTo(0.5, 6);
    expect(frame.value.moveUp).toBe(1);
    expect(frame.value.moveLeft).toBe(0);
  });

  it('reports a press from a gamepad button in menus', () => {
    const raw = new RawInput();
    raw.setPad(pad());
    raw.setPad(pad({ [PAD.east]: 1 }));
    const frame = resolveActions(MENU_ACTIONS, MENU_BINDINGS, raw);
    expect(frame.pressed.back).toBe(true);
    expect(frame.pressed.confirm).toBe(false);
  });

  it('counts a press that was released before the tick as held for that tick', () => {
    const raw = new RawInput();
    raw.keyDown('Space', false);
    raw.keyUp('Space');
    const frame = resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, raw);
    expect(frame.pressed.primary).toBe(true);
    expect(frame.held.primary).toBe(true);
  });

  it('includes touch zones', () => {
    const touch = new TouchLayout<(typeof PLAY_ACTIONS)[number]>();
    touch.register({ id: 'primary', action: 'primary', x: 0.8, y: 0.7, width: 0.2, height: 0.3 });
    touch.pointerDown(1, 0.9, 0.9);
    const frame = resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, new RawInput(), touch);
    expect(frame.pressed.primary).toBe(true);
    expect(frame.held.primary).toBe(true);
  });

  it('clamps diagonal movement to unit length', () => {
    const v = clampToUnit(1, 1);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 6);
    expect(clampToUnit(0.3, 0.4)).toEqual({ x: 0.3, y: 0.4 });
  });
});

describe('bindings', () => {
  it('block the browser default for game keys during play (a hidden focused button must not catch Space)', () => {
    const play = boundKeys(PLAY_BINDINGS);
    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'Escape', 'KeyW']) expect(play.has(code)).toBe(true);
    expect(play.has('Tab')).toBe(false);
  });

  it('let menus be driven entirely from keyboard and gamepad', () => {
    for (const action of MENU_ACTIONS) {
      expect(MENU_BINDINGS[action].keys.length).toBeGreaterThan(0);
      expect(MENU_BINDINGS[action].buttons.length).toBeGreaterThan(0);
    }
  });

  it('use codes, not characters', () => {
    const all = [...boundKeys(PLAY_BINDINGS), ...boundKeys(MENU_BINDINGS)];
    for (const code of all) expect(code).toMatch(/^(Key[A-Z]|Arrow\w+|Space|Enter|NumpadEnter|Escape|Backspace|Shift(Left|Right)|Mouse[02])$/);
  });

  it('label keys from the code', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Space')).toBe('Space');
    expect(keyLabel('Digit7')).toBe('7');
    expect(keyLabel('ArrowLeft')).toBe('←');
  });
});

describe('RepeatGate', () => {
  it('fires once, then after the delay, then at the interval', () => {
    // Binary-exact times (1/64 s frames) so the expected frames are exact.
    const gate = new RepeatGate(0.5, 0.125);
    const fired: boolean[] = [];
    for (let i = 0; i < 45; i++) fired.push(gate.update(true, 1 / 64));
    const times = fired.flatMap((f, i) => (f ? [i] : []));
    expect(times).toEqual([0, 32, 40]);
    expect(gate.update(false, 1 / 64)).toBe(false);
    expect(gate.update(true, 1 / 64)).toBe(true);
  });

  it('does not burst after a long frame', () => {
    const gate = new RepeatGate(0.4, 0.1);
    gate.update(true, 0);
    expect(gate.update(true, 2)).toBe(true);
    expect(gate.update(true, 0.01)).toBe(false);
  });
});

describe('TouchLayout', () => {
  type A = 'left' | 'right';
  const layout = (): TouchLayout<A> => {
    const t = new TouchLayout<A>();
    t.register({ id: 'l', action: 'left', x: 0, y: 0, width: 0.5, height: 1 });
    t.register({ id: 'r', action: 'right', x: 0.5, y: 0, width: 0.5, height: 1 });
    return t;
  };

  it('holds while the pointer stays and releases on up or cancel', () => {
    const t = layout();
    expect(t.pointerDown(1, 0.2, 0.5)).toBe(true);
    expect(t.isHeld('left')).toBe(true);
    t.pointerUp(1);
    expect(t.isHeld('left')).toBe(false);
  });

  it('switches zones when a finger slides across, and re-engages after sliding back', () => {
    const t = layout();
    t.pointerDown(1, 0.2, 0.5);
    t.consumeEdges();
    t.pointerMove(1, 0.8, 0.5);
    expect(t.isHeld('right')).toBe(true);
    expect(t.isHeld('left')).toBe(false);
    expect(t.wasPressed('right')).toBe(true);
    t.pointerMove(1, 1.5, 0.5);
    expect(t.isHeld('right')).toBe(false);
    t.pointerMove(1, 0.7, 0.5);
    expect(t.isHeld('right')).toBe(true);
  });

  it('ignores pointers that start outside every zone', () => {
    const t = new TouchLayout<A>();
    t.register({ id: 'l', action: 'left', x: 0, y: 0, width: 0.1, height: 0.1 });
    expect(t.pointerDown(1, 0.5, 0.5)).toBe(false);
    t.pointerMove(1, 0.05, 0.05);
    expect(t.isHeld('left')).toBe(false);
  });

  it('tracks several pointers and supports unregistering', () => {
    const t = layout();
    t.pointerDown(1, 0.2, 0.5);
    t.pointerDown(2, 0.8, 0.5);
    expect(t.isHeld('left') && t.isHeld('right')).toBe(true);
    t.unregister('l');
    expect(t.isHeld('left')).toBe(false);
    expect(t.zoneCount).toBe(1);
  });
});
