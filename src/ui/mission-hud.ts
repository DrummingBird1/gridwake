// The HUD every mission shares: objective, timer, a health bar with the same
// look in every mode, optional meters, and a controls hint. DOM writes only
// happen when a value changes.

export interface Meter {
  readonly label: string;
  /** 0..1 */
  readonly value: number;
  readonly tone?: 'warm' | 'cool' | 'danger';
}

export interface HudState {
  readonly title: string;
  readonly objective: string;
  /** Seconds left, or null for no timer. */
  readonly timeLeft: number | null;
  readonly health: Meter | null;
  readonly meters: readonly Meter[];
  readonly hint: string;
  /** Short line under the objective (wave, counters). */
  readonly status?: string;
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class MissionHud {
  private readonly title: HTMLElement;
  private readonly objective: HTMLElement;
  private readonly status: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly bars: HTMLElement;
  private readonly hint: HTMLElement;
  private last = '';
  private readonly panel: HTMLElement;

  constructor(private readonly root: HTMLElement) {
    root.className = 'mission-hud';
    root.hidden = true;
    const top = document.createElement('div');
    top.className = 'mission-hud__top';
    const left = document.createElement('div');
    this.title = document.createElement('div');
    this.title.className = 'mission-hud__title';
    this.objective = document.createElement('div');
    this.objective.className = 'mission-hud__objective';
    this.status = document.createElement('div');
    this.status.className = 'mission-hud__status';
    left.append(this.title, this.objective, this.status);
    this.clock = document.createElement('div');
    this.clock.className = 'mission-hud__clock';
    top.append(left, this.clock);
    const bottom = document.createElement('div');
    bottom.className = 'mission-hud__bottom';
    this.bars = document.createElement('div');
    this.bars.className = 'mission-hud__bars';
    this.hint = document.createElement('div');
    this.hint.className = 'mission-hud__hint';
    bottom.append(this.bars, this.hint);
    this.panel = document.createElement('div');
    this.panel.className = 'mission-hud__panel';
    this.panel.dir = 'ltr';
    root.append(top, bottom, this.panel);
  }

  /** A mode's own corner panel (the minimap). Never mirrored. */
  setPanel(element: Element | null): void {
    this.panel.replaceChildren(...(element ? [element] : []));
    this.panel.hidden = element === null;
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) {
      this.last = '';
      this.setPanel(null);
    }
  }

  update(state: HudState): void {
    const key = JSON.stringify(state);
    if (key === this.last) return;
    this.last = key;
    this.title.textContent = state.title;
    this.objective.textContent = state.objective;
    this.status.textContent = state.status ?? '';
    this.clock.textContent = state.timeLeft === null ? '' : formatClock(state.timeLeft);
    this.clock.classList.toggle('is-low', state.timeLeft !== null && state.timeLeft < 15);
    const meters = state.health ? [{ ...state.health, tone: state.health.tone ?? ('warm' as const) }, ...state.meters] : state.meters;
    this.bars.replaceChildren(
      ...meters.map((meter) => {
        const row = document.createElement('div');
        row.className = `hud-meter hud-meter--${meter.tone ?? 'cool'}`;
        const label = document.createElement('span');
        label.className = 'hud-meter__label';
        label.textContent = meter.label;
        const track = document.createElement('span');
        track.className = 'hud-meter__track';
        const fill = document.createElement('span');
        fill.className = 'hud-meter__fill';
        fill.style.inlineSize = `${Math.round(Math.min(1, Math.max(0, meter.value)) * 100)}%`;
        track.appendChild(fill);
        row.append(label, track);
        return row;
      }),
    );
    this.hint.textContent = state.hint;
  }
}
