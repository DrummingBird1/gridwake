// Browser adapter: keyboard (by physical code), gamepad polling with hot-plug,
// and Pointer Events. It only records state; the app decides what it means.
import {
  boundKeys,
  MENU_BINDINGS,
  MOUSE_PRIMARY,
  MOUSE_SECONDARY,
  PLAY_BINDINGS,
  type InputContext,
  type PlayAction,
} from './actions';
import { RawInput, type PadSnapshot } from './raw';
import { TouchLayout } from './touch';

/** Mouse or pen position over the world, normalized to the world surface (0..1, top-left origin). */
export interface PointerState {
  readonly x: number;
  readonly y: number;
  readonly inside: boolean;
  readonly type: string;
  /** Bumps whenever the pointer moves, so modes can tell mouse aim from stick aim. */
  readonly moves: number;
  /** Bumps on a touch that lands on the world rather than on a control: a tap on a cell. */
  readonly taps: number;
}

export interface PadChange {
  readonly connected: boolean;
  readonly id: string;
}

const CONTEXT_KEYS: Readonly<Record<InputContext, ReadonlySet<string>>> = {
  menu: boundKeys(MENU_BINDINGS),
  play: boundKeys(PLAY_BINDINGS),
};

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export class DomInput {
  readonly raw = new RawInput();
  readonly touch = new TouchLayout<PlayAction>();
  private context: InputContext = 'menu';
  private padIndex: number | null = null;
  private lastPointerType = 'mouse';
  private pointerState: PointerState = { x: 0.5, y: 0.5, inside: false, type: 'mouse', moves: 0, taps: 0 };
  private readonly listeners: Array<() => void> = [];

  constructor(
    private readonly win: Window,
    private readonly pointerSurface: HTMLElement,
    private readonly onPadChange: (change: PadChange) => void,
  ) {}

  get activeContext(): InputContext {
    return this.context;
  }

  get pointerType(): string {
    return this.lastPointerType;
  }

  get pointer(): PointerState {
    return this.pointerState;
  }

  /** Switching context drops latched presses so one key press never acts in two contexts. */
  setContext(context: InputContext): void {
    this.context = context;
    this.consumeEdges();
  }

  consumeEdges(): void {
    this.raw.consumeEdges();
    this.touch.consumeEdges();
  }

  releaseAll(): void {
    this.raw.releaseKeys();
    this.touch.releaseAll();
  }

  attach(): void {
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void): void => {
      this.win.addEventListener(type, fn);
      this.listeners.push(() => this.win.removeEventListener(type, fn));
    };
    on('keydown', (e) => {
      if (isEditable(e.target)) return;
      if (CONTEXT_KEYS[this.context].has(e.code)) e.preventDefault();
      this.raw.keyDown(e.code, e.repeat);
    });
    on('keyup', (e) => {
      // Space activates a focused button on key-up, so block that too.
      if (!isEditable(e.target) && CONTEXT_KEYS[this.context].has(e.code)) e.preventDefault();
      this.raw.keyUp(e.code);
    });
    on('blur', () => this.releaseAll());
    on('gamepadconnected', (e) => {
      if (this.padIndex === null) this.adoptPad(e.gamepad);
    });
    on('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this.padIndex) this.dropPad(e.gamepad.id);
    });

    const surface = this.pointerSurface;
    const onSurface = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      surface.addEventListener(type, fn);
      this.listeners.push(() => surface.removeEventListener(type, fn));
    };
    const normalized = (e: PointerEvent): [number, number] => {
      const rect = surface.getBoundingClientRect();
      return [(e.clientX - rect.left) / Math.max(1, rect.width), (e.clientY - rect.top) / Math.max(1, rect.height)];
    };
    const mouseCode = (button: number): string | null =>
      button === 0 ? MOUSE_PRIMARY : button === 2 ? MOUSE_SECONDARY : null;
    onSurface('pointerdown', (e) => {
      this.lastPointerType = e.pointerType || 'mouse';
      const [x, y] = normalized(e);
      this.pointerState = { ...this.pointerState, x, y, inside: true, type: this.lastPointerType, moves: this.pointerState.moves + 1 };
      if (this.context !== 'play') return;
      const rect = surface.getBoundingClientRect();
      this.touch.setAspect(rect.width / Math.max(1, rect.height));
      // On-screen controls answer fingers and pens only, so a mouse click on the right half still fires.
      if (e.pointerType !== 'mouse' && this.touch.pointerDown(e.pointerId, x, y)) {
        surface.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        this.pointerState = { ...this.pointerState, taps: this.pointerState.taps + 1 };
        e.preventDefault();
      }
      const code = e.pointerType === 'mouse' ? mouseCode(e.button) : null;
      if (code) {
        // Capture so the release arrives here even if the mouse leaves the world.
        surface.setPointerCapture(e.pointerId);
        this.raw.keyDown(code, false);
        e.preventDefault();
      }
    });
    onSurface('pointermove', (e) => {
      const [x, y] = normalized(e);
      this.pointerState = { ...this.pointerState, x, y, inside: true, type: e.pointerType || 'mouse', moves: this.pointerState.moves + 1 };
      this.touch.pointerMove(e.pointerId, x, y);
    });
    onSurface('pointerleave', () => {
      this.pointerState = { ...this.pointerState, inside: false };
    });
    onSurface('contextmenu', (e) => e.preventDefault());
    const release = (e: PointerEvent): void => {
      this.touch.pointerUp(e.pointerId);
      const code = e.pointerType === 'mouse' ? mouseCode(e.button) : null;
      if (code) this.raw.keyUp(code);
    };
    onSurface('pointerup', release);
    onSurface('pointercancel', release);
    onSurface('lostpointercapture', (e) => this.touch.pointerUp(e.pointerId));
  }

  detach(): void {
    for (const off of this.listeners.splice(0)) off();
    this.releaseAll();
  }

  /** Call once per animation frame. Picks up pads that only appear after their first button press. */
  pollPad(): void {
    const pads = typeof this.win.navigator.getGamepads === 'function' ? this.win.navigator.getGamepads() : [];
    if (this.padIndex !== null) {
      const pad = pads[this.padIndex];
      if (pad && pad.connected) {
        this.raw.setPad(snapshot(pad));
        return;
      }
      this.dropPad(this.raw.padId ?? '');
    }
    for (const pad of pads) {
      if (pad && pad.connected) {
        this.adoptPad(pad);
        return;
      }
    }
  }

  private adoptPad(pad: Gamepad): void {
    this.padIndex = pad.index;
    // Buttons already held when the pad appears do not count as presses.
    this.raw.setPad(snapshot(pad), true);
    this.onPadChange({ connected: true, id: pad.id });
  }

  private dropPad(id: string): void {
    this.padIndex = null;
    this.raw.setPad(null);
    this.onPadChange({ connected: false, id });
  }
}

function snapshot(pad: Gamepad): PadSnapshot {
  return {
    id: pad.id,
    buttons: pad.buttons.map((b) => (b.pressed ? Math.max(b.value, 1) : b.value)),
    axes: pad.axes.slice(),
  };
}
