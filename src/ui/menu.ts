// DOM menus driven by the same actions from keyboard, gamepad and mouse.
// Screens are rebuilt from factories, so a language switch re-renders them
// in place. Layout uses logical CSS properties, so right-to-left just works.

export type MenuItem =
  | {
      readonly kind: 'button';
      readonly label: string;
      readonly hint?: string;
      /** Shown but not usable (a locked mission). */
      readonly disabled?: boolean;
      readonly activate: () => void;
    }
  /** Opens a web page in a new tab. */
  | { readonly kind: 'link'; readonly label: string; readonly href: string }
  | { readonly kind: 'toggle'; readonly label: string; readonly value: string; readonly toggle: () => void }
  | {
      readonly kind: 'slider';
      readonly label: string;
      readonly value: number;
      readonly text: string;
      readonly change: (value: number) => void;
    };

export interface Screen {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  /** Picture above the items (the district map). */
  readonly art?: () => Element;
  /** Paragraphs above the items (briefings, dialogue lines). */
  readonly body?: readonly string[];
  /** Small label above the title (the speaker in a dialogue). */
  readonly eyebrow?: string;
  readonly items: readonly MenuItem[];
  readonly notes?: readonly string[];
  /** Back / Escape / B. Omit on the root screen. */
  readonly back?: () => void;
}

export type ScreenFactory = () => Screen;

export interface MenuSounds {
  navigate(): void;
  confirm(): void;
  back(): void;
  toggle(): void;
}

export interface MenuFrame {
  readonly up: boolean;
  readonly down: boolean;
  readonly left: boolean;
  readonly right: boolean;
  readonly confirm: boolean;
  readonly back: boolean;
}

const SLIDER_STEP = 0.05;

export class MenuView {
  private readonly stack: ScreenFactory[] = [];
  private screen: Screen | null = null;
  private focusIndex = 0;
  private readonly panel: HTMLElement;
  private itemElements: HTMLElement[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly sounds: MenuSounds,
    private readonly isRtl: () => boolean,
  ) {
    this.panel = document.createElement('section');
    this.panel.className = 'menu-panel';
    this.root.appendChild(this.panel);
  }

  get visible(): boolean {
    return this.stack.length > 0;
  }

  get currentId(): string | null {
    return this.screen?.id ?? null;
  }

  /** Replace the whole stack with one screen. */
  open(factory: ScreenFactory): void {
    this.stack.length = 0;
    this.push(factory);
  }

  push(factory: ScreenFactory): void {
    this.stack.push(factory);
    this.focusIndex = 0;
    this.render();
  }

  pop(): void {
    this.stack.pop();
    this.focusIndex = 0;
    if (this.stack.length === 0) this.close();
    else this.render();
  }

  close(): void {
    this.stack.length = 0;
    this.screen = null;
    this.itemElements = [];
    this.panel.replaceChildren();
    this.root.hidden = true;
  }

  /** Rebuild the current screen (after a language or value change), keeping focus. */
  refresh(): void {
    if (this.stack.length > 0) this.render();
  }

  /**
   * Apply one frame of menu input. Returns 'back' when it went back and
   * ignored the rest, so the caller can keep a same-frame confirm for the
   * screen that is now showing.
   */
  handle(frame: MenuFrame): 'back' | 'all' {
    const screen = this.screen;
    if (!screen) return 'all';
    if (frame.back && screen.back) {
      this.sounds.back();
      screen.back();
      return 'back';
    }
    if (frame.up) this.moveFocus(-1);
    if (frame.down) this.moveFocus(1);
    // Left/right follow what the eye sees: in right-to-left the bar fills leftwards.
    const towardMore = this.isRtl() ? frame.left : frame.right;
    const towardLess = this.isRtl() ? frame.right : frame.left;
    if (towardMore) this.adjust(1);
    if (towardLess) this.adjust(-1);
    if (frame.confirm) this.activate(this.focusIndex);
    return 'all';
  }

  private render(): void {
    const factory = this.stack[this.stack.length - 1];
    if (!factory) return;
    const screen = factory();
    this.screen = screen;
    this.root.hidden = false;

    const title = document.createElement('h1');
    title.className = 'menu-title';
    title.textContent = screen.title;
    const parts: Element[] = [];
    if (screen.eyebrow) {
      const eyebrow = document.createElement('div');
      eyebrow.className = 'menu-eyebrow';
      eyebrow.textContent = screen.eyebrow;
      parts.push(eyebrow);
    }
    parts.push(title);
    if (screen.subtitle) {
      const subtitle = document.createElement('p');
      subtitle.className = 'menu-subtitle';
      subtitle.textContent = screen.subtitle;
      parts.push(subtitle);
    }
    if (screen.art) parts.push(screen.art());
    for (const paragraph of screen.body ?? []) {
      const p = document.createElement('p');
      p.className = 'menu-body';
      p.textContent = paragraph;
      parts.push(p);
    }
    const list = document.createElement('div');
    list.className = 'menu-list';
    list.setAttribute('role', 'menu');
    this.itemElements = screen.items.map((item, index) => this.renderItem(item, index));
    list.append(...this.itemElements);
    parts.push(list);
    for (const note of screen.notes ?? []) {
      const p = document.createElement('p');
      p.className = 'menu-note';
      p.textContent = note;
      parts.push(p);
    }
    this.panel.replaceChildren(...parts);
    this.panel.dataset.screen = screen.id;
    this.focusIndex = Math.min(this.focusIndex, Math.max(0, screen.items.length - 1));
    this.applyFocus();
  }

