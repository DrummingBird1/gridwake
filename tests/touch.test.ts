// Touch controls: floating analog sticks, the per-mode layouts, the quality
// profile, and save version 6.
import { describe, expect, it } from 'vitest';
import { nextQuality, qualityProfile, resolveQuality } from '../src/game/quality';
import { PLAY_ACTIONS, PLAY_BINDINGS, type PlayAction } from '../src/input/actions';
import { RawInput } from '../src/input/raw';
import { resolveActions } from '../src/input/resolve';
import { TouchLayout } from '../src/input/touch';
import { applyScheme, layoutProblems, SCHEMES, type TouchScheme } from '../src/input/touch-layouts';
import { parseSaveText } from '../src/save/store';

const stick = () => {
  const layout = new TouchLayout<PlayAction>();
  layout.setAspect(1);
  layout.registerStick({ id: 'move', x: 0, y: 0, width: 0.5, height: 1, left: 'moveLeft', right: 'moveRight', up: 'moveUp', down: 'moveDown', radius: 0.1, hold: { action: 'primary', at: 0.6 } });
  return layout;
};

describe('touch sticks', () => {
  it('start where the thumb lands and read the offset as analog values', () => {
    const layout = stick();
    expect(layout.pointerDown(1, 0.2, 0.5)).toBe(true);
    expect(layout.value('moveRight')).toBe(0);
    layout.pointerMove(1, 0.25, 0.5);
    expect(layout.value('moveRight')).toBeCloseTo(0.5);
    expect(layout.value('moveLeft')).toBe(0);
    layout.pointerMove(1, 0.2, 0.35);
    expect(layout.value('moveUp')).toBe(1);
    layout.pointerUp(1);
    expect(layout.value('moveUp')).toBe(0);
  });

  it('clamp to full deflection and hold an action past a threshold', () => {
    const layout = stick();
    layout.pointerDown(1, 0.2, 0.5);
    layout.pointerMove(1, 0.24, 0.5);
    expect(layout.isHeld('primary')).toBe(false);
    layout.pointerMove(1, 0.5, 0.5);
    expect(layout.value('moveRight')).toBe(1);
    expect(layout.isHeld('primary')).toBe(true);
  });

  it('a second finger does not take over a stick in use, and buttons win over sticks', () => {
    const layout = stick();
    layout.register({ id: 'b', action: 'secondary', x: 0.1, y: 0.1, width: 0.1, height: 0.1 });
    expect(layout.pointerDown(1, 0.3, 0.6)).toBe(true);
    expect(layout.pointerDown(2, 0.3, 0.7)).toBe(false);
    expect(layout.pointerDown(3, 0.15, 0.15)).toBe(true);
    expect(layout.isHeld('secondary')).toBe(true);
  });

  it('aspect keeps the stick round: the same distance on screen gives the same value', () => {
    const layout = stick();
    layout.setAspect(2);
    layout.pointerDown(1, 0.2, 0.5);
    layout.pointerMove(1, 0.225, 0.5);
    expect(layout.value('moveRight')).toBeCloseTo(0.5);
  });

  it('feed the action frame through a small dead zone', () => {
    const layout = stick();
    const raw = new RawInput();
    layout.pointerDown(1, 0.2, 0.5);
    layout.pointerMove(1, 0.201, 0.5);
    expect(resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, raw, layout).value.moveRight).toBe(0);
    layout.pointerMove(1, 0.28, 0.5);
    expect(resolveActions(PLAY_ACTIONS, PLAY_BINDINGS, raw, layout).value.moveRight).toBeGreaterThan(0.7);
  });
});

describe('touch layouts', () => {
  it.each(Object.keys(SCHEMES) as TouchScheme[])('%s stays on screen with no overlapping buttons', (scheme) => {
    expect(layoutProblems(scheme)).toEqual([]);
  });

  it('every scheme that plays in the world can move or place, and the twin-stick aim fires', () => {
    expect(SCHEMES.drive.sticks[0]?.up).toBe('moveUp');
    expect(SCHEMES.combat.sticks.find((s) => s.id === 'aim')?.hold?.action).toBe('primary');
    expect(SCHEMES.defense.buttons.map((b) => b.action)).toEqual(expect.arrayContaining(['secondary', 'reload', 'swap']));
  });

  it('applying a scheme replaces the previous one', () => {
    const layout = new TouchLayout<PlayAction>();
    applyScheme(layout, 'combat');
    expect(layout.stickCount).toBe(2);
    applyScheme(layout, 'board');
    expect(layout.stickCount + layout.zoneCount).toBe(0);
  });
});

describe('quality profile', () => {
  it('auto picks low on touch-first or small screens, high elsewhere', () => {
    expect(resolveQuality('auto', { coarsePointer: true, shortSide: 900, devicePixelRatio: 3 })).toBe('low');
    expect(resolveQuality('auto', { coarsePointer: false, shortSide: 400, devicePixelRatio: 1 })).toBe('low');
    expect(resolveQuality('auto', { coarsePointer: false, shortSide: 1080, devicePixelRatio: 1 })).toBe('high');
    expect(resolveQuality('high', { coarsePointer: true, shortSide: 400, devicePixelRatio: 3 })).toBe('high');
  });

  it('low draws at one pixel per CSS pixel without glow; high caps at two', () => {
    expect(qualityProfile('low', 3)).toEqual({ pixelRatio: 1, bloom: false });
    expect(qualityProfile('high', 3)).toEqual({ pixelRatio: 2, bloom: true });
    expect(qualityProfile('high', Number.NaN)).toEqual({ pixelRatio: 1, bloom: true });
    expect(nextQuality('high')).toBe('auto');
  });
});

describe('save version 6', () => {
  it('a version 5 save gains the quality setting on auto', async () => {
    const { default: text } = await import('./fixtures/save-v5.json?raw');
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.settings.quality).toBe('auto');
  });

  it('the version 6 sample keeps its quality', async () => {
    const { default: text } = await import('./fixtures/save-v6.json?raw');
    const parsed = parseSaveText(text);
    expect(parsed.kind === 'ok' && parsed.data.settings).toMatchObject({ quality: 'low', textScale: 1.15, language: 'en' });
  });
});
