// Grid shifts as a GameMode: the cursor follows the mouse (or keys and
// stick); primary places the selected structure, secondary removes, reload
// repairs, swap cycles the structure type. HUD shows the hour, scrap, power,
// battery and the core.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import type { MissionOutcome } from '../../game/mission';
import type { MessageKey } from '../../i18n';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { core, createShift, GRID_RULES, SHIFT_VARIANTS, stepShift, STRUCTURES, structureAt, type ShiftEvent, type ShiftId, type ShiftState } from './sim/grid';
import { ShiftView } from './view/shift-view';

const SOUNDS: Partial<Record<ShiftEvent, Parameters<ModeContext['sound']>[0]>> = {
  place: 'place',
  remove: 'remove',
  denied: 'denied',
  repair: 'reload',
  repaired: 'reloaded',
  broken: 'crash',
  worn: 'skid',
  shot: 'fire',
  reset: 'reset',
  wave: 'wave',
  'core-hit': 'coreHit',
  brownout: 'alarm',
};

function clock(hour: number): string {
  const h = Math.floor(hour);
  const m = Math.floor((hour - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export class ShiftMode implements GameMode<PlayFrame, MissionOutcome> {
  private state!: ShiftState;
  private view: ShiftView | null = null;
  private lastPointerMoves = -1;
  private lastTaps = -1;

  constructor(
    private readonly ctx: ModeContext,
    private readonly shift: ShiftId,
  ) {}

  async load(): Promise<void> {
    // Letting the city's mind carry the Exchange grid leaves spare scrap for the later holds.
    const assist = this.ctx.consequences.gridAssist && (this.shift === 'd2-hold' || this.shift === 'd3-hold') ? 6 : 0;
    this.state = createShift(this.shift, this.ctx.seed, this.ctx.loadout.extraScrap + assist);
    this.view = new ShiftView();
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music(this.shift === 'd3-hold' ? 'finale' : 'defense');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const pointer = frame.pointer;
    let hoverCell: { x: number; y: number } | undefined;
    if (pointer.inside && pointer.type === 'mouse' && pointer.moves !== this.lastPointerMoves && this.view) {
      this.lastPointerMoves = pointer.moves;
      hoverCell = this.view.pointerToCell(pointer.x, pointer.y) ?? undefined;
    }
    // Touch: a tap on a cell moves the cursor there and places.
    let tapped = false;
    // The first frame only takes the count, so a tap from before the mode never places.
    if (this.lastTaps < 0) this.lastTaps = pointer.taps;
    if (pointer.taps !== this.lastTaps && this.view) {
      this.lastTaps = pointer.taps;
      const cell = this.view.pointerToCell(pointer.x, pointer.y);
      if (cell) {
        hoverCell = cell;
        tapped = true;
      }
    }
    const events = stepShift(this.state, {
      dx: Math.sign(Math.round(axis(a, 'moveLeft', 'moveRight'))),
      dy: Math.sign(Math.round(axis(a, 'moveUp', 'moveDown'))),
      place: a.pressed.primary || tapped,
      remove: a.pressed.secondary,
      repair: a.pressed.reload,
      cycle: a.pressed.swap,
      ...(hoverCell ? { hoverCell } : {}),
    });
    for (const event of events) {
      const cue = SOUNDS[event];
      if (cue) this.ctx.sound(cue);
    }
    const s = this.state;
    if (s.outcome === 'held') return { success: true, ticks: s.ticks, score: s.resets * 50 + Math.round(core(s).health) * 10 };
    if (s.outcome === 'lost') return { success: false, reason: 'overrun', ticks: s.ticks };
    return undefined;
  }

  render(alpha: number): void {
    const view = this.view;
    if (!view) return;
    const s = this.state;
    view.update(s, alpha, this.ctx.now(), this.ctx.settings().reducedMotion);
    this.ctx.host.fitCamera(view.camera, view.baseFov);
    this.ctx.host.render(view.scene, view.camera);
    const t = this.ctx.t;
    const waves = SHIFT_VARIANTS[this.shift].waveTimes.length;
    const c = core(s);
    const batteries = s.structures.filter((x) => x.kind === 'battery' && x.health > 0);
    const stored = batteries.reduce((sum, b) => sum + b.charge, 0);
    const capacity = batteries.length * GRID_RULES.battery.capacity;
    const under = structureAt(s, s.cursor.x, s.cursor.y);
    const selected = t(`shift.kind.${s.selected}` as MessageKey);
    const underLine = under
      ? t(under.health <= 0 ? 'shift.under.broken' : under.condition < GRID_RULES.wornAt ? 'shift.under.worn' : 'shift.under.ok', {
          kind: t(`shift.kind.${under.kind}` as MessageKey),
          condition: Math.round(under.condition * 100),
        })
      : t('shift.build', { kind: selected, cost: STRUCTURES[s.selected].cost });
    this.ctx.hud.update({
      title: this.ctx.title,
      objective: t('shift.objective', { time: clock(s.hour), wave: Math.min(s.wave, waves), waves }),
      status: [
        t('shift.scrap', { scrap: s.scrap }),
        t(s.unmet > 0 ? 'shift.powerShort' : 'shift.power', { supply: s.supply.toFixed(1), demand: s.demand.toFixed(1) }),
        t('shift.weather', { sun: Math.round(s.sun * 100), wind: Math.round(s.wind * 100) }),
        underLine,
      ].join(' · '),
      timeLeft: Math.max(0, (s.duration - s.ticks) * STEP_SECONDS),
      health: { label: t('hud.core'), value: Math.max(0, c.health) / STRUCTURES.core.health, tone: c.powered ? 'warm' : 'danger' },
      meters: capacity > 0 ? [{ label: t('shift.battery'), value: stored / capacity, tone: 'cool' }] : [],
      hint: t('shift.hint'),
    });
  }

  setPaused(): void {}

  dispose(): void {
    this.view?.dispose();
    this.view = null;
  }
}