  private renderItem(item: MenuItem, index: number): HTMLElement {
    const el = document.createElement(item.kind === 'link' ? 'a' : 'button');
    if (el instanceof HTMLAnchorElement) {
      if (item.kind === 'link') el.href = item.href;
      el.target = '_blank';
      el.rel = 'noopener';
    } else {
      el.type = 'button';
    }
    el.className = `menu-item menu-item--${item.kind}`;
    el.tabIndex = -1;
    el.setAttribute('role', 'menuitem');
    const label = document.createElement('span');
    label.className = 'menu-item__label';
    label.textContent = item.label;
    el.appendChild(label);

    if (item.kind === 'button' && item.disabled) {
      el.classList.add('is-disabled');
      el.setAttribute('aria-disabled', 'true');
    }
    if (item.kind === 'button' && item.hint) {
      el.title = item.hint;
      el.setAttribute('aria-label', `${item.label} (${item.hint})`);
    }
    if (item.kind === 'toggle') {
      const value = document.createElement('span');
      value.className = 'menu-item__value';
      value.textContent = item.value;
      el.appendChild(value);
    }
    if (item.kind === 'slider') {
      el.setAttribute('role', 'slider');
      el.setAttribute('aria-valuemin', '0');
      el.setAttribute('aria-valuemax', '100');
      el.setAttribute('aria-valuenow', String(Math.round(item.value * 100)));
      el.setAttribute('aria-valuetext', item.text);
      const track = document.createElement('span');
      track.className = 'menu-slider';
      const fill = document.createElement('span');
      fill.className = 'menu-slider__fill';
      fill.style.inlineSize = `${Math.round(item.value * 100)}%`;
      track.appendChild(fill);
      const value = document.createElement('span');
      value.className = 'menu-item__value';
      value.textContent = item.text;
      el.append(track, value);
      track.addEventListener('click', (event) => {
        event.stopPropagation();
        const rect = track.getBoundingClientRect();
        const fromStart = this.isRtl() ? rect.right - event.clientX : event.clientX - rect.left;
        this.focusIndex = index;
        item.change(Math.min(1, Math.max(0, fromStart / Math.max(1, rect.width))));
        this.sounds.toggle();
        this.refresh();
      });
    }

    el.addEventListener('pointerenter', () => {
      if (this.focusIndex !== index) {
        this.focusIndex = index;
        this.applyFocus();
      }
    });
    el.addEventListener('click', () => {
      this.focusIndex = index;
      // A link opens itself on click; activate() clicks it for the keyboard and gamepad.
      if (item.kind === 'link') this.sounds.confirm();
      else this.activate(index);
    });
    return el;
  }

  private moveFocus(delta: number): void {
    const count = this.itemElements.length;
    if (count === 0) return;
    this.focusIndex = (this.focusIndex + delta + count) % count;
    this.sounds.navigate();
    this.applyFocus();
  }

  private applyFocus(): void {
    this.itemElements.forEach((el, i) => el.classList.toggle('is-focused', i === this.focusIndex));
    this.itemElements[this.focusIndex]?.focus({ preventScroll: true });
  }

  private adjust(direction: 1 | -1): void {
    const item = this.screen?.items[this.focusIndex];
    if (!item) return;
    if (item.kind === 'slider') {
      item.change(Math.min(1, Math.max(0, item.value + direction * SLIDER_STEP)));
      this.sounds.toggle();
      this.refresh();
    } else if (item.kind === 'toggle') {
      item.toggle();
      this.sounds.toggle();
      this.refresh();
    }
  }

  private activate(index: number): void {
    const item = this.screen?.items[index];
    if (!item) return;
    if (item.kind === 'button') {
      if (item.disabled) {
        this.sounds.back();
        return;
      }
      this.sounds.confirm();
      item.activate();
    } else if (item.kind === 'link') {
      this.itemElements[index]?.click();
    } else if (item.kind === 'toggle') {
      item.toggle();
      this.sounds.toggle();
      this.refresh();
    }
  }
}
