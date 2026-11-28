// Minimap for on-foot play: north always up (it does not spin with the
// character), buildings drawn once, and only the moving layer redrawn, a few
// times a second. Machines show when close, when they see the player, or
// when the city's mind marks them. Never mirrored.
import type { Point } from '../content/district';
import type { Box } from '../physics/collide';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export interface MinimapFrame {
  readonly player: Point;
  readonly aim: Point;
  readonly enemies: ReadonlyArray<{ readonly x: number; readonly y: number; readonly kind: string; readonly shown: boolean }>;
  readonly pickups: ReadonlyArray<{ readonly x: number; readonly y: number; readonly kind: string }>;
  readonly goal: Point | null;
}

export class Minimap {
  readonly root: SVGSVGElement;
  private readonly dynamic: SVGGElement;
  private frameCount = 0;

  constructor(
    private readonly bounds: Box,
    solids: readonly Box[],
    label: string,
  ) {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;
    // y is flipped: north is up on screen.
    this.root = el('svg', { viewBox: `${bounds.minX} ${-bounds.maxY} ${w} ${h}`, class: 'minimap', role: 'img', 'aria-label': label });
    this.root.append(el('rect', { x: bounds.minX, y: -bounds.maxY, width: w, height: h, class: 'minimap__bg' }));
    for (const s of solids) {
      if (s.maxX < bounds.minX || s.minX > bounds.maxX || s.maxY < bounds.minY || s.minY > bounds.maxY) continue;
      this.root.append(el('rect', { x: s.minX, y: -s.maxY, width: s.maxX - s.minX, height: s.maxY - s.minY, class: 'minimap__solid' }));
    }
    this.dynamic = el('g', {});
    this.root.append(this.dynamic);
  }

  /** Redraws every few calls only. */
  update(frame: MinimapFrame, force = false): void {
    if (!force && this.frameCount++ % 6 !== 0) return;
    const parts: SVGElement[] = [];
    for (const p of frame.pickups) {
      parts.push(el('circle', { cx: p.x, cy: -p.y, r: p.kind === 'shard' ? 2.2 : 1.4, class: `minimap__pickup is-${p.kind}` }));
    }
    if (frame.goal) parts.push(el('circle', { cx: frame.goal.x, cy: -frame.goal.y, r: 3, class: 'minimap__goal' }));
    for (const e of frame.enemies) {
      if (!e.shown) continue;
      parts.push(el('circle', { cx: e.x, cy: -e.y, r: e.kind === 'brute' ? 2.4 : 1.7, class: `minimap__enemy is-${e.kind}` }));
    }
    const { x, y } = frame.player;
    const angle = (Math.atan2(frame.aim.x, frame.aim.y) * 180) / Math.PI;
    parts.push(el('path', { d: 'M0 -3.4 L2.4 2.6 L0 1.2 L-2.4 2.6 Z', transform: `translate(${x} ${-y}) rotate(${angle})`, class: 'minimap__player' }));
    this.dynamic.replaceChildren(...parts);
  }
}
