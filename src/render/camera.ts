// Field of view that keeps the horizontal view on narrow (portrait) screens,
// so the world does not get cropped at the sides on tall windows.

const DEG = Math.PI / 180;

export function fitVerticalFov(baseVerticalFovDeg: number, aspect: number, designAspect = 16 / 9): number {
  if (!(aspect > 0) || aspect >= designAspect) return baseVerticalFovDeg;
  const horizontal = 2 * Math.atan(Math.tan((baseVerticalFovDeg * DEG) / 2) * designAspect);
  const vertical = 2 * Math.atan(Math.tan(horizontal / 2) / aspect);
  return Math.min(vertical / DEG, 120);
}

/** Frame-rate independent exponential smoothing factor. */
export function smoothing(rate: number, dtSeconds: number): number {
  return 1 - Math.exp(-rate * Math.max(0, dtSeconds));
}
