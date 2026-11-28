// DOM view for a breach session: a terminal (node commands and a log) beside
// a stage that holds the active puzzle's board. Commands and board clicks are
// queued for the next simulation tick; the view only reads sim state. The
// terminal follows the page direction; the boards are never mirrored.
// Recall nodes and crawl pieces differ by shape, not by colour alone.
import type { MessageKey } from '../../../i18n';
import type { ModeContext } from '../../../kit/context';
import { decoded } from '../sim/cipher';
import { MEMORY, roundLength } from '../sim/memory';
import type { HackInput, Puzzle, PuzzleKind, SessionState } from '../sim/session';
import { nextNode } from '../sim/session';
import { WORM } from '../sim/worm';
import { PipeBoard } from './board';

type Translate = ModeContext['t'];
type Pending = Partial<Pick<HackInput, 'clickCell' | 'clickNode' | 'command' | 'confirm' | 'px' | 'py'>> & {
  /** A mouse button went down since the last tick: its primary/secondary press is not a key press. */
  mouse?: boolean;
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(viewBox: string, ...children: SVGElement[]): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  el.append(...children);
  return el;
}

function shape(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** Nine glyphs for the recall nodes, all distinct in outline. */
const GLYPHS: ReadonlyArray<() => SVGElement[]> = [
  () => [shape('circle', { cx: '50', cy: '50', r: '26' })],
  () => [shape('rect', { x: '26', y: '26', width: '48', height: '48' })],
  () => [shape('path', { d: 'M50 22 L78 74 L22 74 Z' })],
  () => [shape('path', { d: 'M50 20 L80 50 L50 80 L20 50 Z' })],
  () => [shape('path', { d: 'M42 22 H58 V42 H78 V58 H58 V78 H42 V58 H22 V42 H42 Z' })],
  () => [shape('path', { d: 'M28 34 L34 28 L50 44 L66 28 L72 34 L56 50 L72 66 L66 72 L50 56 L34 72 L28 66 L44 50 Z' })],
  () => [shape('circle', { cx: '50', cy: '50', r: '26', class: 'glyph-ring' }), shape('circle', { cx: '50', cy: '50', r: '8' })],
  () => [shape('path', { d: 'M50 22 L74 36 L74 64 L50 78 L26 64 L26 36 Z' })],
  () => [shape('rect', { x: '24', y: '26', width: '52', height: '10' }), shape('rect', { x: '24', y: '45', width: '52', height: '10' }), shape('rect', { x: '24', y: '64', width: '52', height: '10' })],
];

interface PuzzleBoard {
  readonly root: HTMLElement;
  update(puzzle: Puzzle): void;
  /** Board clicks waiting for the next tick (route only keeps its own). */
  take?(): Pending;
  dispose(): void;
}

class RouteBoard implements PuzzleBoard {
  private readonly board: PipeBoard;
  readonly root: HTMLElement;
  constructor(parent: HTMLElement, puzzle: Puzzle & { kind: 'route' }, label: string) {
    this.board = new PipeBoard(parent, puzzle.state, label);
    this.root = this.board.root;
  }
  update(puzzle: Puzzle): void {
    if (puzzle.kind === 'route') this.board.update(puzzle.state);
  }
  take(): Pending {
    const click = this.board.takeClick();
    return click ? { clickCell: click } : {};
  }
  dispose(): void {
    this.board.dispose();
  }
}

class DecodeBoard implements PuzzleBoard {
  readonly root: HTMLElement;
  private readonly cipherText: HTMLElement;
  private readonly readText: HTMLElement;
  private readonly dial: HTMLElement;
  private readonly hint: HTMLElement;
  private rendered = '';
  constructor(
    parent: HTMLElement,
    private readonly t: Translate,
    private readonly queue: (p: Pending) => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'cipher-board';
    const row = (labelKey: MessageKey): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = 'cipher-board__row';
      const label = document.createElement('span');
      label.className = 'cipher-board__label';
      label.textContent = t(labelKey);
      const text = document.createElement('span');
      text.className = 'cipher-board__text';
      text.dir = 'ltr';
      wrap.append(label, text);
      this.root.appendChild(wrap);
      return text;
    };
    this.cipherText = row('breach.decode.cipher');
    this.readText = row('breach.decode.reading');
    this.hint = document.createElement('p');
    this.hint.className = 'cipher-board__hint';
    const controls = document.createElement('div');
    controls.className = 'cipher-board__controls';
    controls.dir = 'ltr';
    const turn = (dir: -1 | 1, key: MessageKey): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cipher-board__turn';
      b.tabIndex = -1;
      b.setAttribute('aria-label', t(key));
      b.appendChild(svg('0 0 100 100', shape('path', { d: dir < 0 ? 'M62 24 L34 50 L62 76' : 'M38 24 L66 50 L38 76' })));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        queue({ px: dir });
      });
      return b;
    };
    this.dial = document.createElement('span');
    this.dial.className = 'cipher-board__dial';
    // Its label reads in the page language inside the left-to-right controls.
    this.dial.dir = 'auto';
    const commit = document.createElement('button');
    commit.type = 'button';
    commit.tabIndex = -1;
    commit.className = 'cipher-board__commit';
    commit.textContent = t('breach.decode.commit');
    commit.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      queue({ confirm: true });
    });
    controls.append(turn(-1, 'breach.decode.down'), this.dial, turn(1, 'breach.decode.up'), commit);
    this.root.append(this.hint, controls);
    parent.appendChild(this.root);
  }
  update(puzzle: Puzzle): void {
    if (puzzle.kind !== 'decode') return;
    const s = puzzle.state;
    const key = `${s.guess}:${s.mistakes}:${s.solved}`;
    if (key === this.rendered) return;
    this.rendered = key;
    this.cipherText.textContent = s.cipher;
    this.readText.textContent = decoded(s);
    this.dial.textContent = this.t('breach.decode.shift', { shift: String(s.guess).padStart(2, '0') });
    this.hint.textContent = this.t('breach.decode.hint', { letter: s.plain[s.hintIndex] ?? '' });
    this.root.classList.toggle('is-solved', s.solved);
  }
  dispose(): void {
    this.root.remove();
  }
}

