// Yard defense as a GameMode. The mouse moves the cursor by hovering; a
// click (or the primary button) places or removes a pylon.
import type { GameMode } from '../../core/mode';
import { STEP_SECONDS } from '../../core/loop';
import { healthFraction } from '../../game/damage';
import type { MissionOutcome } from '../../game/mission';
import { axis, type ModeContext, type PlayFrame } from '../../kit/context';
import { createDefense, poweredTurrets, RULES, stepDefense, type DefenseState } from './sim/defense';
import { DefenseView } from './view/defense-view';

export class DefenseMode implements GameMode<PlayFrame, MissionOutcome> {
  private state!: DefenseState;
  private view: DefenseView | null = null;
  private lastPointerMoves = -1;
  private lastTaps = -1;

  constructor(private readonly ctx: ModeContext) {}

  async load(): Promise<void> {
    this.state = createDefense(this.ctx.seed);
    this.view = new DefenseView(this.ctx.lights);
    await this.ctx.host.renderer.compileAsync(this.view.scene, this.view.camera);
    this.ctx.music('defense');
  }

  step(frame: PlayFrame): MissionOutcome | undefined {
    const a = frame.actions;
    const pointer = frame.pointer;
    let hoverCell;
    if (pointer.inside && pointer.type === 'mouse' && pointer.moves !== this.lastPointerMoves && this.view) {
      this.lastPointerMoves = pointer.moves;
      hoverCell = this.view.pointerToCell(pointer.x, pointer.y) ?? undefined;
    }
    // Touch: a tap on a cell moves the cursor there and toggles it.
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
    const events = stepDefense(this.state, {
      dx: Math.sign(Math.round(axis(a, 'moveLeft', 'moveRight'))),
      dy: Math.sign(Math.round(axis(a, 'moveUp', 'moveDown'))),
      toggle: a.pressed.primary || tapped,
      ready: a.pressed.secondary,
      ...(hoverCell ? { hoverCell } : {}),
    });
    for (const event of events) {
      if (event === 'place') this.ctx.sound('place');
      else if (event === 'remove') this.ctx.sound('remove');
      else if (event === 'denied') this.ctx.sound('denied');
      else if (event === 'wave') this.ctx.sound('wave');
      else if (event === 'reset') this.ctx.sound('reset');
      else if (event === 'core-hit') this.ctx.sound('coreHit');
    }
    const s = this.state;
    if (s.phase === 'won') return { success: true, ticks: s.ticks };
    if (s.phase === 'lost') return { success: false, reason: 'overrun', ticks: s.ticks };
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
    const building = s.phase === 'build';
    this.ctx.hud.update({
      title: t('mission.d1-hold.title'),
      objective: building ? t('defense.objectiveBuild') : t('defense.objectiveHold'),
      status: t('defense.status', {
        wave: Math.min(s.wave + 1, RULES.waves.length),
        waves: RULES.waves.length,
        powered: poweredTurrets(s),
        turrets: s.turrets.length,
        pylons: RULES.pylonBudget - s.pylons.length,
      }),
      timeLeft: building || s.phase === 'gap' ? s.phaseTimer * STEP_SECONDS : null,
      health: { label: t('hud.core'), value: healthFraction(s.core), tone: 'warm' },
      meters: [],
      hint: building ? t('defense.hintBuild') : t('defense.hint'),
    });
  }

  setPaused(): void {}

  dispose(): void {
    this.view?.dispose();
    this.view = null;
  }
}
