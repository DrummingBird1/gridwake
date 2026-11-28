// DOM board for the pipe puzzle. Each tile is an SVG drawn from its side mask;
// tiles that carry flow glow. Clicks are queued for the next simulation tick.
// The board is never mirrored for right-to-left: data flows left to right.
import { E, N, S, tileMask, W, type PipesState } from '../sim/pipes';

const SVG_NS = 'http://www.w3.org/2000/svg';

function tilePath(mask: number): string {
  const parts: string[] = [];
  if (mask & N) parts.push('M50 50 L50 0');
  if (mask & E) parts.push('M50 50 L100 50');
  if (mask & S) parts.push('M50 50 L50 100');
  if (mask & W) parts.push('M50 50 L0 50');
  return parts.join(' ');
}

export interface BoardClick {
  readonly x: number;
  readonly y: number;
  readonly back: boolean;
}

export class PipeBoard {
  readonly root: HTMLElement;
  private readonly cells: Array<{ el: HTMLElement; path: SVGPathElement; hub: SVGCircleElement }> = [];
  private renderedVersion = -1;
  private renderedCursor = '';
  private pending: BoardClick | null = null;

  constructor(
    parent: HTMLElement,
    state: PipesState,
    label: string,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'pipe-board';
    this.root.dir = 'ltr';
    this.root.setAttribute('role', 'grid');
    this.root.setAttribute('aria-label', label);
    this.root.style.setProperty('--cols', String(state.width));
    this.root.style.setProperty('--rows', String(state.height));

    const grid = document.createElement('div');
    grid.className = 'pipe-board__grid';
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const el = document.createElement('div');
        el.className = 'pipe-tile';
        el.setAttribute('role', 'gridcell');
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 100 100');
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('class', 'pipe-tile__pipe');
        const hub = document.createElementNS(SVG_NS, 'circle');
        hub.setAttribute('cx', '50');
        hub.setAttribute('cy', '50');
        hub.setAttribute('r', '9');
        hub.setAttribute('class', 'pipe-tile__hub');
        svg.append(path, hub);
        el.appendChild(svg);
        el.addEventListener('pointerdown', (event) => {
          event.preventDefault();
          this.pending = { x, y, back: event.button === 2 || event.shiftKey };
        });
        el.addEventListener('contextmenu', (event) => event.preventDefault());
        grid.appendChild(el);
        this.cells.push({ el, path, hub });
      }
    }
    const source = document.createElement('div');
    source.className = 'pipe-port pipe-port--source';
    source.style.gridRow = String(state.sourceRow + 1);
    const sink = document.createElement('div');
    sink.className = 'pipe-port pipe-port--sink';
    sink.style.gridRow = String(state.sinkRow + 1);
    const sourceCol = document.createElement('div');
    sourceCol.className = 'pipe-board__ports';
    sourceCol.appendChild(source);
    const sinkCol = document.createElement('div');
    sinkCol.className = 'pipe-board__ports';
    sinkCol.appendChild(sink);
    this.root.append(sourceCol, grid, sinkCol);
    parent.appendChild(this.root);
  }

  /** The click waiting for the next tick, consumed once. */
  takeClick(): BoardClick | null {
    const click = this.pending;
    this.pending = null;
    return click;
  }

  update(state: PipesState): void {
    const cursorKey = `${state.cursor.x},${state.cursor.y}`;
    if (state.version === this.renderedVersion && cursorKey === this.renderedCursor) return;
    this.renderedVersion = state.version;
    this.renderedCursor = cursorKey;
    state.tiles.forEach((tile, i) => {
      const cell = this.cells[i];
      if (!cell) return;
      cell.path.setAttribute('d', tilePath(tileMask(tile)));
      const x = i % state.width;
      const y = Math.floor(i / state.width);
      cell.el.classList.toggle('is-flowing', state.flow.has(i));
      cell.el.classList.toggle('is-cursor', x === state.cursor.x && y === state.cursor.y);
      cell.hub.setAttribute('r', tile.kind === 'straight' ? '0' : '9');
    });
    this.root.classList.toggle('is-solved', state.solved);
  }

  dispose(): void {
    this.root.remove();
  }
}