class RecallBoard implements PuzzleBoard {
  readonly root: HTMLElement;
  private readonly nodes: HTMLElement[] = [];
  private readonly status: HTMLElement;
  private readonly dots: HTMLElement;
  private rendered = '';
  constructor(
    parent: HTMLElement,
    private readonly t: Translate,
    queue: (p: Pending) => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'recall-board';
    this.status = document.createElement('p');
    this.status.className = 'recall-board__status';
    this.dots = document.createElement('div');
    this.dots.className = 'recall-board__dots';
    const grid = document.createElement('div');
    grid.className = 'recall-board__grid';
    grid.dir = 'ltr';
    for (let i = 0; i < MEMORY.size * MEMORY.size; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = 'recall-node';
      b.setAttribute('aria-label', t('breach.recall.node', { n: i + 1 }));
      b.appendChild(svg('0 0 100 100', ...(GLYPHS[i]?.() ?? [])));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        queue({ clickNode: i });
      });
      grid.appendChild(b);
      this.nodes.push(b);
    }
    this.root.append(this.status, grid, this.dots);
    parent.appendChild(this.root);
  }
  update(puzzle: Puzzle): void {
    if (puzzle.kind !== 'recall') return;
    const s = puzzle.state;
    const key = `${s.phase}:${s.lit}:${s.entered}:${s.round}:${s.cursor.x},${s.cursor.y}`;
    if (key === this.rendered) return;
    this.rendered = key;
    const input = s.phase === 'input';
    this.root.classList.toggle('is-watching', !input);
    this.nodes.forEach((n, i) => {
      n.classList.toggle('is-lit', s.lit === i);
      n.classList.toggle('is-cursor', input && s.cursor.y * MEMORY.size + s.cursor.x === i);
    });
    const round = this.t('breach.recall.round', { round: s.round + 1, rounds: MEMORY.rounds.length });
    const phase = input ? this.t('breach.recall.repeat', { entered: s.entered, length: roundLength(s) }) : this.t('breach.recall.watch');
    this.status.textContent = `${round} · ${phase}`;
    const length = roundLength(s);
    if (this.dots.childElementCount !== length) this.dots.replaceChildren(...Array.from({ length }, () => document.createElement('span')));
    Array.from(this.dots.children).forEach((d, i) => d.classList.toggle('is-done', input && i < s.entered));
  }
  dispose(): void {
    this.root.remove();
  }
}

