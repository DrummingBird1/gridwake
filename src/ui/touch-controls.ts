// Visible touch controls: draws the active scheme's sticks and buttons from
// the touch registry, and a pause button. Everything except the pause button
// lets touches through to the world surface, where the registry reads them.
// Positions are normalized and never mirrored (thumbs do not swap sides in
// right-to-left languages).
import type { PlayAction } from '../input/actions';
import type { TouchLayout } from '../input/touch';
import { SCHEMES, type TouchButton, type TouchScheme } from '../input/touch-layouts';

type Label = (key: string) => string;

export class TouchControls {
  readonly root: HTMLElement;
  private readonly pauseButton: HTMLButtonElement;
  private readonly layer: HTMLElement;
  private sticks = new Map<string, { base: HTMLElement; knob: HTMLElement; area: HTMLElement }>();
  private buttons = new Map<string, HTMLElement>();
  private scheme: TouchScheme | null = null;

  constructor(
    parent: HTMLElement,
    private readonly layout: TouchLayout<PlayAction>,
    private readonly label: Label,
    onPause: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.dir = 'ltr';
    this.root.hidden = true;
    this.layer = document.createElement('div');
    this.layer.className = 'touch-controls__layer';
    this.pauseButton = document.createElement('button');
    this.pauseButton.type = 'button';
    this.pauseButton.className = 'touch-pause';
    this.pauseButton.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onPause();
    });
    this.root.append(this.layer, this.pauseButton);
    parent.appendChild(this.root);
    this.relabel();
  }

  relabel(): void {
    this.pauseButton.textContent = this.label('touch.pause');
    this.pauseButton.setAttribute('aria-label', this.label('touch.pause'));
    for (const b of SCHEMES[this.scheme ?? 'board'].buttons) {
      const el = this.buttons.get(b.id);
      if (el) el.textContent = this.label(`touch.${b.label}`);
    }
  }

  /** Show a scheme's controls, or hide everything with null. */
  show(scheme: TouchScheme | null): void {
    this.root.hidden = scheme === null;
    // The HUD makes room for thumbs: no keyboard hint, bars and map up top.
    document.documentElement.classList.toggle('touch-play', scheme !== null);
    if (scheme === this.scheme) return;
    this.scheme = scheme;
    this.layer.replaceChildren();
    this.sticks.clear();
    this.buttons.clear();
    if (!scheme) return;
    const place = (el: HTMLElement, z: { x: number; y: number; width: number; height: number }): void => {
      el.style.left = `${z.x * 100}%`;
      el.style.top = `${z.y * 100}%`;
      el.style.width = `${z.width * 100}%`;
      el.style.height = `${z.height * 100}%`;
    };
    for (const s of SCHEMES[scheme].sticks) {
      const area = document.createElement('div');
      area.className = 'touch-stick-area';
      place(area, s);
      const base = document.createElement('div');
      base.className = 'touch-stick';
      const knob = document.createElement('div');
      knob.className = 'touch-stick__knob';
      base.appendChild(knob);
      area.appendChild(base);
      this.layer.appendChild(area);
      this.sticks.set(s.id, { base, knob, area });
    }
    for (const b of SCHEMES[scheme].buttons as readonly TouchButton[]) {
      const el = document.createElement('div');
      el.className = 'touch-button';
      place(el, b);
      el.textContent = this.label(`touch.${b.label}`);
      this.layer.appendChild(el);
      this.buttons.set(b.id, el);
    }
  }

  /** Follow the registry: stick bases where the thumb landed, knobs at the deflection, pressed buttons lit. */
  update(): void {
    if (this.root.hidden || !this.scheme) return;
    const views = this.layout.stickViews();
    for (const v of views) {
      const el = this.sticks.get(v.id);
      if (!el) continue;
      el.area.classList.toggle('is-active', v.origin !== null);
      if (v.origin) {
        // Position relative to the area, as a percentage of the area.
        el.base.style.left = `${((v.origin.x - v.x) / v.width) * 100}%`;
        el.base.style.top = `${((v.origin.y - v.y) / v.height) * 100}%`;
      } else {
        el.base.style.left = '50%';
        el.base.style.top = '55%';
      }
      el.knob.style.transform = `translate(calc(-50% + ${v.dx * 2.2}rem), calc(-50% + ${v.dy * 2.2}rem))`;
    }
    for (const b of SCHEMES[this.scheme].buttons) this.buttons.get(b.id)?.classList.toggle('is-held', this.layout.isHeld(b.action));
  }
}
