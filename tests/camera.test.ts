import { describe, expect, it } from 'vitest';
import { fitVerticalFov, smoothing } from '../src/render/camera';

const horizontal = (vDeg: number, aspect: number): number =>
  (2 * Math.atan(Math.tan((vDeg * Math.PI) / 360) * aspect) * 180) / Math.PI;

describe('fitVerticalFov', () => {
  it('leaves wide screens alone', () => {
    expect(fitVerticalFov(55, 16 / 9)).toBe(55);
    expect(fitVerticalFov(55, 21 / 9)).toBe(55);
  });

  it('keeps the horizontal view on narrow screens', () => {
    const wide = horizontal(55, 16 / 9);
    for (const aspect of [4 / 3, 1, 9 / 16]) {
      expect(horizontal(fitVerticalFov(55, aspect), aspect)).toBeCloseTo(wide, 6);
    }
  });

  it('caps extreme aspect ratios', () => {
    expect(fitVerticalFov(55, 0.05)).toBeLessThanOrEqual(120);
    expect(fitVerticalFov(55, 0)).toBe(55);
  });
});

describe('smoothing', () => {
  it('is frame-rate independent', () => {
    const once = smoothing(6, 1 / 30);
    const twice = 1 - (1 - smoothing(6, 1 / 60)) ** 2;
    expect(twice).toBeCloseTo(once, 10);
  });
});