class CrawlBoard implements PuzzleBoard {
  readonly root: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly cells: HTMLElement[] = [];
  private readonly classes: string[] = [];
  private renderedTick = -1;
  constructor(parent: HTMLElement, label: string, t: Translate, queue: (p: Pending) => void) {
    this.root = document.createElement('div');
    this.root.className = 'worm-wrap';
    this.root.dir = 'ltr';
    this.grid = document.createElement('div');
    this.grid.className = 'worm-board';
    this.grid.setAttribute('role', 'img');
    this.grid.setAttribute('aria-label', label);
    this.grid.style.setProperty('--cols', String(WORM.cols));
    this.grid.style.setProperty('--rows', String(WORM.rows));
    for (let i = 0; i < WORM.cols * WORM.rows; i++) {
      const c = document.createElement('div');
      c.className = 'worm-cell';
      this.grid.appendChild(c);
      this.cells.push(c);
      this.classes.push('worm-cell');
    }
    // Arrow pad for touch and mouse: each press queues one turn.
    const pad = document.createElement('div');
    pad.className = 'worm-pad';
    const arrows: ReadonlyArray<[string, number, number, string]> = [
      ['up', 0, -1, 'M50 22 L78 66 L22 66 Z'],
      ['left', -1, 0, 'M22 50 L66 22 L66 78 Z'],
      ['right', 1, 0, 'M78 50 L34 22 L34 78 Z'],
      ['down', 0, 1, 'M50 78 L78 34 L22 34 Z'],
    ];
    for (const [name, dx, dy, d] of arrows) {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = `worm-pad__${name}`;
      b.setAttribute('aria-label', t(`breach.crawl.${name}` as MessageKey));
      b.appendChild(svg('0 0 100 100', shape('path', { d })));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        queue({ px: dx, py: dy });
      });
      pad.appendChild(b);
    }
    this.root.append(this.grid, pad);
    parent.appendChild(this.root);
  }
  update(puzzle: Puzzle): void {
    if (puzzle.kind !== 'crawl') return;
    const s = puzzle.state;
    if (s.ticks === this.renderedTick) return;
    this.renderedTick = s.ticks;
    const marks = new Map<number, string>();
    const at = (x: number, y: number, cls: string): void => {
      marks.set(y * WORM.cols + x, cls);
    };
    for (const w of s.walls) at(w.x, w.y, 'is-wall');
    at(s.packet.x, s.packet.y, 'is-packet');
    if (s.power) at(s.power.at.x, s.power.at.y, `is-power is-power-${s.power.kind}`);
    s.body.forEach((b, i) => at(b.x, b.y, i === 0 ? 'is-head' : 'is-body'));
    for (const t of s.sentinels) at(t.x, t.y, 'is-sentinel');
    for (let i = 0; i < this.cells.length; i++) {
      const cls = `worm-cell ${marks.get(i) ?? ''}`.trimEnd();
      if (cls !== this.classes[i]) {
        this.classes[i] = cls;
        (this.cells[i] as HTMLElement).className = cls;
      }
    }
    this.grid.classList.toggle('is-phase', s.phase);
    this.grid.classList.toggle('is-crashed', s.outcome === 'crashed');
  }
  dispose(): void {
    this.root.remove();
  }
}

export class BreachView {
  readonly root: HTMLElement;
  private readonly nodeButtons: HTMLElement[] = [];
  private readonly logList: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly idle: HTMLElement;
  private board: PuzzleBoard | null = null;
  private boardKey = '';
  private renderedVersion = -1;
  private renderedLog = 0;
  private pending: Pending = {};
  private readonly onPointer = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') this.pending = { ...this.pending, mouse: true };
  };

  constructor(
    parent: HTMLElement,
    state: SessionState,
    title: string,
    private readonly t: Translate,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'breach';
    // The mode layer is left-to-right for boards; the terminal follows the page.
    this.root.dir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';

    const terminal = document.createElement('section');
    terminal.className = 'breach__terminal';
    terminal.setAttribute('aria-label', t('breach.terminal'));
    const heading = document.createElement('h2');
    heading.className = 'breach__title';
    heading.textContent = title;
    const nodes = document.createElement('ol');
    nodes.className = 'breach__nodes';
    state.nodes.forEach((kind, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = 'breach-node';
      const index = document.createElement('span');
      index.className = 'breach-node__index';
      index.textContent = String(i + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.className = 'breach-node__name';
      name.textContent = this.kindName(kind);
      const status = document.createElement('span');
      status.className = 'breach-node__state';
      b.append(index, name, status);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.queue({ command: i });
      });
      li.appendChild(b);
      nodes.appendChild(li);
      this.nodeButtons.push(b);
    });
    this.logList = document.createElement('ol');
    this.logList.className = 'breach__log';
    this.logList.setAttribute('aria-live', 'polite');
    terminal.append(heading, nodes, this.logList);

    this.stage = document.createElement('div');
    this.stage.className = 'breach__stage';
    this.idle = document.createElement('p');
    this.idle.className = 'breach__idle';
    this.idle.textContent = t('breach.idle');
    this.stage.appendChild(this.idle);

    this.root.append(terminal, this.stage);
    parent.appendChild(this.root);
    window.addEventListener('pointerdown', this.onPointer, true);
  }

  kindName(kind: PuzzleKind): string {
    return this.t(`breach.kind.${kind}` as MessageKey);
  }

  private queue(p: Pending): void {
    this.pending = { ...this.pending, ...p };
  }

  /** Clicks and commands waiting for the next tick, consumed once. */
  take(): Pending {
    const fromBoard = this.board?.take?.() ?? {};
    const out = { ...this.pending, ...fromBoard };
    this.pending = {};
    return out;
  }

  update(state: SessionState): void {
    const active = state.active;
    const key = active ? `${active.node}:${state.attempts[active.node] ?? 0}` : '';
    if (key !== this.boardKey) {
      this.board?.dispose();
      this.board = null;
      this.boardKey = key;
      this.idle.hidden = active !== null;
      if (active) {
        const p = active.puzzle;
        const label = this.kindName(p.kind);
        const q = (x: Pending): void => this.queue(x);
        this.board =
          p.kind === 'route'
            ? new RouteBoard(this.stage, p, label)
            : p.kind === 'decode'
              ? new DecodeBoard(this.stage, this.t, q)
              : p.kind === 'recall'
                ? new RecallBoard(this.stage, this.t, q)
                : new CrawlBoard(this.stage, label, this.t, q);
      }
    }
    if (active && this.board) this.board.update(active.puzzle);

    if (state.version !== this.renderedVersion) {
      this.renderedVersion = state.version;
      const next = nextNode(state);
      this.nodeButtons.forEach((b, i) => {
        const done = state.done[i] === true;
        const isNext = i === next;
        b.classList.toggle('is-done', done);
        b.classList.toggle('is-next', isNext);
        b.classList.toggle('is-locked', !done && !isNext);
        b.classList.toggle('is-active', active?.node === i);
        b.classList.toggle('is-cursor', !active && state.cursor.y === i);
        const status = b.querySelector('.breach-node__state');
        if (status) status.textContent = this.t(done ? 'breach.node.done' : isNext ? 'breach.node.next' : 'breach.node.locked');
      });
      this.root.classList.toggle('is-traced', state.outcome === 'traced');
      this.root.classList.toggle('is-clean', state.outcome === 'done');
      this.root.dataset.alarm = String(state.alarm);
    }

    if (state.log.length !== this.renderedLog) {
      for (const line of state.log.slice(this.renderedLog)) {
        const li = document.createElement('li');
        li.className = `breach__line breach__line--${line.key}`;
        const node = line.node ?? 0;
        li.textContent = this.t(`breach.log.${line.key}` as MessageKey, {
          node: node + 1,
          kind: this.kindName(state.nodes[node] ?? 'route'),
        });
        this.logList.appendChild(li);
      }
      while (this.logList.childElementCount > 7) this.logList.firstElementChild?.remove();
      this.renderedLog = state.log.length;
    }
  }

  setPaused(paused: boolean): void {
    this.root.classList.toggle('is-paused', paused);
    // Clicks made just before pausing must not land after resuming.
    if (paused) this.take();
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.onPointer, true);
    this.board?.dispose();
    this.root.remove();
  }
}
